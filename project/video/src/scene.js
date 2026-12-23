// Complete procedural 3D microwave cutaway scene in Three.js.
// Coordinates faithfully follow refs-spec.md mapped via b2t(bx,by,bz) = (bx, bz, -by)
// so +X is right (electronics/magnetron), +Y is up, +Z is front (door/viewer).
import * as THREE from "three";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";
import {
  createGlowSpriteTexture,
  createSparkFlareTexture,
  createDoorMeshAlphaTexture,
  createBrushedSteelAlbedoTexture,
  createTurntableEdgeTexture,
  createStudioEnvMap,
} from "./textures.js";
import {
  createFoodThermalMaterial,
  createFresnelGlassMaterial,
  createStandingWaveSliceMaterial,
  createWaveTubeMaterial,
  createStudioFloorMaterial,
  createMicroBubbleMaterial,
  createCavityWallMaterial,
} from "./shaders.js";

const FOOD_CX = -0.065;
const FOOD_CZ = 0.005;
const FOOD_Y_BOT = 0.075;
const FOOD_Y_SIDE_TOP = 0.126;
const FOOD_Y_APEX = 0.138;
const FOOD_RADIUS = 0.081;
const BOWL_Y_BOT = 0.069;
const BOWL_R_OUT = 0.087;
const BOWL_R_IN = 0.081;

// Deterministic PRNG for geometry & spark vertex jitter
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

// Helper: food outer radius & top height profile matching build_refs.py
function foodWallRadius(y) {
  if (y < FOOD_Y_BOT + 0.020) {
    const t = Math.max(0, (y - FOOD_Y_BOT) / 0.020);
    return FOOD_RADIUS * (0.76 + 0.24 * Math.sqrt(t));
  }
  return FOOD_RADIUS;
}

function foodDomeTopY(r) {
  const u = Math.min(1, Math.max(0, r / FOOD_RADIUS));
  return FOOD_Y_SIDE_TOP + (FOOD_Y_APEX - FOOD_Y_SIDE_TOP) * (1 - Math.pow(u, 2.15));
}

// Build back-half food outer dome/wall geometry (local z <= 0, facing +Z front cutaway)
function buildFoodBackGeometry(nAng = 48, nY = 18, nR = 12) {
  const positions = [];
  const uvs = [];
  const indices = [];

  // Ring bands: bottom disk outer -> tapered side -> vertical side -> dome top -> apex
  const rings = [];
  // Side rings (y from FOOD_Y_BOT to FOOD_Y_SIDE_TOP)
  for (let iy = 0; iy < nY; iy++) {
    const y = FOOD_Y_BOT + (FOOD_Y_SIDE_TOP - FOOD_Y_BOT) * (iy / (nY - 1));
    rings.push({ r: foodWallRadius(y), y });
  }
  // Dome rings (r from FOOD_RADIUS down to near 0)
  for (let ir = 1; ir <= nR; ir++) {
    const r = FOOD_RADIUS * (1 - ir / nR);
    rings.push({ r: Math.max(0.0005, r), y: foodDomeTopY(r) });
  }

  // theta from PI to 2*PI => sin(theta) <= 0 => local z <= 0 (back half!)
  const stride = nAng + 1;
  for (let ri = 0; ri < rings.length; ri++) {
    const { r, y } = rings[ri];
    for (let ia = 0; ia <= nAng; ia++) {
      const th = Math.PI + (Math.PI * ia) / nAng;
      const x = r * Math.cos(th);
      const z = r * Math.sin(th);
      positions.push(x, y, z);
      uvs.push(ia / nAng, ri / (rings.length - 1));
    }
  }

  for (let ri = 0; ri < rings.length - 1; ri++) {
    for (let ia = 0; ia < nAng; ia++) {
      const a = ri * stride + ia;
      const b = a + 1;
      const c = a + stride;
      const d = c + 1;
      // Outward normals on back hemisphere (z < 0)
      indices.push(a, c, b);
      indices.push(b, c, d);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

// Build flat front cross-section cap geometry (local z = 0, normal +Z)
function buildFoodCutFaceGeometry(nx = 40, ny = 24) {
  const positions = [];
  const uvs = [];
  const indices = [];

  // Grid parameterized by u in [-1, 1] (x fraction) and v in [0, 1] (bottom to dome top)
  const stride = nx + 1;
  for (let iy = 0; iy <= ny; iy++) {
    const v = iy / ny;
    for (let ix = 0; ix <= nx; ix++) {
      const u = (ix / nx) * 2 - 1;
      const absX = Math.abs(u) * FOOD_RADIUS;
      const topY = foodDomeTopY(absX);
      const y = FOOD_Y_BOT + (topY - FOOD_Y_BOT) * v;
      const x = u * foodWallRadius(y);
      positions.push(x, y, 0);
      uvs.push(ix / nx, v);
    }
  }

  for (let iy = 0; iy < ny; iy++) {
    for (let ix = 0; ix < nx; ix++) {
      const a = iy * stride + ix;
      const b = a + 1;
      const c = a + stride;
      const d = c + 1;
      indices.push(a, b, c);
      indices.push(b, d, c);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

// Build thick-walled ceramic bowl cutaway (back half z <= 0, facing +Z)
function buildBowlCutawayGeometry(nAng = 48) {
  // Profile in (r, y) clockwise from bottom center outer -> outer wall -> rim -> inner wall -> bottom center inner
  const profile = [];
  // Outer bottom flat
  profile.push([0.001, BOWL_Y_BOT]);
  profile.push([BOWL_R_OUT * 0.72, BOWL_Y_BOT]);
  // Outer curved lower flare
  for (let i = 1; i <= 8; i++) {
    const t = i / 8;
    const y = BOWL_Y_BOT + t * 0.022;
    const r = BOWL_R_OUT * (0.72 + 0.28 * Math.sqrt(t));
    profile.push([r, y]);
  }
  // Outer vertical rim
  profile.push([BOWL_R_OUT, 0.119]);
  // Rounded top lip
  profile.push([BOWL_R_OUT - 0.0015, 0.121]);
  profile.push([BOWL_R_IN + 0.0015, 0.121]);
  // Inner vertical wall
  profile.push([BOWL_R_IN, 0.119]);
  for (let i = 7; i >= 0; i--) {
    const t = i / 8;
    const y = FOOD_Y_BOT + t * 0.020;
    const r = BOWL_R_IN * (0.76 + 0.24 * Math.sqrt(t));
    profile.push([r, y]);
  }
  profile.push([0.001, FOOD_Y_BOT]);

  const positions = [];
  const indices = [];
  const np = profile.length;
  const stride = nAng + 1;
  for (let ip = 0; ip < np; ip++) {
    const [r, y] = profile[ip];
    for (let ia = 0; ia <= nAng; ia++) {
      const th = Math.PI + (Math.PI * ia) / nAng;
      positions.push(r * Math.cos(th), y, r * Math.sin(th));
    }
  }
  for (let ip = 0; ip < np - 1; ip++) {
    for (let ia = 0; ia < nAng; ia++) {
      const a = ip * stride + ia;
      const b = a + 1;
      const c = a + stride;
      const d = c + 1;
      indices.push(a, b, c);
      indices.push(b, d, c);
    }
  }

  // Front cut wall caps at th = PI (-X side) and th = 2*PI (+X side) facing +Z
  const addSideCap = (sign) => {
    const base = positions.length / 3;
    const outerPts = profile.slice(0, 11);
    const innerPts = [...profile.slice(11)].reverse();
    const nSeg = Math.min(outerPts.length, innerPts.length);
    for (let i = 0; i < nSeg; i++) {
      const o = outerPts[Math.min(i, outerPts.length - 1)];
      const inn = innerPts[Math.min(i, innerPts.length - 1)];
      positions.push(sign * o[0], o[1], 0);
      positions.push(sign * inn[0], inn[1], 0);
    }
    for (let i = 0; i < nSeg - 1; i++) {
      const a = base + i * 2;
      const b = a + 1;
      const c = a + 2;
      const d = a + 3;
      if (sign > 0) {
        indices.push(a, b, c);
        indices.push(b, d, c);
      } else {
        indices.push(a, c, b);
        indices.push(b, c, d);
      }
    }
  };
  addSideCap(1);
  addSideCap(-1);

  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

// Create single water molecule H2O group (exact 104.5° bond angle, ice-white O + ice-blue H, NO pure red!)
function createWaterMolecule(oMat, hMat, bondMat, scale = 1.0) {
  const g = new THREE.Group();
  const oGeo = new THREE.SphereGeometry(0.0046 * scale, 16, 12);
  const hGeo = new THREE.SphereGeometry(0.0029 * scale, 14, 10);
  const bLen = 0.0068 * scale;
  const bGeo = new THREE.CylinderGeometry(0.0011 * scale, 0.0011 * scale, bLen, 8);

  const oMesh = new THREE.Mesh(oGeo, oMat);
  g.add(oMesh);

  const halfAngle = ((104.5 / 2) * Math.PI) / 180;
  for (const s of [-1, 1]) {
    const dir = new THREE.Vector3(Math.sin(halfAngle) * s, Math.cos(halfAngle), 0).normalize();
    const hMesh = new THREE.Mesh(hGeo, hMat);
    hMesh.position.copy(dir).multiplyScalar(bLen);
    g.add(hMesh);

    const bond = new THREE.Mesh(bGeo, bondMat);
    bond.position.copy(dir).multiplyScalar(bLen * 0.5);
    bond.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir);
    g.add(bond);
  }
  return g;
}

// Build reusable rectangular plate with crisp edge outline
function addGlassPanel(parent, w, h, d, pos, mat, edgeMat) {
  const geo = new THREE.BoxGeometry(w, h, d);
  const mesh = new THREE.Mesh(geo, mat);
  mesh.position.set(pos[0], pos[1], pos[2]);
  parent.add(mesh);
  if (edgeMat) {
    const eg = new THREE.EdgesGeometry(geo);
    const lines = new THREE.LineSegments(eg, edgeMat);
    lines.position.copy(mesh.position);
    parent.add(lines);
    return { mesh, lines };
  }
  return { mesh, lines: null };
}

// Create sleek 3D tube-based plasma bolt segment (replaces 1px WebGL line!)
function createPlasmaBolt(segments, radius, color, opacityMult = 1.0) {
  const geo = new THREE.CylinderGeometry(radius, radius, 1.0, 5, 1, true);
  // Orient unit cylinder along +Z so lookAt aims each segment cleanly
  geo.rotateX(Math.PI / 2);
  const mat = new THREE.MeshBasicMaterial({
    color,
    transparent: true,
    opacity: 0,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  const mesh = new THREE.InstancedMesh(geo, mat, segments);
  mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  return { mesh, mat, segments, opacityMult };
}

const _tmpVecA = new THREE.Vector3();
const _tmpVecB = new THREE.Vector3();
const _tmpMid = new THREE.Vector3();
const _tmpDir = new THREE.Vector3();
const _tmpUp = new THREE.Vector3();
const _tmpU = new THREE.Vector3();
const _tmpV = new THREE.Vector3();
const _tmpQuat = new THREE.Quaternion();
const _tmpScale = new THREE.Vector3();
const _tmpMat = new THREE.Matrix4();
const _zAxis = new THREE.Vector3(0, 0, 1);

function updatePlasmaBolt(bolt, pA, pB, amp, t, seed) {
  const { mesh, segments } = bolt;
  const frameSeed = Math.floor(t * 18) * 131 + seed * 997;
  const rng = mulberry32(frameSeed >>> 0);

  _tmpDir.subVectors(pB, pA);
  const len = Math.max(_tmpDir.length(), 1e-4);
  _tmpDir.multiplyScalar(1 / len);
  _tmpUp.set(Math.abs(_tmpDir.y) < 0.85 ? 0 : 1, Math.abs(_tmpDir.y) < 0.85 ? 1 : 0, 0);
  _tmpU.crossVectors(_tmpDir, _tmpUp).normalize();
  _tmpV.crossVectors(_tmpDir, _tmpU).normalize();

  const pts = [];
  for (let i = 0; i <= segments; i++) {
    const f = i / segments;
    const env = Math.sin(f * Math.PI); // strictly pinned at fork tine tips!
    const j1 = (rng() - 0.5) * 2 * amp * env * (len * 0.42 + 0.010);
    const j2 = (rng() - 0.5) * 2 * amp * env * (len * 0.42 + 0.010);
    pts.push(
      new THREE.Vector3(
        THREE.MathUtils.lerp(pA.x, pB.x, f) + _tmpU.x * j1 + _tmpV.x * j2,
        THREE.MathUtils.lerp(pA.y, pB.y, f) + _tmpU.y * j1 + _tmpV.y * j2,
        THREE.MathUtils.lerp(pA.z, pB.z, f) + _tmpU.z * j1 + _tmpV.z * j2
      )
    );
  }
  for (let i = 0; i < segments; i++) {
    _tmpVecA.copy(pts[i]);
    _tmpVecB.copy(pts[i + 1]);
    _tmpMid.addVectors(_tmpVecA, _tmpVecB).multiplyScalar(0.5);
    _tmpDir.subVectors(_tmpVecB, _tmpVecA);
    const slen = Math.max(_tmpDir.length(), 1e-5);
    _tmpDir.multiplyScalar(1 / slen);
    _tmpQuat.setFromUnitVectors(_zAxis, _tmpDir);
    _tmpScale.set(1, 1, slen * 1.12);
    _tmpMat.compose(_tmpMid, _tmpQuat, _tmpScale);
    mesh.setMatrixAt(i, _tmpMat);
  }
  mesh.instanceMatrix.needsUpdate = true;
}

// Build smooth sculptural stainless dinner fork (curved handle, contoured neck/shoulder, 4 sharp tapered tines)
function buildRealisticForkGroup(matForkSteel) {
  const forkHandlePt = new THREE.Vector3(-0.128, 0.088, 0.014);
  const forkTipCenter = new THREE.Vector3(0.010, 0.172, 0.018);
  const forkDir = new THREE.Vector3().subVectors(forkTipCenter, forkHandlePt).normalize();
  const forkLen = forkHandlePt.distanceTo(forkTipCenter); // ~0.162m

  const basis = new THREE.Group();
  basis.position.copy(forkHandlePt);
  basis.quaternion.setFromUnitVectors(new THREE.Vector3(1, 0, 0), forkDir);

  // Smooth extruded flat fork body profile (handle -> slim neck -> rounded shoulder)
  const s = new THREE.Shape();
  const L = forkLen;
  s.moveTo(0.0, -0.0052);
  s.quadraticCurveTo(L * 0.22, -0.0044, L * 0.44, -0.0028);
  s.quadraticCurveTo(L * 0.56, -0.0026, L * 0.62, -0.0125);
  s.quadraticCurveTo(L * 0.66, -0.0145, L * 0.68, -0.0138);
  s.lineTo(L * 0.68, 0.0138);
  s.quadraticCurveTo(L * 0.66, 0.0145, L * 0.62, 0.0125);
  s.quadraticCurveTo(L * 0.56, 0.0026, L * 0.44, 0.0028);
  s.quadraticCurveTo(L * 0.22, 0.0044, 0.0, 0.0052);
  s.quadraticCurveTo(-0.006, 0.0, 0.0, -0.0052);

  const bodyGeo = new THREE.ExtrudeGeometry(s, {
    depth: 0.0022,
    bevelEnabled: true,
    bevelThickness: 0.0006,
    bevelSize: 0.0006,
    bevelSegments: 2,
    curveSegments: 12,
  });
  bodyGeo.translate(0, 0, -0.0011);
  const bodyMesh = new THREE.Mesh(bodyGeo, matForkSteel);
  basis.add(bodyMesh);

  // 4 slender sharp tapered stainless tines!
  const tineYs = [-0.0112, -0.0037, 0.0037, 0.0112];
  const tineLen = L * 0.34;
  const tineTipLocalPts = [];
  for (let i = 0; i < 4; i++) {
    const tineGeo = new THREE.ConeGeometry(0.00175, tineLen, 8);
    tineGeo.rotateZ(-Math.PI / 2);
    const tine = new THREE.Mesh(tineGeo, matForkSteel);
    tine.position.set(L * 0.68 + tineLen * 0.48, tineYs[i], 0);
    tine.scale.set(1, 0.92, 0.58);
    basis.add(tine);
    tineTipLocalPts.push(new THREE.Vector3(L * 0.68 + tineLen * 0.98, tineYs[i], 0));
  }
  return { basis, tineTipLocalPts };
}

export function createMicrowaveScene(renderer) {
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x04060a);
  scene.fog = new THREE.FogExp2(0x04060a, 0.16);

  // Studio PMREM softbox reflections for realistic brushed steel & copper highlights
  scene.environment = createStudioEnvMap(renderer);
  scene.environmentIntensity = 0.62;

  // Procedural textures
  const glowTex = createGlowSpriteTexture(0.06, 0.32);
  const softHaloTex = createGlowSpriteTexture(0.14, 0.45);
  const sparkTex = createSparkFlareTexture();
  const doorMeshAlpha = createDoorMeshAlphaTexture();
  const brushedAlbedo = createBrushedSteelAlbedoTexture("#3a4658", 29);
  const brushedAlbedoDk = createBrushedSteelAlbedoTexture("#242d3b", 53);
  const brushedAlbedoWg = createBrushedSteelAlbedoTexture("#566578", 71);
  const turntableTex = createTurntableEdgeTexture();

  // --- Shared Lighting (trimmed to fast minimal set while preserving crisp dark studio look!) ---
  const amb = new THREE.AmbientLight(0x182742, 0.36);
  scene.add(amb);

  const rimLeft = new THREE.DirectionalLight(0x8ec5ff, 1.65);
  rimLeft.position.set(-0.95, 0.62, -0.35);
  scene.add(rimLeft);

  const rimRight = new THREE.DirectionalLight(0xe6f0ff, 1.85);
  rimRight.position.set(0.98, 0.58, -0.25);
  scene.add(rimRight);

  const topStrip = new THREE.DirectionalLight(0xdce8f5, 1.25);
  topStrip.position.set(0.0, 1.15, 0.05);
  scene.add(topStrip);

  // Dynamic accent lights (3 PointLights max for fast SwiftShader per-pixel light loop!)
  const cavityBlueLight = new THREE.PointLight(0x1e88ff, 0.0, 1.5, 2);
  cavityBlueLight.position.set(-0.04, 0.21, 0.30);
  scene.add(cavityBlueLight);

  const foodWarmLight = new THREE.PointLight(0xff5212, 0.0, 0.95, 2);
  foodWarmLight.position.set(FOOD_CX, 0.175, FOOD_CZ + 0.26);
  scene.add(foodWarmLight);

  const magBlueLight = new THREE.PointLight(0x30aaff, 0.0, 0.72, 2);
  magBlueLight.position.set(0.172, 0.190, 0.06);
  scene.add(magBlueLight);

  // Fast seamless analytical brushed-steel cavity shader (6x faster on SwiftShader, zero tile seams!)
  const matSteel = createCavityWallMaterial(brushedAlbedo);
  const matSteelDark = createCavityWallMaterial(brushedAlbedoDk);
  matSteelDark.uniforms.uWallTint.value.setRGB(0.66, 0.72, 0.84);
  const matWgSteel = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: brushedAlbedoWg,
    metalness: 0.90,
    roughness: 0.28,
    side: THREE.DoubleSide,
    envMapIntensity: 0.85,
  });
  const matAlu = new THREE.MeshStandardMaterial({
    color: 0x4b5563,
    metalness: 0.90,
    roughness: 0.30,
  });
  const matCopper = new THREE.MeshStandardMaterial({
    color: 0xc87c4b,
    metalness: 1.0,
    roughness: 0.20,
    emissive: new THREE.Color(0x1f8fff),
    emissiveIntensity: 0.0,
  });
  const matCeramicIso = new THREE.MeshStandardMaterial({
    color: 0xcbd4de,
    metalness: 0.0,
    roughness: 0.28,
  });
  const matDarkElec = new THREE.MeshStandardMaterial({
    color: 0x12161f,
    metalness: 0.45,
    roughness: 0.48,
  });
  const matBowlCeramic = new THREE.MeshStandardMaterial({
    color: 0x0c1017,
    metalness: 0.05,
    roughness: 0.52,
    envMapIntensity: 0.35,
    side: THREE.DoubleSide,
  });
  const matForkSteel = new THREE.MeshStandardMaterial({
    color: 0xc2ccd9,
    metalness: 0.94,
    roughness: 0.20,
    emissive: new THREE.Color(0x4ea6ff),
    emissiveIntensity: 0.0,
    transparent: true,
    opacity: 0.0,
    envMapIntensity: 0.74,
  });
  const matDoorFrame = new THREE.MeshStandardMaterial({
    color: 0x151922,
    metalness: 0.65,
    roughness: 0.32,
    transparent: true,
    opacity: 1.0,
  });
  const matDoorMesh = new THREE.MeshStandardMaterial({
    color: 0x2c3442,
    metalness: 0.85,
    roughness: 0.38,
    alphaMap: doorMeshAlpha,
    transparent: true,
    opacity: 1.0,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  const matDoorGlass = createFresnelGlassMaterial({
    tint: 0x8bb6e6,
    rimColor: 0xaad4ff,
    opacity: 0.28,
    rimPower: 2.3,
    doubleSide: true,
  });
  const matShellBack = createFresnelGlassMaterial({
    tint: 0x3b6ca8,
    rimColor: 0x7cb8ff,
    opacity: 0.38,
    rimPower: 2.2,
    doubleSide: true,
  });
  const matShellFront = createFresnelGlassMaterial({
    tint: 0x3d73b8,
    rimColor: 0x89c4ff,
    opacity: 0.24,
    rimPower: 2.4,
    doubleSide: true,
  });
  const matShellRight = createFresnelGlassMaterial({
    tint: 0x3d73b8,
    rimColor: 0x89c4ff,
    opacity: 0.42,
    rimPower: 2.2,
    doubleSide: true,
  });
  const matShellTop = createFresnelGlassMaterial({
    tint: 0x3d73b8,
    rimColor: 0x89c4ff,
    opacity: 0.48,
    rimPower: 2.3,
    doubleSide: true,
  });
  const matShellEdge = new THREE.LineBasicMaterial({
    color: 0x6eaef5,
    transparent: true,
    opacity: 0.42,
  });
  const matShellEdgeFront = new THREE.LineBasicMaterial({
    color: 0x6eaef5,
    transparent: true,
    opacity: 0.28,
  });
  const matCavityEdgeHl = new THREE.LineBasicMaterial({
    color: 0x45c8ff,
    transparent: true,
    opacity: 0.0,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  const matWgEdgeHl = new THREE.LineBasicMaterial({
    color: 0x5fd4ff,
    transparent: true,
    opacity: 0.0,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });

  // --- Studio Floor (deep #04060a with dynamic orange/blue glossy puddle reflections) ---
  const floorMat = createStudioFloorMaterial();
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(12, 12), floorMat);
  floor.rotation.x = -Math.PI / 2;
  floor.position.y = 0;
  scene.add(floor);

  // --- Chassis Feet (x4) ---
  const footGeo = new THREE.CylinderGeometry(0.018, 0.020, 0.015, 20);
  for (const fx of [-0.215, 0.215]) {
    for (const fz of [-0.155, 0.155]) {
      const foot = new THREE.Mesh(footGeo, matDarkElec);
      foot.position.set(fx, 0.0075, fz);
      scene.add(foot);
    }
  }

  // --- Solid dark chassis bottom tray ---
  const basePlate = new THREE.Mesh(new RoundedBoxGeometry(0.520, 0.009, 0.400, 2, 0.004), matDarkElec);
  basePlate.position.set(0, 0.0195, 0);
  scene.add(basePlate);

  // --- Outer Transparent Chassis Shell (split for cutaway control) ---
  const shellGroup = new THREE.Group();
  scene.add(shellGroup);

  // Left side panel (x = -0.258)
  addGlassPanel(shellGroup, 0.004, 0.304, 0.396, [-0.258, 0.171, 0], matShellBack, matShellEdge);
  // Back panel (z = -0.198)
  addGlassPanel(shellGroup, 0.516, 0.304, 0.004, [0, 0.171, -0.198], matShellBack, matShellEdge);
  // Top panel (y = 0.323) — fades slightly in Tour/Wave
  const shellTop = addGlassPanel(shellGroup, 0.518, 0.004, 0.398, [0, 0.323, 0], matShellTop, matShellEdge);
  // Right panel (x = +0.258) — fades in Tour/Wave to reveal magnetron/waveguide!
  const shellRight = addGlassPanel(shellGroup, 0.004, 0.304, 0.396, [0.258, 0.171, 0], matShellRight, matShellEdge);
  // Subtle front upper bevel edge rim
  const shellFront = addGlassPanel(shellGroup, 0.516, 0.014, 0.004, [0, 0.316, 0.198], matShellFront, matShellEdgeFront);

  // Chassis subtle glowing outer frame outline (crisp tech aesthetic like ref-1/ref-2)
  const chassisFrameGeo = new THREE.EdgesGeometry(new THREE.BoxGeometry(0.520, 0.310, 0.400));
  const chassisFrame = new THREE.LineSegments(
    chassisFrameGeo,
    new THREE.LineBasicMaterial({ color: 0x5598e6, transparent: true, opacity: 0.24 })
  );
  chassisFrame.position.set(0, 0.170, 0);
  shellGroup.add(chassisFrame);

  // --- Metal Inner Cavity (x[-0.240,+0.110], y[0.045,0.275], z[-0.165,+0.175]) ---
  const cavityGroup = new THREE.Group();
  scene.add(cavityGroup);
  const cavW = 0.350, cavH = 0.230, cavD = 0.340;
  const cavCx = -0.065, cavCy = 0.160, cavCz = 0.005;
  const wallT = 0.004;

  // Cavity floor, ceiling, back, left
  const cavFloor = new THREE.Mesh(new THREE.BoxGeometry(cavW, wallT, cavD), matSteelDark);
  cavFloor.position.set(cavCx, 0.045 - wallT / 2, cavCz);
  cavityGroup.add(cavFloor);

  const cavCeil = new THREE.Mesh(new THREE.BoxGeometry(cavW, wallT, cavD), matSteel);
  cavCeil.position.set(cavCx, 0.275 + wallT / 2, cavCz);
  cavityGroup.add(cavCeil);

  const cavBack = new THREE.Mesh(new THREE.BoxGeometry(cavW, cavH, wallT), matSteel);
  cavBack.position.set(cavCx, cavCy, -0.165 - wallT / 2);
  cavityGroup.add(cavBack);

  const cavLeft = new THREE.Mesh(new THREE.BoxGeometry(wallT, cavH, cavD), matSteel);
  cavLeft.position.set(-0.240 - wallT / 2, cavCy, cavCz);
  cavityGroup.add(cavLeft);

  // Cavity RIGHT wall (x = +0.110) built around TRUE cutout opening for Waveguide_Port!
  // Port opening: y [0.197, 0.240], z [-0.068, +0.018]
  const rwX = 0.110 + wallT / 2;
  const addRightSeg = (y0, y1, z0, z1) => {
    const m = new THREE.Mesh(new THREE.BoxGeometry(wallT, y1 - y0, z1 - z0), matSteel);
    m.position.set(rwX, (y0 + y1) / 2, (z0 + z1) / 2);
    cavityGroup.add(m);
  };
  addRightSeg(0.045, 0.197, -0.165, 0.175); // below port
  addRightSeg(0.240, 0.275, -0.165, 0.175); // above port
  addRightSeg(0.197, 0.240, -0.165, -0.068); // behind port
  addRightSeg(0.197, 0.240, 0.018, 0.175); // in front of port

  // Thin translucent mica cover inside Waveguide_Port
  const micaCover = new THREE.Mesh(
    new THREE.PlaneGeometry(0.086, 0.043),
    new THREE.MeshStandardMaterial({
      color: 0x8cc8ff,
      metalness: 0.1,
      roughness: 0.35,
      transparent: true,
      opacity: 0.18,
      emissive: 0x2ca8ff,
      emissiveIntensity: 0.35,
      side: THREE.DoubleSide,
    })
  );
  micaCover.rotation.y = Math.PI / 2;
  micaCover.position.set(0.111, 0.2185, -0.025);
  cavityGroup.add(micaCover);

  // Dark brushed front bezel framing cavity mouth (matches ref-1 / ref-2 crisp framing)
  const addBezelBar = (w, h, d, x, y, z) => {
    const b = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), matDarkElec);
    b.position.set(x, y, z);
    cavityGroup.add(b);
  };
  addBezelBar(0.376, 0.014, 0.020, cavCx, 0.282, 0.175);
  addBezelBar(0.376, 0.014, 0.020, cavCx, 0.038, 0.175);
  addBezelBar(0.014, 0.258, 0.020, -0.247, cavCy, 0.175);
  addBezelBar(0.014, 0.258, 0.020, 0.117, cavCy, 0.175);

  // Cavity highlight wireframe outline (pulses softly in Stage 2 "Metal box? Cavity.")
  const cavHlBox = new THREE.LineSegments(
    new THREE.EdgesGeometry(new THREE.BoxGeometry(cavW - 0.004, cavH - 0.004, cavD - 0.004)),
    matCavityEdgeHl
  );
  cavHlBox.position.set(cavCx, cavCy, cavCz);
  cavityGroup.add(cavHlBox);

  // --- Waveguide Channel (WR-340 horizontal duct: x[+0.110,+0.232], y[0.195,0.242], z[-0.070,+0.020]) ---
  const wgGroup = new THREE.Group();
  scene.add(wgGroup);
  const wgW = 0.122, wgH = 0.047, wgD = 0.090, wgT = 0.003;
  const wgCx = 0.171, wgCy = 0.2185, wgCz = -0.025;

  const wgTop = new THREE.Mesh(new THREE.BoxGeometry(wgW, wgT, wgD), matWgSteel);
  wgTop.position.set(wgCx, 0.242 - wgT / 2, wgCz);
  wgGroup.add(wgTop);

  // Bottom wall split slightly around antenna penetration (simple visual collar sits over it)
  const wgBot = new THREE.Mesh(new THREE.BoxGeometry(wgW, wgT, wgD), matWgSteel);
  wgBot.position.set(wgCx, 0.195 + wgT / 2, wgCz);
  wgGroup.add(wgBot);

  const wgBack = new THREE.Mesh(new THREE.BoxGeometry(wgW, wgH, wgT), matWgSteel);
  wgBack.position.set(wgCx, wgCy, -0.070 + wgT / 2);
  wgGroup.add(wgBack);

  const wgRightEnd = new THREE.Mesh(new THREE.BoxGeometry(wgT, wgH, wgD), matWgSteel);
  wgRightEnd.position.set(0.232 - wgT / 2, wgCy, wgCz);
  wgGroup.add(wgRightEnd);

  // Waveguide front cutaway cap (only faint ghost in Hook/Recap, hidden in Tour/Wave!)
  const matWgFrontCap = createFresnelGlassMaterial({
    tint: 0x6a9ad1,
    rimColor: 0x8cc9ff,
    opacity: 0.25,
    rimPower: 2.0,
    doubleSide: true,
  });
  const wgFrontCap = new THREE.Mesh(new THREE.BoxGeometry(wgW, wgH, 0.0025), matWgFrontCap);
  wgFrontCap.position.set(wgCx, wgCy, 0.020);
  wgGroup.add(wgFrontCap);

  // Waveguide highlight wireframe (pulses in Stage 2 "Waveguide.")
  const wgHlBox = new THREE.LineSegments(
    new THREE.EdgesGeometry(new THREE.BoxGeometry(wgW + 0.002, wgH + 0.002, wgD + 0.002)),
    matWgEdgeHl
  );
  wgHlBox.position.set(wgCx, wgCy, wgCz);
  wgGroup.add(wgHlBox);

  // Inner subtle cyan glow sprite inside waveguide duct near port
  const wgGlowSprite = new THREE.Sprite(
    new THREE.SpriteMaterial({ map: glowTex, color: 0x45c4ff, transparent: true, opacity: 0.0, blending: THREE.AdditiveBlending, depthWrite: false })
  );
  wgGlowSprite.position.set(0.132, 0.218, -0.015);
  wgGlowSprite.scale.set(0.11, 0.07, 1);
  wgGroup.add(wgGlowSprite);

  // --- Magnetron Core (FIXED RIGHT BAY: x[+0.142,+0.222], y[0.108,0.188], z[-0.065,+0.015]) ---
  const magGroup = new THREE.Group();
  scene.add(magGroup);
  const magCx = 0.182, magCy = 0.148, magCz = -0.025;

  // Outer U-bracket steel yoke around fins
  const yokeLeft = new THREE.Mesh(new THREE.BoxGeometry(0.004, 0.080, 0.078), matSteelDark);
  yokeLeft.position.set(0.144, magCy, magCz);
  magGroup.add(yokeLeft);
  const yokeRight = new THREE.Mesh(new THREE.BoxGeometry(0.004, 0.080, 0.078), matSteelDark);
  yokeRight.position.set(0.220, magCy, magCz);
  magGroup.add(yokeRight);
  const yokeTop = new THREE.Mesh(new THREE.BoxGeometry(0.080, 0.005, 0.078), matSteelDark);
  yokeTop.position.set(magCx, 0.186, magCz);
  magGroup.add(yokeTop);
  const yokeBot = new THREE.Mesh(new THREE.BoxGeometry(0.080, 0.005, 0.078), matSteelDark);
  yokeBot.position.set(magCx, 0.110, magCz);
  magGroup.add(yokeBot);

  // 6 horizontal anodized aluminum cooling fins
  const finGeo = new THREE.BoxGeometry(0.072, 0.0024, 0.072);
  for (let i = 0; i < 6; i++) {
    const fin = new THREE.Mesh(finGeo, matAlu);
    fin.position.set(magCx, 0.118 + i * 0.012, magCz);
    magGroup.add(fin);
  }
  // Copper anode core cylinder & top/bottom ferrite magnet rings inside fins
  const anodeCyl = new THREE.Mesh(new THREE.CylinderGeometry(0.021, 0.021, 0.068, 24), matCopper);
  anodeCyl.position.set(magCx, magCy, magCz);
  magGroup.add(anodeCyl);
  const magRingGeo = new THREE.CylinderGeometry(0.029, 0.029, 0.011, 24);
  const topRing = new THREE.Mesh(magRingGeo, matDarkElec);
  topRing.position.set(magCx, 0.178, magCz);
  magGroup.add(topRing);
  const botRing = new THREE.Mesh(magRingGeo, matDarkElec);
  botRing.position.set(magCx, 0.118, magCz);
  magGroup.add(botRing);

  // Internal cyan energy core glow sprite inside cooling fins (matches ref-2 & ref-3!)
  const magGlowSprite = new THREE.Sprite(
    new THREE.SpriteMaterial({ map: glowTex, color: 0x35b8ff, transparent: true, opacity: 0.0, blending: THREE.AdditiveBlending, depthWrite: false })
  );
  magGlowSprite.position.set(magCx, magCy, magCz + 0.026);
  magGlowSprite.scale.set(0.095, 0.088, 1);
  magGroup.add(magGlowSprite);

  // Magnetron highlight wireframe (pulses in Stage 2 "magnetron, the source")
  const magHlMat = new THREE.LineBasicMaterial({ color: 0x56d0ff, transparent: true, opacity: 0.0, blending: THREE.AdditiveBlending, depthWrite: false });
  const magHlBox = new THREE.LineSegments(new THREE.EdgesGeometry(new THREE.BoxGeometry(0.086, 0.086, 0.084)), magHlMat);
  magHlBox.position.set(magCx, magCy, magCz);
  magGroup.add(magHlBox);

  // --- Magnetron Antenna (ceramic ribbed insulator + copper RF antenna cap UP into waveguide!) ---
  const isoBase = new THREE.Mesh(new THREE.CylinderGeometry(0.0085, 0.010, 0.018, 20), matCeramicIso);
  isoBase.position.set(magCx, 0.197, magCz);
  magGroup.add(isoBase);
  const antCap = new THREE.Mesh(new THREE.CylinderGeometry(0.0068, 0.0076, 0.020, 20), matCopper);
  antCap.position.set(magCx, 0.216, magCz);
  magGroup.add(antCap);
  const antDome = new THREE.Mesh(new THREE.SphereGeometry(0.0068, 16, 10), matCopper);
  antDome.position.set(magCx, 0.226, magCz);
  magGroup.add(antDome);

  const antGlowSprite = new THREE.Sprite(
    new THREE.SpriteMaterial({ map: sparkTex, color: 0x7ce0ff, transparent: true, opacity: 0.0, blending: THREE.AdditiveBlending, depthWrite: false })
  );
  antGlowSprite.position.set(magCx, 0.222, magCz + 0.006);
  antGlowSprite.scale.set(0.055, 0.055, 1);
  magGroup.add(antGlowSprite);

  // --- HV Transformer, Capacitor & Cooling Fan (lower/back right electronics bay) ---
  const hvTx = new THREE.Mesh(new RoundedBoxGeometry(0.095, 0.074, 0.086, 2, 0.004), matDarkElec);
  hvTx.position.set(0.184, 0.061, 0.100);
  scene.add(hvTx);
  // Subtle laminated transformer coil bands (zero bright distraction)
  const txCoil = new THREE.Mesh(new THREE.BoxGeometry(0.088, 0.018, 0.074), matAlu);
  txCoil.position.set(0.184, 0.061, 0.100);
  scene.add(txCoil);

  const hvCap = new THREE.Mesh(new THREE.CylinderGeometry(0.024, 0.024, 0.076, 20), matDarkElec);
  hvCap.position.set(0.170, 0.061, -0.110);
  scene.add(hvCap);

  // 5-blade Cooling Fan behind magnetron
  const fanPivot = new THREE.Group();
  fanPivot.position.set(0.185, 0.145, -0.160);
  scene.add(fanPivot);
  const fanHub = new THREE.Mesh(new THREE.CylinderGeometry(0.014, 0.014, 0.014, 16), matAlu);
  fanHub.rotation.x = Math.PI / 2;
  fanPivot.add(fanHub);
  for (let i = 0; i < 5; i++) {
    const blade = new THREE.Mesh(new THREE.BoxGeometry(0.044, 0.016, 0.003), matDarkElec);
    const a = (i / 5) * Math.PI * 2;
    blade.position.set(Math.cos(a) * 0.028, Math.sin(a) * 0.028, 0);
    blade.rotation.z = a;
    blade.rotation.x = 0.35;
    fanPivot.add(blade);
  }

  // --- Right Front Control Panel (minimalist dark smoked glass, NO numbers/clock/text!) ---
  const ctrlGroup = new THREE.Group();
  scene.add(ctrlGroup);
  const ctrlSlab = new THREE.Mesh(
    new RoundedBoxGeometry(0.130, 0.288, 0.018, 2, 0.005),
    new THREE.MeshStandardMaterial({ color: 0x0b0f16, metalness: 0.35, roughness: 0.22, transparent: true, opacity: 0.72 })
  );
  ctrlSlab.position.set(0.190, 0.170, 0.209);
  ctrlGroup.add(ctrlSlab);
  // Tactile blank knob ring + 2 sleek recessed horizontal bars
  const knob = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.024, 0.014, 28), matDarkElec);
  knob.rotation.x = Math.PI / 2;
  knob.position.set(0.190, 0.125, 0.222);
  ctrlGroup.add(knob);
  const knobRim = new THREE.Mesh(
    new THREE.TorusGeometry(0.022, 0.0018, 8, 28),
    new THREE.MeshStandardMaterial({ color: 0x5c7ca3, metalness: 0.8, roughness: 0.25, transparent: true, opacity: 0.55 })
  );
  knobRim.position.set(0.190, 0.125, 0.229);
  ctrlGroup.add(knobRim);
  for (const by of [0.068, 0.088]) {
    const btn = new THREE.Mesh(new THREE.BoxGeometry(0.062, 0.010, 0.006), matDarkElec);
    btn.position.set(0.190, by, 0.220);
    ctrlGroup.add(btn);
  }

  // --- Door Assembly (left hinge pivot at (-0.260, 0, +0.200)) ---
  const doorPivot = new THREE.Group();
  doorPivot.position.set(-0.260, 0, 0.200);
  scene.add(doorPivot);
  // Local offsets: lx [0, 0.380], ly [0.025, 0.315], lz [0, 0.028]
  // Window opening: wx [0.045, 0.345], wy [0.068, 0.262]
  const addDoorBar = (x0, x1, y0, y1, z0 = 0, z1 = 0.028) => {
    const m = new THREE.Mesh(new RoundedBoxGeometry(x1 - x0, y1 - y0, z1 - z0, 2, 0.003), matDoorFrame);
    m.position.set((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2);
    doorPivot.add(m);
  };
  addDoorBar(0.000, 0.045, 0.025, 0.315); // left jamb
  addDoorBar(0.345, 0.380, 0.025, 0.315); // right jamb
  addDoorBar(0.045, 0.345, 0.262, 0.315); // top rail
  addDoorBar(0.045, 0.345, 0.025, 0.068); // bottom rail
  // Sleek handle bar
  const handle = new THREE.Mesh(new RoundedBoxGeometry(0.012, 0.175, 0.016, 2, 0.004), matDoorFrame);
  handle.position.set(0.362, 0.168, 0.038);
  doorPivot.add(handle);

  // Door perforated Faraday metal mesh window
  const doorMeshPane = new THREE.Mesh(new THREE.PlaneGeometry(0.300, 0.194), matDoorMesh);
  doorMeshPane.position.set(0.195, 0.165, 0.013);
  doorPivot.add(doorMeshPane);

  // Door thin glass outer pane
  const doorGlassPane = new THREE.Mesh(new THREE.PlaneGeometry(0.300, 0.194), matDoorGlass);
  doorGlassPane.position.set(0.195, 0.165, 0.024);
  doorPivot.add(doorGlassPane);

  // Door mesh highlight wireframe (Stage 2 "blocks microwaves")
  const doorHlMat = new THREE.LineBasicMaterial({ color: 0x55ceff, transparent: true, opacity: 0.0, blending: THREE.AdditiveBlending, depthWrite: false });
  const doorHlLine = new THREE.LineSegments(new THREE.EdgesGeometry(new THREE.PlaneGeometry(0.302, 0.196)), doorHlMat);
  doorHlLine.position.set(0.195, 0.165, 0.016);
  doorPivot.add(doorHlLine);

  // --- Turntable Hub & Glass Platter (center (-0.065, +0.005)) ---
  const ttStaticGroup = new THREE.Group();
  ttStaticGroup.position.set(FOOD_CX, 0, FOOD_CZ);
  scene.add(ttStaticGroup);

  const hubShaft = new THREE.Mesh(new THREE.CylinderGeometry(0.014, 0.016, 0.018, 20), matDarkElec);
  hubShaft.position.y = 0.054;
  ttStaticGroup.add(hubShaft);

  const rollerRing = new THREE.Mesh(new THREE.TorusGeometry(0.095, 0.0035, 8, 36), matDarkElec);
  rollerRing.rotation.x = Math.PI / 2;
  rollerRing.position.y = 0.053;
  ttStaticGroup.add(rollerRing);

  // Rotating glass turntable group
  const ttSpinGroup = new THREE.Group();
  ttSpinGroup.position.set(FOOD_CX, 0, FOOD_CZ);
  scene.add(ttSpinGroup);

  const ttGlassMat = new THREE.MeshStandardMaterial({
    color: 0x1f4b6e,
    metalness: 0.16,
    roughness: 0.09,
    transparent: true,
    opacity: 0.18,
    depthWrite: false,
  });
  const ttDisk = new THREE.Mesh(new THREE.CylinderGeometry(0.135, 0.135, 0.007, 64), ttGlassMat);
  ttDisk.position.y = 0.0655;
  ttDisk.renderOrder = 2;
  ttSpinGroup.add(ttDisk);

  // Subtle glass etched rotating grooves overlay (delicate so turntable reflection stays crisp!)
  const ttEtch = new THREE.Mesh(
    new THREE.CircleGeometry(0.134, 64),
    new THREE.MeshBasicMaterial({ map: turntableTex, transparent: true, opacity: 0.30, depthWrite: false, blending: THREE.AdditiveBlending })
  );
  ttEtch.rotation.x = -Math.PI / 2;
  ttEtch.position.y = 0.0695;
  ttEtch.renderOrder = 3;
  ttSpinGroup.add(ttEtch);

  // Thick luminous cyan glass turntable edge torus (signature look in ALL 5 refs!)
  const ttRimMat = new THREE.MeshBasicMaterial({ color: 0x70d4ff, transparent: true, opacity: 0.72, blending: THREE.AdditiveBlending, depthWrite: false });
  const ttRim = new THREE.Mesh(new THREE.TorusGeometry(0.135, 0.0028, 12, 72), ttRimMat);
  ttRim.rotation.x = Math.PI / 2;
  ttRim.position.y = 0.066;
  ttSpinGroup.add(ttRim);

  // 3 small rotating roller support beads under platter
  const matSteelBead = new THREE.MeshStandardMaterial({ color: 0x7b8798, metalness: 0.90, roughness: 0.25 });
  for (let i = 0; i < 3; i++) {
    const a = (i / 3) * Math.PI * 2;
    const wheel = new THREE.Mesh(new THREE.SphereGeometry(0.0055, 10, 8), matSteelBead);
    wheel.position.set(Math.cos(a) * 0.095, 0.056, Math.sin(a) * 0.095);
    ttSpinGroup.add(wheel);
  }

  // Soft curved cyan rotation arc ribbon wrapping outside turntable rim (no arrow stickers!)
  const arcCurvePts = [];
  for (let i = 0; i <= 32; i++) {
    const a = -0.35 + (i / 32) * (Math.PI * 1.48);
    arcCurvePts.push(new THREE.Vector3(Math.cos(a) * 0.145, 0.067, Math.sin(a) * 0.145));
  }
  const ttArcMat = new THREE.ShaderMaterial({
    uniforms: { uOpacity: { value: 0.0 }, uColor: { value: new THREE.Color(0x6ad6ff) } },
    vertexShader: `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }`,
    fragmentShader: `uniform float uOpacity; uniform vec3 uColor; varying vec2 vUv;
      void main(){
        float tail = smoothstep(0.0, 0.85, vUv.x) * smoothstep(1.0, 0.90, vUv.x);
        gl_FragColor = vec4(uColor * 1.35, tail * uOpacity * 0.85);
      }`,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
  const ttArcTube = new THREE.Mesh(
    new THREE.TubeGeometry(new THREE.CatmullRomCurve3(arcCurvePts), 48, 0.0022, 8, false),
    ttArcMat
  );
  ttSpinGroup.add(ttArcTube);

  // --- Ceramic Bowl & Thermal Food Body (Cutaway facing viewer +Z, texture rotates with turntable!) ---
  const foodGroup = new THREE.Group();
  foodGroup.position.set(FOOD_CX, 0, FOOD_CZ);
  scene.add(foodGroup);

  const bowlGeo = buildBowlCutawayGeometry(52);
  const bowlMesh = new THREE.Mesh(bowlGeo, matBowlCeramic);
  bowlMesh.renderOrder = 4;
  foodGroup.add(bowlMesh);

  const foodOuterGeo = buildFoodBackGeometry(52, 18, 12);
  const foodCutGeo = buildFoodCutFaceGeometry(42, 26);

  const foodOuterMat = createFoodThermalMaterial({ isCutFace: false, isReflection: false });
  const foodCutMat = createFoodThermalMaterial({ isCutFace: true, isReflection: false });

  const foodOuterMesh = new THREE.Mesh(foodOuterGeo, foodOuterMat);
  foodOuterMesh.renderOrder = 4;
  foodGroup.add(foodOuterMesh);

  const foodCutMesh = new THREE.Mesh(foodCutGeo, foodCutMat);
  foodCutMesh.renderOrder = 4;
  foodGroup.add(foodCutMesh);

  // --- Fake Planar Mirror Reflection on Glass Turntable (looks just like Cycles raytracing!) ---
  const reflGroup = new THREE.Group();
  reflGroup.position.set(FOOD_CX, 0.138, FOOD_CZ); // mirror across y = 0.069
  reflGroup.scale.set(1, -1, 1);
  scene.add(reflGroup);

  const reflOuterMat = createFoodThermalMaterial({ isCutFace: false, isReflection: true });
  const reflCutMat = createFoodThermalMaterial({ isCutFace: true, isReflection: true });
  reflOuterMat.side = THREE.DoubleSide;
  reflCutMat.side = THREE.DoubleSide;

  const reflOuter = new THREE.Mesh(foodOuterGeo, reflOuterMat);
  reflOuter.renderOrder = 1;
  reflGroup.add(reflOuter);
  const reflCut = new THREE.Mesh(foodCutGeo, reflCutMat);
  reflCut.renderOrder = 1;
  reflGroup.add(reflCut);

  const reflBowlMat = new THREE.MeshStandardMaterial({
    color: 0x0b0f16,
    metalness: 0.1,
    roughness: 0.5,
    transparent: true,
    opacity: 0.22,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  const reflBowl = new THREE.Mesh(bowlGeo, reflBowlMat);
  reflBowl.renderOrder = 1;
  reflGroup.add(reflBowl);

  // --- Stage 3 FX: Waveguide Sine Wave & Cavity Bounce Rays (strictly contained inside cavity!) ---
  const wgWavePts = [];
  for (let i = 0; i <= 72; i++) {
    const f = i / 72;
    // Start rising from antenna cap (+0.182, 0.226, -0.025) -> turn left through waveguide -> burst out port (+0.110) -> into cavity (+0.015)
    let x, y, z;
    if (f < 0.14) {
      const u = f / 0.14;
      x = THREE.MathUtils.lerp(0.182, 0.172, u);
      y = THREE.MathUtils.lerp(0.220, 0.219, u);
      z = -0.025 + Math.sin(u * Math.PI * 2) * 0.008;
    } else {
      const u = (f - 0.14) / 0.86;
      x = THREE.MathUtils.lerp(0.172, 0.005, u);
      const env = Math.sin(u * Math.PI * 0.92 + 0.15);
      y = 0.218 + Math.sin(u * Math.PI * 2 * 2.2) * 0.012 * (0.4 + 0.6 * env);
      z = -0.025 + Math.cos(u * Math.PI * 2 * 1.4) * 0.009 * u;
    }
    wgWavePts.push(new THREE.Vector3(x, y, z));
  }
  const wgWaveMat = createWaveTubeMaterial();
  const wgWaveTube = new THREE.Mesh(
    new THREE.TubeGeometry(new THREE.CatmullRomCurve3(wgWavePts), 84, 0.0052, 10, false),
    wgWaveMat
  );
  scene.add(wgWaveTube);

  // 3 multi-bounce zigzag paths STRICTLY inside Cavity_Inner: x[-0.236,+0.106], y[0.056,0.268], z[-0.155,+0.168]
  // Note: front bounces hit door mesh INNER face (z <= +0.168), NEVER exiting door!
  const bounceSpecs = [
    [
      [0.108, 0.218, -0.010],
      [-0.020, 0.265, 0.060],
      [-0.232, 0.172, 0.115], // left wall bounce
      [-0.095, 0.102, 0.164], // door mesh inner face bounce!
      [0.050, 0.188, 0.030],
      [-0.140, 0.262, -0.065],
    ],
    [
      [0.108, 0.216, -0.045],
      [-0.110, 0.150, 0.095],
      [-0.232, 0.185, -0.030], // left wall bounce
      [-0.035, 0.264, -0.110], // ceiling bounce
      [0.092, 0.128, 0.050],   // near right inner wall
      [-0.145, 0.088, 0.145],
    ],
    [
      [0.108, 0.220, 0.005],
      [-0.055, 0.142, 0.162],  // door mesh inner face bounce!
      [-0.228, 0.232, 0.035],  // left wall bounce
      [-0.040, 0.266, -0.040], // ceiling bounce
      [0.082, 0.155, -0.115],
      [-0.120, 0.122, 0.010],
    ],
  ];
  const bouncePaths = [];
  const glintSprites = [];
  for (let i = 0; i < bounceSpecs.length; i++) {
    const pts = bounceSpecs[i].map((p) => new THREE.Vector3(p[0], p[1], p[2]));
    const mat = createWaveTubeMaterial();
    mat.uniforms.uColorCore.value.setHex(0xd4f4ff);
    mat.uniforms.uColorGlow.value.setHex(0x1a8cff);
    mat.uniforms.uSoftness.value = 0.12;
    const mesh = new THREE.Mesh(
      new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts, false, "catmullrom", 0.08), 80, 0.0022, 8, false),
      mat
    );
    scene.add(mesh);
    bouncePaths.push({ mesh, mat, pts });

    // Bright glint flares strictly at interior wall reflection contact vertices
    for (let k = 1; k < pts.length - 1; k++) {
      const s = new THREE.Sprite(
        new THREE.SpriteMaterial({ map: sparkTex, color: 0xa6e8ff, transparent: true, opacity: 0.0, blending: THREE.AdditiveBlending, depthWrite: false })
      );
      s.position.copy(pts[k]);
      s.scale.set(0.042, 0.042, 1);
      scene.add(s);
      glintSprites.push({ sprite: s, frac: k / (pts.length - 1) });
    }
  }

  // --- Standing Wave Field (FIXED in cavity coordinates! Optimized for crisp dark-node contrast & speed!) ---
  const swGroup = new THREE.Group();
  scene.add(swGroup);

  const swSliceMat = createStandingWaveSliceMaterial();
  const swSlices = [];
  for (const sz of [-0.095, 0.040]) {
    const slice = new THREE.Mesh(new THREE.PlaneGeometry(0.328, 0.212), swSliceMat);
    slice.position.set(cavCx, cavCy, sz);
    swGroup.add(slice);
    swSlices.push(slice);
  }

  // Soft antinode cyan glow sprites arrayed at lambda/2 ≈ 0.061m spacing (fixed in world!)
  const swSprites = [];
  const swXs = [-0.205, -0.144, -0.083, -0.022, 0.039];
  const swYs = [0.100, 0.195];
  const swZs = [-0.105, -0.015, 0.085];
  for (let ix = 0; ix < swXs.length; ix++) {
    for (let iy = 0; iy < swYs.length; iy++) {
      for (let iz = 0; iz < swZs.length; iz++) {
        const nodeStrength = (ix + iy + iz) % 2 === 0 ? 1.0 : 0.45;
        if (nodeStrength < 0.5 && iz === 2) continue;
        const s = new THREE.Sprite(
          new THREE.SpriteMaterial({
            map: softHaloTex,
            color: nodeStrength > 0.7 ? 0x2ec0ff : 0x0e62d8,
            transparent: true,
            opacity: 0.0,
            blending: THREE.AdditiveBlending,
            depthWrite: false,
          })
        );
        s.position.set(swXs[ix], swYs[iy], swZs[iz]);
        const sz = nodeStrength > 0.7 ? 0.062 : 0.048;
        s.scale.set(sz, sz * 1.45, 1);
        swGroup.add(s);
        swSprites.push({ sprite: s, weight: nodeStrength, phase: ix * 0.7 + iy * 1.3 + iz * 0.5 });
      }
    }
  }

  // --- Stage 4 FX: Smooth 3D Tube Alternating Electric Field Curves (matching ref-4!) ---
  const eFieldGroup = new THREE.Group();
  scene.add(eFieldGroup);
  const eCurves = [];
  const buildEFieldCurve = (baseX, curveSign, isRefl) => {
    const pts = [];
    for (let i = 0; i <= 24; i++) {
      const f = i / 24;
      const y = isRefl ? 0.067 - f * 0.062 : 0.070 + f * 0.098;
      // Graceful double-crossing hourglass sinusoidal curve matching ref-4!
      const xOff = Math.sin(f * Math.PI * 1.65 - 0.55) * 0.011 * curveSign;
      pts.push(new THREE.Vector3(xOff, y, 0));
    }
    const geo = new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 36, isRefl ? 0.00105 : 0.00135, 6, false);
    const mat = new THREE.MeshBasicMaterial({
      color: isRefl ? 0x3ebeff : 0x7ce6ff,
      transparent: true,
      opacity: 0.0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.set(baseX, 0, FOOD_CZ + 0.006);
    eFieldGroup.add(mesh);
    eCurves.push({ mesh, mat, baseX, curveSign, isRefl });
  };
  for (const side of [
    { baseX: FOOD_CX - 0.100, phaseSign: 1 },
    { baseX: FOOD_CX + 0.100, phaseSign: -1 },
  ]) {
    buildEFieldCurve(side.baseX, side.phaseSign, false);
    buildEFieldCurve(side.baseX, -side.phaseSign, false);
    buildEFieldCurve(side.baseX, side.phaseSign, true);
    buildEFieldCurve(side.baseX, -side.phaseSign, true);
  }

  // --- Stage 4 FX: Optical Magnifier Bubble + 14 Polar Water Molecules (104.5° exact bond angle!) ---
  // Carefully balanced saturation so Oxygen (ice-white/silver δ⁻) and Hydrogen (vivid ice-blue δ⁺) NEVER clip!
  const matWaterO = new THREE.MeshStandardMaterial({
    color: 0xc2d8ee,
    metalness: 0.08,
    roughness: 0.24,
    emissive: new THREE.Color(0x163866),
    emissiveIntensity: 0.12,
    transparent: true,
    opacity: 0.96,
  });
  const matWaterH = new THREE.MeshStandardMaterial({
    color: 0x1668ff,
    metalness: 0.04,
    roughness: 0.26,
    emissive: new THREE.Color(0x0d55e8),
    emissiveIntensity: 0.34,
    transparent: true,
    opacity: 0.96,
  });
  const matBond = new THREE.MeshStandardMaterial({
    color: 0x6ea6e8,
    metalness: 0.15,
    roughness: 0.35,
    transparent: true,
    opacity: 0.85,
  });

  const molClusterGroup = new THREE.Group();
  molClusterGroup.position.set(FOOD_CX + 0.072, 0.166, FOOD_CZ + 0.036);
  scene.add(molClusterGroup);

  const microBubbleMat = createMicroBubbleMaterial();
  const microBubble = new THREE.Mesh(new THREE.SphereGeometry(0.036, 36, 28), microBubbleMat);
  molClusterGroup.add(microBubble);

  const molRng = mulberry32(4217);
  const molItems = [];
  for (let i = 0; i < 14; i++) {
    const phi = Math.acos(1 - 2 * ((i + 0.5) / 14));
    const theta = Math.PI * (1 + Math.sqrt(5)) * i;
    const rad = i < 4 ? 0.009 + molRng() * 0.006 : 0.017 + molRng() * 0.012;
    const basePos = new THREE.Vector3(
      Math.sin(phi) * Math.cos(theta) * rad * 1.05,
      Math.cos(phi) * rad * 0.95,
      Math.sin(phi) * Math.sin(theta) * rad * 0.72
    );
    const mol = createWaterMolecule(matWaterO, matWaterH, matBond, 0.78);
    mol.position.copy(basePos);
    const baseRot = new THREE.Euler((molRng() - 0.5) * 1.4, (molRng() - 0.5) * 2.2, (molRng() - 0.5) * 2.8);
    mol.rotation.copy(baseRot);
    molClusterGroup.add(mol);
    molItems.push({ mol, basePos, baseRot, phase: i * 0.91 + molRng() * 2.0 });
  }

  // Soft orange friction-heat glow sprites nestled between colliding molecules (saturated amber, NOT white!)
  const frictionSprites = [];
  for (let i = 0; i < 6; i++) {
    const s = new THREE.Sprite(
      new THREE.SpriteMaterial({ map: glowTex, color: 0xff4a0a, transparent: true, opacity: 0.0, blending: THREE.AdditiveBlending, depthWrite: false })
    );
    const p = molItems[(i * 2) % molItems.length].basePos.clone().multiplyScalar(0.72);
    s.position.copy(p);
    s.scale.set(0.017, 0.017, 1);
    molClusterGroup.add(s);
    frictionSprites.push({ sprite: s, phase: i * 1.4 });
  }

  // --- Stage 5 FX: Sleek Sculpted 4-Tine Metal Fork + Reflected Waves + Crisp 3D Plasma Bolts ---
  const forkGroup = new THREE.Group();
  scene.add(forkGroup);

  const { basis: forkBasis, tineTipLocalPts } = buildRealisticForkGroup(matForkSteel);
  forkGroup.add(forkBasis);
  forkBasis.updateMatrixWorld(true);
  const tineTipsWorld = tineTipLocalPts.map((p) => p.clone().applyMatrix4(forkBasis.matrixWorld));

  // Reflected cyan microwaves entering from right and bouncing sharply off fork back right (matches ref-5!)
  const forkWaveSpecs = [
    [
      [0.118, 0.214, 0.015],
      [0.055, 0.186, 0.018],
      [-0.012, 0.160, 0.018], // strikes fork shoulder/tines
      [0.044, 0.218, 0.022],  // sharp mirror bounce up-right!
      [0.100, 0.258, 0.018],
    ],
    [
      [0.118, 0.162, 0.022],
      [0.062, 0.156, 0.020],
      [0.004, 0.164, 0.019],  // hits tines
      [0.064, 0.178, 0.024],  // reflects back right!
      [0.112, 0.192, 0.020],
    ],
    [
      [0.118, 0.138, 0.016],
      [0.060, 0.134, 0.018],
      [-0.002, 0.146, 0.018],
      [0.052, 0.120, 0.022],
      [0.112, 0.112, 0.018],
    ],
  ];
  const forkWaves = [];
  for (const spec of forkWaveSpecs) {
    const pts = spec.map((p) => new THREE.Vector3(p[0], p[1], p[2]));
    const mat = createWaveTubeMaterial();
    mat.uniforms.uColorCore.value.setHex(0xb8ecff);
    mat.uniforms.uColorGlow.value.setHex(0x1680ff);
    const tube = new THREE.Mesh(
      new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts, false, "catmullrom", 0.06), 64, 0.00125, 8, false),
      mat
    );
    scene.add(tube);
    forkWaves.push({ tube, mat });
  }

  // Crisp 3D tubular blue-white jagged plasma bolts STRICTLY emanating from the 4 sharp fork tine tips!
  // Fanned cleanly apart with restraint so individual lightning forks read razor-sharp (like ref-5).
  const arcGroup = new THREE.Group();
  scene.add(arcGroup);
  const arcs = [];
  const arcDefs = [
    { a: tineTipsWorld[0], b: tineTipsWorld[0].clone().add(new THREE.Vector3(0.018, 0.044, 0.006)), amp: 0.18, seed: 11 },
    { a: tineTipsWorld[1], b: tineTipsWorld[1].clone().add(new THREE.Vector3(0.036, 0.056, -0.005)), amp: 0.20, seed: 23 },
    { a: tineTipsWorld[2], b: tineTipsWorld[2].clone().add(new THREE.Vector3(0.054, 0.034, 0.004)), amp: 0.18, seed: 37 },
    { a: tineTipsWorld[3], b: tineTipsWorld[3].clone().add(new THREE.Vector3(0.058, 0.006, -0.004)), amp: 0.17, seed: 53 },
    { a: tineTipsWorld[0], b: tineTipsWorld[3], amp: 0.22, seed: 71 }, // crisp cross-tine jump arc
  ];
  for (const def of arcDefs) {
    const core = createPlasmaBolt(12, 0.00048, 0xf2fbff, 1.0);
    const halo = createPlasmaBolt(12, 0.00105, 0x1a86ff, 0.50);
    arcGroup.add(halo.mesh);
    arcGroup.add(core.mesh);
    arcs.push({ ...def, core, halo });
  }
  // Tight crisp pinpoint glint sprites pinned strictly on the 4 sharp fork tine tips (NO blown white ball!)
  const tipSprites = tineTipsWorld.map((p) => {
    const s = new THREE.Sprite(
      new THREE.SpriteMaterial({ map: sparkTex, color: 0x8cd8ff, transparent: true, opacity: 0.0, blending: THREE.AdditiveBlending, depthWrite: false })
    );
    s.position.copy(p);
    s.scale.set(0.014, 0.014, 1);
    arcGroup.add(s);
    return s;
  });

  // --- Stage 5 FX: Recap / Edge Drifting Water Molecules (small subtle dance) ---
  const matRecapO = matWaterO.clone();
  const matRecapH = matWaterH.clone();
  const matRecapBond = matBond.clone();
  const recapMolGroup = new THREE.Group();
  scene.add(recapMolGroup);
  const recapMols = [];
  const recapOffsets = [
    [-0.088, 0.148, 0.028],
    [-0.068, 0.168, 0.022],
    [-0.095, 0.164, 0.016],
    [-0.042, 0.172, 0.030],
    [-0.018, 0.158, 0.026],
    [-0.080, 0.184, 0.018],
    [-0.052, 0.190, 0.014],
  ];
  for (let i = 0; i < recapOffsets.length; i++) {
    const m = createWaterMolecule(matRecapO, matRecapH, matRecapBond, 0.70);
    const bp = new THREE.Vector3(FOOD_CX + recapOffsets[i][0] * 0.85, recapOffsets[i][1], FOOD_CZ + recapOffsets[i][2]);
    m.position.copy(bp);
    recapMolGroup.add(m);
    recapMols.push({ mol: m, basePos: bp, phase: i * 1.15 });
  }

  // --- Deterministic Update Function ---
  function applyState(state, camera) {
    const { t } = state;

    // Camera
    camera.position.set(state.cam.pos[0], state.cam.pos[1], state.cam.pos[2]);
    camera.fov = state.cam.fov;
    camera.lookAt(state.cam.target[0], state.cam.target[1], state.cam.target[2]);
    camera.updateProjectionMatrix();

    // Door pivot & transparency
    doorPivot.rotation.y = state.doorAngleRad;
    matDoorFrame.opacity = state.doorFrameOpacity;
    matDoorFrame.visible = state.doorFrameOpacity > 0.01;
    doorPivot.visible = state.doorFrameOpacity > 0.01;
    matDoorMesh.opacity = state.doorOpacity;
    doorMeshPane.visible = state.doorOpacity > 0.01;
    matDoorGlass.uniforms.uOpacity.value = 0.28 * state.doorOpacity;
    doorGlassPane.visible = state.doorOpacity > 0.01;

    // Outer shell cutaway
    matShellFront.uniforms.uOpacity.value = state.shellFrontOpacity;
    shellFront.mesh.visible = state.shellFrontOpacity > 0.01;
    matShellEdgeFront.opacity = state.shellFrontOpacity * 1.1;
    shellFront.lines.visible = state.shellFrontOpacity > 0.01;
    matShellRight.uniforms.uOpacity.value = state.shellRightOpacity;
    shellRight.mesh.visible = state.shellRightOpacity > 0.01;
    matShellTop.uniforms.uOpacity.value = state.shellTopOpacity;
    shellTop.mesh.visible = state.shellTopOpacity > 0.01;
    matWgFrontCap.uniforms.uOpacity.value = state.waveguideCapOpacity;
    wgFrontCap.visible = state.waveguideCapOpacity > 0.01;

    // Hide control panel during Tour/Wave/Close-up so right electronics bay shines unobstructed!
    ctrlGroup.visible = state.ctrlOpacity > 0.02;
    ctrlSlab.material.opacity = state.ctrlOpacity;
    knobRim.material.opacity = Math.min(0.55, state.ctrlOpacity);
    chassisFrame.material.opacity = 0.24 * (1 - state.closeupBlend);
    chassisFrame.visible = chassisFrame.material.opacity > 0.03;

    // Tour focus wireframes (strictly subtle 3D cyan pulses)
    magHlMat.opacity = state.hlMagnetron * 0.72;
    matWgEdgeHl.opacity = state.hlWaveguide * 0.80;
    matCavityEdgeHl.opacity = state.hlCavity * 0.65;
    doorHlMat.opacity = state.hlDoorMesh * 0.82;

    // Cooling fan & turntable spin
    fanPivot.rotation.z = state.fanAngle;
    ttSpinGroup.rotation.y = state.turntableAngle;
    ttArcMat.uniforms.uOpacity.value = state.turntableArcOpacity * (1 + 0.35 * state.hlTurntable);
    ttRimMat.opacity = 0.58 + 0.32 * state.turntableArcOpacity + 0.25 * state.hlTurntable;

    // Magnetron & waveguide cyan glow
    matCopper.emissiveIntensity = state.magnetronGlow * 0.85;
    magGlowSprite.material.opacity = state.magnetronGlow * 0.72;
    antGlowSprite.material.opacity = state.magnetronGlow * 0.90;
    wgGlowSprite.material.opacity = Math.max(state.wgWaveOpacity * 0.85, state.hlWaveguide * 0.65);

    // Update fast analytical cavity wall shader (standing-wave pillars + orange/blue bounce + spark flash!)
    for (const cm of [matSteel, matSteelDark]) {
      cm.uniforms.uBlueLight.value = state.tourW * 0.85 + state.waveW * 1.45 + state.heatW * 0.88 + state.warnW * 0.82 + state.recapW * 0.42;
      cm.uniforms.uWarmLight.value = state.heatIntensity * (1 - state.foodColdShade) * (state.closeupBlend > 0.5 ? 0.72 : 1.05);
      cm.uniforms.uStandingWave.value = state.standingWaveOpacity;
      cm.uniforms.uSparkLight.value = state.sparkBurst;
      cm.uniforms.uTime.value = t;
    }

    // Dynamic studio accent lights (3 PointLights max — repurpose magBlueLight for sharp fork spark flash in Stage 5!)
    cavityBlueLight.intensity = state.tourW * 0.90 + state.waveW * 1.45 + state.heatW * 0.42 + state.warnW * 0.48 + state.recapW * 0.35;
    foodWarmLight.intensity = state.heatIntensity * (1 - state.foodColdShade) * (state.closeupBlend > 0.5 ? 0.38 : 0.62);
    if (state.sparkBurst > 0.02) {
      magBlueLight.color.setHex(0x9ed8ff);
      magBlueLight.position.set(0.010, 0.178, 0.028);
      magBlueLight.intensity = state.sparkBurst * 0.56;
    } else {
      magBlueLight.color.setHex(0x30aaff);
      magBlueLight.position.set(0.172, 0.190, 0.06);
      magBlueLight.intensity = state.magnetronGlow * 0.95 + state.wgWaveOpacity * 0.55;
    }

    // Food thermal shader & turntable mirror reflection
    const applyFoodUniforms = (mat) => {
      mat.uniforms.uHeatIntensity.value = state.heatIntensity;
      mat.uniforms.uConduction.value = state.conductionLevel;
      mat.uniforms.uEvening.value = state.eveningLevel;
      mat.uniforms.uPenetrationGlow.value = state.penetrationGlow;
      mat.uniforms.uColdShade.value = state.foodColdShade;
      mat.uniforms.uSpinAngle.value = state.turntableAngle;
      mat.uniforms.uTime.value = t;
    };
    applyFoodUniforms(foodOuterMat);
    applyFoodUniforms(foodCutMat);
    applyFoodUniforms(reflOuterMat);
    applyFoodUniforms(reflCutMat);

    // Studio floor colored light pools
    floorMat.uniforms.uOrange.value = state.floorOrange;
    floorMat.uniforms.uBlue.value = state.floorBlue;

    // Waveguide sinusoidal wave tube
    wgWaveMat.uniforms.uOpacity.value = state.wgWaveOpacity;
    wgWaveMat.uniforms.uProgress.value = state.wgWaveProgress;
    wgWaveMat.uniforms.uPhase.value = t * 14.0;
    wgWaveTube.visible = state.wgWaveOpacity > 0.01;

    // Cavity bounce rays & glint flares
    for (let i = 0; i < bouncePaths.length; i++) {
      const bp = bouncePaths[i];
      const stagger = THREE.MathUtils.clamp((state.bounceProgress - i * 0.14) / 0.72, 0, 1);
      bp.mat.uniforms.uOpacity.value = state.bounceOpacity * 0.92;
      bp.mat.uniforms.uProgress.value = stagger;
      bp.mat.uniforms.uPhase.value = t * 12.0 + i * 2.1;
      bp.mesh.visible = state.bounceOpacity > 0.01 && stagger > 0.005;
    }
    for (let i = 0; i < glintSprites.length; i++) {
      const g = glintSprites[i];
      const lit = state.bounceOpacity * THREE.MathUtils.smoothstep(state.bounceProgress, g.frac * 0.85, g.frac * 0.85 + 0.12);
      g.sprite.material.opacity = lit * (0.75 + 0.25 * Math.sin(t * 11 + i));
      g.sprite.visible = lit > 0.02;
    }

    // Standing waves (FIXED in world space! In close-ups the cavity wall shader renders sleek pillars at 0 extra overdraw!)
    swGroup.visible = state.standingWaveOpacity > 0.01 && state.closeupBlend < 0.65;
    swSlices[1].visible = state.closeupBlend < 0.45;
    const swCloseScale = 1 - state.closeupBlend;
    swSliceMat.uniforms.uOpacity.value = state.standingWaveOpacity * THREE.MathUtils.lerp(1.0, 0.55, state.closeupBlend);
    swSliceMat.uniforms.uPulse.value = state.standingWavePulse;
    swSliceMat.uniforms.uTime.value = t;
    for (let i = 0; i < swSprites.length; i++) {
      const sw = swSprites[i];
      const localPulse = 0.86 + 0.14 * Math.sin(t * 5.8 + sw.phase);
      sw.sprite.material.opacity = state.standingWaveOpacity * sw.weight * localPulse * 0.46 * swCloseScale;
    }

    // Alternating electric field 3D smooth curves (flanking bowl in Stage 4)
    eFieldGroup.visible = state.eFieldOpacity > 0.01;
    if (eFieldGroup.visible) {
      for (const c of eCurves) {
        c.mat.opacity = state.eFieldOpacity * (c.isRefl ? 0.36 : 0.78);
        c.mesh.scale.x = 0.72 + 0.38 * state.eFieldPhase * c.curveSign;
      }
    }

    // Water molecule cluster & optical sphere (Stage 4)
    molClusterGroup.visible = state.molClusterOpacity > 0.01;
    if (molClusterGroup.visible) {
      microBubbleMat.uniforms.uOpacity.value = state.molClusterOpacity;
      matWaterO.opacity = 0.92 * state.molClusterOpacity;
      matWaterH.opacity = 0.95 * state.molClusterOpacity;
      matBond.opacity = 0.86 * state.molClusterOpacity;
      for (let i = 0; i < molItems.length; i++) {
        const it = molItems[i];
        // Passive dipole twist tracking the alternating electric field (NO exploding/shattering!)
        const twist = state.molTwist * (i % 2 === 0 ? 1.0 : -0.92) * 1.15;
        it.mol.rotation.set(
          it.baseRot.x + twist * 0.35 + Math.sin(t * 7.2 + it.phase) * 0.14,
          it.baseRot.y + twist * 0.45,
          it.baseRot.z + twist * 0.95
        );
        // Subtle thermal jostling / bumping together
        const jAmp = 0.0012 + 0.0024 * state.molHeatGlow;
        it.mol.position.set(
          it.basePos.x + Math.sin(t * 9.5 + it.phase) * jAmp,
          it.basePos.y + Math.cos(t * 10.7 + it.phase * 1.3) * jAmp,
          it.basePos.z + Math.sin(t * 8.1 + it.phase * 0.7) * jAmp * 0.6
        );
      }
      for (let i = 0; i < frictionSprites.length; i++) {
        const fs = frictionSprites[i];
        const pulse = 0.60 + 0.40 * Math.sin(t * 12.0 + fs.phase);
        fs.sprite.material.opacity = state.molHeatGlow * pulse * 0.62;
      }
    }

    // Metal fork (Stage 5)
    forkGroup.visible = state.forkOpacity > 0.01;
    matForkSteel.opacity = state.forkOpacity;
    matForkSteel.emissiveIntensity = state.sparkBurst * 0.14;

    // Reflected cyan waves off fork
    for (let i = 0; i < forkWaves.length; i++) {
      const fw = forkWaves[i];
      fw.tube.visible = state.forkWaveOpacity > 0.01;
      fw.mat.uniforms.uOpacity.value = state.forkWaveOpacity * 0.72;
      fw.mat.uniforms.uProgress.value = 1.0;
      fw.mat.uniforms.uPhase.value = t * 16.0 + i * 1.7;
    }

    // Crisp 3D tubular blue-white plasma bolts STRICTLY from the 4 sharp fork tine tips
    arcGroup.visible = state.forkArcOpacity > 0.01;
    if (arcGroup.visible) {
      for (let i = 0; i < arcs.length; i++) {
        const a = arcs[i];
        updatePlasmaBolt(a.core, a.a, a.b, a.amp, t, a.seed);
        updatePlasmaBolt(a.halo, a.a, a.b, a.amp * 1.28, t + 0.008, a.seed + 7);
        a.core.mat.opacity = state.sparkBurst * a.core.opacityMult;
        a.halo.mat.opacity = state.sparkBurst * a.halo.opacityMult;
      }
      for (let i = 0; i < tipSprites.length; i++) {
        const p = 0.72 + 0.28 * Math.sin(t * 29.0 + i * 1.9);
        tipSprites[i].material.opacity = state.sparkBurst * p * 0.68;
        const sc = 0.014 + 0.007 * state.sparkBurst * p;
        tipSprites[i].scale.set(sc, sc, 1);
      }
    }

    // Subtle drifting water molecules on food edge (warning close-up + pull-out recap)
    const recapOp = Math.max(state.recapMolOpacity, state.warnEdgeMolOpacity * 0.78);
    recapMolGroup.visible = recapOp > 0.01;
    if (recapMolGroup.visible) {
      matRecapO.opacity = 0.88 * recapOp;
      matRecapH.opacity = 0.92 * recapOp;
      matRecapBond.opacity = 0.80 * recapOp;
      for (let i = 0; i < recapMols.length; i++) {
        const rm = recapMols[i];
        rm.mol.position.set(
          rm.basePos.x + Math.sin(t * 2.2 + rm.phase) * 0.008,
          rm.basePos.y + Math.cos(t * 2.6 + rm.phase) * 0.007,
          rm.basePos.z + Math.sin(t * 1.8 + rm.phase) * 0.004
        );
        rm.mol.rotation.set(
          Math.sin(t * 3.1 + rm.phase) * 0.5,
          t * 1.1 + rm.phase,
          Math.sin(t * 4.4 + rm.phase) * 0.65
        );
      }
    }
  }

  return { scene, applyState };
}
