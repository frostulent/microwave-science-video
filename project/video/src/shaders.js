// Custom GLSL shaders matching approved reference style (ref-1 through ref-5).
import * as THREE from "three";

const NOISE_GLSL = /* glsl */ `
float hash31(vec3 p) {
  p = fract(p * 0.1031);
  p += dot(p, p.zyx + 31.32);
  return fract((p.x + p.y) * p.z);
}
float vnoise(vec3 p) {
  vec3 i = floor(p);
  vec3 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(mix(hash31(i + vec3(0,0,0)), hash31(i + vec3(1,0,0)), f.x),
        mix(hash31(i + vec3(0,1,0)), hash31(i + vec3(1,1,0)), f.x), f.y),
    mix(mix(hash31(i + vec3(0,0,1)), hash31(i + vec3(1,0,1)), f.x),
        mix(hash31(i + vec3(0,1,1)), hash31(i + vec3(1,1,1)), f.x), f.y),
    f.z
  );
}
float fbm2(vec3 p) {
  return 0.62 * vnoise(p) + 0.38 * vnoise(p * 2.08 + vec3(3.7, 1.4, 2.1));
}
`;

// Distance-field thermal food shader (matches ref-1, ref-4, ref-5 iconic orange-red outer shell + deep ice-blue core)
// Operates in local food space centered at (0, 0, 0) where Three.js Y is up.
// Food dimensions (matching build_refs.py):
//   yBot = 0.075, ySideTop = 0.126, yApex = 0.138, radius = 0.081, lower bowl taper 0.76 -> 1.0 over bottom 0.020m
export function createFoodThermalMaterial({ isCutFace = false, isReflection = false } = {}) {
  return new THREE.ShaderMaterial({
    uniforms: {
      uHeatIntensity: { value: 1.0 },
      uConduction: { value: 0.16 },
      uEvening: { value: 0.0 },
      uPenetrationGlow: { value: 0.0 },
      uColdShade: { value: 0.0 },
      uSpinAngle: { value: 0.0 },
      uTime: { value: 0.0 },
      uAlpha: { value: isReflection ? 0.52 : 1.0 },
      uIsCutFace: { value: isCutFace ? 1.0 : 0.0 },
      uIsReflection: { value: isReflection ? 1.0 : 0.0 },
      uCenterXZ: { value: new THREE.Vector2(-0.065, 0.005) },
    },
    vertexShader: /* glsl */ `
      varying vec3 vLocalPos;
      varying vec3 vWorldPos;
      varying vec3 vWorldNormal;
      void main() {
        vLocalPos = position;
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldPos = wp.xyz;
        vWorldNormal = normalize(mat3(modelMatrix) * normal);
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uHeatIntensity;
      uniform float uConduction;
      uniform float uEvening;
      uniform float uPenetrationGlow;
      uniform float uColdShade;
      uniform float uSpinAngle;
      uniform float uTime;
      uniform float uAlpha;
      uniform float uIsCutFace;
      uniform float uIsReflection;
      uniform vec2 uCenterXZ;

      varying vec3 vLocalPos;
      varying vec3 vWorldPos;
      varying vec3 vWorldNormal;

      ${NOISE_GLSL}

      void main() {
        // Compute local radial/vertical distances to outer food skin
        float yBot = 0.075;
        float ySideTop = 0.126;
        float yApex = 0.138;
        float maxR = 0.081;

        float r = length(vLocalPos.xz);
        float y = vLocalPos.y;

        // Bowl-tapered outer radius matching build_refs.py
        float tBot = clamp((y - yBot) / 0.020, 0.0, 1.0);
        float wallR = maxR * (0.76 + 0.24 * sqrt(tBot));
        float uDome = clamp(r / maxR, 0.0, 1.0);
        float topY = ySideTop + (yApex - ySideTop) * (1.0 - pow(uDome, 2.15));

        float dSide = max(0.0, wallR - r);
        float dTop = max(0.0, topY - y);
        float dBot = max(0.0, (y - yBot) * 1.45);
        float dEdge = min(min(dSide, dTop), dBot);

        // Rotate sample coordinates around Y by uSpinAngle so food texture visibly rotates
        // even while the front cutaway slice stays cleanly facing the camera!
        float ca = cos(uSpinAngle);
        float sa = sin(uSpinAngle);
        vec3 spinPos = vec3(
          ca * vLocalPos.x - sa * vLocalPos.z,
          vLocalPos.y,
          sa * vLocalPos.x + ca * vLocalPos.z
        );

        float n1 = fbm2(spinPos * 62.0 + vec3(1.2, 0.4, 2.7));
        float n2 = vnoise(spinPos * 145.0 + vec3(-3.1, 1.8, 0.5));
        float grain = (n1 - 0.5) * 0.0082 + (n2 - 0.5) * 0.0028;

        // Subtle standing-wave heat hotspot modulation (fixed in world X space!)
        float swBoost = 0.5 + 0.5 * abs(sin((vWorldPos.x + 0.065) * 51.5));
        float localHotBand = 0.0170 + uConduction * 0.0075 + uEvening * 0.0028 * swBoost;

        float dPert = dEdge + grain;

        // Rich saturated thermal color ramp matched strictly to ref-1 / ref-4 / ref-5:
        vec3 colRim    = vec3(1.00, 0.64, 0.28);
        vec3 colHot    = vec3(1.00, 0.26, 0.05);
        vec3 colHotMid = vec3(0.92, 0.19, 0.04);
        vec3 colMargin = vec3(0.20, 0.04, 0.18);
        vec3 colBlueDk = vec3(0.04, 0.16, 0.56);
        vec3 colBlueHi = vec3(0.24, 0.46, 0.96);

        // Build thermal color
        vec3 thermal;
        if (dPert < 0.0045) {
          thermal = mix(colRim, colHot, smoothstep(0.0, 0.0045, dPert));
        } else if (dPert < localHotBand - 0.001) {
          float h = smoothstep(0.0045, localHotBand - 0.001, dPert);
          thermal = mix(colHot, colHotMid, h * 0.7) * (0.94 + 0.14 * n1);
        } else if (dPert < localHotBand + 0.0055) {
          float m = smoothstep(localHotBand - 0.001, localHotBand + 0.0055, dPert);
          thermal = mix(colHotMid, colMargin, m);
        } else {
          float c = smoothstep(localHotBand + 0.0055, localHotBand + 0.019, dPert);
          // Slight soft brightening right inside the cold core for crisp visual contrast (like ref-1/4)
          vec3 coreCol = mix(colBlueDk, colBlueHi, smoothstep(0.0, 0.75, c) * (0.72 + 0.28 * (1.0 - n2)));
          // Conduction warms margin slightly inward without erasing cold blue core
          coreCol = mix(coreCol, vec3(0.45, 0.22, 0.32), uConduction * (1.0 - smoothstep(0.0, 0.55, c)) * 0.55);
          thermal = mix(colMargin, coreCol, smoothstep(localHotBand + 0.004, localHotBand + 0.012, dPert));
        }

        // Top/outer curved surface receives soft warm directional shading
        vec3 N = normalize(vWorldNormal);
        vec3 L = normalize(vec3(0.25, 0.9, 0.55));
        float ndl = 0.72 + 0.28 * max(dot(N, L), 0.0);

        if (uIsCutFace > 0.5) {
          // Flat front cross-section: crisp vivid self-illuminated thermal read + tiny organic grain
          thermal *= (0.97 + 0.08 * n2);
        } else {
          // Outer domed food skin: warm orange top glowing cleanly with depth contour
          float rimWarm = 1.0 - smoothstep(0.0, 0.025, dEdge);
          thermal = mix(colHot * 0.95, colRim, rimWarm * 0.45 + max(N.y, 0.0) * 0.22);
          thermal *= ndl * (0.92 + 0.14 * n1);
          // Subtle cyan standing-wave kiss on outer skin during "few centimeters" beat
          thermal += vec3(0.18, 0.72, 1.0) * uPenetrationGlow * (0.35 + 0.65 * swBoost) * 0.35;
        }

        // Cold unheated food (Stage 2 Tour & Stage 3 Wave Path — NO orange glow, subtle 3D shading!)
        float cavShade = 0.45 + 0.55 * max(dot(N, normalize(vec3(-0.2, 0.85, 0.55))), 0.0);
        vec3 coldMat = vec3(0.055, 0.075, 0.115) * (0.80 + 0.35 * n1) * cavShade;
        // Subtle blue-steel bevel highlight on upper/outer edges of cold food
        vec3 V = normalize(cameraPosition - vWorldPos);
        float fres = pow(1.0 - abs(dot(N, V)), 2.8);
        float coldTopRim = (1.0 - smoothstep(0.0, 0.018, dEdge)) * 0.42;
        coldMat += vec3(0.14, 0.46, 0.88) * (fres * 0.55 + coldTopRim * (uIsCutFace > 0.5 ? 0.55 : 0.35));

        // Blend cold -> warm based on uHeatIntensity (and force cold during uColdShade)
        float heatMix = clamp(uHeatIntensity * (1.0 - uColdShade), 0.0, 1.0);
        vec3 finalCol = mix(coldMat, thermal, heatMix);

        // During early Stage 4 transition show vibrant cool-blue core with rich orange-red shell ramping up
        if (heatMix > 0.05 && heatMix < 0.95 && uIsCutFace > 0.5) {
          float rimMask = 1.0 - smoothstep(0.008, localHotBand + 0.005, dPert);
          vec3 coolBase = mix(colBlueDk, colBlueHi, smoothstep(0.0, 0.032, dPert));
          finalCol = mix(coolBase, thermal, clamp(heatMix * (0.65 + 0.45 * rimMask), 0.0, 1.0));
        }

        // Turntable reflection fade (crisp bright reflection just like Cycles refs!)
        float alpha = uAlpha;
        if (uIsReflection > 0.5) {
          float refR = length(vWorldPos.xz - uCenterXZ);
          float diskMask = 1.0 - smoothstep(0.125, 0.136, refR);
          float yFade = smoothstep(0.004, 0.058, vWorldPos.y);
          finalCol *= 0.92 * yFade;
          alpha = 0.78 * diskMask * yFade;
        }

        // Subtle vivid punch without clipping to pale pastel
        finalCol *= mix(1.0, 1.08, heatMix);

        gl_FragColor = vec4(finalCol, alpha);
      }
    `,
    transparent: isReflection,
    depthWrite: !isReflection,
  });
}

// Thin acrylic/glass Fresnel shell shader (fast, razor-sharp studio rim look, zero raytrace cost)
export function createFresnelGlassMaterial({
  tint = 0x5c98e0,
  rimColor = 0x8ec5ff,
  opacity = 0.25,
  rimPower = 2.6,
  doubleSide = false,
} = {}) {
  return new THREE.ShaderMaterial({
    uniforms: {
      uTint: { value: new THREE.Color(tint) },
      uRimColor: { value: new THREE.Color(rimColor) },
      uOpacity: { value: opacity },
      uRimPower: { value: rimPower },
    },
    vertexShader: /* glsl */ `
      varying vec3 vNormal;
      varying vec3 vViewPos;
      void main() {
        vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
        vViewPos = -mvPos.xyz;
        vNormal = normalize(normalMatrix * normal);
        gl_Position = projectionMatrix * mvPos;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uTint;
      uniform vec3 uRimColor;
      uniform float uOpacity;
      uniform float uRimPower;
      varying vec3 vNormal;
      varying vec3 vViewPos;
      void main() {
        vec3 N = normalize(vNormal);
        vec3 V = normalize(vViewPos);
        float ndv = abs(dot(N, V));
        float fres = pow(1.0 - ndv, uRimPower);
        vec3 col = mix(uTint * 0.28, uRimColor * 1.15, fres);
        float a = clamp(uOpacity * (0.18 + 0.92 * fres), 0.0, 0.85);
        gl_FragColor = vec4(col, a);
      }
    `,
    transparent: true,
    depthWrite: false,
    side: doubleSide ? THREE.DoubleSide : THREE.FrontSide,
  });
}

// Standing-wave 3D interference cross-section slice (procedural |sin(kx*x)*sin(ky*y)*sin(kz*z)|)
// Stationary in cavity space! Antinodes glow electric cyan; nodes remain completely dark/transparent.
export function createStandingWaveSliceMaterial() {
  return new THREE.ShaderMaterial({
    uniforms: {
      uOpacity: { value: 0.0 },
      uPulse: { value: 1.0 },
      uTime: { value: 0.0 },
      uColorCore: { value: new THREE.Color(0x88e6ff) },
      uColorOuter: { value: new THREE.Color(0x137bff) },
    },
    vertexShader: /* glsl */ `
      varying vec3 vWorldPos;
      varying vec2 vUv;
      void main() {
        vUv = uv;
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldPos = wp.xyz;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uOpacity;
      uniform float uPulse;
      uniform float uTime;
      uniform vec3 uColorCore;
      uniform vec3 uColorOuter;
      varying vec3 vWorldPos;
      varying vec2 vUv;
      void main() {
        // Cavity bounds (Three.js): X [-0.240, +0.110], Y [0.045, 0.275], Z [-0.165, +0.175]
        // Half-wavelength lambda/2 ~ 0.061m -> k = PI / 0.061 = 51.5 rad/m
        float k = 51.5;
        float sx = sin((vWorldPos.x + 0.240) * k);
        float sy = sin((vWorldPos.y - 0.045) * k * 0.85);
        float sz = sin((vWorldPos.z + 0.165) * k);
        float amp = abs(sx * sy * sz);

        // Soft antinode lobes, pure dark voids at nodes
        float lobe = smoothstep(0.18, 0.92, amp);
        float core = smoothstep(0.62, 0.98, amp);

        // Gentle border feathering inside slice plane
        float edgeX = smoothstep(0.0, 0.10, vUv.x) * smoothstep(1.0, 0.90, vUv.x);
        float edgeY = smoothstep(0.0, 0.12, vUv.y) * smoothstep(1.0, 0.88, vUv.y);
        float mask = edgeX * edgeY;

        vec3 col = mix(uColorOuter, uColorCore, core);
        float a = lobe * mask * uOpacity * uPulse * 0.34;
        gl_FragColor = vec4(col * (0.9 + 0.6 * core), a);
      }
    `,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
  });
}

// Traveling waveguide microwave pulse tube shader
export function createWaveTubeMaterial() {
  return new THREE.ShaderMaterial({
    uniforms: {
      uOpacity: { value: 0.0 },
      uProgress: { value: 1.0 },
      uPhase: { value: 0.0 },
      uColorCore: { value: new THREE.Color(0xe6f8ff) },
      uColorGlow: { value: new THREE.Color(0x1f9bff) },
      uSoftness: { value: 0.08 },
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      varying vec3 vNormal;
      varying vec3 vViewPos;
      void main() {
        vUv = uv;
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        vViewPos = -mv.xyz;
        vNormal = normalize(normalMatrix * normal);
        gl_Position = projectionMatrix * mv;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uOpacity;
      uniform float uProgress;
      uniform float uPhase;
      uniform vec3 uColorCore;
      uniform vec3 uColorGlow;
      uniform float uSoftness;
      varying vec2 vUv;
      varying vec3 vNormal;
      varying vec3 vViewPos;
      void main() {
        float head = 1.0 - smoothstep(uProgress - uSoftness, uProgress + 0.01, vUv.x);
        float pulse = 0.68 + 0.32 * sin(vUv.x * 28.0 - uPhase);
        float edge = pow(abs(dot(normalize(vNormal), normalize(vViewPos))), 0.65);
        vec3 col = mix(uColorGlow, uColorCore, edge * 0.85) * (0.85 + 0.65 * pulse);
        float a = head * uOpacity * (0.55 + 0.45 * pulse);
        gl_FragColor = vec4(col, a);
      }
    `,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
}

// Fast seamless brushed-steel cavity interior shader (zero tile seams, zero PMREM/PBR overhead on SwiftShader!)
// Renders dark anodized gunmetal + silky horizontal brushed streaks + soft orange food wash +
// stationary cyan standing-wave vertical pillars (matching ref-4 & ref-5 directly!).
export function createCavityWallMaterial(brushedTex) {
  return new THREE.ShaderMaterial({
    uniforms: {
      uMap: { value: brushedTex },
      uBlueLight: { value: 0.25 },
      uWarmLight: { value: 0.0 },
      uStandingWave: { value: 0.0 },
      uSparkLight: { value: 0.0 },
      uWallTint: { value: new THREE.Color(0.88, 0.92, 1.0) },
      uTime: { value: 0.0 },
    },
    vertexShader: /* glsl */ `
      varying vec3 vWorldPos;
      varying vec3 vWorldNormal;
      varying vec2 vUv;
      void main() {
        vUv = uv;
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldPos = wp.xyz;
        vWorldNormal = normalize(mat3(modelMatrix) * normal);
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform sampler2D uMap;
      uniform float uBlueLight;
      uniform float uWarmLight;
      uniform float uStandingWave;
      uniform float uSparkLight;
      uniform vec3 uWallTint;
      uniform float uTime;
      varying vec3 vWorldPos;
      varying vec3 vWorldNormal;
      varying vec2 vUv;
      void main() {
        // Subtle horizontal brushed sheen (seamless!)
        float grain = texture2D(uMap, vec2(vUv.x * 0.65, vUv.y * 0.85)).r;
        float brushed = 0.72 + (grain - 0.28) * 0.95;

        // Deep moody studio gunmetal base with gentle vignette toward outer edges
        vec3 cavCenter = vec3(-0.065, 0.160, 0.005);
        float dCav = length((vWorldPos - cavCenter) / vec3(0.24, 0.16, 0.24));
        vec3 base = vec3(0.012, 0.019, 0.032) * brushed * (1.15 - 0.42 * smoothstep(0.3, 1.35, dCav));

        // Broad soft overhead & side studio light sheen
        float topSheen = smoothstep(0.04, 0.28, vWorldPos.y) * 0.45 + 0.55;
        base += vec3(0.016, 0.028, 0.048) * topSheen * brushed;

        // Analytic soft orange-amber bounce glow radiating from hot food (-0.065, 0.115, 0.005)
        vec3 pFood = vWorldPos - vec3(-0.065, 0.115, 0.010);
        float gWarm = exp(-dot(pFood, pFood) * 28.0);
        float gWarmWide = exp(-dot(pFood, pFood) * 9.5);
        vec3 warmBounce = (vec3(0.75, 0.18, 0.03) * gWarm * 0.52 + vec3(0.38, 0.09, 0.02) * gWarmWide * 0.22) * uWarmLight * brushed;

        // Soft cool cyan wash from cavity microwaves & waveguide port (+0.110, 0.218, -0.025)
        vec3 pPort = vWorldPos - vec3(0.105, 0.215, -0.025);
        float gPort = exp(-dot(pPort, pPort) * 24.0);
        vec3 pLeft = vWorldPos - vec3(-0.14, 0.18, -0.04);
        float gBlue = exp(-dot(pLeft, pLeft) * 14.0);
        vec3 blueBounce = (vec3(0.10, 0.48, 0.98) * gBlue * 0.34 + vec3(0.24, 0.72, 1.0) * gPort * 0.58) * uBlueLight * brushed;

        // Stationary vertical standing-wave antinode columns on back/side walls (matches ref-4 & ref-5!)
        // Exact fixed spatial wavelength: lambda/2 ~ 0.061m -> k = 51.5 rad/m
        float colWave = abs(sin((vWorldPos.x + 0.240) * 51.5));
        float colPillar = pow(colWave, 2.2);
        float yMask = smoothstep(0.045, 0.11, vWorldPos.y) * smoothstep(0.285, 0.22, vWorldPos.y);
        float backMask = smoothstep(0.05, -0.14, vWorldPos.z);
        float pulse = 0.90 + 0.10 * sin(uTime * 5.2);
        vec3 swPillar = vec3(0.08, 0.46, 0.95) * colPillar * yMask * backMask * uStandingWave * pulse * 0.36;

        // Crisp local blue-white flash on cavity walls during fork plasma arcs (Stage 5)
        vec3 pTip = vWorldPos - vec3(0.015, 0.178, 0.018);
        float gSpark = exp(-dot(pTip, pTip) * 22.0);
        vec3 sparkBounce = vec3(0.28, 0.68, 1.0) * gSpark * uSparkLight * 0.48;

        vec3 col = (base + warmBounce + blueBounce + swPillar + sparkBounce) * uWallTint;
        gl_FragColor = vec4(col, 1.0);
      }
    `,
  });
}

// Soft feathered studio floor shader (deep #04060a void + sleek orange/blue reflective light puddles)
export function createStudioFloorMaterial() {
  return new THREE.ShaderMaterial({
    uniforms: {
      uOrange: { value: 1.0 },
      uBlue: { value: 0.1 },
    },
    vertexShader: /* glsl */ `
      varying vec3 vWorldPos;
      void main() {
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldPos = wp.xyz;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uOrange;
      uniform float uBlue;
      varying vec3 vWorldPos;
      void main() {
        vec2 p = vWorldPos.xz;
        float dist = length(p);
        float vig = 1.0 - smoothstep(0.65, 2.8, dist);

        // Subtle cool graphite floor sheen under the machine
        vec3 base = vec3(0.015, 0.022, 0.036) * vig;

        // Soft glossy puddle directly in front-left under the glass door/cavity
        vec2 pFood = (p - vec2(-0.04, 0.42)) / vec2(0.24, 0.36);
        float gFood = exp(-dot(pFood, pFood) * 1.65);

        vec2 pCavity = (p - vec2(-0.06, 0.48)) / vec2(0.46, 0.56);
        float gCavity = exp(-dot(pCavity, pCavity) * 1.35);

        // Cool rim puddle extending under left open door during Tour (matches ref-2!)
        vec2 pDoor = (p - vec2(-0.42, 0.56)) / vec2(0.38, 0.42);
        float gDoor = exp(-dot(pDoor, pDoor) * 1.65);

        // Right electronics cool reflection
        vec2 pRight = (p - vec2(0.24, 0.46)) / vec2(0.26, 0.36);
        float gRight = exp(-dot(pRight, pRight) * 1.6);

        // Subtle dark rectangular chassis contact shadow right under [x:-0.26..+0.26, z:-0.20..+0.20]
        float shX = smoothstep(0.30, 0.24, abs(p.x));
        float shZ = smoothstep(0.24, 0.17, abs(p.y));
        float contactShadow = 1.0 - 0.72 * shX * shZ;

        vec3 orangeGlow = vec3(0.95, 0.26, 0.04) * gFood * 0.48 * uOrange;
        vec3 blueGlow =
          vec3(0.08, 0.42, 0.92) * gCavity * 0.40 * uBlue +
          vec3(0.26, 0.58, 0.98) * gDoor * 0.36 * uBlue +
          vec3(0.22, 0.56, 0.96) * gRight * 0.28 * uBlue;

        vec3 col = vec3(0.0012, 0.0018, 0.0030) + (base * 1.45 + orangeGlow + blueGlow) * contactShadow;
        // Blend smoothly to exact linear #04060a studio backdrop far out (zero horizon seam!)
        col = mix(vec3(0.0012, 0.0018, 0.0030), col, smoothstep(2.6, 0.55, dist));

        gl_FragColor = vec4(col, 1.0);
      }
    `,
  });
}

// Feathered Fresnel optical magnifier bubble for Stage 4 water molecule cluster (zero hard border!)
export function createMicroBubbleMaterial() {
  return new THREE.ShaderMaterial({
    uniforms: {
      uOpacity: { value: 0.0 },
    },
    vertexShader: /* glsl */ `
      varying vec3 vNormal;
      varying vec3 vViewPos;
      void main() {
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        vViewPos = -mv.xyz;
        vNormal = normalize(normalMatrix * normal);
        gl_Position = projectionMatrix * mv;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uOpacity;
      varying vec3 vNormal;
      varying vec3 vViewPos;
      void main() {
        float ndv = abs(dot(normalize(vNormal), normalize(vViewPos)));
        // Ultra-delicate feathered glass lens rim (zero hard 2D border!)
        float rim = pow(1.0 - ndv, 4.4) * 0.55;
        float veil = 0.025;
        vec3 col = mix(vec3(0.28, 0.58, 1.0), vec3(0.68, 0.88, 1.0), rim);
        float a = (veil + rim * 0.24) * uOpacity;
        gl_FragColor = vec4(col, a);
      }
    `,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
}
