// Un universo per paese, disposti come sulla mappa del mondo (tools/cosmo_layout.mjs).
// Fra un paese e l'altro un confine astrale: una linea di luce sottile che un lampo percorre.
// In alto, la tendina per volare su un paese; sul cielo, il nome di ogni paese.
import * as THREE from 'three';
import { hashStr, mulberry32 } from './layout.js';
import { t, lang } from './i18n.js';

const nomi = (() => { try { return new Intl.DisplayNames([lang], { type: 'region' }); } catch { return null; } })();
export const nomePaese = cc => cc === 'XX' ? t('country_unknown') : (nomi?.of(cc) || cc);
export const bandiera = cc => cc === 'XX' ? '✦' : String.fromCodePoint(...[...cc].map(c => 0x1F1A5 + c.charCodeAt(0)));

const tinta = cc => mulberry32(hashStr('paese:' + cc))();

/**
 * P: posizioni.json (paesi [cc, x, z, R, persone, entità], confini [x1, z1, x2, z2, a, b]).
 * Ritorna { gruppo, aggiorna(camera, target), paesi }.
 */
export function costruisciPaesi(P, shared) {
  const paesi = P.paesi.map(([cc, x, z, R, n, e]) => ({ cc, centro: new THREE.Vector3(x, 0, z), R, n, e, nome: nomePaese(cc) }));
  const gruppo = new THREE.Group();

  // ---- confini: una linea unica e brillante per lato, sul piano dei paesi.
  // Fra due paesi la linea sfuma dal colore dell'uno a quello dell'altro e un lampo di luce la percorre;
  // verso il vuoto resta un filo più tenue.
  const pos = [], col = [], fase = [], forza = [];
  const ca = new THREE.Color(), cb = new THREE.Color();
  for (const [x1, z1, x2, z2, a, b] of P.confini) {
    const A = paesi[a], B = b >= 0 ? paesi[b] : null;
    // oro, appena sfumato verso il colore di ciascun paese
    ca.setHSL(0.11 + (tinta(A.cc) - 0.5) * 0.04, 0.85, 0.62);
    cb.setHSL(0.11 + ((B ? tinta(B.cc) : tinta(A.cc)) - 0.5) * 0.04, 0.85, 0.62);
    pos.push(x1, 0, z1, x2, 0, z2);
    col.push(ca.r, ca.g, ca.b, cb.r, cb.g, cb.b);
    const len = Math.hypot(x2 - x1, z2 - z1);
    const f0 = (x1 + z1) * 0.00008;
    fase.push(f0, f0 + len * 0.00008);
    forza.push(B ? 1 : 0.75, B ? 1 : 0.75);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('aColor', new THREE.Float32BufferAttribute(col, 3));
  geo.setAttribute('aFase', new THREE.Float32BufferAttribute(fase, 1));
  geo.setAttribute('aForza', new THREE.Float32BufferAttribute(forza, 1));
  // ---- confine 3D: una parete di luce dorata, alta uguale ovunque, che sfuma verso l'alto.
  // Sta nel mondo (non sullo schermo), quindi i lati si uniscono senza gradini e da ogni angolo ha lo stesso spessore.
  const ALTA = 700;
  const nS = pos.length / 6;
  const wP = new Float32Array(nS * 12), wH = new Float32Array(nS * 4), wC = new Float32Array(nS * 12),
    wF = new Float32Array(nS * 4), wA = new Float32Array(nS * 4), wI = [];
  for (let k = 0; k < nS; k++) {
    for (let v = 0; v < 4; v++) {
      const fine = v & 1, su = v >> 1;
      wP.set([pos[k * 6 + fine * 3], su * ALTA, pos[k * 6 + fine * 3 + 2]], (k * 4 + v) * 3);
      wH[k * 4 + v] = su;
      wC.set(col.slice(k * 6 + fine * 3, k * 6 + fine * 3 + 3), (k * 4 + v) * 3);
      wF[k * 4 + v] = fase[k * 2 + fine]; wA[k * 4 + v] = forza[k * 2];
    }
    const b = k * 4; wI.push(b, b + 1, b + 2, b + 1, b + 3, b + 2);
  }
  const wgeo = new THREE.BufferGeometry();
  wgeo.setAttribute('position', new THREE.BufferAttribute(wP, 3));
  wgeo.setAttribute('aH', new THREE.BufferAttribute(wH, 1));
  wgeo.setAttribute('aColor', new THREE.BufferAttribute(wC, 3));
  wgeo.setAttribute('aFase', new THREE.BufferAttribute(wF, 1));
  wgeo.setAttribute('aForza', new THREE.BufferAttribute(wA, 1));
  wgeo.setIndex(wI);
  const wmat = new THREE.ShaderMaterial({
    uniforms: { uTime: shared.uTime },
    vertexShader: /* glsl */`
      attribute float aH; attribute vec3 aColor; attribute float aFase; attribute float aForza;
      varying float vH; varying vec3 vColor; varying float vFase; varying float vA;
      void main() {
        vH = aH; vColor = aColor; vFase = aFase; vA = aForza;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }`,
    fragmentShader: /* glsl */`
      uniform float uTime;
      varying float vH; varying vec3 vColor; varying float vFase; varying float vA;
      void main() {
        float lampo = pow(0.5 + 0.5 * sin(vFase * 6.0 - uTime * 0.6), 12.0);
        float velo = pow(1.0 - vH, 2.5) * (0.22 + 0.35 * lampo);
        gl_FragColor = vec4(vColor * velo * vA, 1.0);
      }`,
    transparent: true, depthWrite: false, depthTest: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending,
  });
  const parete = new THREE.Mesh(wgeo, wmat);
  parete.frustumCulled = false;
  gruppo.add(parete);

  // ---- alla base della parete un filo d'oro di spessore costante sullo schermo
  const rA = new Float32Array(nS * 12), rB = new Float32Array(nS * 12), rL = new Float32Array(nS * 8),
    rC = new Float32Array(nS * 12), rP = new Float32Array(nS * 4), rI = [];
  for (let k = 0; k < nS; k++) {
    for (let v = 0; v < 4; v++) {
      rA.set(pos.slice(k * 6, k * 6 + 3), (k * 4 + v) * 3);
      rB.set(pos.slice(k * 6 + 3, k * 6 + 6), (k * 4 + v) * 3);
      const fine = v >> 1, lato = v & 1 ? 1 : -1;
      rL.set([fine, lato], (k * 4 + v) * 2);
      rC.set(col.slice(k * 6 + fine * 3, k * 6 + fine * 3 + 3), (k * 4 + v) * 3);
      rP[k * 4 + v] = forza[k * 2];
    }
    const b = k * 4; rI.push(b, b + 1, b + 2, b + 1, b + 3, b + 2);
  }
  const rgeo = new THREE.BufferGeometry();
  rgeo.setAttribute('position', new THREE.BufferAttribute(rA, 3));
  rgeo.setAttribute('aB', new THREE.BufferAttribute(rB, 3));
  rgeo.setAttribute('aL', new THREE.BufferAttribute(rL, 2));
  rgeo.setAttribute('aColor', new THREE.BufferAttribute(rC, 3));
  rgeo.setAttribute('aForza', new THREE.BufferAttribute(rP, 1));
  rgeo.setIndex(rI);
  const rmat = new THREE.ShaderMaterial({
    uniforms: { uRes: { value: new THREE.Vector2(1, 1) }, uLarg: { value: 2.2 } },
    vertexShader: /* glsl */`
      attribute vec3 aB; attribute vec2 aL; attribute vec3 aColor; attribute float aForza;
      uniform vec2 uRes; uniform float uLarg;
      varying vec3 vColor; varying float vA; varying float vLato;
      void main() {
        vec4 pa = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        vec4 pb = projectionMatrix * modelViewMatrix * vec4(aB, 1.0);
        if (pa.w < 1.0 || pb.w < 1.0) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
        vec2 sa = pa.xy / pa.w * uRes, sb = pb.xy / pb.w * uRes;
        vec2 dir = normalize(sb - sa + 1e-5), nrm = vec2(-dir.y, dir.x);
        vec4 p = aL.x > 0.5 ? pb : pa;
        // i capi si allungano di mezzo spessore: i lati si sovrappongono e l'angolo resta pieno
        p.xy += (nrm * aL.y + dir * (aL.x > 0.5 ? 1.0 : -1.0)) * uLarg / uRes * p.w;
        gl_Position = p;
        vColor = aColor; vA = aForza; vLato = aL.y;
      }`,
    fragmentShader: /* glsl */`
      varying vec3 vColor; varying float vA; varying float vLato;
      void main() {
        float x = abs(vLato);
        float filo = 1.0 - smoothstep(0.35, 1.0, x);
        vec3 c = mix(vColor, vec3(1.0, 0.94, 0.8), 0.5) * filo * 0.75;
        gl_FragColor = vec4(c * vA, 1.0);
      }`,
    transparent: true, depthWrite: false, depthTest: false, blending: THREE.AdditiveBlending,
  });
  const nastro = new THREE.Mesh(rgeo, rmat);
  nastro.frustumCulled = false;
  gruppo.add(nastro);

  // ---- scintillio: dentro ogni universo qualche granello d'oro sospeso che respira piano
  const sP = [], sS = [];
  for (const p of paesi) {
    const n = Math.max(3, Math.round(p.R * p.R / 500000));
    for (let i = 0; i < n; i++) {
      const r = p.R * 0.85 * Math.sqrt(Math.random()), a = Math.random() * Math.PI * 2;
      sP.push(p.centro.x + Math.cos(a) * r, (Math.random() - 0.5) * p.R * 0.5, p.centro.z + Math.sin(a) * r);
      sS.push(Math.random(), Math.random(), 0);
    }
  }
  const sgeo = new THREE.BufferGeometry();
  sgeo.setAttribute('position', new THREE.Float32BufferAttribute(sP, 3));
  sgeo.setAttribute('aS', new THREE.Float32BufferAttribute(sS, 3));
  const smat = new THREE.ShaderMaterial({
    uniforms: { uTime: shared.uTime, uPx: { value: Math.min(devicePixelRatio || 1, 2) } },
    vertexShader: /* glsl */`
      attribute vec3 aS;
      uniform float uTime; uniform float uPx;
      varying float vL; varying float vT;
      void main() {
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        gl_Position = projectionMatrix * mv;
        // respiro lento e morbido: ogni granello si accende e si spegne piano in 8-20 s, ognuno col suo tempo
        float ph = uTime * (0.05 + 0.075 * aS.y) + aS.x * 6.2832;
        float lampo = pow(0.5 - 0.5 * cos(ph * 6.2832), 2.0);
        vL = 0.3 * lampo * lampo;
        vT = lampo;
        float vicino = clamp(30000.0 / -mv.z, 0.6, 2.0);
        gl_PointSize = (4.0 + 6.0 * lampo) * vicino * uPx;
        if (mv.z > -1.0) gl_PointSize = 0.0;
      }`,
    fragmentShader: /* glsl */`
      varying float vL; varying float vT;
      void main() {
        vec2 q = gl_PointCoord * 2.0 - 1.0;
        float r = length(q);
        // solo un alone tondo e sfumato, niente raggi
        float a = exp(-r * r * 4.0) * (1.0 - smoothstep(0.7, 1.0, r)) * vL;
        vec3 c = mix(vec3(1.0, 0.74, 0.35), vec3(1.0, 0.92, 0.75), vT);
        gl_FragColor = vec4(c * a, 1.0);
      }`,
    transparent: true, depthWrite: false, depthTest: false, blending: THREE.AdditiveBlending,
  });
  const scintille = new THREE.Points(sgeo, smat);
  scintille.frustumCulled = false;
  // (scintille tolte: vibrano le luci vere)


  // ---- nomi dei paesi sul cielo
  const strato = document.createElement('div');
  strato.id = 'nomi-paesi';
  document.body.appendChild(strato);
  for (const p of paesi) {
    p.el = document.createElement('div');
    p.el.className = 'nome-paese';
    p.el.style.display = 'none';
    p.el.textContent = `${bandiera(p.cc)} ${p.nome}`;
    strato.appendChild(p.el);
  }
  const v = new THREE.Vector3();
  function aggiorna(camera) {
    const W = innerWidth, Hh = innerHeight, f = Hh / 2 / Math.tan(camera.fov * Math.PI / 360);
    for (const p of paesi) {
      v.copy(p.centro).project(camera);
      const d = camera.position.distanceTo(p.centro);
      const rpx = p.R / d * f;                        // raggio del paese sullo schermo
      const dentro = d < p.R * 1.2;
      const sy = (1 - v.y) / 2 * Hh - rpx * 1.05;      // sotto la barra in alto il nome si nasconde
      const ok = v.z < 1 && Math.abs(v.x) < 1.1 && sy > 90 && sy < Hh - 70 && !dentro && rpx > 14;
      if (!ok) { if (p.vis) { p.el.style.display = 'none'; p.vis = false; } continue; }
      if (!p.vis) { p.el.style.display = ''; p.vis = true; }
      const size = Math.max(11, Math.min(30, rpx / 6));
      const op = Math.min(1, (rpx - 14) / 20) * Math.min(1, (d - p.R * 1.2) / (p.R * 1.5));
      const tr = `translate(-50%, -50%) translate(${((v.x + 1) / 2 * W).toFixed(1)}px, ${sy.toFixed(1)}px)`;
      const fs = size.toFixed(1) + 'px', opS = op.toFixed(2);
      if (p.el._tr !== tr) { p.el._tr = tr; p.el.style.transform = tr; }
      if (p.el._fs !== fs) { p.el._fs = fs; p.el.style.fontSize = fs; }
      if (p.el._op !== opS) { p.el._op = opS; p.el.style.opacity = opS; }
    }
    // da lontanissimo le tende restano un filo; nel cuore di un paese si spengono
    rmat.uniforms.uRes.value.set(W / 2, Hh / 2);
  }
  return { gruppo, aggiorna, paesi };
}
