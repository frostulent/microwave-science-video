// Entry point: deterministic window.renderAt(tSeconds) + zero-clock offline rendering.
import * as THREE from "three";
import { DURATION, evaluateState } from "./timeline.js";
import { createMicrowaveScene } from "./scene.js";

const WIDTH = 1080;
const HEIGHT = 1920;

const canvas = document.getElementById("gl-canvas");
const subEl = document.getElementById("subtitle-text");

const params = new URLSearchParams(window.location.search);
const glScale = params.has("scale") ? Math.max(0.5, Math.min(1.0, parseFloat(params.get("scale")))) : 1.0;
const useAA = params.get("aa") !== "0";
const glW = Math.round(WIDTH * glScale);
const glH = Math.round(HEIGHT * glScale);

const renderer = new THREE.WebGLRenderer({
  canvas,
  antialias: useAA,
  alpha: false,
  preserveDrawingBuffer: true,
  powerPreference: "high-performance",
});
renderer.setPixelRatio(1);
renderer.setSize(glW, glH, false);
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 0.94;

const camera = new THREE.PerspectiveCamera(32, WIDTH / HEIGHT, 0.02, 20.0);
const { scene, applyState } = createMicrowaveScene(renderer);

// Cache last subtitle string so DOM isn't unnecessarily mutated
let lastSubKey = "";

// Pure deterministic render function: calling renderAt(t) yields identical pixels regardless of history or real clock.
window.renderAt = function renderAt(tSeconds) {
  const t = Number.isFinite(tSeconds) ? Math.max(0, Math.min(DURATION, tSeconds)) : 0;
  const state = evaluateState(t);

  applyState(state, camera);
  renderer.render(scene, camera);

  // Sync burned-in subtitle overlay
  const sub = state.subtitle;
  const key = sub.html || sub.text;
  if (key !== lastSubKey) {
    lastSubKey = key;
    if (sub.html) {
      subEl.innerHTML = sub.html;
    } else {
      subEl.textContent = sub.text;
    }
  }
  subEl.style.opacity = sub.opacity.toFixed(4);
  subEl.style.transform = `translateY(${sub.yOffset.toFixed(2)}px)`;

  return { t, stage: state.hookW > 0.5 ? 1 : state.tourW > 0.5 ? 2 : state.waveW > 0.5 ? 3 : state.heatW > 0.5 ? 4 : 5 };
};

window.DURATION = DURATION;

// Optional ?t=X initial frame for manual preview
const initT = params.has("t") ? parseFloat(params.get("t")) : 1.0;
window.renderAt(initT);
window.__READY = true;
