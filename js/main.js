import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { BaglioreMorbido, UscitaUniverso } from './bagliore.js';
import { store, load, COSMO, fetchJson, startCosmo, addCosmoPersons } from './store.js';
import { loadIndexDb3, loadChunkDb3 } from './db3.js';
import { costruisciPaesi, nomePaese, bandiera } from './paesi.js';
import { computeUniverse, computeCosmo, cosmoGalaxies, raggioGalassia, surnameKey, mulberry32, hashStr } from './layout.js';
import { initUI } from './ui.js';
import { t, lang, applyI18n } from './i18n.js';
import { T, pannello } from './regola.js';
applyI18n();

// ------------------------------------------------------------------ scena
const canvas = document.getElementById('scene');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance' });
// qualità adattiva: si parte da 1.5x sui display densi e si scende/risale in base ai fotogrammi reali
const BASE_PR = Math.min(devicePixelRatio || 1, 2);
let qualScale = Math.min(1, 1.5 / BASE_PR);
const pixelRatioNow = () => Math.max(0.75, BASE_PR * qualScale);
renderer.setPixelRatio(pixelRatioNow());
renderer.setSize(innerWidth, innerHeight);
// nessun tone mapping: la luce additiva resta della tinta della stella o della galassia
// invece di essere schiarita verso il bianco
renderer.toneMapping = THREE.NoToneMapping;
renderer.toneMappingExposure = 1;

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x02030a);
const camera = new THREE.PerspectiveCamera(55, innerWidth / innerHeight, 0.1, 12000);
camera.position.set(0, 260, 560);

// ------------------------------------------------------------------ sfondo del cosmo
// Rumore a valori 3D veloce e deterministico, condiviso da sfondo e nebulose.
function rumore3(rnd) {
  const tab = new Float32Array(4096);
  for (let i = 0; i < 4096; i++) tab[i] = rnd();
  const h3 = (x, y, z) => tab[(Math.imul(x, 374761393) ^ Math.imul(y, 668265263) ^ Math.imul(z, 1274126177)) & 4095];
  const vn = (x, y, z) => {
    const xi = Math.floor(x), yi = Math.floor(y), zi = Math.floor(z);
    let fx = x - xi, fy = y - yi, fz = z - zi;
    fx = fx * fx * (3 - 2 * fx); fy = fy * fy * (3 - 2 * fy); fz = fz * fz * (3 - 2 * fz);
    const c000 = h3(xi, yi, zi), c100 = h3(xi + 1, yi, zi), c010 = h3(xi, yi + 1, zi), c110 = h3(xi + 1, yi + 1, zi);
    const c001 = h3(xi, yi, zi + 1), c101 = h3(xi + 1, yi, zi + 1), c011 = h3(xi, yi + 1, zi + 1), c111 = h3(xi + 1, yi + 1, zi + 1);
    const x00 = c000 + (c100 - c000) * fx, x10 = c010 + (c110 - c010) * fx;
    const x01 = c001 + (c101 - c001) * fx, x11 = c011 + (c111 - c011) * fx;
    const y0 = x00 + (x10 - x00) * fy, y1 = x01 + (x11 - x01) * fy;
    return y0 + (y1 - y0) * fz;
  };
  const fbm = (x, y, z, oct) => {
    let a = 0.5, s = 0, n = 0;
    for (let i = 0; i < oct; i++) { s += a * vn(x, y, z); n += a; x = x * 2.03 + 1.7; y = y * 2.03 + 0.9; z = z * 2.03 + 4.1; a *= 0.5; }
    return s / n;
  };
  return { vn, fbm };
}

// Una mappa equirettangolare generata una volta sola: fondo blu notte, nubi tenui e una
// Via Lattea di traverso con il suo nucleo caldo e le fenditure di polvere. Costa un campione
// per pixel a ogni fotogramma, molto meno di un rumore procedurale acceso in shader.
function makeSkyMap(W = 2048, H = 1024) {
  const { fbm } = rumore3(mulberry32(20261231));
  // piano della Via Lattea: attraversa il cielo in diagonale passando vicino al centro della vista
  let nx = 0.536, ny = 0.740, nz = -0.407;
  const nl = Math.hypot(nx, ny, nz); nx /= nl; ny /= nl; nz /= nl;
  // nucleo galattico basso verso destra, dove la fascia è più luminosa e calda
  let cx = 0.844, cy = -0.470, cz = 0.258;
  const cd = cx * nx + cy * ny + cz * nz; cx -= cd * nx; cy -= cd * ny; cz -= cd * nz;
  const clen = Math.hypot(cx, cy, cz); cx /= clen; cy /= clen; cz /= clen;
  const vx = ny * cz - nz * cy, vy = nz * cx - nx * cz, vz = nx * cy - ny * cx;
  const LUT_MAX = 0.08, LUT_N = 4096, lut = new Uint8Array(LUT_N + 1);
  for (let i = 0; i <= LUT_N; i++) {
    const l = LUT_MAX * i / LUT_N;
    const s = l <= 0.0031308 ? 12.92 * l : 1.055 * Math.pow(l, 1 / 2.4) - 0.055;
    lut[i] = Math.max(0, Math.min(255, Math.round(s * 255)));
  }
  const enc = l => lut[Math.max(0, Math.min(LUT_N, Math.round(l / LUT_MAX * LUT_N)))];
  const data = new Uint8Array(W * H * 4);
  let dither = 987654321;
  const smooth = (a, b, x) => { const k = Math.max(0, Math.min(1, (x - a) / (b - a))); return k * k * (3 - 2 * k); };
  for (let y = 0; y < H; y++) {
    const lat = (y + 0.5) / H * Math.PI - Math.PI / 2, sl = Math.sin(lat), clat = Math.cos(lat);
    for (let x = 0; x < W; x++) {
      const lon = (x + 0.5) / W * Math.PI * 2 - Math.PI;
      const dx = Math.cos(lon) * clat, dy = sl, dz = Math.sin(lon) * clat;
      // fondo: blu notte profondo
      let r = 0.0009, g = 0.0013, b = 0.0032;
      // nebulose diffuse ovunque: tre strati di nubi con tinte diverse (azzurre, viola, verde-acqua)
      // così il cosmo non è mai nero piatto, in nessuna direzione si guardi
      const h1 = fbm(dx * 1.35 + 4.0, dy * 1.35 + 12.0, dz * 1.35 + 6.0, 4);
      const h2 = fbm(dx * 2.6 + 17.0, dy * 2.6 + 3.0, dz * 2.6 + 9.0, 4);
      const h3 = fbm(dx * 4.3 + 7.0, dy * 4.3 + 21.0, dz * 4.3 + 13.0, 3);
      const v1 = smooth(0.34, 0.78, h1), v2 = smooth(0.40, 0.82, h2), v3 = smooth(0.46, 0.86, h3);
      const fil2 = v2 * (0.30 + 0.70 * v3);
      r += 0.0072 * v1 + 0.0125 * fil2 + 0.0028 * v3;
      g += 0.0096 * v1 + 0.0046 * fil2 + 0.0076 * v3;
      b += 0.0198 * v1 + 0.0120 * fil2 + 0.0170 * v3;
      // rare velature calde, appena accennate
      const h4 = fbm(dx * 1.9 + 31.0, dy * 1.9 + 7.0, dz * 1.9 + 23.0, 3);
      const v4 = smooth(0.54, 0.88, h4);
      r += 0.0050 * v4; g += 0.0030 * v4; b += 0.0016 * v4;
      // Via Lattea: distanza dal piano, coordinate lungo la fascia
      const bb = dx * nx + dy * ny + dz * nz;
      const cc = dx * cx + dy * cy + dz * cz;
      const vv = dx * vx + dy * vy + dz * vz;
      const l = Math.atan2(vv, cc);
      const core = Math.exp(-l * l * 1.35);
      const warp = fbm(dx * 2.1 + 3.1, dy * 2.1 + 7.7, dz * 2.1 + 1.3, 3);
      const bw = bb + 0.018 * Math.sin(l * 2.2) + 0.07 * (warp - 0.5);
      const w = 0.15 + 0.15 * core;
      const body = Math.exp(-(bw * bw) / (w * w));
      const cl1 = fbm(dx * 4.6 + 1.7, dy * 4.6 + 9.2, dz * 4.6 + 4.5, 4);
      const gr = fbm(dx * 17.0 + 5.0, dy * 17.0 + 2.0, dz * 17.0 + 7.0, 2);
      let lum = body * (0.30 + 1.2 * cl1 * cl1) * (0.55 + 0.75 * gr) * (0.36 + 1.15 * core);
      const rf = fbm(dx * 6.8 + 5.5, dy * 6.8 + 1.1, dz * 6.8 + 8.3, 3);
      const rift = Math.exp(-Math.pow(bw / (0.028 + 0.03 * core), 2)) * smooth(0.42, 0.72, rf);
      const dust = smooth(0.52, 0.78, fbm(dx * 10.5 + 9.0, dy * 10.5 + 3.0, dz * 10.5 + 6.0, 2)) * body;
      lum *= (1 - 0.8 * rift) * (1 - 0.5 * dust);
      const warm = core * 0.85;
      r += lum * 0.031 * (0.50 + 0.50 * warm);
      g += lum * 0.031 * (0.62 + 0.20 * warm);
      b += lum * 0.031 * (1.00 - 0.44 * warm);
      // dithering prima di quantizzare in 8 bit
      dither = (Math.imul(dither, 1664525) + 1013904223) >>> 0;
      const d = ((dither >>> 8) / 16777216 - 0.5) * 0.00012;
      const k = (y * W + x) * 4;
      data[k] = enc(r + d); data[k + 1] = enc(g + d); data[k + 2] = enc(b + d); data[k + 3] = 255;
    }
  }
  const tex = new THREE.DataTexture(data, W, H, THREE.RGBAFormat, THREE.UnsignedByteType);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping; tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.minFilter = THREE.LinearFilter; tex.magFilter = THREE.LinearFilter;
  tex.generateMipmaps = false;
  tex.needsUpdate = true;
  return tex;
}
const skyMat = new THREE.ShaderMaterial({
  uniforms: { uMap: { value: makeSkyMap() } },
  side: THREE.BackSide, depthWrite: false, depthTest: false,
  vertexShader: /* glsl */`
    varying vec3 vDir;
    void main() { vDir = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
  fragmentShader: /* glsl */`
    uniform sampler2D uMap;
    varying vec3 vDir;
    void main() {
      vec3 d = normalize(vDir);
      vec2 uv = vec2(atan(d.z, d.x) * 0.15915494 + 0.5, asin(clamp(d.y, -1.0, 1.0)) * 0.31830989 + 0.5);
      vec3 col = texture2D(uMap, uv).rgb;
      // dithering finale contro le fasce di colore nel buio
      float n = fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453);
      col += (n - 0.5) * 0.00016;
      gl_FragColor = vec4(max(col, 0.0), 1.0);
    }`,
});
const skyBackdrop = new THREE.Mesh(new THREE.SphereGeometry(50, 48, 24), skyMat);
skyBackdrop.frustumCulled = false;
skyBackdrop.renderOrder = -100;
scene.add(skyBackdrop);

const controls = new OrbitControls(camera, renderer.domElement);
controls.enableDamping = true;
controls.dampingFactor = 0.06;
controls.minDistance = 2;
controls.maxDistance = 2600;
controls.rotateSpeed = 0.5;
controls.zoomToCursor = true;        // la rotella va verso il punto sotto il mouse
controls.screenSpacePanning = true;
controls.zoomSpeed = 1.3;

const composer = new EffectComposer(renderer);
composer.addPass(new RenderPass(scene, camera));
const bloom = new BaglioreMorbido(new THREE.Vector2(innerWidth, innerHeight), 0.8, 0.32, 0.18, 6);
composer.addPass(bloom);
composer.addPass(new UscitaUniverso(0.62));

const shared = {
  uTime: { value: 0 },
  uPaese: { value: -1 },     // indice del paese scelto nella tendina (-1 = tutti)
  uMondo: { value: 1 },      // 1 vicino; da lontanissimo (tutti i paesi) i punti minimi si attenuano
  uYear: { value: 9999 },
  uScale: { value: 1 },
  uFocus: { value: -1 },   // galassia messa a fuoco (-1 = tutte)
  uFocusEnd: { value: -1 }, // ultima galassia del gruppo a fuoco (un cluster ne ha più d'una)
  uFocusMix: { value: 0 },
  uView: { value: 1e9 },
  uEspo: { value: 1 }, // esposizione automatica: scende dove le stelle si ammassano sullo schermo
  uStelle: { value: 0.98 }, uStelleMin: { value: 0.45 }, uDimStelle: { value: 3 }, uAloni: { value: 0.79 },
  uBrillio: { value: 0.6 }, uBrillioVel: { value: 0.55 }, uCalo: { value: 0.25 }, uPolvere: { value: 1 },   // oltre questa distanza dalla camera le cose sfumano e spariscono // 0 = tutte visibili, 1 = solo quella a fuoco
};
function updateScale() {
  const v = new THREE.Vector2();
  renderer.getDrawingBufferSize(v);
  shared.uScale.value = v.y * 0.22;
}
updateScale();

// ------------------------------------------------------------------ texture
function canvasTex(size, draw) {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  draw(c.getContext('2d'), size);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
const glowTex = canvasTex(128, (g, s) => {
  const gr = g.createRadialGradient(s / 2, s / 2, 0, s / 2, s / 2, s / 2);
  gr.addColorStop(0, 'rgba(255,255,255,1)');
  gr.addColorStop(0.15, 'rgba(255,255,255,0.7)');
  gr.addColorStop(0.45, 'rgba(255,255,255,0.15)');
  gr.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = gr; g.fillRect(0, 0, s, s);
});
// nebulosa procedurale: nubi e filamenti sfrangiati, non una macchia tonda
const nebulaTex = (() => {
  const S = 256;
  const c = document.createElement('canvas'); c.width = c.height = S;
  const g = c.getContext('2d');
  const img = g.createImageData(S, S);
  const { fbm } = rumore3(mulberry32(7421));
  const rnd = mulberry32(99);
  const smooth = (a, b, x) => { const k = Math.max(0, Math.min(1, (x - a) / (b - a))); return k * k * (3 - 2 * k); };
  for (let y = 0; y < S; y++) {
    const ny = (y + 0.5) / S * 2 - 1;
    for (let x = 0; x < S; x++) {
      const nx = (x + 0.5) / S * 2 - 1;
      const rr = Math.hypot(nx, ny);
      // dominio deformato: dà filamenti e bordi irregolari
      const wx = nx + 0.42 * (fbm(nx * 2.2 + 3.1, ny * 2.2 + 1.7, 0.5, 3) - 0.5);
      const wy = ny + 0.42 * (fbm(nx * 2.2 + 8.4, ny * 2.2 + 6.2, 2.5, 3) - 0.5);
      const f1 = fbm(wx * 3.1 + 1.0, wy * 3.1 + 5.0, 4.0, 4);
      const f2 = fbm(wx * 6.6 + 9.0, wy * 6.6 + 2.0, 7.0, 3);
      const cresta = 1 - Math.abs(2 * f2 - 1);
      const nube = smooth(0.30, 0.78, f1);
      const filo = 0.30 + 0.70 * cresta * cresta;
      const bordo = 1 - smooth(0.55, 1.0, rr);
      const grana = 0.82 + 0.36 * rnd();
      const a = Math.max(0, Math.min(1, nube * filo * bordo * grana * 1.25));
      const k = (y * S + x) * 4;
      img.data[k] = img.data[k + 1] = img.data[k + 2] = 255;
      img.data[k + 3] = Math.round(a * 255);
    }
  }
  g.putImageData(img, 0, 0);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
})();
const ringTex = canvasTex(128, (g, s) => {
  g.strokeStyle = 'rgba(255,255,255,0.9)'; g.lineWidth = 3;
  g.beginPath(); g.arc(s / 2, s / 2, s * 0.42, 0, Math.PI * 2); g.stroke();
  g.strokeStyle = 'rgba(255,255,255,0.25)'; g.lineWidth = 8;
  g.beginPath(); g.arc(s / 2, s / 2, s * 0.42, 0, Math.PI * 2); g.stroke();
});

// ------------------------------------------------------------------ shader
const starMat = new THREE.ShaderMaterial({
  uniforms: shared,
  vertexShader: /* glsl */`
    attribute float aSize; attribute vec3 aColor; attribute float aPulse; attribute float aDeath; attribute float aPhase; attribute float aGal; attribute float aSolo; attribute float aPaese;
    uniform float uPaese;
    uniform float uTime; uniform float uYear; uniform float uScale; uniform float uFocus; uniform float uFocusEnd; uniform float uFocusMix; uniform float uView;
    uniform float uStelle; uniform float uStelleMin; uniform float uDimStelle; uniform float uEspo;
    uniform float uBrillio; uniform float uBrillioVel; uniform float uCalo; uniform float uMondo;
    varying vec3 vColor; varying float vAlpha; varying float vSpike;
    void main() {
      vec4 mv = modelViewMatrix * vec4(position, 1.0);
      float appear = clamp((uYear - aDeath) * 1.5 + 1.0, 0.0, 1.0);
      if (aGal < uFocus - 0.5 || aGal > uFocusEnd + 0.5) appear *= 1.0 - uFocusMix;
      appear *= 1.0 - smoothstep(uView * 0.6, uView, -mv.z);
      if (uPaese >= 0.0 && aPaese >= 0.0 && abs(aPaese - uPaese) > 0.5) appear = 0.0;
      float tw = 0.92 + 0.08 * sin(uTime * 1.3 + aPhase * 7.0);
      float pulse = aPulse * (0.5 + 0.5 * sin(uTime * 2.2 + aPhase));
      float s = aSize * (tw + pulse * 0.9) * appear * uDimStelle;
      // da lontano il punto non scende sotto 2.5 px: allora la sua luce si divide sull'area,
      // così centinaia di stelle lontane non si sommano in una palla bianca
      float raw = s * uScale / -mv.z;
      gl_PointSize = s > 0.0 ? clamp(raw, 2.5, 160.0) : 0.0;
      float k = clamp(raw / 2.5, 0.0, 1.0);
      // i raggi di diffrazione spettano solo alle stelle davvero brillanti
      float bri = smoothstep(2.4, 9.0, s);
      vSpike = bri * bri;
      // il colore resta quello semantico dell'età: solo il brillio accende la luce
      vColor = aColor * (1.0 + pulse * 0.7);
      // brillio: la luce trema in modo irregolare (tre onde con velocità diverse per ogni stella)
      float tb = uTime * uBrillioVel;
      float sc = 0.5 * sin(tb * 2.9 + aPhase * 13.0) + 0.3 * sin(tb * 6.7 + aPhase * 31.0) + 0.2 * sin(tb * 11.3 + aPhase * 5.0);
      // le stelle vicine brillano di più, quelle lontane si spengono piano verso il fondo
      float lont = smoothstep(0.0, uView * 0.6, -mv.z);
      float calo = 1.0 - uCalo * lont;
      float trema = 1.0 + uBrillio * sc;
      // le stelle senza famiglia da lontano si fanno da parte: si devono vedere le galassie
      float solo = 1.0 - aSolo * 0.8 * smoothstep(2500.0, 15000.0, -mv.z);
      vAlpha = solo * appear * max(k, uStelleMin) * uStelle * calo * max(trema, 0.0) * uEspo;
      gl_Position = projectionMatrix * mv;
    }`,
  fragmentShader: /* glsl */`
    varying vec3 vColor; varying float vAlpha; varying float vSpike;
    void main() {
      vec2 p = gl_PointCoord - 0.5;
      float d = length(p) * 2.0;
      if (d > 1.0) discard;
      float core = smoothstep(0.30, 0.0, d);
      float glow = exp(-d * d * 8.0) * 0.50;
      float halo = exp(-d * d * 2.4) * 0.11;
      // raggio morbido: si assottiglia verso i bordi invece di restare una croce netta
      float raggio = max(0.0, 1.0 - abs(p.x) * 34.0) + max(0.0, 1.0 - abs(p.y) * 34.0);
      float spikes = raggio * (1.0 - d) * (1.0 - d) * 0.55 * vSpike;
      // tutto deve spegnersi prima del bordo del punto, se no con i colori forti si vede il quadratino
      float edge = 1.0 - smoothstep(0.45, 1.0, d);
      float shape = (core * 1.45 + glow + halo + spikes) * edge;
      float a = shape * vAlpha;
      // tutta la stella, nucleo compreso, conserva la sua tinta: niente bianco che mangia il colore
      gl_FragColor = vec4(min(vColor * shape * edge * vAlpha, vec3(2.2)), a);
    }`,
  transparent: true, depthWrite: false, depthTest: false, blending: THREE.AdditiveBlending,
});

// alone di ogni galassia, tutti in un solo oggetto: più membri = più grande e più luminoso.
// Si spegne avvicinandosi (lì parlano le stelle) e appare con l'anno della prima morte.
const haloMat = new THREE.ShaderMaterial({
  uniforms: { uScale: shared.uScale, uYear: shared.uYear, uFocus: shared.uFocus, uFocusEnd: shared.uFocusEnd, uFocusMix: shared.uFocusMix, uView: shared.uView, uAloni: shared.uAloni, uMondo: shared.uMondo, uPaese: shared.uPaese, uTime: shared.uTime, uEspo: shared.uEspo },
  vertexShader: /* glsl */`
    attribute float aR; attribute float aLight; attribute float aFirst; attribute vec3 aColor; attribute float aGal; attribute float aPaese; attribute float aM; attribute float aArms;
    uniform float uPaese;
    uniform float uScale; uniform float uYear; uniform float uFocus; uniform float uFocusEnd; uniform float uFocusMix; uniform float uView; uniform float uAloni; uniform float uMondo; uniform float uTime; uniform float uEspo;
    varying vec3 vColor; varying float vAng; varying float vArms; varying float vSquash;
    void main() {
      float rag = fract(sin(aGal * 12.9898) * 43758.5453);
      vAng = rag * 3.14159;
      vArms = max(2.0, aArms);
      // ogni galassia vista con la sua inclinazione: di faccia, di tre quarti o quasi di taglio
      vSquash = mix(0.30, 0.95, fract(sin(aGal * 57.31) * 43758.5453));
      vec4 mv = modelViewMatrix * vec4(position, 1.0);
      float d = -mv.z;
      float appear = clamp((uYear - aFirst) * 0.6 + 0.2, 0.0, 1.0);
      if (aGal < uFocus - 0.5 || aGal > uFocusEnd + 0.5) appear *= 1.0 - uFocusMix;
      if (uPaese >= 0.0 && aPaese >= 0.0 && abs(aPaese - uPaese) > 0.5) appear = 0.0;
      float near = clamp((d - aR * 4.0) / (aR * 10.0), 0.0, 1.0);
      float view = 1.0 - smoothstep(uView * 0.6, uView, d);
      near *= step(0.001, view);
      float px = aR * 4.0 * uScale / max(d, 1.0);
      // più membri = disco più grande: le famiglie piccole restano piccole, le grandi si vedono da lontano
      float minPx = 4.0 + 21.0 * aLight * aLight;
      // da lontano le famiglie di poche persone si spengono: restano le galassie che contano
      // da un paese intero ~30 membri, da un terzo ~4, più vicino tutte
      float conta = sqrt(aM) * 14000.0 / max(d, 1.0);
      appear *= smoothstep(0.7, 1.0, conta);
      gl_PointSize = appear * near > 0.0 ? clamp(px, minPx, 256.0) : 0.0;
      // un alone più piccolo del minimo: la sua luce si divide sull'area (da lontanissimo)
      float kp = clamp(px / minPx, 0.0, 1.0);
      // da lontano la galassia è un piccolo faro: più membri, più grande e più luce
      vColor = aColor * max(aLight, 0.6) * appear * near * uAloni * view * mix(uMondo, 1.0, kp * kp) * mix(0.9, 1.0, kp) * mix(max(aLight * aLight, 0.8), 1.0, kp);
      // la luce vibra piano: due onde lente e sfasate per ogni galassia, come stelle viste attraverso l'aria
      float h1 = fract(sin(aGal * 78.233) * 43758.5453), h2 = fract(sin(aGal * 39.425) * 24634.6345);
      float vib = sin(uTime * (0.5 + 0.7 * h1) + h2 * 6.2832) * sin(uTime * (0.21 + 0.3 * h2) + h1 * 6.2832);
      vColor *= 1.0 + 0.5 * vib;
      // da lontano nessuna galassia supera una luce fissa: dove sono tante (Germania) non diventano una macchia bianca
      vColor = min(vColor, vec3(mix(0.6, 1.0, kp))) * uEspo;
      gl_Position = projectionMatrix * mv;
    }`,
  fragmentShader: /* glsl */`
    varying vec3 vColor; varying float vAng; varying float vArms; varying float vSquash;
    void main() {
      // una galassia si riconosce da una stella: disco inclinato, nucleo caldo, bracci a spirale logaritmica
      vec2 q = gl_PointCoord - 0.5;
      float c = cos(vAng), s = sin(vAng);
      q = vec2(c * q.x - s * q.y, s * q.x + c * q.y);
      q.y /= mix(0.5, vSquash, 0.75);
      float r = length(q) * 2.0;
      if (r > 1.0) discard;
      float th = atan(q.y, q.x);
      // bracci a spirale: luminosi al centro (niente buco nero) e via via più aperti verso il bordo
      float phase = vArms * th - 6.5 * r * (1.0 + 0.45 * r);
      float braccio = pow(0.5 + 0.5 * cos(phase), 1.4);
      float bordo = sqrt(max(0.0, 1.0 - r));
      float disco = exp(-r * r * 2.3) * bordo * (0.34 + 0.82 * braccio) * 0.76;
      float nucleo = exp(-r * r * 38.0) * 0.58;
      // stesso colore della galassia, solo un po' più vivo al centro: mai bianco
      vec3 col = vColor * (disco + nucleo * 1.15);
      gl_FragColor = vec4(col, disco + nucleo);
    }`,
  transparent: true, depthWrite: false, depthTest: false, blending: THREE.AdditiveBlending,
});
const DETAILED = 120; // galassie con polvere e nebulose vere (le più grandi)

function dustMaterial(appear) {
  return new THREE.ShaderMaterial({
    uniforms: { uScale: shared.uScale, uAppear: appear, uPolvere: shared.uPolvere },
    vertexShader: /* glsl */`
      attribute float aSize; attribute vec3 aColor;
      uniform float uScale; uniform float uAppear; uniform float uPolvere;
      varying vec3 vColor;
      void main() {
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        float raw = aSize * uScale / -mv.z;
        gl_PointSize = aSize > 0.0 ? clamp(raw, 1.0, 60.0) : 0.0;
        float k = clamp(raw, 0.0, 1.0);
        vColor = aColor * uAppear * k * k * uPolvere;
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: /* glsl */`
      varying vec3 vColor;
      void main() {
        float d = length(gl_PointCoord - 0.5) * 2.0;
        if (d > 1.0) discard;
        float a = (exp(-d * d * 8.0) * 0.85 + exp(-d * d * 2.2) * 0.20) * (1.0 - d);
        gl_FragColor = vec4(vColor * a, a);
      }`,
    transparent: true, depthWrite: false, depthTest: false, blending: THREE.AdditiveBlending,
  });
}

// ------------------------------------------------------------------ sfondo
const backdrop = new THREE.Group();
scene.add(backdrop);
// nessuno sfondo finto: nel cielo ci sono solo stelle di persone e le loro galassie

// ------------------------------------------------------------------ universo
const gN = g => g.n ?? g.members.length;   // persone della galassia, anche quelle non ancora scaricate
// cosmo: galassie fatte una volta, galassia di ogni persona caricata, pezzi già scaricati
let CG = null, galOfPerson = [];
let GC = new Float32Array(0), GR = new Float32Array(0), GP = new Int16Array(0); // centri e raggi delle galassie, per i giri veloci
let U = null;              // risultato di computeUniverse
let uni = null;            // gruppo con gli oggetti del cielo
let haloGeoG = null, starGeo, starPoints, linesGeo, planetGeo, planetData = [];
// persone accese dalla ricerca (omonimi): pulsano e mostrano il nome
let evidIds = new Set(), evid = [];
function applyEvid() {
  if (!starGeo) return;
  const a = starGeo.getAttribute('aPulse');
  for (const i of evid) if (U.stars[i]) a.array[i] = U.stars[i].pulse;
  evid = evidIds.size ? U.stars.filter(s => evidIds.has(s.id)).map(s => s.index) : [];
  for (const i of evid) a.array[i] = 1;
  a.needsUpdate = true;
}
let worldPos = new Float32Array(0);
let basePos = new Float32Array(0);
let anim = null;           // { from, to, t0 }
let posDirty = true;       // posizioni da ricaricare sulla GPU
let galaxyObjs = [];       // per galassia: { appear, nebulae: [sprite], core } o null se senza dettagli
let detailedObjs = [];
let linesObj = null;
let ultimeLinee = -1;
let universeRadius = 600;
let selected = -1, hovered = -1;
const flashes = new Map(); // indice -> tempo di inizio
const clock = new THREE.Clock();

const selRing = new THREE.Sprite(new THREE.SpriteMaterial({
  map: ringTex, color: 0xf2c879, transparent: true, depthWrite: false, depthTest: false, blending: THREE.AdditiveBlending,
}));
selRing.visible = false;
scene.add(selRing);

// un colore ben distinto per ogni parentela (uguali alla legenda in basso a sinistra)
const LINK_COLORS = {
  parent: [1.0, 0.70, 0.28], spouse: [1.0, 0.36, 0.54], sibling: [0.31, 0.85, 1.0], bridge: [0.66, 0.55, 1.0],
};
const LINK_CSS = { parent: '#ffb347', spouse: '#ff5c8a', sibling: '#4fd8ff' };
// parola della parentela vista da chi è selezionato
function relWord(l, me) {
  if (l.type === 'parent') return t(l.b === me ? 'rw_parent' : 'rw_child');
  return t(l.type === 'spouse' ? 'rw_spouse' : 'rw_sibling');
}
// legami per stella e per galassia; i macro-legami uniscono i centri delle galassie
let linksOfStar = [], linksOfGal = [], macroObj = null;
// albero della persona scelta: legame -> grado di parentela (1 = diretto), allargandosi a onde
const ALBERO_MAX = 2500;
let albero = [], alberoDi = -1, alberoGradi = 5;
function calcolaAlbero(s) {
  alberoDi = s; albero = [];
  if (s < 0) return;
  const grado = new Map([[s, 0]]), fatti = new Set();
  let onda = [s];
  for (let g = 1; g <= T.uGradi && onda.length && albero.length < ALBERO_MAX; g++) {
    const prossima = [];
    for (const i of onda) for (const k of linksOfStar[i]) {
      if (fatti.has(k) || albero.length >= ALBERO_MAX) continue;
      fatti.add(k); albero.push([k, g]);
      const l = U.links[k], o = l.a === i ? l.b : l.a;
      if (!grado.has(o)) { grado.set(o, g); prossima.push(o); }
    }
    onda = prossima;
  }
}

function disposeGroup(g) {
  g.traverse(o => {
    o.geometry?.dispose();
    if (o.material && o.material !== starMat && o.material !== haloMat) o.material.dispose();
  });
  scene.remove(g);
}

// una famiglia appena scaricata: si calcolano solo le sue stelle e si aggiungono in coda, senza rifare
// tutto il cielo (rifarlo con mezzo milione di stelle fermava tutto per secondi)
function aggiungiStelle(ids, start) {
  const n0 = U?.stars.length ?? -1, persons = store.persons.slice(start), m = persons.length;
  if (!starGeo || start !== n0 || !m) return buildUniverse();
  alberoDi = -2;
  const sub = ids.map(gi => { const g = CG.galaxies[gi]; return { ...g, members: g.members.map(i => i - start) }; });
  const galOf = new Array(m);
  sub.forEach((g, k) => { for (const i of g.members) galOf[i] = k; });
  const set = new Set(persons.map(p => p.id));
  const R = computeCosmo(sub, persons, store.edges.filter(e => set.has(e.a) && set.has(e.b)), galOf);
  sub.forEach((g, k) => { const v = CG.galaxies[ids[k]]; v.sectors = g.sectors; v.candles = g.candles; v.memories = g.memories; v.visits = g.visits; });
  for (const st of R.stars) { st.index += start; st.galaxy = ids[st.galaxy]; U.stars.push(st); linksOfStar.push([]); }
  for (const l of R.links) {
    l.a += start; l.b += start; const k = U.links.push(l) - 1;
    linksOfStar[l.a].push(k); linksOfStar[l.b].push(k);
    if (!l.bridge) linksOfGal[U.stars[l.a].galaxy].push(k);
  }
  for (const b of R.binaries) { b.a += start; b.b += start; U.binaries.push(b); }
  U.minYear = Math.min(U.minYear, R.minYear);
  // attributi delle stelle: si allungano copiando i vecchi
  const n = n0 + m, geo = new THREE.BufferGeometry();
  const cresci = (nome, size, f) => {
    const vecchio = starGeo.attributes[nome].array, a = new Float32Array(n * size);
    a.set(vecchio.subarray(0, n0 * size));
    for (let i = n0; i < n; i++) f(a, i, U.stars[i], U.galaxies[U.stars[i].galaxy]);
    geo.setAttribute(nome, new THREE.BufferAttribute(a, size));
    return a;
  };
  const wp = cresci('position', 3, (a, i, st) => st.pos.toArray(a, i * 3));
  cresci('aColor', 3, (a, i, st) => a.set(st.color, i * 3));
  cresci('aSize', 1, (a, i, st) => { a[i] = st.size; });
  cresci('aPulse', 1, (a, i, st) => { a[i] = st.pulse; });
  cresci('aDeath', 1, (a, i, st) => { a[i] = st.deathY; });
  cresci('aPhase', 1, (a, i, st) => { a[i] = st.phase; });
  cresci('aGal', 1, (a, i, st) => { a[i] = st.galaxy; });
  cresci('aSolo', 1, (a, i, st, g) => { a[i] = (g.n || g.members?.length || 1) <= 1 ? 1 : 0; });
  cresci('aPaese', 1, (a, i, st, g) => { a[i] = g.paese ? ccIdx(g.paese) : -1; });
  const bp = new Float32Array(n * 3); bp.set(basePos.subarray(0, n0 * 3)); bp.set(wp.subarray(n0 * 3), n0 * 3);
  if (anim) { anim = null; bp.set(starGeo.attributes.position.array.subarray(0, n0 * 3)); }
  worldPos = wp; basePos = bp;
  const vecchia = starGeo; starGeo = geo; starPoints.geometry = geo; vecchia.dispose();
  evid = []; applyEvid();
  // linee: se la famiglia nuova ne ha più di quante ne stanno, si allarga il contenitore
  const cap = Math.max(...ids.map(gi => linksOfGal[gi].length)) + ALBERO_MAX;
  if (cap * 2 > linesGeo.attributes.position.count) {
    const lg = new THREE.BufferGeometry();
    lg.setAttribute('position', new THREE.BufferAttribute(new Float32Array(cap * 6), 3));
    lg.setAttribute('color', new THREE.BufferAttribute(new Float32Array(cap * 6), 3));
    linesGeo.dispose(); linesGeo = lg; linesObj.geometry = lg;
  }
  const t = clock.getElapsedTime();
  for (let i = n0; i < n; i++) flashes.set(i, t);
  posDirty = true;
}

// tinte delle galassie: una sola famiglia calda (oro, crema, ambra, pesca) così il cosmo resta
// coerente e non un arcobaleno; i colori semantici dell'età restano alle stelle
const GAL_TINTS = [[1.0, 0.68, 0.34], [1.0, 0.82, 0.52], [1.0, 0.58, 0.28], [0.98, 0.72, 0.52]];
function galaxyTint(hue, out) {
  const t = (((hue % 1) + 1) % 1) * 3;
  const i = Math.min(2, Math.floor(t)), f = t - i;
  const a = GAL_TINTS[i], b = GAL_TINTS[i + 1];
  return out.setRGB(a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f, a[2] + (b[2] - a[2]) * f);
}

function buildUniverse() {
  alberoDi = -2;
  const prevIds = U ? U.stars.map(s => s.id) : [];
  const prevPos = new Map(prevIds.map((id, i) => [id, [basePos[i * 3], basePos[i * 3 + 1], basePos[i * 3 + 2]]]));
  const selectedId = selected >= 0 && U ? U.stars[selected]?.id : null;

  if (uni) disposeGroup(uni);
  uni = new THREE.Group();
  scene.add(uni);
  if (COSMO) {
    // persone aggiunte a mano: nella galassia del loro cognome se c'è ed è aperta, se no stella da sola
    for (let i = galOfPerson.length; i < store.persons.length; i++) {
      const ids = CG.perChiave.get(surnameKey(store.persons[i])) || [];
      const gi = ids.find(g => CG.galaxies[g].loaded);
      if (gi !== undefined) { galOfPerson[i] = gi; CG.galaxies[gi].members.push(i); CG.galaxies[gi].n++; continue; }
      const r = mulberry32(hashStr(store.persons[i].id));
      const c = new THREE.Vector3((r() - 0.5) * 400, (r() - 0.5) * 400, (r() - 0.5) * 400);
      galOfPerson[i] = CG.galaxies.length;
      CG.galaxies.push({ key: 'stella:' + store.persons[i].id, name: store.persons[i].name, n: 1, R: 3, members: [i], sectors: [], arms: 2, hue: r(), center: c, quat: new THREE.Quaternion(), first: 0, latest: 0, candles: 0, memories: 0, visits: 0 });
    }
    U = computeCosmo(CG.galaxies, store.persons, store.edges, galOfPerson);
  } else U = computeUniverse(store.persons, store.edges);
  const n = U.stars.length;
  GC = new Float32Array(U.galaxies.length * 3); GR = new Float32Array(U.galaxies.length);
  GP = new Int16Array(U.galaxies.length);
  U.galaxies.forEach((g, gi) => { g.center.toArray(GC, gi * 3); GR[gi] = g.R; GP[gi] = g.paese ? ccIdx(g.paese) : -1; });

  // --- stelle
  worldPos = new Float32Array(n * 3);
  basePos = new Float32Array(n * 3);
  const from = new Float32Array(n * 3), to = new Float32Array(n * 3);
  const col = new Float32Array(n * 3), size = new Float32Array(n), pulse = new Float32Array(n),
    death = new Float32Array(n), phase = new Float32Array(n), gal = new Float32Array(n), solo = new Float32Array(n), paeseS = new Float32Array(n);
  U.stars.forEach((s, i) => {
    to.set([s.pos.x, s.pos.y, s.pos.z], i * 3);
    const g = U.galaxies[s.galaxy];
    from.set(prevPos.get(s.id) || [g.center.x, g.center.y, g.center.z], i * 3);
    col.set(s.color, i * 3);
    size[i] = s.size; pulse[i] = s.pulse; death[i] = s.deathY; phase[i] = s.phase; gal[i] = s.galaxy;
    solo[i] = (g.n || g.members?.length || 1) <= 1 ? 1 : 0;
    paeseS[i] = g.paese ? ccIdx(g.paese) : -1;
  });
  basePos.set(from);
  anim = { from, to, t0: clock.getElapsedTime() };
  starGeo = new THREE.BufferGeometry();
  starGeo.setAttribute('position', new THREE.BufferAttribute(worldPos, 3));
  starGeo.setAttribute('aColor', new THREE.BufferAttribute(col, 3));
  starGeo.setAttribute('aSize', new THREE.BufferAttribute(size, 1));
  starGeo.setAttribute('aPulse', new THREE.BufferAttribute(pulse, 1));
  starGeo.setAttribute('aDeath', new THREE.BufferAttribute(death, 1));
  starGeo.setAttribute('aPhase', new THREE.BufferAttribute(phase, 1));
  starGeo.setAttribute('aGal', new THREE.BufferAttribute(gal, 1));
  starGeo.setAttribute('aSolo', new THREE.BufferAttribute(solo, 1));
  starGeo.setAttribute('aPaese', new THREE.BufferAttribute(paeseS, 1));
  evid = []; applyEvid();
  starPoints = new THREE.Points(starGeo, starMat);
  starPoints.frustumCulled = false;
  starPoints.renderOrder = 2;
  uni.add(starPoints);

  // --- costellazioni: da lontano solo i macro-legami fra famiglie; i legami delle persone
  // compaiono avvicinandosi a una famiglia (sfumati) e, tutti e accesi, cliccando una persona
  linksOfStar = U.stars.map(() => []); linksOfGal = U.galaxies.map(() => []);
  const coppie = new Map();
  U.links.forEach((l, k) => {
    linksOfStar[l.a].push(k); linksOfStar[l.b].push(k);
    const ga = U.stars[l.a].galaxy, gb = U.stars[l.b].galaxy;
    if (!l.bridge) { linksOfGal[ga].push(k); return; }
    const key = Math.min(ga, gb) + ':' + Math.max(ga, gb);
    coppie.set(key, (coppie.get(key) || 0) + 1);
  });
  const macro = [...coppie].sort((a, b) => b[1] - a[1]).slice(0, 350);
  const mp = new Float32Array(macro.length * 6), mc = new Float32Array(macro.length * 6);
  const maxC = macro.length ? macro[0][1] : 1, bc = LINK_COLORS.bridge;
  macro.forEach(([key, c], k) => {
    const [ga, gb] = key.split(':').map(Number);
    U.galaxies[ga].center.toArray(mp, k * 6); U.galaxies[gb].center.toArray(mp, k * 6 + 3);
    const f = 0.25 + 0.75 * Math.log(1 + c) / Math.log(1 + maxC);
    for (let v = 0; v < 2; v++) mc.set([bc[0] * f, bc[1] * f, bc[2] * f], k * 6 + v * 3);
  });
  const macroGeo = new THREE.BufferGeometry();
  macroGeo.setAttribute('position', new THREE.BufferAttribute(mp, 3));
  macroGeo.setAttribute('color', new THREE.BufferAttribute(mc, 3));
  macroObj = new THREE.LineSegments(macroGeo, new THREE.LineBasicMaterial({
    vertexColors: true, transparent: true, opacity: 0.35, depthWrite: false, depthTest: false, blending: THREE.AdditiveBlending,
  }));
  macroObj.frustumCulled = false;
  uni.add(macroObj);
  const cap = linksOfGal.reduce((m, a) => Math.max(m, a.length), 64) + ALBERO_MAX;
  const lp = new Float32Array(cap * 6), lc = new Float32Array(cap * 6);
  linesGeo = new THREE.BufferGeometry();
  linesGeo.setAttribute('position', new THREE.BufferAttribute(lp, 3));
  linesGeo.setAttribute('color', new THREE.BufferAttribute(lc, 3));
  const lines = linesObj = new THREE.LineSegments(linesGeo, new THREE.LineBasicMaterial({
    vertexColors: true, transparent: true, opacity: 0.55, depthWrite: false, depthTest: false, blending: THREE.AdditiveBlending,
  }));
  lines.frustumCulled = false;
  uni.add(lines);

  // --- pianeti dei ricordi
  planetData = [];
  U.stars.forEach((s, i) => {
    const r = mulberry32(hashStr('pianeti:' + s.id));
    for (let k = 0; k < s.memories; k++) {
      const rad = 0.9 + s.size * 0.12 + k * 0.32;
      planetData.push({
        star: i, rad, speed: 0.5 / Math.sqrt(rad), phase: r() * Math.PI * 2,
        tilt: new THREE.Quaternion().setFromEuler(new THREE.Euler((r() - 0.5) * 0.8, r() * 6.3, (r() - 0.5) * 0.8)),
        color: new THREE.Color().setHSL(0.5 + r() * 0.5, 0.5, 0.75),
      });
    }
  });
  const pp = new Float32Array(planetData.length * 3), pc = new Float32Array(planetData.length * 3), ps = new Float32Array(planetData.length);
  planetData.forEach((p, k) => { pc.set([p.color.r, p.color.g, p.color.b], k * 3); ps[k] = 0.3; });
  planetGeo = new THREE.BufferGeometry();
  planetGeo.setAttribute('position', new THREE.BufferAttribute(pp, 3));
  planetGeo.setAttribute('aColor', new THREE.BufferAttribute(pc, 3));
  planetGeo.setAttribute('aSize', new THREE.BufferAttribute(ps, 1));
  const planets = new THREE.Points(planetGeo, dustMaterial({ value: 1 }));
  planets.frustumCulled = false;
  uni.add(planets);

  // --- aloni delle galassie (un solo oggetto). Le persone sole hanno già la loro stella: niente alone.
  const multi = [];
  U.galaxies.forEach((g, gi) => { if (gN(g) > 1) multi.push(gi); });
  galMulti = multi;
  const G = multi.length;
  const hp = new Float32Array(G * 3), hr = new Float32Array(G), hl = new Float32Array(G), hf = new Float32Array(G), hc = new Float32Array(G * 3);
  const hg = new Float32Array(G), hpa = new Float32Array(G), hm = new Float32Array(G), ha = new Float32Array(G);
  const maxM = U.galaxies.reduce((a, g) => Math.max(a, gN(g)), 1);
  const hcol = new THREE.Color();
  multi.forEach((gi, k) => {
    const g = U.galaxies[gi], m = gN(g);
    hp.set([g.center.x, g.center.y, g.center.z], k * 3);
    hr[k] = g.R;
    hl[k] = 0.35 + 0.65 * Math.log(m) / Math.log(Math.max(maxM, 2));
    hf[k] = g.first;
    hg[k] = gi;
    hm[k] = m;
    ha[k] = g.arms || 2;
    hpa[k] = g.paese ? ccIdx(g.paese) : -1;
    galaxyTint(g.hue, hcol);
    hc.set([hcol.r, hcol.g, hcol.b], k * 3);
  });
  const haloGeo = new THREE.BufferGeometry();
  haloGeo.setAttribute('position', new THREE.BufferAttribute(hp, 3));
  haloGeo.setAttribute('aR', new THREE.BufferAttribute(hr, 1));
  haloGeo.setAttribute('aLight', new THREE.BufferAttribute(hl, 1));
  haloGeo.setAttribute('aFirst', new THREE.BufferAttribute(hf, 1));
  haloGeo.setAttribute('aColor', new THREE.BufferAttribute(hc, 3));
  haloGeo.setAttribute('aGal', new THREE.BufferAttribute(hg, 1));
  haloGeo.setAttribute('aPaese', new THREE.BufferAttribute(hpa, 1));
  haloGeo.setAttribute('aM', new THREE.BufferAttribute(hm, 1));
  haloGeo.setAttribute('aArms', new THREE.BufferAttribute(ha, 1));
  haloGeoG = haloGeo;
  const halos = new THREE.Points(haloGeo, haloMat);
  halos.frustumCulled = false;
  uni.add(halos);

  // --- polvere e nebulose: solo per le galassie più grandi
  const big = U.galaxies.map((g, gi) => gi).filter(gi => gN(U.galaxies[gi]) > 1)
    .sort((a, b) => gN(U.galaxies[b]) - gN(U.galaxies[a])).slice(0, DETAILED);
  galaxyObjs = new Array(G).fill(null);
  for (const gi of big) { galaxyObjs[gi] = buildGalaxy(U.galaxies[gi]); galaxyObjs[gi].gi = gi; }
  detailedObjs = big.map(gi => galaxyObjs[gi]);

  // dimensioni dell'universo: distanza massima, piano lontano e cielo di sfondo si adattano
  const box = new THREE.Box3();
  U.galaxies.forEach(g => box.expandByPoint(g.center));
  universeRadius = Math.max(300, box.getBoundingSphere(new THREE.Sphere()).radius);
  controls.maxDistance = Math.max(2600, universeRadius * 3.2);
  camera.far = Math.max(12000, universeRadius * 9);
  camera.updateProjectionMatrix();

  // stelle nuove: un lampo quando nascono
  U.stars.forEach((s, i) => { if (!prevPos.has(s.id) && prevIds.length) flashes.set(i, clock.getElapsedTime()); });
  selected = selectedId ? U.stars.findIndex(s => s.id === selectedId) : -1;
  hovered = -1;
}

function buildGalaxy(g) {
  const grp = new THREE.Group();
  grp.position.copy(g.center);
  grp.quaternion.copy(g.quat);
  uni.add(grp);
  const appear = { value: 0 };
  const r = mulberry32(hashStr('polvere:' + g.key));
  const gauss = () => (r() + r() + r() - 1.5) / 1.5;
  const m = gN(g);
  const count = m === 1 ? 0 : Math.min(9000, Math.round((m === 1 ? 160 : 500 + m * 260) + g.candles * 12 + g.memories * 30 + g.visits * 3));
  const pos = new Float32Array(count * 3), col = new Float32Array(count * 3), size = new Float32Array(count);
  const hueCol = galaxyTint(g.hue, new THREE.Color());
  const warm = new THREE.Color(1.0, 0.76, 0.46);
  const young = new THREE.Color(0.78, 0.88, 1.0), rose = new THREE.Color(1.0, 0.56, 0.64);
  const c = new THREE.Color();
  // ogni galassia ha la sua inclinazione: la polvere vive nel piano del disco, come le stelle
  const arm0 = r() * Math.PI * 2;
  const arms = Math.max(2, g.arms || 2);
  for (let k = 0; k < count; k++) {
    let x, y, z;
    if (m === 1) {
      const rad = g.R * 1.4 * Math.pow(r(), 1.5), th = r() * Math.PI * 2, ph = (r() - 0.5) * Math.PI;
      x = Math.cos(th) * Math.cos(ph) * rad; y = Math.sin(ph) * rad * 0.6; z = Math.sin(th) * Math.cos(ph) * rad;
      c.copy(hueCol).lerp(warm, r() * 0.5);
    } else if (r() < 0.19) {
      // rigonfiamento centrale: stelle vecchie, calde, disposte in uno sferoide schiacciato
      const rad = g.R * 0.32 * Math.pow(r(), 1.5);
      x = gauss() * rad; y = gauss() * rad * 0.42; z = gauss() * rad;
      c.copy(warm).lerp(hueCol, r() * 0.28);
    } else {
      // bracci a spirale logaritmica, con nodi di formazione stellare più azzurri e rosati
      const arm = Math.floor(r() * arms);
      const rad = g.R * 1.34 * Math.pow(r(), 0.82) + 0.5;
      const th = arm0 + arm * Math.PI * 2 / arms + (Math.log(rad / g.R + 0.18) - Math.log(1.18)) * 1.9 + gauss() * 0.24;
      const spread = 0.55 + rad * 0.10;
      x = Math.cos(th) * rad + gauss() * spread * 0.55;
      z = Math.sin(th) * rad + gauss() * spread * 0.55;
      y = gauss() * 0.55 * Math.max(0.12, 1 - rad / (g.R * 1.6));
      const q = r(), q2 = r();
      // la tinta della galassia resta dominante: il centro vira appena al caldo,
      // i nodi aggiungono solo un velo di rosa o di azzurro senza cambiare colore al disco
      c.copy(hueCol).lerp(warm, Math.max(0, 1 - rad / g.R * 1.5) * 0.55);
      if (q < 0.08) c.lerp(rose, 0.22 + q2 * 0.16);
      else c.lerp(young, 0.07 + q2 * 0.13);
    }
    // i granelli si accendono un po' di più nei nodi luminosi
    const b = (0.07 + r() * 0.17) * (m > 1 && r() < 0.12 ? 1.25 : 1);
    pos.set([x, y, z], k * 3);
    col.set([c.r * b, c.g * b, c.b * b], k * 3);
    size[k] = 0.25 + r() * 0.9;
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('aColor', new THREE.BufferAttribute(col, 3));
  geo.setAttribute('aSize', new THREE.BufferAttribute(size, 1));
  if (count) grp.add(new THREE.Points(geo, dustMaterial(appear)));

  const nebulae = [];
  const nNeb = m === 1 ? 0 : 3 + Math.min(4, Math.floor(m / 3));
  for (let k = 0; k < nNeb; k++) {
    // nubi tenui: la tinta nasce da quella della galassia, solo un poco più varia
    const mat = new THREE.SpriteMaterial({
      map: nebulaTex, color: galaxyTint(g.hue + (r() - 0.5) * 0.4, new THREE.Color()).lerp(new THREE.Color(0.86, 0.90, 1.0), r() * 0.18),
      transparent: true, opacity: 0, depthWrite: false, depthTest: false, blending: THREE.AdditiveBlending,
    });
    const sp = new THREE.Sprite(mat);
    const th = r() * Math.PI * 2, rad = m === 1 ? 0 : g.R * (0.22 + r() * 0.6);
    sp.position.set(Math.cos(th) * rad, (r() - 0.5) * g.R * 0.1, Math.sin(th) * rad);
    // allungata lungo il braccio e ruotata, così sembra una nube del disco e non un cerchio
    const lungo = g.R * (1.05 + r() * 0.9), corto = lungo * (0.34 + r() * 0.26);
    sp.scale.set(lungo, corto, 1);
    mat.rotation = -th + Math.PI / 2 + (r() - 0.5) * 0.9;
    sp.userData.max = (0.026 + r() * 0.03) * (m > 40 ? 0.6 : 1) + Math.min(0.036, (g.candles + g.memories * 2) / 4000);
    grp.add(sp); nebulae.push(sp);
  }
  const core = new THREE.Sprite(new THREE.SpriteMaterial({
    map: glowTex, color: new THREE.Color(1.0, 0.80, 0.52), transparent: true, opacity: 0,
    depthWrite: false, depthTest: false, blending: THREE.AdditiveBlending,
  }));
  core.scale.setScalar(m === 1 ? 4 : Math.min(g.R * 0.72, 11 + g.R * 0.2));
  core.userData.max = m === 1 ? 0.1 : 0.12;
  grp.add(core);
  return { appear, nebulae, core, first: g.first, center: g.center, R: g.R };
}

// ------------------------------------------------------------------ animazione per fotogramma
const tmpV = new THREE.Vector3(), tmpQ = new THREE.Vector3();
const ease = k => k < 0.5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2;

function starVisible(i) { return U.stars[i].deathY <= shared.uYear.value + 0.3; }
function starPos(i, out = new THREE.Vector3()) { return out.fromArray(worldPos, i * 3); }

function updateUniverse(t) {
  const n = U.stars.length;
  // transizione dopo un cambiamento dei dati
  if (anim) {
    const k = Math.min(1, (t - anim.t0) / 2.2), e = ease(k);
    for (let j = 0; j < n * 3; j++) basePos[j] = anim.from[j] + (anim.to[j] - anim.from[j]) * e;
    if (k >= 1) anim = null;
  }
  const tutto = anim || posDirty, moving = tutto || U.binaries.length;
  posDirty = !!anim;
  const pa = starGeo.attributes.position;
  if (tutto) { worldPos.set(basePos); pa.clearUpdateRanges(); }
  else if (U.binaries.length) {
    // solo le stelle doppie si muovono: si rimettono a posto e si manda alla scheda solo il loro pezzo
    pa.clearUpdateRanges();
    for (const b of U.binaries) for (const i of [b.a, b.b]) { worldPos.set(basePos.subarray(i * 3, i * 3 + 3), i * 3); pa.addUpdateRange(i * 3, 3); }
  }
  // stelle doppie
  for (const b of U.binaries) {
    const q = U.galaxies[U.stars[b.a].galaxy].quat;
    const a = t * b.speed + b.phase;
    tmpV.set(Math.cos(a) * b.radius, 0, Math.sin(a) * b.radius).applyQuaternion(q);
    worldPos[b.a * 3] += tmpV.x; worldPos[b.a * 3 + 1] += tmpV.y; worldPos[b.a * 3 + 2] += tmpV.z;
    worldPos[b.b * 3] -= tmpV.x; worldPos[b.b * 3 + 1] -= tmpV.y; worldPos[b.b * 3 + 2] -= tmpV.z;
  }
  if (moving) pa.needsUpdate = true;

  // lampi (luce accesa, stella nuova)
  if (flashes.size) {
    const sz = starGeo.attributes.aSize;
    for (const [i, t0] of flashes) {
      const dt = t - t0;
      const mul = dt > 4 ? 1 : 1 + 2.2 * Math.exp(-dt * 1.4) * Math.min(1, dt * 6);
      sz.array[i] = U.stars[i].size * mul;
      if (dt > 4) flashes.delete(i);
    }
    sz.needsUpdate = true;
  }

  // costellazioni
  const lp = linesGeo.attributes.position.array, lc = linesGeo.attributes.color.array;
  let nl = 0;
  const mostra = (k, f) => {
    const l = U.links[k];
    if (!starVisible(l.a) || !starVisible(l.b) || f <= 0.01) return;
    lp.set(worldPos.subarray(l.a * 3, l.a * 3 + 3), nl * 6);
    lp.set(worldPos.subarray(l.b * 3, l.b * 3 + 3), nl * 6 + 3);
    const c = LINK_COLORS[l.type];
    lc.set([c[0] * f, c[1] * f, c[2] * f, c[0] * f, c[1] * f, c[2] * f], nl * 6);
    nl++;
  };
  // famiglia inquadrata: i suoi legami, deboli, che si accendono avvicinandosi
  if (false) {  // niente legami finché non si clicca una persona
    const g = U.galaxies[focusGal];
    const vic = 1 - Math.min(1, Math.max(0, (camera.position.distanceTo(g.center) - g.R * 1.5) / (g.R * 4)));
    const f = 0.35 * shared.uFocusMix.value * vic;
    for (const k of linksOfGal[focusGal]) {
      const l = U.links[k];
      if (alberoDi < 0 || U.stars[selected]?.galaxy !== focusGal) mostra(k, f);
    }
  }
  // persona scelta: tutti i suoi legami, accesi
  // persona scelta: i legami diretti pieni, poi sempre più tenui grado dopo grado, mai spenti
  if (selected !== alberoDi || T.uGradi !== alberoGradi) { alberoGradi = T.uGradi; calcolaAlbero(selected); }
  for (const [k, g] of albero) mostra(k, 1.4 * T.uLegami / 0.55 * Math.max(0.08, Math.pow(0.55, g - 1)));
  if (nl || ultimeLinee) {
    linesGeo.setDrawRange(0, nl * 2);
    if (nl) {
      linesGeo.attributes.position.needsUpdate = true;
      linesGeo.attributes.color.needsUpdate = true;
    }
    ultimeLinee = nl;
  }
  // i macro-legami sfumano quando si entra in una famiglia
  if (macroObj) macroObj.visible = false;  // i macro-legami restano spenti

  // pianeti (di solito nessuno, finché qualcuno non lascia un ricordo)
  if (planetData.length) {
    const pp = planetGeo.attributes.position.array, ps = planetGeo.attributes.aSize.array;
    for (let k = 0; k < planetData.length; k++) {
      const p = planetData[k], a = t * p.speed + p.phase;
      tmpQ.set(Math.cos(a) * p.rad, 0, Math.sin(a) * p.rad).applyQuaternion(p.tilt);
      pp[k * 3] = worldPos[p.star * 3] + tmpQ.x;
      pp[k * 3 + 1] = worldPos[p.star * 3 + 1] + tmpQ.y;
      pp[k * 3 + 2] = worldPos[p.star * 3 + 2] + tmpQ.z;
      ps[k] = starVisible(p.star) ? 0.3 : 0;
    }
    planetGeo.attributes.position.needsUpdate = true;
    planetGeo.attributes.aSize.needsUpdate = true;
  }

  // galassie che appaiono col tempo
  const V = shared.uView.value, focusMix = shared.uFocusMix.value, year = shared.uYear.value;
  for (const g of detailedObjs) {
    let a = Math.max(0, Math.min(1, (year - g.first) * 0.6 + 0.2));
    if (!inFocus(g.gi)) a *= 1 - focusMix;
    const d = camera.position.distanceTo(g.center);
    a *= 1 - Math.min(1, Math.max(0, (d - V * 0.6) / (V * 0.4)));
    g.appear.value = a;
    // da vicino le nebulose si diradano, così si leggono le stelle
    const near = Math.max(0.12, Math.min(1, (d - g.R * 0.5) / (g.R * 3)));
    g.core.material.opacity = g.core.userData.max * a * near * T.uNuclei;
    for (const s of g.nebulae) s.material.opacity = s.userData.max * a * near * T.uNebulose;
  }

  // anello sulla stella scelta
  if (selected >= 0 && starVisible(selected)) {
    starPos(selected, selRing.position);
    const d = camera.position.distanceTo(selRing.position);
    selRing.scale.setScalar(Math.max(1.6, d * 0.06) * (1 + 0.06 * Math.sin(t * 2)));
    selRing.visible = true;
  } else selRing.visible = false;
}

// ------------------------------------------------------------------ etichette
const labelRoot = document.getElementById('labels');
const starLabels = [], galaxyLabels = [];
function poolLabel(pool, k, cls) {
  if (!pool[k]) {
    const d = document.createElement('div');
    d.className = cls;
    d.addEventListener('click', e => { e.stopPropagation(); d._onClick?.(); });
    labelRoot.appendChild(d);
    pool[k] = d;
  }
  return pool[k];
}
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const yearOf = s => (s || '').slice(0, 4);

function project(v) {
  tmpV.copy(v).project(camera);
  if (tmpV.z > 1 || tmpV.z < -1) return null;
  return [(tmpV.x + 1) / 2 * innerWidth, (1 - tmpV.y) / 2 * innerHeight];
}

// galassie vicine alla camera: solo le loro stelle vengono controllate (con 100.000 stelle conta)
// rifatto al massimo ogni 150 ms o se la camera si è spostata: scorrere tutte le galassie a ogni fotogramma rallenta
const vicineCache = new Map();
function galaxiesNear(maxD) {
  const c = camera.position, ora = performance.now(), v = vicineCache.get(maxD);
  if (v && ora - v.t < 150 && c.distanceToSquared(v.p) < (maxD * 0.1) ** 2) return v.out;
  const out = galaxiesNearCalc(maxD);
  vicineCache.set(maxD, { t: ora, p: c.clone(), out });
  return out;
}
function galaxiesNearCalc(maxD) {
  const out = [], c = camera.position, G = GR.length;
  for (let gi = 0; gi < G; gi++) {
    const dx = GC[gi * 3] - c.x, dy = GC[gi * 3 + 1] - c.y, dz = GC[gi * 3 + 2] - c.z;
    const r = maxD + GR[gi] + 4;
    if (dx * dx + dy * dy + dz * dz < r * r) out.push(gi);
  }
  return out;
}
function galaxyAppear(g) { return Math.min(1, Math.max(0, (shared.uYear.value - g.first) * 0.6 + 0.2)); }

// esposizione automatica, come l'occhio: stima quanta luce delle stelle cade in ogni zona dello schermo
// (un campione di stelle, griglia 16x10) e se la zona più piena supera la soglia abbassa la luce di tutte,
// così a nessuno zoom un ammasso diventa una macchia bianca; da vicino, stelle rade, torna piena
const ESPO_SOGLIA = 0.3;
let espoT = 0, espoTarget = 1, espoDens = 0;
const espoM = new THREE.Matrix4(), espoCell = new Float32Array(160), espoOrd = new Float32Array(160), espoSize = new THREE.Vector2();
function updateEspo() {
  const now = performance.now();
  if (starGeo && now - espoT > 250) {
    espoT = now;
    espoM.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse).multiply(starPoints.matrixWorld);
    const e = espoM.elements, P = starGeo.attributes.position.array, S = starGeo.attributes.aSize.array;
    const D = starGeo.attributes.aDeath.array, G = starGeo.attributes.aGal.array, n = S.length;
    const step = Math.max(1, Math.floor(n / 40000)), yr = shared.uYear.value;
    const sc = shared.uScale.value * shared.uDimStelle.value, mix = shared.uFocusMix.value, fa = shared.uFocus.value, fb = shared.uFocusEnd.value;
    const view = shared.uView.value, smin = shared.uStelleMin.value;
    espoCell.fill(0);
    for (let i = 0; i < n; i += step) {
      if (D[i] > yr + 0.3) continue;
      let ap = 1;
      if (mix > 0 && (G[i] < fa - 0.5 || G[i] > fb + 0.5)) { ap = 1 - mix; if (ap <= 0) continue; }
      const x = P[i * 3], y = P[i * 3 + 1], z = P[i * 3 + 2];
      const w = e[3] * x + e[7] * y + e[11] * z + e[15];
      if (w <= 0.5 || w > view) continue;
      const cx = (e[0] * x + e[4] * y + e[8] * z + e[12]) / w, cy = (e[1] * x + e[5] * y + e[9] * z + e[13]) / w;
      if (cx < -1 || cx > 1 || cy < -1 || cy > 1) continue;
      const raw = S[i] * sc / w, px = Math.min(160, Math.max(2.5, raw)), k = Math.min(1, raw / 2.5);
      const a = Math.max(k, smin) * ap;
      espoCell[Math.min(9, (cy + 1) * 5 | 0) * 16 + Math.min(15, (cx + 1) * 8 | 0)] += a * px * px * 0.12 * step;
    }
    // anche le galassie (aloni) accendono lo schermo: contano nella stessa misura
    if (haloGeoG) {
      const HP = haloGeoG.attributes.position.array, HR = haloGeoG.attributes.aR.array, HL = haloGeoG.attributes.aLight.array;
      const HM = haloGeoG.attributes.aM.array, HF = haloGeoG.attributes.aFirst.array, hn = HR.length;
      const hs = Math.max(1, Math.floor(hn / 40000)), usc = shared.uScale.value, al = shared.uAloni.value;
      for (let i = 0; i < hn; i += hs) {
        if (HF[i] > yr + 0.3) continue;
        const x = HP[i * 3], y = HP[i * 3 + 1], z = HP[i * 3 + 2];
        const w = e[3] * x + e[7] * y + e[11] * z + e[15];
        if (w <= 0.5 || w > view) continue;
        if (Math.sqrt(HM[i]) * 14000 / w < 0.7) continue;
        const cx = (e[0] * x + e[4] * y + e[8] * z + e[12]) / w, cy = (e[1] * x + e[5] * y + e[9] * z + e[13]) / w;
        if (cx < -1 || cx > 1 || cy < -1 || cy > 1) continue;
        const L = HL[i], minPx = 4 + 21 * L * L, px = Math.min(256, Math.max(minPx, HR[i] * 4 * usc / w)), kp = Math.min(1, HR[i] * 4 * usc / w / minPx);
        const b = Math.min(Math.max(L, 0.6) * al * (0.9 + 0.1 * kp) * (Math.max(L * L, 0.8) * (1 - kp) + kp), 0.6 + 0.4 * kp);
        espoCell[Math.min(9, (cy + 1) * 5 | 0) * 16 + Math.min(15, (cx + 1) * 8 | 0)] += b * px * px * 0.05 * hs;
      }
    }
    renderer.getDrawingBufferSize(espoSize);
    const area = espoSize.x * espoSize.y / 160;
    espoOrd.set(espoCell); espoOrd.sort();
    espoDens = espoOrd[160 - 9] / area; // la nona zona più piena: un'unica stella grande non basta a spegnere tutto
    espoTarget = espoDens > ESPO_SOGLIA ? Math.max(0.3, Math.pow(ESPO_SOGLIA / espoDens, 0.75)) : 1;
  }
  const u = shared.uEspo;
  u.value += (espoTarget - u.value) * 0.12;
}

// mirini: da vicino ogni stella che si può cliccare ha un cerchietto sottile di dimensione fissa sullo
// schermo, così anche le stelle deboli si vedono e si centrano; quella sotto il mouse si accende
const MIRA_D = 160, MIRA_N = 320;
let miraT = 0, miraList = [], ultimeMire = -1;
const miraP = new THREE.Vector3();
const miraGeo = new THREE.BufferGeometry();
miraGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(MIRA_N * 3), 3));
miraGeo.setAttribute('aA', new THREE.BufferAttribute(new Float32Array(MIRA_N), 1));
miraGeo.setDrawRange(0, 0);
const mira = new THREE.Points(miraGeo, new THREE.ShaderMaterial({
  uniforms: { uPx: { value: renderer.getPixelRatio() } },
  vertexShader: /* glsl */`
    attribute float aA; uniform float uPx; varying float vA;
    void main() {
      vA = aA;
      gl_PointSize = (aA > 1.0 ? 30.0 : 20.0) * uPx;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }`,
  fragmentShader: /* glsl */`
    varying float vA;
    void main() {
      // anello disegnato qui: sottile, con un alone morbido
      float d = length(gl_PointCoord - 0.5) * 2.0;
      float a = (smoothstep(0.12, 0.0, abs(d - 0.8)) + 0.25 * smoothstep(0.3, 0.0, abs(d - 0.8))) * min(vA, 1.0);
      gl_FragColor = vec4(vec3(0.75, 0.85, 1.0) * a, a);
    }`,
  transparent: true, depthWrite: false, depthTest: false, blending: THREE.AdditiveBlending,
}));
mira.frustumCulled = false;
mira.renderOrder = 5;
scene.add(mira);
function updateMira() {
  const now = performance.now();
  const pos = miraGeo.attributes.position.array, al = miraGeo.attributes.aA.array, p = miraP;
  if (now - miraT > 200 && !flight) {
    miraT = now;
    const focused = focusGal >= 0 && shared.uFocusMix.value > 0.5, cand = [];
    const gals = focused ? Array.from({ length: focusB - focusA + 1 }, (_, k) => focusA + k) : galaxiesNear(MIRA_D);
    for (const gi of gals) for (const i of U.galaxies[gi].members) {
      if (!starVisible(i)) continue;
      const d = camera.position.distanceTo(starPos(i, p));
      if ((focused || d < MIRA_D) && project(p)) cand.push([i, focused ? -d : d]);
    }
    cand.sort((a, b) => Math.abs(a[1]) - Math.abs(b[1]));
    miraList = cand.slice(0, MIRA_N);
  } else if (flight) miraList = [];
  let n = 0;
  for (const [i, dd] of miraList) {
    const d = Math.abs(dd), inF = dd <= 0;
    if (i === selected) continue; // la scelta ha già il suo anello dorato
    starPos(i, p);
    pos[n * 3] = p.x; pos[n * 3 + 1] = p.y; pos[n * 3 + 2] = p.z;
    // si accendono piano entrando nel raggio; quella sotto il mouse è più grande e piena
    al[n] = i === hovered ? 2 : inF ? 0.45 : 0.55 * Math.min(1, (MIRA_D - d) / 40);
    n++;
  }
  if (n || ultimeMire) {
    if (n) { miraGeo.attributes.position.needsUpdate = miraGeo.attributes.aA.needsUpdate = true; }
    miraGeo.setDrawRange(0, n);
    ultimeMire = n;
  }
}

// ------------------------------------------------------------------ qualità adattiva
// I display densi (2x) con mezzo milione di stelle e bloom sono pesanti: si parte da 1.5x
// e, se i fotogrammi medi restano lenti, si abbassa il pixel ratio e si alleggerisce il bloom.
// Se il motore torna fluido, la qualità risale da sola.
function applyPixelRatio() {
  const pr = pixelRatioNow();
  renderer.setPixelRatio(pr);
  composer.setPixelRatio(pr);
  updateScale();
  mira.material.uniforms.uPx.value = pr;
}
function aggiornaBloom() {
  bloom.livelli = qualScale < 0.7 ? 4 : qualScale < 0.86 ? 5 : 6;
}
aggiornaBloom();
let ultimoFrame = performance.now(), tempoFrame = 0, nFrame = 0, lento = 0, veloce = 0;
function adattaQualita() {
  const now = performance.now(), dt = now - ultimoFrame;
  ultimoFrame = now;
  if (dt > 250 || document.hidden) { tempoFrame = 0; nFrame = 0; return; }
  tempoFrame += dt; nFrame++;
  if (tempoFrame < 900) return;
  const media = tempoFrame / nFrame;
  tempoFrame = 0; nFrame = 0;
  if (media > 27) { lento++; veloce = 0; }
  else if (media < 17.5) { veloce++; lento = 0; }
  else { lento = 0; veloce = 0; return; }
  if (lento >= 2 && qualScale > 0.56) {
    lento = 0;
    qualScale = Math.max(0.55, qualScale * 0.85);
    applyPixelRatio(); aggiornaBloom();
  } else if (veloce >= 6 && qualScale < 1) {
    veloce = 0;
    qualScale = Math.min(1, qualScale / 0.85);
    applyPixelRatio(); aggiornaBloom();
  }
}

let galScelta = [], galSceltaT = 0;
function scegliNomiGalassie(focused) {
  if (focused && focusA === focusB) return [];
  PV.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
  const e = PV.elements, c = camera.position;
  const f = innerHeight / 2 / Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));
  const out = [], lista = focused ? null : galMulti;
  const n = focused ? focusB - focusA + 1 : lista.length;
  for (let k = 0; k < n; k++) {
    const gi = focused ? focusA + k : lista[k];
    const px = GC[gi * 3], py = GC[gi * 3 + 1], pz = GC[gi * 3 + 2];
    const w = e[3] * px + e[7] * py + e[11] * pz + e[15];
    if (w <= 1) continue;
    const sx = (e[0] * px + e[4] * py + e[8] * pz + e[12]) / w, sy = (e[1] * px + e[5] * py + e[9] * pz + e[13]) / w;
    if (sx < -1.05 || sx > 1.05 || sy < -1.05 || sy > 1.05) continue;
    const g = U.galaxies[gi], m = gN(g);
    if (m < 2 || !galDelPaese(gi)) continue;
    const d = Math.hypot(px - c.x, py - c.y, pz - c.z);
    // peso sullo schermo: cresce con i membri, cala con la distanza
    const peso = Math.sqrt(m) * f / d;
    if (peso < 0.04) continue;
    // da lontano niente nomi: compaiono quando il disco della galassia è ben grande sullo schermo
    const rpx = g.R * f / d;
    if (!focused && rpx < 22) continue;
    const vic = Math.min(1, Math.max(0, (d - g.R * 2.2) / (g.R * 2)));
    const op = Math.min(1, 0.35 + peso / 0.2) * vic * galaxyAppear(g) * (focused ? 1 : Math.min(1, (rpx - 22) / 25));
    if (op >= 0.05) out.push([gi, op, peso]);
  }
  out.sort((a, b) => b[2] - a[2]);
  return out.slice(0, 120);
}
const labelP = new THREE.Vector3();
function updateLabels() {
  const NEAR = 48;
  const cand = [];
  const p = labelP;
  const consider = i => {
    if (!starVisible(i)) return;
    const d = camera.position.distanceTo(starPos(i, p));
    if (d < NEAR || i === selected || i === hovered) cand.push([i, d]);
  };
  const focused = focusGal >= 0 && shared.uFocusMix.value > 0.5;
  if (focused) { for (let gi = focusA; gi <= focusB; gi++) for (const i of U.galaxies[gi].members) if (starVisible(i)) cand.push([i, camera.position.distanceTo(starPos(i, p))]); }
  else for (const gi of galaxiesNear(NEAR)) for (const i of U.galaxies[gi].members) consider(i);
  if (selected >= 0) consider(selected);
  if (hovered >= 0 && hovered !== selected) consider(hovered);
  for (const i of evid) if (starVisible(i) && (!focused || inFocus(U.stars[i].galaxy))) cand.push([i, -0.5]);
  // parenti della persona scelta: sempre col nome e la parentela, prima degli altri
  const parente = new Map();
  if (selected >= 0) for (const k of linksOfStar[selected]) {
    const l = U.links[k], o = l.a === selected ? l.b : l.a;
    if (!starVisible(o) || parente.has(o)) continue;
    parente.set(o, l);
    cand.push([o, -1]);
  }
  cand.sort((a, b) => a[1] - b[1]);
  let k = 0;
  // i nomi non si sovrappongono: prima scelta, sopra, poi i più vicini; gli altri compaiono avvicinandosi
  if (focused) cand.sort((a, b) => (b[0] === selected || b[0] === hovered) - (a[0] === selected || a[0] === hovered) || a[1] - b[1]);
  const taken = [];
  const visti = new Set();
  for (const [i, d] of cand.slice(0, (focused ? 5000 : 36) + parente.size)) {
    if (visti.has(i)) continue;
    visti.add(i);
    const sp = project(starPos(i, p));
    if (!sp) continue;
    const w = store.persons[i].name.length * 7.5 + 16, x0 = sp[0] + 10, y0 = sp[1] - 12;
    if (taken.some(r => x0 < r[0] + r[2] && r[0] < x0 + w && y0 < r[1] + 30 && r[1] < y0 + 30)) continue;
    taken.push([x0, y0, w]);
    const el = poolLabel(starLabels, k++, 'star-label');
    const person = store.persons[i];
    const rl = parente.get(i), tag = person.id + (rl ? '|' + relWord(rl, selected) : '');
    if (el._id !== tag) {
      el._id = tag;
      const k = rl ? `<span class="rel-k" style="color:${LINK_CSS[rl.type]}">${relWord(rl, selected)}</span>` : '';
      el.innerHTML = `${k}${esc(person.name)}<small>${yearOf(person.birth) || '?'} – ${yearOf(person.death)}</small>`;
      el.classList.toggle('rel', !!rl);
      el._onClick = () => app.select(person.id);
    }
    const op = rl || i === selected || i === hovered || focused || d === -0.5 ? 1 : Math.min(1, (NEAR - d) / 18);
    const disp = op > 0.02 ? '' : 'none';
    const tr = `translate(${sp[0] + 12}px, ${sp[1] - 10}px)`;
    if (el._op !== op) { el._op = op; el.style.opacity = op; }
    if (el._disp !== disp) { el._disp = disp; el.style.display = disp; }
    if (el._tr !== tr) { el._tr = tr; el.style.transform = tr; }
  }
  for (; k < starLabels.length; k++) if (starLabels[k]._disp !== 'none') { starLabels[k]._disp = 'none'; starLabels[k].style.display = 'none'; }

  // nomi delle galassie: in ogni zona i cognomi che sullo schermo pesano di più (più membri, più vicine).
  // La scelta si rifà 5 volte al secondo; la posizione segue la camera a ogni fotogramma.
  const ora = performance.now();
  if (ora - galSceltaT > 200) { galSceltaT = ora; galScelta = scegliNomiGalassie(focused); }
  let gk = 0;
  const presi = [];
  for (const [gi, op] of galScelta) {
    if (gk >= 40) break;
    const g = U.galaxies[gi];
    const sp = project(g.center);
    if (!sp) continue;
    const size = Math.min(2, 0.85 + 0.12 * Math.log2(gN(g)));
    const w = (g.name.length * 8 + 30) * size, h = 22 * size, x0 = sp[0] - w / 2, y0 = sp[1] + 10;
    if (y0 < 115 || y0 + h > innerHeight - 90 || (x0 < 320 && y0 + h > innerHeight - 190) || (x0 < 460 && y0 < 190)) continue;
    if (presi.some(q => x0 < q[0] + q[2] && q[0] < x0 + w && y0 < q[1] + q[3] && q[1] < y0 + h)) continue;
    presi.push([x0, y0, w, h]);
    const el = poolLabel(galaxyLabels, gk++, 'galaxy-label');
    const label = g.name + '|' + gN(g) + '|' + (g.sub || '');
    if (el._id !== label) {
      el._id = label;
      el.innerHTML = `${esc(g.name)}<small>${g.sub ? g.sub + ' · ' : ''}${t('stars', { n: gN(g) })}</small>`;
    }
    el._onClick = () => app.flyToGalaxy(gi);
    const fs = size + 'em', tr = `translate(-50%, 0) translate(${sp[0]}px, ${sp[1] + 10}px)`;
    if (el._disp !== '') { el._disp = ''; el.style.display = ''; }
    if (el._op !== op) { el._op = op; el.style.opacity = op; }
    if (el._fs !== fs) { el._fs = fs; el.style.fontSize = fs; }
    if (el._tr !== tr) { el._tr = tr; el.style.transform = tr; }
  }
  for (; gk < galaxyLabels.length; gk++) { const el = galaxyLabels[gk]; if (el._disp !== 'none') { el._disp = 'none'; el.style.display = 'none'; } }

  // galassie trovate dalla ricerca: ognuna ha un anello con paese e stelle, sempre visibile
  let mk = 0;
  for (const gi of cercate) {
    if (mk >= 400) break;
    const g = U.galaxies[gi];
    const sp = project(g.center);
    if (!sp) continue;
    const el = poolLabel(markLabels, mk++, 'search-mark');
    if (el._id !== gi) {
      el._id = gi;
      el.innerHTML = `<i></i><span>${g.paese ? bandiera(g.paese) + ' ' : ''}${esc(g.name)} · ${gN(g)}</span>`;
    }
    el._onClick = () => app.flyToGalaxy(gi, true);
    const tr = `translate(${sp[0]}px, ${sp[1]}px)`;
    if (el._disp !== '') { el._disp = ''; el.style.display = ''; }
    if (el._tr !== tr) { el._tr = tr; el.style.transform = tr; }
  }
  for (; mk < markLabels.length; mk++) { const el = markLabels[mk]; if (el._disp !== 'none') { el._disp = 'none'; el.style.display = 'none'; } }
}
let cercate = [];
const markLabels = [];

// ------------------------------------------------------------------ camera
let flight = null;
let followLast = null;

function flyTo(target, dist, dur = 1.8, followIndex = -1) {
  const dir = camera.position.clone().sub(controls.target);
  if (dir.lengthSq() < 1e-6) dir.set(0, 0.4, 1);
  dir.normalize();
  flight = {
    fromCam: camera.position.clone(), fromT: controls.target.clone(),
    target: target.clone(), offset: dir.multiplyScalar(dist), t0: clock.getElapsedTime(), dur, followIndex,
  };
  followLast = null;
}
controls.addEventListener('start', () => { flight = null; });

const camTmp = new THREE.Vector3(), camTo = new THREE.Vector3(), camD = new THREE.Vector3();
function updateCamera(t) {
  if (flight) {
    const k = Math.min(1, (t - flight.t0) / flight.dur), e = ease(k);
    const tgt = flight.followIndex >= 0 ? starPos(flight.followIndex, camTmp) : flight.target;
    camTo.copy(tgt).add(flight.offset);
    camera.position.lerpVectors(flight.fromCam, camTo, e);
    controls.target.lerpVectors(flight.fromT, tgt, e);
    if (k >= 1) { flight = null; followLast = selected >= 0 ? starPos(selected).clone() : null; }
  } else if (selected >= 0 && followLast) {
    // segue la stella scelta (le stelle doppie orbitano)
    const p = starPos(selected, camTmp);
    camD.copy(p).sub(followLast);
    camera.position.add(camD); controls.target.add(camD);
    followLast.copy(p);
  }
}

// ------------------------------------------------------------------ una famiglia sola
// zoomando su una galassia le altre si spengono e restano i nomi di tutti i suoi membri;
// allontanandosi molto (o con "Tutto il cielo") torna il cielo intero
let focusGal = -1, focusA = -1, focusB = -1;
// paesi: indice per codice, e il paese scelto nella tendina (-1 = tutti)
const ccMappa = new Map();
function ccIdx(cc) { if (!ccMappa.has(cc)) ccMappa.set(cc, ccMappa.size); return ccMappa.get(cc); }
let paeseScelto = -1;
let galMulti = [];                     // galassie con più di una persona (le sole hanno solo la stella)
const galDelPaese = gi => paeseScelto < 0 || !U.galaxies[gi].paese || ccIdx(U.galaxies[gi].paese) === paeseScelto;
const inFocus = gi => gi >= focusA && gi <= focusB;
function setFocus(gi) {
  focusGal = gi;
  // un cluster resta acceso tutto insieme: le sue galassie sono in fila nell'elenco
  const c = gi >= 0 ? U.galaxies[gi].cluster : null;
  focusA = gi < 0 ? -1 : c ? gi - c.j : gi;
  focusB = gi < 0 ? -1 : c ? gi - c.j + c.k - 1 : gi;
  // le galassie piccole prendono nucleo, polvere e nebulose quando ci si avvicina
  for (let k = focusA; k >= 0 && k <= focusB; k++) if (!galaxyObjs[k] && gN(U.galaxies[k]) > 1) {
    galaxyObjs[k] = buildGalaxy(U.galaxies[k]); galaxyObjs[k].gi = k;
    detailedObjs.push(galaxyObjs[k]);
  }
  if (gi >= 0) { shared.uFocus.value = focusA; shared.uFocusEnd.value = focusB; }
  const g = gi >= 0 ? U.galaxies[gi] : null;
  const box = document.getElementById('focus-chip');
  if (box) {
    box.hidden = !g;
    document.body.classList.toggle('has-focus', !!g);
    if (g?.cluster) {
      let tot = 0; for (let k = focusA; k <= focusB; k++) tot += gN(U.galaxies[k]);
      box.querySelector('span').textContent = `${g.name} · ${t('galaxies', { n: g.cluster.k })} · ${t('stars', { n: tot })}`;
    } else if (g) box.querySelector('span').textContent = g.name + (gN(g) > 1 ? ' · ' + t('stars', { n: gN(g) }) : '');
  }
}
function updateFocus() {
  if (focusGal >= 0 && !flight) {
    const g = U.galaxies[focusGal];
    const lontano = g?.cluster ? camera.position.distanceTo(g.cluster.centro) > g.cluster.R * 5 + 120 : camera.position.distanceTo(g?.center ?? camera.position) > g.R * 7 + 120;
    if (!g || lontano) setFocus(-1);
  }
  updateYearRange();
  // uscendo dalla galassia il resto del cielo si riaccende man mano, non tutto d'un colpo alla fine
  let want = focusGal >= 0 ? 1 : 0;
  if (want && !flight) {
    const g = U.galaxies[focusGal], c = g.cluster ? g.cluster.centro : g.center, R = g.cluster ? g.cluster.R : g.R;
    const d = camera.position.distanceTo(c), vicino = R * 1.8 + 20, via = g.cluster ? R * 5 + 120 : R * 7 + 120;
    want = Math.min(1, Math.max(0, 1 - (d - vicino) / (via - vicino)));
  }
  const f = shared.uFocusMix;
  f.value += (want - f.value) * 0.08;
  if (Math.abs(want - f.value) < 0.002) f.value = want;
  if (f.value > want) f.value = want; // allontanandosi si riaccende subito
  if (f.value === 0) shared.uFocus.value = shared.uFocusEnd.value = -1;
}

// la barra del tempo segue quel che si guarda: tutto il cielo, la famiglia (cluster) o la galassia
// in cui si è entrati; va dalla prima all'ultima morte di quelle stelle
function yearsOf(a, b) {
  let lo = Infinity, hi = -Infinity;
  for (let gi = a; gi <= b; gi++) {
    const g = U.galaxies[gi];
    if (g.loaded || !g.pezzo) for (const i of g.members) { const y = U.stars[i]?.deathY; if (y != null) { if (y < lo) lo = y; if (y > hi) hi = y; } }
    if (Number.isFinite(g.first) && g.first < lo) lo = g.first;
    if (Number.isFinite(g.latest) && g.latest > hi) hi = g.latest;
  }
  return lo <= hi ? [lo, hi] : null;
}
let rangeKey = '-1:-1:0', rangeT = 0;
function updateYearRange() {
  const now = performance.now(); if (now - rangeT < 300) return; rangeT = now;
  let a = -1, b = -1;
  if (focusGal >= 0) {
    a = focusA; b = focusB;
    // dentro un cluster: se si è entrati in una delle sue galassie, conta solo quella
    if (a !== b) {
      let best = -1, bd = Infinity;
      for (let gi = a; gi <= b; gi++) { const g = U.galaxies[gi], d = camera.position.distanceTo(g.center); if (d < g.R * 3 + 20 && d / g.R < bd) { bd = d / g.R; best = gi; } }
      if (best >= 0) a = b = best;
    }
  }
  const key = a + ':' + b + ':' + (a >= 0 ? (U.galaxies[a].loaded ? 1 : 0) : 0);
  if (key === rangeKey) return;
  rangeKey = key;
  app.ui?.setRange(a >= 0 ? yearsOf(a, b) : null);
}

// ------------------------------------------------------------------ scelta col mouse
// galassie il cui disco sullo schermo tocca il punto (x, y): [indice, distanza dalla camera].
// Giro su array semplici: con mezzo milione di galassie project() di three sarebbe troppo lento.
const PV = new THREE.Matrix4();
let gaCache = null;
function galaxiesAt(x, y, pad) {
  // stessa domanda nello stesso istante (stella + galassia sotto il mouse): una sola passata
  const now = performance.now();
  if (gaCache && gaCache.x === x && gaCache.y === y && gaCache.pad >= pad && now - gaCache.t < 40 && gaCache.cam.equals(camera.matrixWorld)) return gaCache.out;
  PV.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
  const e = PV.elements, c = camera.position, W = innerWidth, H = innerHeight, out = [];
  const h = H / 2 / Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));
  const only = focusGal >= 0 && shared.uFocusMix.value > 0.5;
  const ps = paeseScelto, cx = c.x, cy = c.y, cz = c.z;
  const e0 = e[0], e4 = e[4], e8 = e[8], e12 = e[12], e1 = e[1], e5 = e[5], e9 = e[9], e13 = e[13], e3 = e[3], e7 = e[7], e11 = e[11], e15 = e[15];
  // coordinate del mouse in NDC: il confronto si fa lì, senza divisioni inutili
  const nx = x / W * 2 - 1, ny = 1 - y / H * 2, kx = 2 / W, ky = 2 / H;
  for (let gi = only ? focusA : 0, G = only ? focusB + 1 : GR.length; gi < G; gi++) {
    const j = gi * 3, px = GC[j], py = GC[j + 1], pz = GC[j + 2];
    const w = e3 * px + e7 * py + e11 * pz + e15;
    if (w <= 0) continue;
    const dx = px - cx, dy = py - cy, dz = pz - cz;
    const d = Math.max(1, Math.sqrt(dx * dx + dy * dy + dz * dz));
    const rad = (GR[gi] + 3) * h / d + pad;
    const ox = ((e0 * px + e4 * py + e8 * pz + e12) / w - nx) / kx;
    if (ox > rad || ox < -rad) continue;
    const oy = ((e1 * px + e5 * py + e9 * pz + e13) / w - ny) / ky;
    if (oy > rad || oy < -rad || ox * ox + oy * oy > rad * rad) continue;
    if (ps >= 0 && GP[gi] >= 0 && GP[gi] !== ps) continue;
    out.push([gi, d]);
  }
  gaCache = { x, y, pad, t: now, cam: camera.matrixWorld.clone(), out };
  return out;
}
/** La galassia più vicina sotto il mouse, o -1. Una famiglia (più persone) vince su una persona sola. */
function galaxyUnder(x, y) {
  let best = -1, bestD = Infinity;
  for (const [gi, d] of galaxiesAt(x, y, 10)) {
    const dd = gN(U.galaxies[gi]) > 1 ? d * 0.001 : d;
    if (dd < bestD) { bestD = dd; best = gi; }
  }
  return best;
}
function pickStar(x, y) {
  if (!U) return -1; // dati non ancora caricati
  let best = -1, bestD = Infinity;
  const p = new THREE.Vector3();
  // prima le galassie il cui disco sullo schermo tocca il mouse, poi solo le loro stelle
  const idx = [];
  for (const [gi] of galaxiesAt(x, y, 16)) for (const i of U.galaxies[gi].members) idx.push(i);
  // da vicino si clicca solo ciò che ha il mirino: quello che si vede è quello che si prende
  const solo = miraList.length ? new Set(miraList.map(c => c[0])) : null;
  if (solo && selected >= 0) solo.add(selected);
  for (const i of idx) {
    if (!starVisible(i) || (solo && !solo.has(i))) continue;
    const sp = project(starPos(i, p));
    if (!sp) continue;
    const dist = camera.position.distanceTo(p);
    const rad = Math.max(14, U.stars[i].size * shared.uScale.value / dist / renderer.getPixelRatio() * 0.35);
    const d = Math.hypot(sp[0] - x, sp[1] - y);
    if (d < rad && d < bestD) { bestD = d; best = i; }
  }
  return best;
}

// punto del cielo sotto il mouse: la stella, se c'è, se no il centro della galassia più vicina sotto il mouse
function pointUnder(x, y) {
  const i = pickStar(x, y);
  if (i >= 0) return starPos(i);
  if (!U) return null;
  const gi = galaxyUnder(x, y);
  return gi >= 0 ? U.galaxies[gi].center.clone() : null;
}
// sposta il perno dei controlli alla profondità di quel punto (la vista non cambia):
// così trascinando, il punto preso segue il mouse, e la rotella rallenta arrivandoci
const fwd = new THREE.Vector3();
function pivotAt(x, y, minD = controls.minDistance) {
  if (flight) return;
  const pt = pointUnder(x, y);
  if (!pt) return;
  camera.getWorldDirection(fwd);
  const d = fwd.dot(pt.sub(camera.position));
  if (d > minD) controls.target.copy(camera.position).addScaledVector(fwd, d);
}
// rotella fatta qui (non da OrbitControls): ogni scatto sposta la camera lungo il raggio che passa
// per il mouse, di una parte della distanza da ciò che c'è sotto. Mai a passi che si restringono
// fino a fermarsi: senza niente sotto si attraversa lo spazio. Entrando in una galassia, ci si vola dentro.
controls.enableZoom = false;
const rd = new THREE.Vector3(), mv = new THREE.Vector3();
const fPx = () => innerHeight / 2 / Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));
let ruota = null, vicT = 0, vicD = 1e9;
// distanza dalla galassia più vicina: dà il passo nel vuoto (grande fuori dall'universo, piccolo dentro)
function galPiuVicina() {
  const now = performance.now();
  if (now - vicT < 100) return vicD;
  vicT = now;
  const c = camera.position, n = GC.length / 3;
  let best = Infinity;
  for (let gi = 0; gi < n; gi++) {
    const dx = GC[gi * 3] - c.x, dy = GC[gi * 3 + 1] - c.y, dz = GC[gi * 3 + 2] - c.z, q = dx * dx + dy * dy + dz * dz;
    if (q < best) best = q;
  }
  return (vicD = Math.sqrt(best));
}
renderer.domElement.addEventListener('wheel', e => {
  e.preventDefault();
  if (!U) return;
  const now = performance.now(), x = e.clientX, y = e.clientY, avanti = e.deltaY < 0;
  // un volo partito dalla rotella è breve e la rotella aspetta solo lui; ogni altro volo lo interrompe
  if (flight) { if (flight.ruota && clock.getElapsedTime() - flight.t0 < flight.dur) return; flight = null; }
  if (!(ruota && Math.hypot(x - ruota.x, y - ruota.y) < 4 && now - ruota.t < 600 && ruota.av === avanti)) {
    const i = avanti ? pickStar(x, y) : -1;
    ruota = { x, y, av: avanti, pt: i >= 0 ? starPos(i) : null, gt: 0 };
  }
  ruota.t = now;
  // galassia sotto il mouse, rivista ogni tanto mentre ci si avvicina
  if (avanti && now - ruota.gt > 120) { ruota.gt = now; ruota.gi = galaxyUnder(x, y); }
  const gi = avanti ? ruota.gi : -1;
  if (gi >= 0 && gN(U.galaxies[gi]) > 1) {
    const g = U.galaxies[gi], cl = g.cluster, f = fPx();
    if (cl && !inFocus(gi)) {
      if (cl.R * f / camera.position.distanceTo(cl.centro) > 110) { app.flyToGalaxy(gi); if (flight) { flight.dur = 0.8; flight.ruota = true; } return; }
    } else if (focusGal !== gi && g.R * f / camera.position.distanceTo(g.center) > 120) { app.flyToGalaxy(gi, true); if (flight) { flight.dur = 0.8; flight.ruota = true; } return; }
  }
  const r = renderer.domElement.getBoundingClientRect();
  rd.set((x - r.left) / r.width * 2 - 1, -(y - r.top) / r.height * 2 + 1, 0.5).unproject(camera).sub(camera.position).normalize();
  const k = Math.min(3, Math.max(0.2, Math.abs(e.deltaY) * (e.deltaMode ? 33 : 1) / 100));
  const dT = camera.position.distanceTo(controls.target);
  let passo;
  if (avanti) {
    // verso una stella ci si ferma a 6; verso una galassia o il vuoto si continua sempre
    if (ruota.pt) passo = Math.max(0, camera.position.distanceTo(ruota.pt) - 6) * 0.25 * k;
    else passo = Math.max(30, (gi >= 0 ? Math.min(camera.position.distanceTo(U.galaxies[gi].center), galPiuVicina() * 2) : galPiuVicina()) * 0.25) * k;
  } else {
    if (camera.position.length() > controls.maxDistance) return;
    // indietro il perno resta fermo e la distanza cresce di un terzo a scatto: si esce in fretta
    camera.position.addScaledVector(camera.position.clone().sub(controls.target).normalize(), Math.max(30, dT * 0.35) * k);
    return;
  }
  mv.copy(rd).multiplyScalar(passo);
  camera.position.add(mv); controls.target.add(mv);
  // il perno dei giri resta alla profondità di ciò che si guarda
  if (ruota.pt) { camera.getWorldDirection(fwd); const d = fwd.dot(mv.copy(ruota.pt).sub(camera.position)); if (d > 4) controls.target.copy(camera.position).addScaledVector(fwd, d); }
  else if (camera.position.distanceTo(controls.target) < 40) { camera.getWorldDirection(fwd); controls.target.copy(camera.position).addScaledVector(fwd, 40); }
  selected >= 0 && (followLast = null);
}, { capture: true, passive: false });
renderer.domElement.addEventListener('pointerdown', e => {
  if (e.button === 2 || e.button === 1 || e.shiftKey || e.ctrlKey || e.metaKey) pivotAt(e.clientX, e.clientY);
}, { capture: true });
// doppio clic: centra il punto scelto e ci si avvicina
renderer.domElement.addEventListener('dblclick', e => {
  const pt = pointUnder(e.clientX, e.clientY);
  if (pt) flyTo(pt, Math.max(6, camera.position.distanceTo(pt) * 0.4), 1.0);
});

let down = null;
renderer.domElement.addEventListener('pointerdown', e => { down = [e.clientX, e.clientY]; });
renderer.domElement.addEventListener('pointerup', e => {
  if (!down || Math.hypot(e.clientX - down[0], e.clientY - down[1]) > 5) return;
  // una galassia ancora chiusa si apre al clic: solo allora compaiono i suoi membri
  const gi = COSMO ? galaxyUnder(e.clientX, e.clientY) : -1;
  if (gi >= 0 && gN(U.galaxies[gi]) > 1 && !U.galaxies[gi].loaded && U.galaxies[gi].pezzo !== undefined) return app.flyToGalaxy(gi);
  const i = pickStar(e.clientX, e.clientY);
  if (i >= 0) return app.select(U.stars[i].id);
  if (!COSMO) return;
  if (gi >= 0 && ((!U.galaxies[gi].loaded && U.galaxies[gi].pezzo !== undefined) || (focusA !== focusB && inFocus(gi)))) app.flyToGalaxy(gi);
});
let moveQueued = false;
renderer.domElement.addEventListener('pointermove', e => {
  if (moveQueued) return;
  moveQueued = true;
  setTimeout(() => {
    moveQueued = false;
    hovered = pickStar(e.clientX, e.clientY);
    renderer.domElement.style.cursor = hovered >= 0 ? 'pointer' : '';
  }, 100);
});

addEventListener('resize', () => {
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(innerWidth, innerHeight);
  composer.setSize(innerWidth, innerHeight);
  updateScale();
  viewShiftApplied = NaN; // riapplica lo scostamento scheda alla nuova finestra
});

// ------------------------------------------------------------------ API per l'interfaccia
const app = {
  get universe() { return U; },
  rebuild() { buildUniverse(); },
  select(id) {
    const i = U.stars.findIndex(s => s.id === id);
    if (i < 0) return;
    selected = i;
    // se la stella non è ancora "nata" nel tempo scelto, torna a oggi
    if (!starVisible(i)) app.ui?.setYear(U.nowY);
    setFocus(U.stars[i].galaxy);
    flyTo(starPos(i), 9 + U.stars[i].size * 1.5, 1.8, i);
    app.ui?.showPerson(id);
  },
  deselect() { selected = -1; followLast = null; },
  flash(id) {
    const i = U.stars.findIndex(s => s.id === id);
    if (i >= 0) flashes.set(i, clock.getElapsedTime());
  },
  flyToGalaxy(gi, preciso = false) {
    const g = U.galaxies[gi];
    selected = -1; app.ui?.hidePanel();
    if (COSMO && !g.loaded && g.pezzo !== undefined) app.loadGalaxy(gi).then(ok => { if (ok && focusGal === gi) setFocus(gi); });
    const daFuori = !inFocus(gi);
    setFocus(gi);
    if (g.cluster && daFuori && !preciso) flyTo(g.cluster.centro, g.cluster.R * 1.6 + 20, 2);
    else flyTo(g.center, g.R * 2.2 + 10, 2);
  },
  /** Ricerca di un cognome: accende tutte le sue galassie e le inquadra tutte insieme. */
  cercaGalassie(gis = []) {
    cercate = gis;
    if (!gis.length) return;
    selected = -1; app.ui?.hidePanel(); setFocus(-1);
    if (gis.length === 1) return app.flyToGalaxy(gis[0]);
    // le altre nazioni spente nasconderebbero dei risultati
    if (gis.some(gi => U.galaxies[gi].paese !== U.galaxies[gis[0]].paese)) scegliPaese('');
    const box = new THREE.Box3();
    for (const gi of gis) box.expandByPoint(U.galaxies[gi].center);
    const sf = box.getBoundingSphere(new THREE.Sphere());
    flyTo(sf.center, Math.max(400, sf.radius * 2.4), 2.2);
  },
  /** Accende più persone insieme (omonimi trovati dalla ricerca); senza argomenti le spegne. */
  evidenzia(ids = []) { evidIds = new Set(ids); applyEvid(); },
  overview() {
    selected = -1; setFocus(-1); app.evidenzia(); cercate = []; app.ui?.risultati?.(); scegliPaese(''); paeseAuto = false;
    const box = new THREE.Box3();
    U.galaxies.forEach(g => box.expandByPoint(g.center));
    const sphere = box.getBoundingSphere(new THREE.Sphere());
    // inquadra dove stanno quasi tutte le stelle, non le poche galassie sperdute ai bordi
    const ds = U.galaxies.map(g => g.center.distanceTo(sphere.center) * (gN(g) > 1 ? 1 : 0)).sort((x, y) => x - y);
    const r85 = ds[Math.floor(ds.length * 0.85)] || sphere.radius;
    // il cosmo intero è grande: da più vicino, se no le stelle lontane si spengono tutte
    flyTo(sphere.center, Math.max(150, r85 * (COSMO ? 1.15 : 2.2)), 2.2);
  },
  setYear(y) { shared.uYear.value = y; },
  get cosmo() { return COSMO ? CG : null; },
  /**
   * Cosmo: scarica le persone di un cognome (tutte le galassie del suo cluster) e le mette in cielo.
   * Ritorna true se qualcosa è cambiato.
   */
  volaPaese,
  async loadGalaxy(gi) {
    const g = CG?.galaxies[gi];
    if (!g || g.loaded || g.pezzo === undefined) return false;
    return caricaCognome(g.chiave);
  },
  caricaCognome: k => caricaCognome(k),
  // con la scheda aperta il cielo si sposta a sinistra, così la stella scelta resta visibile
  setPanelOpen(open) { viewShiftTarget = open && innerWidth > 760 ? 190 : 0; },
};
let viewShift = 0, viewShiftTarget = 0, viewShiftApplied = 0;
function updateViewShift() {
  if (Math.abs(viewShift - viewShiftTarget) < 0.5) viewShift = viewShiftTarget;
  else viewShift += (viewShiftTarget - viewShift) * 0.08;
  // aggiorna la proiezione solo quando lo scostamento cambia davvero (evita una matrice nuova a ogni frame)
  const q = Math.round(viewShift * 2) / 2;
  if (q === viewShiftApplied) return;
  viewShiftApplied = q;
  if (q === 0) camera.clearViewOffset();
  else camera.setViewOffset(innerWidth, innerHeight, q, 0, innerWidth, innerHeight);
}

// ------------------------------------------------------------------ un universo per paese
let mondo = null;
/** Sceglie un paese: le stelle e le galassie degli altri si nascondono (cc vuoto = tutti). */
function scegliPaese(cc) {
  paeseScelto = cc ? ccIdx(cc) : -1;
  shared.uPaese.value = paeseScelto;
  galSceltaT = 0;
  const sel = document.getElementById('paese');
  if (sel && sel.value !== (cc || '')) sel.value = cc || '';
}
// paese guardato: entrando in una regione la si sceglie da sola (le altre si spengono), uscendo torna tutto.
// Margine fra entrare e uscire, così ai confini non salta avanti e indietro.
let paeseAuto = false, paeseAutoT = 0;
function paeseGuardato() {
  const now = performance.now();
  if (!mondo || flight || now - paeseAutoT < 300) return;
  paeseAutoT = now;
  if (paeseScelto >= 0 && !paeseAuto) return; // scelto a mano: resta
  const c = camera.position, t = controls.target;
  let best = null, bestS = Infinity;
  for (const p of mondo.paesi) {
    const s = t.distanceTo(p.centro) / p.R;
    if (s < bestS && c.distanceTo(p.centro) < p.R * 2.2) { bestS = s; best = p; }
  }
  const ora = paeseScelto >= 0 ? mondo.paesi.find(p => ccIdx(p.cc) === paeseScelto) : null;
  if (ora) {
    const sOra = t.distanceTo(ora.centro) / ora.R;
    if (c.distanceTo(ora.centro) > ora.R * 3) { scegliPaese(''); paeseAuto = false; return; }
    if (best && best !== ora && bestS < 0.6 && sOra > 1.1) scegliPaese(best.cc);
    return;
  }
  if (best && bestS < 0.8) { scegliPaese(best.cc); paeseAuto = true; }
}
function volaPaese(cc) {
  const p = mondo?.paesi.find(x => x.cc === cc);
  if (!p) return;
  scegliPaese(cc); paeseAuto = false;
  selected = -1; setFocus(-1); app.evidenzia();
  flyTo(p.centro, p.R * 2.4, 2.4);
}
/** La tendina dei paesi in alto: i più popolosi prima. */
function sceltaPaese() {
  const sel = document.getElementById('paese');
  if (!sel) return;
  const fmt = n => n.toLocaleString();
  sel.replaceChildren(new Option(t('country_pick'), ''), ...mondo.paesi.slice().sort((a, b) => b.n - a.n)
    .map(p => new Option(`${bandiera(p.cc)} ${p.nome} · ${fmt(p.n)}`, p.cc)));
  sel.hidden = false;
  sel.addEventListener('change', () => { if (sel.value) volaPaese(sel.value); else app.overview(); sel.blur(); });
}

// ------------------------------------------------------------------ cosmo a pezzi
// di default si usano i chunk .db3 (compressi); i JSON restano come ripiego o con ?formato=json
let usaDb3 = false;
const pezzi = new Map();
async function caricaPezzo(n) {
  const pad = String(n).padStart(4, '0');
  if (usaDb3) {
    try { return await loadChunkDb3(`data/cosmo/db3/p/${pad}.db3`); }
    catch (e) { console.warn('pezzo db3 non disponibile, uso il JSON:', n, e); }
  }
  return fetchJson(`data/cosmo/p/${pad}.json`);
}
const pezzo = n => {
  if (!pezzi.has(n)) pezzi.set(n, caricaPezzo(n).catch(e => { pezzi.delete(n); throw e; }));
  return pezzi.get(n);
};
const inCarico = new Map();
function caricaCognome(k) {
  const ids = CG.perChiave.get(k);
  if (!ids || CG.galaxies[ids[0]].loaded) return Promise.resolve(false);
  if (inCarico.has(k)) return inCarico.get(k);
  const pr = (async () => {
    const P = await pezzo(CG.galaxies[ids[0]].pezzo);
    if (CG.galaxies[ids[0]].loaded) return false;
    const rows = P.persone[k] || [];
    const start = addCosmoPersons(rows, P.legami);
    // le righe sono già in ordine di morte: ogni galassia del cluster prende le sue, in fila
    let o = 0;
    for (const gi of ids) {
      const g = CG.galaxies[gi], m = gi === ids[ids.length - 1] ? rows.length - o : g.n;
      g.members = [];
      for (let t = 0; t < m; t++) { galOfPerson[start + o + t] = gi; g.members.push(start + o + t); }
      o += m; g.n = m; g.loaded = true; g.sectors = [];
    }
    aggiungiStelle(ids, start);
    return true;
  })().finally(() => inCarico.delete(k));
  inCarico.set(k, pr);
  return pr;
}

/** Finestra di caricamento con la percentuale. */
const caric = document.getElementById('caricamento');
function caricamento(testo, frazione) {
  if (!caric) return;
  caric.hidden = frazione === null;
  if (frazione === null) return;
  caric.querySelector('.cosa').textContent = testo;
  caric.querySelector('.perc').textContent = Math.round(frazione * 100) + '%';
  caric.querySelector('.barra i').style.width = (frazione * 100).toFixed(1) + '%';
}
const pausa = () => new Promise(r => requestAnimationFrame(() => r()));

// ------------------------------------------------------------------ avvio
if (COSMO) {
  // indice .db3 (un file compresso, più veloce e leggero); se manca si torna ai due JSON
  const formato = new URLSearchParams(location.search).get('formato');
  let E = null, P = null;
  caricamento(t('loading_sky'), 0);
  if (formato !== 'json') {
    try {
      const R = await loadIndexDb3('data/cosmo/db3/index.db3', (got, all) => {
        if (all) caricamento(t('loading_sky'), 0.9 * Math.min(1, got / all));
      });
      E = R.E; P = R.P; usaDb3 = true;
    } catch (e) { console.warn('indice db3 non disponibile, uso i JSON:', e); }
  }
  if (!E) {
    // due file: le entità (cognomi e persone sole) e dove stanno nel cielo.
    const fatto = [0, 0], tot = [31e6, 12e6];
    const prog = j => (got, all) => { fatto[j] = got; if (all) tot[j] = all; caricamento(t('loading_sky'), 0.9 * (fatto[0] + fatto[1]) / (tot[0] + tot[1])); };
    [E, P] = await Promise.all([fetchJson('data/cosmo/entita.json', prog(0)), fetchJson('data/cosmo/posizioni.json', prog(1))]);
  }
  caricamento(t('loading_light', { n: E.galassie.length + E.singoli.length }), 0.92); await pausa();
  CG = cosmoGalaxies(E, P.pos);
  if (P.paesi) { mondo = costruisciPaesi(P, shared); scene.add(mondo.gruppo); sceltaPaese(); }
  startCosmo(E);
  galOfPerson = E.singoli.map((_, s) => E.galassie.length ? CG.galaxies.length - E.singoli.length + s : s);
  caricamento(t('loading_draw'), 0.96); await pausa();
} else await load();
buildUniverse();
caricamento('', null);
anim = null; basePos.set(U.stars.flatMap(s => [s.pos.x, s.pos.y, s.pos.z]));
initUI(app);
app.overview();
flight = null;
{
  const box = new THREE.Box3();
  U.galaxies.forEach(g => box.expandByPoint(g.center));
  const sphere = box.getBoundingSphere(new THREE.Sphere());
  controls.target.copy(sphere.center);
  camera.position.copy(sphere.center).add(new THREE.Vector3(0, 0.55, 1).normalize().multiplyScalar(Math.max(150, sphere.radius * (COSMO ? 1.3 : 2.6))));
}
// pannello di regolazione: solo in locale (o con ?regola) per chi sviluppa
if (/^(localhost|127\.0\.0\.1)$/.test(location.hostname) || new URLSearchParams(location.search).has('regola')) pannello();
app.pronto = true; // da qui la ricerca dall'indirizzo (?cerca=) può volare

// ------------------------------------------------------------------ link condivisibili
// L'indirizzo segue sempre ciò che si guarda: persona scelta (e candela aperta), galassia a fuoco,
// punto di vista. Chi apre il link arriva nello stesso posto.
function linkAttuale() {
  const q = new URLSearchParams();
  const dati = new URLSearchParams(location.search).get('dati');
  if (dati) q.set('dati', dati);
  const r = v => Math.round(v * 10) / 10;
  if (selected >= 0) {
    const s = U.stars[selected], g = U.galaxies[s.galaxy];
    q.set('persona', s.id);
    if (COSMO && g?.chiave) q.set('cognome', g.chiave);
    if (app.inPrato === s.id) q.set('candela', '1');
  } else {
    if (focusGal >= 0) q.set('galassia', U.galaxies[focusGal].key);
    const c = camera.position, t = controls.target;
    q.set('vista', [c.x, c.y, c.z, t.x, t.y, t.z].map(r).join(','));
  }
  if (shared.uYear.value < U.nowY - 0.5) q.set('anno', Math.round(shared.uYear.value));
  return location.pathname + '?' + q.toString().replace(/%2C/g, ',').replace(/%3A/g, ':');
}
let ultimoLink = '';
setInterval(() => {
  if (flight && !app.paused) return; // a volo finito (nel prato il firmamento è fermo)
  const l = linkAttuale();
  if (l !== ultimoLink) { ultimoLink = l; history.replaceState(null, '', l); }
}, 600);

async function apriDalLink() {
  const q = new URLSearchParams(location.search);
  const persona = q.get('persona'), galassia = q.get('galassia'), vista = q.get('vista'), anno = q.get('anno');
  if (q.get('paese') && !persona && !galassia && !vista) return setTimeout(() => volaPaese(q.get('paese').toUpperCase()), 2300);
  if (!persona && !galassia && !vista) return;
  const chiave = q.get('cognome') || (galassia?.startsWith('cognome:') ? galassia.slice(8).split('#')[0] : null);
  if (COSMO && chiave) {
    caricamento(t('loading_family'), 0.5);
    await caricaCognome(chiave);
    caricamento('', null);
  }
  if (anno) app.ui?.setYear(+anno);
  if (persona) {
    app.select(persona);
    if (selected >= 0 && q.get('candela')) setTimeout(() => app.ui?.apriCandela(persona), 2000);
    return;
  }
  const gi = galassia ? U.galaxies.findIndex(g => g.key === galassia) : -1;
  const v = vista?.split(',').map(Number);
  if (v?.length === 6 && v.every(Number.isFinite)) {
    flight = null;
    if (gi >= 0) setFocus(gi);
    camera.position.set(v[0], v[1], v[2]); controls.target.set(v[3], v[4], v[5]); controls.update();
  } else if (gi >= 0) app.flyToGalaxy(gi, true);
}
if (!new URLSearchParams(location.search).get('cerca')) apriDalLink();
window.__app = app; // comodo per il debug dalla console
window.__dbg = { scene, renderer, composer, camera, controls, get flight() { return flight; }, get uni() { return uni; } };

renderer.setAnimationLoop(() => {
  if (app.paused) return; // durante la scena del prato il firmamento si ferma
  const t = clock.getElapsedTime();
  shared.uTime.value = t;
  shared.uStelle.value = T.uStelle; shared.uStelleMin.value = T.uStelleMin; shared.uDimStelle.value = T.uDimStelle;
  shared.uBrillio.value = T.uBrillio; shared.uBrillioVel.value = T.uBrillioVel; shared.uCalo.value = T.uCalo;
  shared.uAloni.value = T.uAloni; shared.uPolvere.value = T.uPolvere;
  bloom.strength = T.uBloom; bloom.radius = T.uBloomR; bloom.threshold = T.uBloomS;
  if (linesObj) linesObj.material.opacity = T.uLegami;
  updateUniverse(t);
  updateCamera(t);
  updateFocus();
  // limite di vista: da vicino si vede il quartiere, da lontano tutto
  shared.uView.value = Math.max(30000, camera.position.distanceTo(controls.target) * 2.5); // da dentro un paese si vede tutto il suo cielo
  shared.uMondo.value = 1; // luce uguale a ogni distanza
  updateViewShift();
  controls.update();
  updateLabels();
  mondo?.aggiorna(camera);
  paeseGuardato();
  if (U) updateMira();
  updateEspo();
  skyBackdrop.position.copy(camera.position);
  composer.render();
  adattaQualita();
});
