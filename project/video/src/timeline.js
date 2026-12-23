// Pure deterministic timeline & subtitle engine (no clock/rAF state).
// Audio duration: 61.656s (narration-en-emma.mp3, unchanged).

export const DURATION = 61.656;

// --- Math helpers ---
export function clamp(x, a, b) {
  return x < a ? a : x > b ? b : x;
}

export function clamp01(x) {
  return clamp(x, 0, 1);
}

export function lerp(a, b, u) {
  return a + (b - a) * u;
}

export function smoothstep(edge0, edge1, x) {
  if (edge0 === edge1) return x < edge0 ? 0 : 1;
  const u = clamp01((x - edge0) / (edge1 - edge0));
  return u * u * (3 - 2 * u);
}

export function smootherstep(edge0, edge1, x) {
  if (edge0 === edge1) return x < edge0 ? 0 : 1;
  const u = clamp01((x - edge0) / (edge1 - edge0));
  return u * u * u * (u * (u * 6 - 15) + 10);
}

export function easeInOutCubic(u) {
  u = clamp01(u);
  return u < 0.5 ? 4 * u * u * u : 1 - Math.pow(-2 * u + 2, 3) / 2;
}

export function easeOutCubic(u) {
  u = clamp01(u);
  return 1 - Math.pow(1 - u, 3);
}

export function easeInOutQuad(u) {
  u = clamp01(u);
  return u < 0.5 ? 2 * u * u : 1 - Math.pow(-2 * u + 2, 2) / 2;
}

// Window pulse: smooth rise [a, b], hold [b, c], smooth fall [c, d]
export function envelope(t, a, b, c, d) {
  return smoothstep(a, b, t) * (1 - smoothstep(c, d, t));
}

// --- Blender (X right, Y back, Z up) -> Three.js (X right, Y up, Z front) ---
export function b2t(bx, by, bz) {
  return [bx, bz, -by];
}

// Convert vertical sensor focal length (refs-spec: sensor_height = 36mm) to Three.js vertical FOV deg
export function focalToFovDeg(fMm) {
  return (2 * Math.atan(18 / fMm) * 180) / Math.PI;
}

// --- Exact sentence-synced English subtitles (verified against audio pauses) ---
// Kept strictly within 2 lines, max ~31 chars/line, bottom safe zone (78%–90%).
export const SUBTITLES = [
  // Stage 1: Hook (0.0 – 2.95s)
  { start: 0.22, end: 2.86, text: "Your microwave doesn't\nheat food inside out." },

  // Stage 2: Cutaway Tour (2.95 – 14.48s)
  { start: 3.12, end: 5.36, text: "On the right is the\nmagnetron, the source." },
  { start: 5.65, end: 6.72, text: "That metal channel?" },
  { start: 7.00, end: 7.82, text: "Waveguide." },
  { start: 8.12, end: 9.02, text: "Metal box?" },
  { start: 9.33, end: 10.10, text: "Cavity." },
  { start: 10.36, end: 12.50, text: "The door's metal mesh\nblocks microwaves," },
  { start: 12.50, end: 14.36, text: "and the turntable\nspins food." },

  // Stage 3: Wave Path & Standing Waves (14.48 – 25.88s)
  { start: 14.66, end: 17.52, text: "The magnetron fires\n2.45 GHz microwaves", html: "The magnetron fires\n<span class=\"kw-ghz\">2.45 GHz</span> microwaves" },
  { start: 17.52, end: 20.26, text: "through the waveguide\ninto the cavity." },
  { start: 20.56, end: 23.94, text: "They bounce off metal walls,\noverlapping into standing waves." },
  { start: 24.26, end: 25.78, text: "Strong and weak zones." },

  // Stage 4: Heating Mechanism & Turntable (25.88 – 49.42s)
  { start: 26.10, end: 29.24, text: "The electric field flips\nbillions of times a second." },
  { start: 29.55, end: 32.66, text: "Polar water molecules,\npositive and negative ends," },
  { start: 32.76, end: 35.24, text: "twist back and forth,\nbumping together." },
  { start: 35.58, end: 37.02, text: "That motion is heat." },
  { start: 37.33, end: 40.12, text: "Microwaves only penetrate\na few centimeters." },
  { start: 40.46, end: 42.30, text: "The center heats\nby conduction." },
  { start: 42.58, end: 43.36, text: "Big food?" },
  { start: 43.64, end: 45.56, text: "Hot outside,\ncold inside." },
  { start: 45.88, end: 48.20, text: "The turntable carries food\nthrough strong zones," },
  { start: 48.20, end: 49.34, text: "evening it out." },

  // Stage 5: Warning & Recap (49.42 – 61.656s)
  { start: 49.64, end: 51.00, text: "Never put metal in." },
  { start: 51.28, end: 52.84, text: "It reflects microwaves." },
  { start: 53.18, end: 54.60, text: "Sharp points\nspark and arc." },
  { start: 54.64, end: 56.82, text: "Remember, it doesn't\nheat inside out." },
  { start: 57.15, end: 59.16, text: "It makes water\nmolecules dance." },
  { start: 59.50, end: 61.55, text: "The turntable\nevens the heat." },
];

export function getSubtitleState(t) {
  for (let i = 0; i < SUBTITLES.length; i++) {
    const cue = SUBTITLES[i];
    if (t >= cue.start && t <= cue.end) {
      const fadeIn = smoothstep(cue.start, cue.start + 0.08, t);
      const fadeOut = 1 - smoothstep(cue.end - 0.08, cue.end, t);
      const opacity = Math.min(fadeIn, fadeOut);
      return {
        text: cue.text,
        html: cue.html || null,
        opacity,
        yOffset: lerp(6, 0, fadeIn),
      };
    }
  }
  return { text: "", html: null, opacity: 0, yOffset: 0 };
}

// --- Camera Keyframes (in Three.js world space, converted from refs-spec Blender coords) ---
// Each keyframe: { t, pos: [x,y,z], target: [x,y,z], fov: deg }
// Recall: refs-spec camera baseline:
//   Ref 1 Hook:      pos(-0.48, -2.02, 0.60) -> target(-0.045, -0.005, 0.145), f=62mm
//   Ref 2 Tour:      pos(+0.68, -2.08, 0.66) -> target( 0.000, -0.010, 0.160), f=56mm
//   Ref 3 Waves:     pos(+0.34, -1.72, 0.42) -> target(+0.015, -0.005, 0.168), f=60mm
//   Ref 4 Heating:   pos(-0.24, -0.66, 0.25) -> target(-0.060, -0.015, 0.112), f=65mm
//   Ref 5 Warning:   pos(+0.18, -0.78, 0.28) -> target(-0.048, -0.010, 0.130), f=62mm
// Note: We pull slightly further back/adjust vertical framing so full microwave/door sit comfortably
// between vertical 24% and 72%, well clear of subtitles (78%–90%).
const CAM_KEYS = [
  // Stage 1: Hook — generous full-appliance framing, slow push-in toward cutaway food
  { t: 0.00,  pos: b2t(-0.46, -2.28, 0.62), target: b2t(-0.005, -0.005, 0.130), fov: focalToFovDeg(52) },
  { t: 2.85,  pos: b2t(-0.34, -1.86, 0.50), target: b2t(-0.025, -0.005, 0.125), fov: focalToFovDeg(54) },

  // Stage 2: Cutaway Tour — pulled back cleanly so full machine & open door never clip left/right
  { t: 3.95,  pos: b2t( 0.72, -2.28, 0.64), target: b2t( 0.020, -0.005, 0.155), fov: focalToFovDeg(46) }, // Magnetron focus (full machine visible)
  { t: 5.50,  pos: b2t( 0.64, -2.14, 0.60), target: b2t( 0.055,  0.005, 0.170), fov: focalToFovDeg(48) }, // Magnetron fins + antenna
  { t: 7.45,  pos: b2t( 0.56, -2.06, 0.56), target: b2t( 0.045,  0.005, 0.190), fov: focalToFovDeg(49) }, // Waveguide channel
  { t: 9.65,  pos: b2t( 0.56, -2.24, 0.62), target: b2t(-0.020, -0.005, 0.155), fov: focalToFovDeg(46) }, // Metal cavity box
  { t: 11.75, pos: b2t( 0.76, -2.62, 0.72), target: b2t(-0.075, -0.060, 0.152), fov: focalToFovDeg(44) }, // Door metal mesh (entire open door + cavity!)
  { t: 14.35, pos: b2t( 0.58, -2.38, 0.66), target: b2t(-0.055, -0.030, 0.138), fov: focalToFovDeg(45) }, // Turntable spins food

  // Stage 3: Wave Path & Standing Waves — full appliance centered cleanly (matches ref-3)
  { t: 15.60, pos: b2t( 0.40, -2.08, 0.50), target: b2t( 0.005, -0.005, 0.160), fov: focalToFovDeg(48) }, // Waveguide firing
  { t: 19.60, pos: b2t( 0.34, -1.98, 0.48), target: b2t( 0.000, -0.005, 0.158), fov: focalToFovDeg(49) }, // Flowing into cavity
  { t: 22.80, pos: b2t( 0.28, -2.00, 0.48), target: b2t(-0.005, -0.005, 0.155), fov: focalToFovDeg(48) }, // Bouncing off walls
  { t: 25.55, pos: b2t( 0.24, -1.94, 0.46), target: b2t(-0.008, -0.005, 0.152), fov: focalToFovDeg(48) }, // Standing wave strong/weak zones

  // Stage 4: Heating Mechanism & Turntable — cavity close-up, full bowl + both E-field curves + molecules framed
  { t: 26.85, pos: b2t(-0.20, -0.82, 0.29), target: b2t(-0.058, -0.005, 0.118), fov: focalToFovDeg(55) }, // Field flips
  { t: 30.80, pos: b2t(-0.18, -0.78, 0.27), target: b2t(-0.050, -0.005, 0.128), fov: focalToFovDeg(56) }, // Water molecules cluster
  { t: 34.90, pos: b2t(-0.17, -0.77, 0.265), target: b2t(-0.050, -0.005, 0.126), fov: focalToFovDeg(56) }, // Twist + bumping
  { t: 37.60, pos: b2t(-0.22, -0.81, 0.275), target: b2t(-0.056, -0.005, 0.116), fov: focalToFovDeg(55) }, // Shallow penetration + heat shell
  { t: 41.80, pos: b2t(-0.20, -0.79, 0.268), target: b2t(-0.058, -0.005, 0.114), fov: focalToFovDeg(56) }, // Conduction toward center
  { t: 45.20, pos: b2t(-0.18, -0.81, 0.275), target: b2t(-0.058, -0.005, 0.116), fov: focalToFovDeg(55) }, // Big food hot out / cold in
  { t: 49.00, pos: b2t(-0.22, -0.94, 0.34), target: b2t(-0.056, -0.005, 0.118), fov: focalToFovDeg(54) }, // Turntable through fixed zones

  // Stage 5: Warning & Recap — fork spark close-up (matches ref-5) -> pull back to hero full shot
  { t: 50.20, pos: b2t( 0.20, -0.90, 0.31), target: b2t(-0.044, -0.005, 0.130), fov: focalToFovDeg(55) }, // Fork reveal
  { t: 54.40, pos: b2t( 0.17, -0.84, 0.29), target: b2t(-0.036, -0.005, 0.136), fov: focalToFovDeg(56) }, // Peak spark & arc
  { t: 56.60, pos: b2t(-0.36, -2.14, 0.58), target: b2t(-0.005, -0.005, 0.135), fov: focalToFovDeg(50) }, // Pull back hero full machine
  { t: 59.10, pos: b2t(-0.26, -2.02, 0.54), target: b2t(-0.012, -0.005, 0.132), fov: focalToFovDeg(51) }, // Molecules dance recap
  { t: 61.656, pos: b2t(-0.16, -1.98, 0.53), target: b2t(-0.010, -0.005, 0.130), fov: focalToFovDeg(51) }, // Turntable evens heat hold
];

function evalCamera(t) {
  const ct = clamp(t, 0, DURATION);
  if (ct <= CAM_KEYS[0].t) {
    return { pos: [...CAM_KEYS[0].pos], target: [...CAM_KEYS[0].target], fov: CAM_KEYS[0].fov };
  }
  const last = CAM_KEYS[CAM_KEYS.length - 1];
  if (ct >= last.t) {
    return { pos: [...last.pos], target: [...last.target], fov: last.fov };
  }
  let i = 0;
  while (i < CAM_KEYS.length - 1 && ct > CAM_KEYS[i + 1].t) i++;
  const k0 = CAM_KEYS[Math.max(0, i - 1)];
  const k1 = CAM_KEYS[i];
  const k2 = CAM_KEYS[i + 1];
  const k3 = CAM_KEYS[Math.min(CAM_KEYS.length - 1, i + 2)];
  const span = k2.t - k1.t;
  const u = span > 1e-6 ? (ct - k1.t) / span : 0;

  // Use smoothstep on major shot transitions (fast smooth whip cuts vs drifting glides)
  const isMajorCut =
    (k1.t >= 2.8 && k2.t <= 4.1) ||
    (k1.t >= 25.4 && k2.t <= 27.0) ||
    (k1.t >= 48.9 && k2.t <= 50.4) ||
    (k1.t >= 54.3 && k2.t <= 56.8);

  if (isMajorCut) {
    const s = smootherstep(0, 1, u);
    return {
      pos: [lerp(k1.pos[0], k2.pos[0], s), lerp(k1.pos[1], k2.pos[1], s), lerp(k1.pos[2], k2.pos[2], s)],
      target: [lerp(k1.target[0], k2.target[0], s), lerp(k1.target[1], k2.target[1], s), lerp(k1.target[2], k2.target[2], s)],
      fov: lerp(k1.fov, k2.fov, s),
    };
  }

  // Centripetal-ish gentle Catmull-Rom spline with clamped overshoot (tension 0.45)
  const cr = (p0, p1, p2, p3, s) => {
    const s2 = s * s;
    const s3 = s2 * s;
    const tension = 0.35;
    const m1 = (p2 - p0) * tension;
    const m2 = (p3 - p1) * tension;
    return (2 * s3 - 3 * s2 + 1) * p1 + (s3 - 2 * s2 + s) * m1 + (-2 * s3 + 3 * s2) * p2 + (s3 - s2) * m2;
  };
  return {
    pos: [0, 1, 2].map((c) => cr(k0.pos[c], k1.pos[c], k2.pos[c], k3.pos[c], u)),
    target: [0, 1, 2].map((c) => cr(k0.target[c], k1.target[c], k2.target[c], k3.target[c], u)),
    fov: cr(k0.fov, k1.fov, k2.fov, k3.fov, u),
  };
}

// Compute complete deterministic scene state for time t (seconds)
export function evaluateState(rawT) {
  const t = clamp(rawT, 0, DURATION);

  // Subtle camera breath only during holds, never random
  const cam = evalCamera(t);

  // Phase weights (smoothly blended)
  const hookW = 1 - smoothstep(2.65, 3.35, t);
  const tourW = smoothstep(2.70, 3.35, t) * (1 - smoothstep(14.15, 14.85, t));
  const waveW = smoothstep(14.15, 14.85, t) * (1 - smoothstep(25.55, 26.35, t));
  const heatW = smoothstep(25.55, 26.35, t) * (1 - smoothstep(49.10, 49.90, t));
  const warnW = smoothstep(49.10, 49.90, t) * (1 - smoothstep(54.65, 55.65, t));
  const recapW = smoothstep(54.65, 56.10, t);

  // Close-up visibility: fade out front door / chassis front / waveguide front when camera enters cavity
  const closeupBlend = Math.max(
    smoothstep(25.70, 26.60, t) * (1 - smoothstep(49.10, 49.70, t)),
    smoothstep(49.55, 50.10, t) * (1 - smoothstep(54.55, 55.35, t))
  );

  // Door angle (radians around +Y at left hinge (-0.260, y, +0.200)):
  // Negative angle opens outward left & forward (-X, +Z in Three.js == -X, -Y in Blender)
  const doorOpenFactor = smoothstep(2.90, 4.10, t) * (1 - smoothstep(14.15, 15.10, t));
  const doorAngleRad = -doorOpenFactor * ((105 * Math.PI) / 180);

  // Door ghost transparency:
  //   Hook: super ghosted (0.14) so glowing cutaway food pops straight through
  //   Tour: solid mesh visible on open door (1.0)
  //   Wave: semi-transparent ghost mesh (0.58) clearly blocking cavity & waves
  //   Close-up: hidden (0) because camera is inside/in front of door plane
  //   Recap: super ghosted (0.20) so full heated cutaway reads cleanly
  let doorOpacity = 0.14;
  doorOpacity = lerp(doorOpacity, 1.0, tourW);
  doorOpacity = lerp(doorOpacity, 0.42, waveW);
  doorOpacity = lerp(doorOpacity, 0.16, recapW);
  doorOpacity *= 1 - smoothstep(0.1, 0.85, closeupBlend);

  // Control panel cutaway visibility (hide during Tour/Waves/Close-up so right electronics bay is unobstructed!)
  const ctrlOpacity = clamp01(hookW * 0.72 + recapW * 0.65);

  // Door frame opacity (keeps crisp frame outline in Hook, Tour, Waves, Recap)
  const doorFrameOpacity = clamp01(1 - closeupBlend * 1.15);

  // Outer shell cutaway visibility:
  // Keep left/back/bottom shell always; top & front panels fade down in Tour/Wave/Close-up
  const shellFrontOpacity = clamp01(
    lerp(0.24, 0.0, Math.max(tourW, waveW, closeupBlend)) * (1 - recapW) + recapW * 0.22
  );
  const shellRightOpacity = clamp01(
    lerp(0.45, 0.06, Math.max(tourW, waveW)) * (1 - closeupBlend)
  );
  const shellTopOpacity = clamp01(
    lerp(0.55, 0.08, Math.max(tourW, waveW)) * (1 - closeupBlend)
  );
  const waveguideCapOpacity = clamp01(
    hookW * 0.25 + recapW * 0.20
  );

  // Turntable rotation (continuous steady clockwise spin, purely deterministic function of t)
  // Slow in Hook so cutaway reads rock-steady, smooth purposeful spin from Stage 2 onward
  const turntableAngle =
    Math.min(t, 2.8) * 0.05 +
    Math.max(0, t - 2.8) * 0.62;
  const turntableArcOpacity = clamp01(
    hookW * 0.45 +
    smoothstep(12.2, 13.0, t) * (1 - smoothstep(14.3, 14.9, t)) * 0.95 +
    waveW * 0.35 +
    heatW * 0.85 +
    warnW * 0.72 +
    recapW * 0.90
  );

  // Tour part highlight pulses (strictly subtle 3D rim/emission pulses, zero 2D stickers)
  const hlMagnetron = envelope(t, 3.15, 3.60, 5.15, 5.75);
  const hlWaveguide = envelope(t, 5.75, 6.25, 7.55, 8.05);
  const hlCavity = envelope(t, 8.20, 8.65, 9.85, 10.35);
  const hlDoorMesh = envelope(t, 10.45, 10.85, 12.15, 12.60);
  const hlTurntable = envelope(t, 12.50, 12.90, 14.15, 14.65);

  // Magnetron antenna & cooling fins standby/active glow (strictly blue/cyan, never orange)
  const magnetronGlow = clamp01(
    0.18 * hookW +
    (0.45 + 0.55 * hlMagnetron) * tourW +
    0.95 * waveW +
    0.45 * heatW +
    0.55 * warnW +
    0.35 * recapW
  );

  // Fan spin (radians)
  const fanAngle = t * 8.5;

  // Waveguide sine wave emission & propagation (cleanly off during cavity close-ups so no giant blob overlaps arcs/molecules!)
  const wgWaveOpacity = clamp01(
    0.45 * hlWaveguide +
    smoothstep(14.55, 15.25, t) * (1 - smoothstep(25.60, 26.20, t)) * 1.0
  );
  const wgWaveProgress = waveW > 0.01 ? smoothstep(14.70, 18.60, t) : 1.0;

  // Cavity bounce rays (only strictly inside cavity, reflecting off door mesh inner face!)
  const bounceOpacity = clamp01(
    smoothstep(19.60, 20.50, t) * (1 - smoothstep(25.55, 26.25, t))
  );
  const bounceProgress = smoothstep(19.60, 22.80, t);

  // Standing wave field (FIXED in cavity coordinates — NEVER moves with turntable!)
  const standingWaveOpacity = clamp01(
    smoothstep(22.20, 24.40, t) * (1 - smoothstep(25.70, 26.30, t)) * 1.0 +
    heatW * 0.56 +
    warnW * 0.44 +
    recapW * 0.30
  );
  // Subtle shimmering intensity pulse (stationary spatial nodes/antinodes!)
  const standingWavePulse = 0.88 + 0.12 * Math.sin(t * 7.2);

  // Food thermal state (COLD in Stages 2 & 3, HOT outer shell + COLD blue core in Stages 1, 4, 5!)
  const heatIntensity = clamp01(
    hookW * 1.0 +
    // Stage 4: start rich blue-core warming early so shell reads fiery orange by molecule beat
    smoothstep(26.00, 27.40, t) * 0.68 +
    smoothstep(32.80, 35.80, t) * 0.32
  ) * (1 - smoothstep(2.65, 3.30, t) * (1 - smoothstep(25.80, 26.40, t)));

  // Conduction inward creep: gentle warm bleed into mid-ring while deepest core remains cool blue
  const conductionLevel = clamp01(
    0.16 * hookW +
    smoothstep(39.80, 42.60, t) * 0.30 +
    smoothstep(46.00, 49.40, t) * 0.24 +
    smoothstep(54.80, 61.20, t) * 0.30
  );

  // Evening out around outer shell as turntable carries food through strong zones
  const eveningLevel = clamp01(
    smoothstep(45.80, 49.30, t) * 0.55 +
    smoothstep(55.00, 61.20, t) * 0.45
  );

  // Shallow penetration subtle cyan outer skin pulse during Stage 4 ("few centimeters")
  const penetrationGlow = envelope(t, 37.25, 38.00, 39.80, 40.50);

  // Food cutaway vs closed/intact visual: cutaway stays clearly readable in Hook, Heating, Warning, Recap
  // In Stage 2 & 3 it's dark unheated food in matte charcoal bowl (matching ref-2 & ref-3 silhouette)
  const foodColdShade = clamp01(tourW + waveW);

  // Alternating electric field curves (Stage 4, flanking bowl)
  const eFieldOpacity = clamp01(
    smoothstep(26.05, 26.80, t) * (1 - smoothstep(48.90, 49.60, t))
  );
  // Smooth oscillating phase (readable flip cadence at 30fps without harsh strobe)
  const eFieldPhase = Math.sin((t - 26.0) * 6.4);

  // Water molecule cluster inside soft Fresnel optical sphere (Stage 4)
  const molClusterOpacity = clamp01(
    smoothstep(29.35, 30.25, t) * (1 - smoothstep(45.30, 46.20, t))
  );
  // Molecular twist amplitude follows electric field flip
  const molTwist = eFieldPhase * (0.28 + 0.72 * smoothstep(32.0, 33.4, t));
  // Friction collision heat orange halo blossoms from "bumping together" / "That motion is heat"
  const molHeatGlow = clamp01(
    smoothstep(33.40, 35.80, t) * (1 - smoothstep(45.20, 46.20, t))
  );

  // Stage 5: Metal fork, reflected cyan waves, sharp-tip blue-white plasma arcs
  const forkOpacity = clamp01(
    smoothstep(49.55, 50.15, t) * (1 - smoothstep(54.85, 55.45, t))
  );
  const forkWaveOpacity = clamp01(
    smoothstep(51.10, 51.65, t) * (1 - smoothstep(54.70, 55.25, t))
  );
  const forkArcOpacity = clamp01(
    smoothstep(52.95, 53.35, t) * (1 - smoothstep(54.75, 55.20, t))
  );
  // Deterministic spark flicker envelope
  const sparkBurst =
    forkArcOpacity * (0.72 + 0.28 * Math.abs(Math.sin(t * 27.3 + 0.7) * Math.cos(t * 19.1)));

  // Recap dancing molecules (floating gently above food in Stage 5 pull-out)
  const recapMolOpacity = clamp01(
    smoothstep(54.20, 55.20, t) * 0.85 * (1 - smoothstep(61.10, 61.656, t) * 0.15)
  );
  // Also small subtle drifting cluster on left food edge during ref-5 close-up
  const warnEdgeMolOpacity = clamp01(
    smoothstep(49.80, 50.40, t) * (1 - smoothstep(55.40, 56.00, t))
  );

  // Studio floor puddle semantic tint (orange under hot food, cyan under wave/tour!)
  const floorOrange = clamp01(hookW * 1.0 + recapW * 0.92 + warnW * 0.25);
  const floorBlue = clamp01(tourW * 0.95 + waveW * 1.0 + recapW * 0.35 + warnW * 0.45);

  // Subtitle
  const subtitle = getSubtitleState(t);

  return {
    t,
    cam,
    hookW,
    tourW,
    waveW,
    heatW,
    warnW,
    recapW,
    closeupBlend,
    doorAngleRad,
    doorOpacity,
    ctrlOpacity,
    doorFrameOpacity,
    shellFrontOpacity,
    shellRightOpacity,
    shellTopOpacity,
    waveguideCapOpacity,
    turntableAngle,
    turntableArcOpacity,
    hlMagnetron,
    hlWaveguide,
    hlCavity,
    hlDoorMesh,
    hlTurntable,
    magnetronGlow,
    fanAngle,
    wgWaveOpacity,
    wgWaveProgress,
    bounceOpacity,
    bounceProgress,
    standingWaveOpacity,
    standingWavePulse,
    heatIntensity,
    conductionLevel,
    eveningLevel,
    penetrationGlow,
    foodColdShade,
    eFieldOpacity,
    eFieldPhase,
    molClusterOpacity,
    molTwist,
    molHeatGlow,
    forkOpacity,
    forkWaveOpacity,
    forkArcOpacity,
    sparkBurst,
    recapMolOpacity,
    warnEdgeMolOpacity,
    floorOrange,
    floorBlue,
    subtitle,
  };
}
