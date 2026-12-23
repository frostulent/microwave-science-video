// Procedural textures & studio PMREM environment (100% offline, zero downloads).
import * as THREE from "three";

// Seeded deterministic PRNG
function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Soft radial glow sprite texture (additive fake-bloom substitute)
export function createGlowSpriteTexture(innerStop = 0.08, midStop = 0.35) {
  const size = 256;
  const c = document.createElement("canvas");
  c.width = size;
  c.height = size;
  const ctx = c.getContext("2d");
  const g = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  g.addColorStop(0.0, "rgba(255,255,255,1.0)");
  g.addColorStop(innerStop, "rgba(255,255,255,0.88)");
  g.addColorStop(midStop, "rgba(255,255,255,0.28)");
  g.addColorStop(0.72, "rgba(255,255,255,0.05)");
  g.addColorStop(1.0, "rgba(255,255,255,0.0)");
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

// Tight spark/glint flare texture (crisp core + faint cross streak)
export function createSparkFlareTexture() {
  const size = 256;
  const c = document.createElement("canvas");
  c.width = size;
  c.height = size;
  const ctx = c.getContext("2d");
  const cx = size / 2;
  const g = ctx.createRadialGradient(cx, cx, 0, cx, cx, cx);
  g.addColorStop(0.0, "rgba(255,255,255,1.0)");
  g.addColorStop(0.07, "rgba(220,245,255,0.95)");
  g.addColorStop(0.22, "rgba(70,180,255,0.42)");
  g.addColorStop(0.55, "rgba(20,120,255,0.08)");
  g.addColorStop(1.0, "rgba(0,0,0,0.0)");
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);

  // Subtle horizontal/vertical crisp glint rays
  ctx.save();
  ctx.translate(cx, cx);
  ctx.globalCompositeOperation = "lighter";
  for (let i = 0; i < 2; i++) {
    ctx.rotate(Math.PI / 2);
    const rg = ctx.createLinearGradient(-cx, 0, cx, 0);
    rg.addColorStop(0.0, "rgba(180,235,255,0)");
    rg.addColorStop(0.38, "rgba(180,235,255,0.08)");
    rg.addColorStop(0.5, "rgba(255,255,255,0.48)");
    rg.addColorStop(0.62, "rgba(180,235,255,0.08)");
    rg.addColorStop(1.0, "rgba(180,235,255,0)");
    ctx.fillStyle = rg;
    ctx.fillRect(-cx, -2.5, size, 5);
  }
  ctx.restore();

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

// Perforated microwave door Faraday shield hex dot grid (alphaMap: white=opaque metal, black=hole)
export function createDoorMeshAlphaTexture() {
  const w = 512;
  const h = 512;
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  const ctx = c.getContext("2d");

  // Solid metal background
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, w, h);

  // Punch crisp hexagonal circular perforations (pitch scaled cleanly to avoid moiré at 1080x1920)
  ctx.fillStyle = "#000000";
  const cols = 32;
  const dx = w / cols;
  const dy = dx * 0.8660254;
  const rows = Math.ceil(h / dy) + 1;
  const radius = dx * 0.31;

  for (let r = 0; r < rows; r++) {
    const y = r * dy;
    const xOff = (r % 2) * (dx * 0.5);
    for (let col = -1; col <= cols; col++) {
      const x = col * dx + xOff;
      ctx.beginPath();
      ctx.arc(x, y, radius, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(2.8, 1.85);
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  return tex;
}

// Brushed stainless steel fine horizontal streak map (for bump/roughness)
export function createBrushedMetalTexture(seed = 13) {
  const w = 512;
  const h = 512;
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  const ctx = c.getContext("2d");
  const rng = mulberry32(seed);

  ctx.fillStyle = "#808080";
  ctx.fillRect(0, 0, w, h);

  for (let i = 0; i < 1400; i++) {
    const y = rng() * h;
    const len = 60 + rng() * 340;
    const x = rng() * w - len * 0.5;
    const v = Math.floor(96 + rng() * 68);
    ctx.fillStyle = `rgba(${v},${v},${v},${0.18 + rng() * 0.25})`;
    ctx.fillRect(x, y, len, 1 + rng() * 1.4);
    if (x + len > w) ctx.fillRect(x - w, y, len, 1.2);
  }

  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(2, 2);
  tex.needsUpdate = true;
  return tex;
}

// Brushed gunmetal steel albedo map (gives crisp horizontal streaks without slow per-pixel bumpMap dFdx/dFdy!)
export function createBrushedSteelAlbedoTexture(baseHex = "#394557", seed = 41) {
  const w = 512;
  const h = 512;
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  const ctx = c.getContext("2d");
  const rng = mulberry32(seed);

  ctx.fillStyle = baseHex;
  ctx.fillRect(0, 0, w, h);

  for (let i = 0; i < 1800; i++) {
    const y = rng() * h;
    const len = 120 + rng() * 380;
    const x = rng() * w;
    const bright = rng() > 0.45;
    const a = 0.025 + rng() * 0.065;
    ctx.fillStyle = bright ? `rgba(195,215,245,${a})` : `rgba(8,12,20,${a})`;
    const hh = 0.8 + rng() * 1.2;
    ctx.fillRect(x, y, len, hh);
    // Wrap seamlessly around horizontal edge
    if (x + len > w) ctx.fillRect(x - w, y, len, hh);
  }

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.MirroredRepeatWrapping;
  tex.wrapT = THREE.MirroredRepeatWrapping;
  tex.repeat.set(1, 1);
  tex.needsUpdate = true;
  return tex;
}

// Soft ceramic / food turntable notch ring texture so rotation reads clearly
export function createTurntableEdgeTexture() {
  const size = 512;
  const c = document.createElement("canvas");
  c.width = size;
  c.height = size;
  const ctx = c.getContext("2d");
  const cx = size / 2;

  ctx.clearRect(0, 0, size, size);
  // Outer glass edge subtle ticks & cyan sheen arcs
  ctx.strokeStyle = "rgba(155, 225, 255, 0.26)";
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.arc(cx, cx, cx * 0.92, 0, Math.PI * 2);
  ctx.stroke();

  // Concentric glass groove rings
  ctx.strokeStyle = "rgba(130, 200, 240, 0.14)";
  ctx.lineWidth = 2;
  for (const rFrac of [0.72, 0.80, 0.86]) {
    ctx.beginPath();
    ctx.arc(cx, cx, cx * rFrac, 0, Math.PI * 2);
    ctx.stroke();
  }

  // Subtle rotating radial ridges (makes turntable spin unmistakable without text/arrows!)
  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * Math.PI * 2;
    ctx.strokeStyle = i % 3 === 0 ? "rgba(180,235,255,0.34)" : "rgba(130,200,245,0.12)";
    ctx.lineWidth = i % 3 === 0 ? 4 : 2;
    ctx.beginPath();
    ctx.moveTo(cx + Math.cos(a) * cx * 0.74, cx + Math.sin(a) * cx * 0.74);
    ctx.lineTo(cx + Math.cos(a) * cx * 0.91, cx + Math.sin(a) * cx * 0.91);
    ctx.stroke();
  }

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

// Dark studio PMREM environment map matching the 4-point strip lighting in refs-spec.md
// Gives brushed metal cavity, aluminum fins, copper antenna, and stainless fork razor-sharp strip highlights!
export function createStudioEnvMap(renderer) {
  const pmrem = new THREE.PMREMGenerator(renderer);
  pmrem.compileEquirectangularShader();

  const envScene = new THREE.Scene();
  envScene.background = new THREE.Color(0x04060a);

  const addStrip = (w, h, color, pos, lookAt, intensity = 1.0) => {
    const geo = new THREE.PlaneGeometry(w, h);
    const col = new THREE.Color(color).multiplyScalar(intensity);
    const mat = new THREE.MeshBasicMaterial({ color: col, side: THREE.DoubleSide });
    const m = new THREE.Mesh(geo, mat);
    m.position.set(pos[0], pos[1], pos[2]);
    m.lookAt(lookAt[0], lookAt[1], lookAt[2]);
    envScene.add(m);
  };

  // Left cool blue strip rim (refs-spec Light_Rim_Left)
  addStrip(0.9, 3.6, 0x8ec5ff, [-4.2, 2.2, -1.2], [0, 0.2, 0], 4.2);
  // Right neutral crisp strip rim (refs-spec Light_Rim_Right)
  addStrip(0.9, 3.4, 0xe6f0ff, [4.3, 2.0, -0.8], [0, 0.2, 0], 4.5);
  // Top overhead softbox strip (refs-spec Light_Top_Strip)
  addStrip(3.2, 0.7, 0xdce8f5, [0.0, 4.5, 0.4], [0, 0, 0], 3.2);
  // Low subtle front cool fill strip (refs-spec Light_Fill_FrontLow)
  addStrip(2.8, 1.4, 0x4d6b99, [-0.8, 0.8, 4.8], [0, 0.2, 0], 1.2);
  // Secondary subtle vertical cool reflection behind left for glossy dark cavity depth
  addStrip(0.45, 2.8, 0x3b72b8, [-2.2, 1.5, -4.2], [0, 0.2, 0], 1.8);
  addStrip(0.35, 2.6, 0x70b4ff, [2.0, 1.4, -4.0], [0, 0.2, 0], 1.4);

  const rt = pmrem.fromScene(envScene, 0.035);
  pmrem.dispose();
  return rt.texture;
}
