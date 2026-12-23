#!/usr/bin/env python3
"""Deterministic headless Playwright frame capture for the 3D microwave cutaway video.
Supports multi-worker parallel rendering across CPU cores for fast SwiftShader throughput.
"""
import argparse
import functools
import http.server
import multiprocessing as mp
import socketserver
import threading
import time
from pathlib import Path

from playwright.sync_api import sync_playwright

PROJECT_DIR = Path(__file__).resolve().parent
REPO_ROOT = PROJECT_DIR.parents[1]
FRAMES_QC_DIR = REPO_ROOT / "frames"
FRAMES_SEQ_DIR = REPO_ROOT / "frames_seq"
DURATION = 61.656

QC_KEYFRAMES = [
    (1.20,  "kf-01-hook.png"),
    (4.30,  "kf-02-tour-magnetron.png"),
    (7.20,  "kf-03-tour-waveguide.png"),
    (11.40, "kf-04-tour-doormesh.png"),
    (13.60, "kf-05-tour-turntable.png"),
    (17.80, "kf-06-wave-guideflow.png"),
    (24.90, "kf-07-wave-standing.png"),
    (34.20, "kf-08-heat-molecules.png"),
    (44.40, "kf-09-heat-hotout-coldin.png"),
    (53.80, "kf-10-warn-fork-arc.png"),
    (58.40, "kf-11-recap-dance.png"),
]


class QuietHandler(http.server.SimpleHTTPRequestHandler):
    def log_message(self, format, *args):
        pass


def start_server(directory: Path):
    handler = functools.partial(QuietHandler, directory=str(directory))
    httpd = socketserver.ThreadingTCPServer(("127.0.0.1", 0), handler)
    httpd.daemon_threads = True
    port = httpd.server_address[1]
    t = threading.Thread(target=httpd.serve_forever, daemon=True)
    t.start()
    return httpd, port


def launch_browser(p):
    return p.chromium.launch(
        headless=True,
        args=[
            "--use-gl=angle",
            "--use-angle=swiftshader",
            "--enable-webgl",
            "--enable-unsafe-swiftshader",
            "--ignore-gpu-blocklist",
            "--disable-dev-shm-usage",
            "--no-sandbox",
        ],
    )


def open_page(browser, url):
    page = browser.new_page(viewport={"width": 1080, "height": 1920}, device_scale_factor=1)
    page.on("pageerror", lambda err: print(f"[PAGEERROR] {err}", flush=True))
    page.on("console", lambda msg: print(f"[CONSOLE {msg.type}] {msg.text}", flush=True) if msg.type in ("error", "warning") else None)
    page.goto(url, wait_until="networkidle")
    page.wait_for_function("() => window.__READY === true", timeout=60000)
    page.evaluate("() => document.fonts.ready")
    return page


def render_frame(page, t_sec: float, out_path: Path, fmt: str = "png", quality: int = 95):
    page.evaluate(f"() => {{ window.renderAt({t_sec:.6f}); }}")
    if fmt == "jpeg":
        page.screenshot(path=str(out_path), type="jpeg", quality=quality, animations="disabled")
    else:
        page.screenshot(path=str(out_path), type="png", animations="disabled")


def _worker_main(worker_id: int, indices: list, fps: int, url: str, fmt: str, quality: int, skip_existing: bool):
    ext = "jpg" if fmt == "jpeg" else "png"
    with sync_playwright() as p:
        browser = launch_browser(p)
        page = open_page(browser, url)
        t_start = time.perf_counter()
        done = 0
        total_w = len(indices)
        for idx in indices:
            out = FRAMES_SEQ_DIR / f"frame_{idx:05d}.{ext}"
            if skip_existing and out.exists() and out.stat().st_size > 1000:
                done += 1
                continue
            t_sec = min(DURATION, idx / float(fps))
            render_frame(page, t_sec, out, fmt=fmt, quality=quality)
            done += 1
            if done == 1 or done % 50 == 0 or done == total_w:
                elapsed = time.perf_counter() - t_start
                rate = done / max(elapsed, 1e-6)
                rem = (total_w - done) / max(rate, 1e-6)
                print(
                    f"[W{worker_id}] {done}/{total_w} (idx={idx}, t={t_sec:5.2f}s) "
                    f"| {1/rate:.2f}s/f | elapsed={elapsed/60:.1f}m | ETA={rem/60:.1f}m",
                    flush=True,
                )
        browser.close()


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--mode", choices=["keyframes", "bench", "full"], required=True)
    parser.add_argument("--fps", type=int, default=30)
    parser.add_argument("--workers", type=int, default=1)
    parser.add_argument("--format", choices=["png", "jpeg"], default="jpeg")
    parser.add_argument("--quality", type=int, default=95)
    parser.add_argument("--scale", type=float, default=1.0)
    parser.add_argument("--aa", type=int, default=1)
    parser.add_argument("--skip-existing", action="store_true")
    parser.add_argument("--start", type=int, default=0)
    parser.add_argument("--end", type=int, default=-1)
    args = parser.parse_args()

    httpd, port = start_server(PROJECT_DIR)
    url = f"http://127.0.0.1:{port}/index.html?scale={args.scale:.3f}&aa={args.aa}"
    print(f"Serving {PROJECT_DIR} at {url}", flush=True)

    try:
        if args.mode == "keyframes":
            FRAMES_QC_DIR.mkdir(parents=True, exist_ok=True)
            with sync_playwright() as p:
                browser = launch_browser(p)
                page = open_page(browser, url)
                for t_sec, name in QC_KEYFRAMES:
                    t0 = time.perf_counter()
                    out = FRAMES_QC_DIR / name
                    render_frame(page, t_sec, out, fmt="png")
                    dt = time.perf_counter() - t0
                    print(f"  {name} (t={t_sec:5.2f}s) -> {dt:.3f}s ({out.stat().st_size // 1024} KB)", flush=True)
                browser.close()

        elif args.mode == "bench":
            tmp_dir = FRAMES_SEQ_DIR / "_bench"
            tmp_dir.mkdir(parents=True, exist_ok=True)
            ext = "jpg" if args.format == "jpeg" else "png"
            with sync_playwright() as p:
                browser = launch_browser(p)
                page = open_page(browser, url)
                render_frame(page, 1.0, tmp_dir / f"warm.{ext}", fmt=args.format, quality=args.quality)
                times = []
                for i in range(10):
                    t_sec = i * (DURATION / 10.0) + 0.5
                    t0 = time.perf_counter()
                    render_frame(page, t_sec, tmp_dir / f"b_{i:02d}.{ext}", fmt=args.format, quality=args.quality)
                    dt = time.perf_counter() - t0
                    times.append(dt)
                    print(f"  bench {i+1}/10 (t={t_sec:5.2f}s): {dt:.3f}s", flush=True)
                browser.close()
            avg = sum(times) / len(times)
            f30 = int(round(DURATION * 30))
            print(f"SINGLE AVG={avg:.3f}s/frame ({args.format}) | 1850f single={avg*f30/60:.1f} min", flush=True)

        elif args.mode == "full":
            FRAMES_SEQ_DIR.mkdir(parents=True, exist_ok=True)
            total = int(round(DURATION * args.fps))
            end_i = total if args.end < 0 else min(total, args.end)
            all_idx = list(range(args.start, end_i))
            n_w = max(1, min(args.workers, len(all_idx)))
            # Interleave indices across workers so fast wide shots & slower close-ups balance evenly!
            buckets = [all_idx[w::n_w] for w in range(n_w)]
            print(f"Rendering {len(all_idx)} frames @ {args.fps}fps ({args.format} q{args.quality}) with {n_w} interleaved workers...", flush=True)
            t0 = time.perf_counter()
            if n_w == 1:
                _worker_main(0, buckets[0], args.fps, url, args.format, args.quality, args.skip_existing)
            else:
                procs = []
                for w, idxs in enumerate(buckets):
                    pr = mp.Process(target=_worker_main, args=(w, idxs, args.fps, url, args.format, args.quality, args.skip_existing))
                    pr.start()
                    procs.append(pr)
                for pr in procs:
                    pr.join()
                    if pr.exitcode != 0:
                        raise SystemExit(f"Worker exited with code {pr.exitcode}")
            print(f"ALL DONE in {(time.perf_counter()-t0)/60:.2f} min!", flush=True)
    finally:
        httpd.shutdown()


if __name__ == "__main__":
    main()
