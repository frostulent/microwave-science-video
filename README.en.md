[简体中文](README.md) | **[English](README.en.md)**

# Microwave Science Video

**How a microwave actually heats food** — a 61.7-second, vertical 3D cutaway science short made for YouTube Shorts and TikTok.

> **Status: revision in progress.** This repository contains the complete first rendered version and its production assets. A visual refinement pass is underway: removing the distracting “dancing spiral”, showing microwaves as wavefront ripples settling into standing-wave bright bands, flipping electric-field arrows driving water molecules, a thermal-imaging gradient (orange outside, blue inside), and native-resolution rendering. The included MP4 is therefore the v1 render, not necessarily the final publish version.

![Hook keyframe](frames/kf-01-hook.png)

## Final v1 render

- [`output/microwave-how-it-heats-web.mp4`](output/microwave-how-it-heats-web.mp4) (the repo holds a 14.1 MB compressed copy; the 26.8 MB original exceeds GitHub's 25 MB web-upload limit and is not committed)
- 1080 × 1920 (9:16 vertical)
- 61.67 seconds
- 30 fps, H.264 video + AAC audio
- English narration: Emma voice (`audio/narration-en-emma.mp3`)
- Burned-in English subtitles synchronized to the narration

The v1 frame sequence was captured at 0.75× WebGL scale and composited behind native-resolution subtitles, so it is slightly softer than a fully native render. The revision aims to render natively at 1080 × 1920.

## Five-step production workflow

Each step was reviewed before moving to the next: script → voice → reference images → final video.

1. **Topic and mechanism** — Choose a familiar object with a hidden internal process; here, a microwave oven. The hook is: “Your microwave doesn't heat food inside out.”
2. **Principle breakdown and narration** — Split the physics into a continuous causal chain, then write a short five-stage English script. See [`plan/script-en.md`](plan/script-en.md) (English with Chinese reference); the earlier Chinese draft and planning notes are also in [`plan/`](plan/).
3. **Voiceover** — Generate and compare narration candidates. Emma was selected for the English version. Candidates and the Chinese subtitle timing file are in [`audio/`](audio/).
4. **Reference frames** — Lock the visual language with five 9:16 reference images: hook, cutaway tour, wave path, heating mechanism, and warning/recap. Preview versions of all five are in [`refs/preview/`](refs/preview/); currently available full-size Blender renders are in [`refs/`](refs/).
5. **Code-generated animation** — Rebuild the mechanism as a deterministic Three.js timeline, capture frames with Playwright, check keyframes, and mux narration with FFmpeg. Source is in [`project/video/`](project/video/), QC keyframes are in [`frames/`](frames/).

## Repository structure

```text
.
├── plan/                    # Chinese/English scripts, planning brief, reference spec
├── audio/                   # Selected narration, voice candidates, subtitle timing
├── refs/
│   ├── preview/             # All five approved preview reference frames
│   └── ref-*.png            # Available full-size Blender reference renders
├── frames/                  # 11 timeline QC keyframes + verification stills
├── project/
│   ├── build_refs.py        # Procedural Blender reference-frame builder/renderer
│   ├── microwave_refs.blend # Blender scene for the reference frames
│   └── video/
│       ├── index.html       # viewport, subtitles, import map
│       ├── render.py        # deterministic frame capture
│       ├── package.json     # dependency
│       └── src/             # Scene, timeline, shaders, textures, bootstrap
└── output/
    └── microwave-how-it-heats-web.mp4   # compressed v1 render
```

Generated intermediates are intentionally not committed:

- `frames_seq/` — roughly 1,850 captured JPEG frames
- `project/video/node_modules/` — installed from `package.json`
- `project/microwave_refs.blend1` — Blender backup duplicate

## Render locally

### Dependencies

- Node.js and npm
- Python 3
- Playwright for Python plus its Chromium browser
- FFmpeg
- Blender 4.2.9 LTS (only if rebuilding the reference frames)

Install the web and capture dependencies:

```bash
cd project/video
npm install
python -m pip install playwright
python -m playwright install chromium
cd ../..
```

### Preview in a browser

Serve the video project over HTTP so ES modules and the import map load correctly:

```bash
cd project/video
python -m http.server 8000
```

Then open `http://localhost:8000/` in a desktop browser. The page exposes `window.renderAt(tSeconds)` for deterministic seeking.

### Capture QC keyframes

From the repository root:

```bash
python project/video/render.py --mode keyframes --scale 1 --aa 1
```

This writes the 11 QC stills to `frames/`.

### Capture the full frame sequence

Native-resolution capture:

```bash
python project/video/render.py \
  --mode full \
  --fps 30 \
  --workers 4 \
  --scale 1 \
  --aa 1 \
  --format jpeg \
  --quality 95 \
  --skip-existing
```

Frames are written to `frames_seq/frame_00000.jpg`, `frame_00001.jpg`, and so on.

The committed capture script deliberately launches Chromium with SwiftShader for deterministic CPU rendering. That is portable but slow. On a local machine with a discrete GPU, browser preview will generally be much faster; if you adapt the capture launcher to use the GPU, re-check keyframes and subtitle timing before trusting the full sequence.

For a faster draft matching the v1 approach:

```bash
python project/video/render.py \
  --mode full \
  --fps 30 \
  --workers 1 \
  --scale 0.75 \
  --aa 0 \
  --format jpeg \
  --quality 95 \
  --skip-existing
```

### Mux video and narration with FFmpeg

From the repository root:

```bash
ffmpeg \
  -framerate 30 \
  -i frames_seq/frame_%05d.jpg \
  -i audio/narration-en-emma.mp3 \
  -c:v libx264 \
  -pix_fmt yuv420p \
  -crf 18 \
  -preset medium \
  -c:a aac \
  -b:a 192k \
  -shortest \
  -movflags +faststart \
  output/microwave-how-it-heats.mp4
```

### Rebuild Blender reference frames

Preview renders:

```bash
blender -b --python project/build_refs.py -- --mode preview
```

Full-size renders:

```bash
blender -b --python project/build_refs.py -- --mode final
```

Render selected shots only, for example shots 1 and 4:

```bash
blender -b --python project/build_refs.py -- --mode preview --shots 1,4
```

## Science guardrails

- 2.45 GHz is **not** presented as water's resonant frequency.
- The turntable does **not** eliminate standing waves; it moves food through strong and weak zones.
- Microwaves penetrate only a few centimetres into typical food; the centre warms mainly by conduction.
- Metal reflects microwaves, and sparking/arcing is shown at sharp points such as fork tines.
- The magnetron and waveguide remain on the right side of the cutaway.
- English narration grammar and subtitle wording were checked for use as English-learning material as well as a science short.

## Suggested publishing copy

**YouTube Shorts** (title)

```text
Your microwave doesn't heat food inside out #shorts #science #howitworks
```

**TikTok** (caption)

```text
Your microwave doesn't heat inside out 👀 It makes water molecules dance. #science #howitworks #microwave #learnontiktok
```

## License

No license has been selected yet.
