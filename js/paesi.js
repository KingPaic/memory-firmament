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
    ca.setHSL(tinta(A.cc), 0.8, 0.68);
    cb.setHSL(B ? tinta(B.cc) : tinta(A.cc), 0.8, 0.68);
    if (B) { ca.lerp(new THREE.Color(1, 1, 1), 0.25); cb.lerp(new THREE.Color(1, 1, 1), 0.25); }
    pos.push(x1, 0, z1, x2, 0, z2);
    col.push(ca.r, ca.g, ca.b, cb.r, cb.g, cb.b);
    const len = Math.hypot(x2 - x1, z2 - z1);
    const f0 = (x1 + z1) * 0.00008;
    fase.push(f0, f0 + len * 0.00008);
    forza.push(B ? 1 : 0.35, B ? 1 : 0.35);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('aColor', new THREE.Float32BufferAttribute(col, 3));
  geo.setAttribute('aFase', new THREE.Float32BufferAttribute(fase, 1));
  geo.setAttribute('aForza', new THREE.Float32BufferAttribute(forza, 1));
  const mat = new THREE.ShaderMaterial({
    uniforms: { uTime: shared.uTime, uLuce: { value: 1 } },
    vertexShader: /* glsl */`
      attribute vec3 aColor; attribute float aFase; attribute float aForza;
      varying vec3 vColor; varying float vFase; varying float vA;
      void main() {
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        float d = -mv.z;
        vColor = aColor; vFase = aFase;
        float lontano = 1.0 - 0.6 * smoothstep(60000.0, 250000.0, d);
        vA = aForza * lontano;
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: /* glsl */`
      uniform float uTime; uniform float uLuce;
      varying vec3 vColor; varying float vFase; varying float vA;
      void main() {
        float lampo = pow(0.5 + 0.5 * sin(vFase * 6.0 - uTime * 0.8), 8.0);
        float a = vA * uLuce * (0.75 + 0.9 * lampo);
        gl_FragColor = vec4(vColor * a, a);
      }`,
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
  });
  const tende = new THREE.LineSegments(geo, mat);
  tende.frustumCulled = false;
  gruppo.add(tende);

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
      p.el.style.transform = `translate(-50%, -50%) translate(${((v.x + 1) / 2 * W).toFixed(1)}px, ${sy.toFixed(1)}px)`;
      p.el.style.fontSize = size.toFixed(1) + 'px';
      p.el.style.opacity = op.toFixed(2);
    }
    // da lontanissimo le tende restano un filo; nel cuore di un paese si spengono
    mat.uniforms.uLuce.value = 1;
  }
  return { gruppo, aggiorna, paesi };
}
