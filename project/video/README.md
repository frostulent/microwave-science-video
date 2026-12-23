# How a Microwave Actually Heats Food — 3D Cutaway Video

Deterministic offline Three.js cutaway animation synchronized to `narration-en-emma.mp3` (61.656 s, 9:16 `1080×1920`, H.264 MP4 + AAC).

## Layout
- `index.html` — Viewport (`1080×1920`), local import map (`./node_modules/three/`), CSS vignette, subtitle overlay (`78%–90%` bottom safe zone).
- `src/timeline.js` — Pure deterministic `evaluateState(t)` timeline, camera keyframes, door/turntable/FX envelopes, and audio-synced English subtitle cues (`2.45 GHz` styled as `GHz`).
- `src/textures.js` — Procedural `CanvasTexture` assets (perforated Faraday door mesh alpha, seamless brushed gunmetal streaks, radial glow/spark sprites, turntable glass rings, dark-studio `PMREMGenerator` environment map). No network downloads.
- `src/shaders.js` — Custom GLSL shaders: distance-field thermal food cutaway (orange-red outer shell + deep ice-blue cold core), seamless brushed-steel cavity shader with stationary vertical standing-wave pillars, Fresnel acrylic shell, optical micro-lens bubble, traveling wave tubes, and studio floor reflections.
- `src/scene.js` — Full procedural microwave model following `plan/refs-spec.md` (`b2t(x,y,z) = [x, z, -y]`, keeping magnetron strictly on `+X` right): chassis, cavity with true `Waveguide_Port` cutout, WR-340 waveguide, magnetron fins + ceramic insulator + copper antenna, transformer/capacitor/fan, hinged perforated door, turntable + planar mirror reflection, ceramic bowl & cutaway food, alternating E-field curves, 14 `H₂O` molecules (`104.5°` bond angle, ice-white O + ice-blue H), sculpted 4-tine stainless fork, reflected cyan waves, and 3D tubular blue-white plasma arcs strictly pinned to the 4 sharp fork tips.
- `src/main.js` — Bootstraps Three.js renderer (`preserveDrawingBuffer: true`, `ACESFilmicToneMapping`, `SRGBColorSpace`), exposes `window.renderAt(tSeconds)` and `window.__READY`. Supports optional `?scale=0.75&aa=0&t=X` query parameters (default: native `1080×1920`, `antialias: true`).
- `render.py` — Offline Playwright capture script serving this folder via `ThreadingTCPServer` over `127.0.0.1`. Supports `--mode keyframes`, `--mode bench`, and `--mode full`.

## Render Notes
- Final 1850-frame batch render uses `--fps 30 --workers 1 --scale 0.75 --aa 0 --format jpeg --quality 95` (`810×1440` WebGL buffer composited cleanly behind native `1080×1920` DOM subtitles) so SwiftShader CPU rendering finishes in ~25 min. Open `index.html` directly (default `?scale=1.0&aa=1`) for full native `1080×1920` MSAA preview.
- Encoded with FFmpeg (`libx264`, `yuv420p`, `-movflags +faststart`, `crf 18`, AAC 192 kbps audio copied from `audio/narration-en-emma.mp3` unchanged) to `output/microwave-how-it-heats.mp4`.

## Science Red Lines Checked
1. `2.45 GHz` is never framed as water's resonant frequency (molecules passively twist with the oscillating electric field and jostle/collide).
2. Turntable never removes standing waves (standing-wave pattern stays fixed in cavity space; turntable rotates food through strong/weak zones).
3. Fork sparks are blue-white plasma arcs strictly anchored to the 4 sharp tine tips (no handle arcing, no orange flames).
4. Heating shell stays in the outer ~2–3 cm layer; center stays cold blue and warms inward via conduction.
5. Magnetron and waveguide sit fixed on the right (`+X`), antenna extends cleanly into waveguide bottom wall, waveguide opens cleanly into the right cavity wall.
6. Microwaves reflect strictly off the inner face of the door metal mesh and never exit the cavity.
