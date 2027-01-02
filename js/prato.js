// "Accendi una stella": un prato di notte sul lago, sopra la volta celeste vista da dentro
// l'universo della memoria. Una lanterna di carta con una candela parte dall'acqua e sale
// fino alla stella della persona scelta.
import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { BaglioreMorbido } from './bagliore.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { Reflector } from 'three/addons/objects/Reflector.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { T } from './regola.js';
import { t, t as tr } from './i18n.js';

const SKY = 2000;          // raggio della volta delle stelle
const EYE = new THREE.Vector3(0, 1.6, 0);
const LAKE = { x: 0, z: -34, rx: 30, rz: 27 };
const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const yearOf = d => (d ? String(d).slice(0, 4).replace(/^0+/, '') : '');
// «* 1685 · † 1750»: nascita e morte sempre scritte (nascita ignota = ?)
const vita = (q, st) => { const d = yearOf(q?.death) || (st?.deathY != null ? String(Math.round(st.deathY)) : ''); return d ? `* ${yearOf(q?.birth) || '?'} · † ${d}` : ''; };

function rng(seed) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

function glowTexture() {
  const c = document.createElement('canvas'); c.width = c.height = 128;
  const g = c.getContext('2d'), gr = g.createRadialGradient(64, 64, 0, 64, 64, 64);
  gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(0.15, 'rgba(255,255,255,0.6)');
  gr.addColorStop(0.45, 'rgba(255,255,255,0.12)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = gr; g.fillRect(0, 0, 128, 128);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
}

export function openMeadow(app, personId, { onLaunch, onClose } = {}) {
  const U = app.universe;
  const ti = U.stars.findIndex(s => s.id === personId);
  if (ti < 0) return;
  const regola = document.getElementById('regola'); regola?.mostraScheda?.('Prato');
  const person = U.stars[ti];
  const p = app.personOf ? app.personOf(personId) : null;
  const tGal = person.galaxy;
  const gT = U.galaxies[tGal];
  // con una famiglia si vede solo la sua galassia; da sola, la stella sta nel cielo di tutto l'universo
  // in un cluster la famiglia è tutto il cluster (le sue galassie sono in fila nell'elenco)
  const cl = gT?.cluster || null;
  const famGals = cl ? Array.from({ length: cl.k }, (_, j) => tGal - cl.j + j) : [tGal];
  const famSet = new Set(famGals);
  const famAll = famGals.flatMap(gi => U.galaxies[gi]?.members || []);
  const famMode = !!gT && famAll.length > 1;
  // quanto è lontana nel tempo la morte di ognuno da quella della persona: 0 = la più vicina, 1 = la più lontana
  const lontano = new Map(), nellaVia = new Map(); // nellaVia: indice → età alla morte (null se ignota)
  if (cl) {
    const y0 = person.deathY;
    const ord = famAll.filter(i => i !== ti).sort((a, b) => Math.abs(U.stars[a].deathY - y0) - Math.abs(U.stars[b].deathY - y0));
    ord.forEach((i, k) => lontano.set(i, ord.length > 1 ? k / (ord.length - 1) : 0));
    // chi sta dentro la Via Lattea (il quarto morto più vicino nel tempo): luce secondo l'età alla morte
    ord.slice(0, Math.max(1, Math.round(ord.length * 0.25))).forEach(i => {
      const q = app.personOf?.(U.stars[i].id), b = parseInt(yearOf(q?.birth)), dY = U.stars[i].deathY;
      nellaVia.set(i, Number.isFinite(b) && dY != null && dY - b >= 0 && dY - b < 120 ? dY - b : null);
    });
  }

  // ------------------------------------------------------------ DOM
  const root = document.createElement('div');
  root.id = 'prato';
  root.innerHTML = `
    <canvas></canvas>
    <div class="pr-labels"></div>
    <div class="pr-top"><div class="pr-kicker">${t('pr_kicker')}</div><h2>${esc(p?.name || person.name || '')}</h2>
      <div class="pr-dates">${vita(p, person)}</div></div>
    <div class="pr-bottom"><p class="pr-msg">${t(famMode ? 'pr_msg_fam' : 'pr_msg_alone')}<br>${t('pr_msg2')}</p>
      <div class="pr-btns"><button class="primary pr-light">${t('pr_light')}</button><button class="ghost pr-link">${t('share')}</button><button class="ghost pr-back">${t('pr_back')}</button></div></div>`;
  document.body.appendChild(root);
  const canvas = root.querySelector('canvas'), labelsEl = root.querySelector('.pr-labels');
  const msg = root.querySelector('.pr-msg'), btnLight = root.querySelector('.pr-light'), btnBack = root.querySelector('.pr-back');
  requestAnimationFrame(() => root.classList.add('on'));

  // ------------------------------------------------------------ scena
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
  // come nel firmamento: sui display densi si parte da 1.5x e si scende se il prato arranca
  const basePR = Math.min(devicePixelRatio || 1, 2);
  let qualScale = Math.min(1, 1.5 / basePR);
  const pixelRatioNow = () => Math.max(0.75, basePR * qualScale);
  renderer.setPixelRatio(pixelRatioNow());
  renderer.setSize(innerWidth, innerHeight);
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.05;
  const scene = new THREE.Scene();
  // aria della notte: colline e alberi lontani sfumano nel chiarore dell'orizzonte
  scene.fog = new THREE.FogExp2(0x060a14, 0.0019);
  scene.background = new THREE.Color(0x02030a);
  const camera = new THREE.PerspectiveCamera(62, innerWidth / innerHeight, 0.05, 6000);
  camera.position.copy(EYE);
  const composer = new EffectComposer(renderer);
  composer.addPass(new RenderPass(scene, camera));
  const bloom = new BaglioreMorbido(new THREE.Vector2(innerWidth, innerHeight), 0.9, 0.35, 0.22);
  composer.addPass(bloom);
  composer.addPass(new OutputPass());
  const glow = glowTexture();
  const uTime = { value: 0 };

  // --- dove siamo. Famiglia: davanti alla sua galassia, vista di faccia, così le sue stelle
  // riempiono un bel pezzo di cielo; la stella scelta è alta davanti a noi, sopra il lago,
  // e il centro della galassia sta più in alto sulla stessa verticale.
  // Stella sola: al centro dell'universo, con il cielo girato verso di lei.
  const el = THREE.MathUtils.degToRad(34), az = THREE.MathUtils.degToRad(12);
  const S = new THREE.Vector3(Math.sin(az) * Math.cos(el), Math.sin(el), -Math.cos(az) * Math.cos(el));
  let O, Q;
  if (famMode) {
    const nrm = new THREE.Vector3(0, 1, 0).applyQuaternion(gT.quat);
    O = gT.center.clone().addScaledVector(nrm, -gT.R * 1.4);
    const a = person.pos.clone().sub(O).normalize(), c = gT.center.clone().sub(O).normalize();
    let e2 = c.clone().addScaledVector(a, -a.dot(c));
    if (e2.lengthSq() < 1e-8) e2 = new THREE.Vector3(0, 1, 0).addScaledVector(a, -a.y);
    if (e2.lengthSq() < 1e-8) e2 = new THREE.Vector3(1, 0, 0);
    e2.normalize();
    const up = new THREE.Vector3(0, 1, 0).addScaledVector(S, -S.y).normalize();
    const src = new THREE.Matrix4().makeBasis(a, e2, a.clone().cross(e2));
    const dst = new THREE.Matrix4().makeBasis(S, up, S.clone().cross(up));
    Q = new THREE.Quaternion().setFromRotationMatrix(dst.multiply(src.transpose()));
  } else {
    const box = new THREE.Box3();
    U.galaxies.forEach(g => box.expandByPoint(g.center));
    O = box.getCenter(new THREE.Vector3());
    O.y -= 30;
    if (O.distanceTo(person.pos) < 80) O.add(new THREE.Vector3(150, -40, 120));
    Q = new THREE.Quaternion().setFromUnitVectors(person.pos.clone().sub(O).normalize(), S);
  }
  let skyDir = (v, out = new THREE.Vector3()) => out.copy(v).sub(O).normalize().applyQuaternion(Q);
  if (famMode) {
    // la famiglia si stende su tutta la volta: il centro della galassia allo zenit, il bordo
    // basso sull'orizzonte, con area uguale (stelle sparse come nella galassia); la stella scelta davanti, sopra il lago
    const inv = gT.quat.clone().invert();
    const polar = v => { const l = v.clone().sub(gT.center).applyQuaternion(inv); return [Math.hypot(l.x, l.z), Math.atan2(l.z, l.x)]; };
    // posto in classifica per distanza dal centro: così il cielo si riempie in modo uniforme
    const rs = gT.members.map(i => polar(U.stars[i].pos)[0]).sort((a, b) => a - b);
    const qOf = r => { let lo = 0, hi = rs.length; while (lo < hi) { const m = (lo + hi) >> 1; if (rs[m] < r) lo = m + 1; else hi = m; } return lo / Math.max(1, rs.length - 1); };
    const th0 = polar(person.pos)[1];
    const K = 1 - Math.sin(THREE.MathUtils.degToRad(12));
    skyDir = (v, out = new THREE.Vector3()) => {
      const [r, th] = polar(v);
      const se = 1 - K * Math.min(1, qOf(r)), ce = Math.sqrt(Math.max(0, 1 - se * se));
      const a = th - th0 + az;
      return out.set(Math.sin(a) * ce, se, -Math.cos(a) * ce);
    };
  }
  // la Via Lattea: un arco fisso che attraversa il cielo, col nucleo più chiaro basso a sud-ovest
  let bandN = new THREE.Vector3(0.86, 0.42, 0.28).normalize();
  if (cl) {
    // cluster: la famiglia segue la striscia della galassia su tutta la volta visibile, anche dietro.
    // La striscia passa per la stella scelta (davanti, 22° d'altezza); chi è morto in date vicine
    // sta sulla striscia accanto a lei, chi è morto più lontano nel tempo se ne allontana fino ai poli.
    const D = THREE.MathUtils.degToRad, ec = D(22);
    const C = new THREE.Vector3(Math.sin(az) * Math.cos(ec), Math.sin(ec), -Math.cos(az) * Math.cos(ec));
    bandN = bandN.clone().addScaledVector(C, -bandN.dot(C)).normalize();
    const V = bandN.clone().cross(C).normalize();
    const P = t => C.clone().multiplyScalar(Math.cos(t)).addScaledVector(V, Math.sin(t));
    let t0 = 0, t1 = 0; // tratto della striscia sopra l'orizzonte
    while (t1 < Math.PI && P(t1 + 0.02).y > 0.06) t1 += 0.02;
    while (t0 > -Math.PI && P(t0 - 0.02).y > 0.06) t0 -= 0.02;
    const h = (i, k) => ((Math.sin(i * 12.9898 + k * 78.233) * 43758.5453) % 1 + 1) % 1;
    // la striscia com'è disegnata (stesse formule dello shader): centro ondulato e larghezza w
    const up = new THREE.Vector3(0, 1, 0);
    const core = up.clone().cross(bandN).normalize().lerp(up, 0.25).projectOnPlane(bandN).normalize();
    const v2 = bandN.clone().cross(core);
    const lOf = d => Math.atan2(d.dot(v2), d.dot(core));
    const at = (t, b) => P(t).multiplyScalar(Math.sqrt(1 - b * b)).addScaledVector(bandN, b);
    const dirs = new Map([[person.pos, C.clone()]]);
    // i più vicini nel tempo (un quarto) camminano lungo la striscia: il più vicino accanto alla stella,
    // poi sempre più in là, da una parte e dall'altra. Gli altri escono dalla striscia, tanto più quanto
    // più lontana è la loro morte, fino all'altro capo del cielo.
    const ord = [...lontano.keys()].sort((x, y) => lontano.get(x) - lontano.get(y));
    const nb = Math.max(1, Math.round(ord.length * 0.25));
    ord.forEach((i, k) => {
      let d;
      if (k < nb) {
        // stessa distanza tra uno e l'altro su tutta la striscia: dove un lato finisce presto
        // (verso l'orizzonte) i successivi continuano dall'altro lato, senza ammucchiarsi
        const a0 = -(t0 + 0.08), a1 = t1 - 0.08, step = (a0 + a1) / nb;
        let t;
        { // posto k-esimo: alternando i lati finché il lato corto ha spazio, poi solo sul lato lungo
          const short = Math.min(a0, a1), nShort = Math.floor(short / step), sideShort = a0 < a1 ? -1 : 1;
          if (k < 2 * nShort) t = (k % 2 ? sideShort : -sideShort) * (Math.floor(k / 2) + 1) * step;
          else t = -sideShort * (nShort + (k - 2 * nShort) + 1) * step;
        }
        const l = lOf(P(t)), w = 0.135 + 0.15 * Math.exp(-l * l * 1.3);
        d = at(t, -0.025 * Math.sin(l * 2.3) + (h(i, 2) - 0.5) * 1.1 * w);
      } else {
        const f = (k - nb) / Math.max(1, ord.length - nb - 1);
        const t = t0 + h(i, 1) * (t1 - t0);
        const l = lOf(P(t)), w = 0.135 + 0.15 * Math.exp(-l * l * 1.3);
        const bb = Math.min(0.99, w * 1.1 + 0.03 + f * (0.99 - w * 1.1 - 0.03)) * (0.92 + 0.08 * h(i, 2));
        const sg = h(i, 3) < 0.5 ? 1 : -1;
        d = at(t, sg * bb);
        if (d.y < 0.04) d = at(t, -sg * bb);
        if (d.y < 0.04) d.y = 0.04 + Math.abs(d.y) * 0.5;
      }
      dirs.set(U.stars[i].pos, d.normalize());
    });
    // anti-sovrapposizione: ogni stella porta a destra la sua scritta (nome + date); le scritte
    // sono scatole in gradi di cielo, e le stelle si scostano finché le scatole non si toccano.
    // La stella scelta resta ferma; si spinge soprattutto in verticale, così chi è nella striscia ci resta.
    {
      const degPx = 62 / innerHeight, R2D = 180 / Math.PI;
      const ids = [person.pos, ...ord.map(i => U.stars[i].pos)];
      const box = ids.map((v, j) => {
        const nm = j === 0 ? (p?.name || person.name || '') : (app.personOf?.(U.stars[ord[j - 1]].id)?.name || '');
        const px = j === 0 ? Math.max(nm.length * 9.5, 120) + 24 : Math.max(nm.length * 7.8, 100) + 20;
        return [px * degPx, (j === 0 ? 46 : 36) * degPx]; // larghezza, altezza in gradi
      });
      const D3 = ids.map(v => dirs.get(v).clone());
      const E = new THREE.Vector3(), T = new THREE.Vector3(), dv = new THREE.Vector3();
      for (let it = 0; it < 200; it++) {
        let moved = 0;
        for (let a = 0; a < D3.length; a++) {
          const A = D3[a];
          E.crossVectors(A, up); if (E.lengthSq() < 1e-6) continue; E.normalize(); T.crossVectors(E, A);
          for (let b = a + 1; b < D3.length; b++) {
            const B = D3[b]; if (A.dot(B) < 0.94) continue; // oltre ~20° non si toccano
            dv.subVectors(B, A);
            const dx = dv.dot(E) * R2D, dy = dv.dot(T) * R2D;
            const ox = Math.min(box[a][0], dx + box[b][0]) - Math.max(0, dx), oy = (box[a][1] + box[b][1]) / 2 - Math.abs(dy);
            if (ox <= 0 || oy <= 0) continue;
            moved++;
            const vert = oy < ox * 1.6;
            const sy = dy === 0 ? (a % 2 ? 1 : -1) : Math.sign(dy), sx = dx === 0 ? 1 : Math.sign(dx);
            const push = ((vert ? oy : ox) + 0.05) / R2D;
            const dir = vert ? T.clone().multiplyScalar(sy) : E.clone().multiplyScalar(sx);
            const wa = a === 0 ? 0 : 0.5, wb = a === 0 ? 1 : 0.5;
            A.addScaledVector(dir, -push * wa).normalize();
            B.addScaledVector(dir, push * wb).normalize();
            if (B.y < 0.04) { B.y = 0.04; B.normalize(); }
            if (A.y < 0.04) { A.y = 0.04; A.normalize(); }
          }
        }
        if (!moved) break;
      }
      ids.forEach((v, j) => { if (j) dirs.set(v, D3[j]); });
    }
    const base = skyDir;
    skyDir = (v, out = new THREE.Vector3()) => dirs.has(v) ? out.copy(dirs.get(v)) : base(v, out);
  }
  const coreD = new THREE.Vector3(0, 1, 0).cross(bandN).normalize().lerp(new THREE.Vector3(0, 1, 0), 0.25).projectOnPlane(bandN).normalize();

  const bandBase = famMode ? 0.8 : 0.6;
  // --- volta: notte senza luna, bagliore dell'aria all'orizzonte, Via Lattea con nubi e fenditure di polvere
  const dome = new THREE.Mesh(new THREE.SphereGeometry(SKY * 1.2, 64, 32), new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false,
    uniforms: { uN: { value: bandN }, uC: { value: coreD }, uBand: { value: bandBase } },
    vertexShader: `varying vec3 vD; void main(){ vD = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }`,
    fragmentShader: `
      varying vec3 vD; uniform vec3 uN; uniform vec3 uC; uniform float uBand;
      float h(vec3 p){ return fract(sin(dot(p, vec3(127.1,311.7,74.7))) * 43758.5453); }
      float n3(vec3 p){ vec3 i=floor(p), f=fract(p); f=f*f*(3.0-2.0*f);
        return mix(mix(mix(h(i),h(i+vec3(1,0,0)),f.x),mix(h(i+vec3(0,1,0)),h(i+vec3(1,1,0)),f.x),f.y),
                   mix(mix(h(i+vec3(0,0,1)),h(i+vec3(1,0,1)),f.x),mix(h(i+vec3(0,1,1)),h(i+vec3(1,1,1)),f.x),f.y),f.z); }
      float fbm(vec3 p){ float a=0.5, s=0.0; for(int i=0;i<6;i++){ s+=a*n3(p); p*=2.07; a*=0.5; } return s; }
      void main(){
        vec3 d = normalize(vD);
        float el = d.y;
        // fondo: blu notte che schiarisce verso l'orizzonte, con un velo verde-oro di airglow
        vec3 col = mix(vec3(0.003,0.005,0.013), vec3(0.022,0.032,0.06), pow(1.0 - clamp(el,0.0,1.0), 4.0));
        col += vec3(0.010,0.020,0.012) * exp(-pow((el-0.10)/0.09, 2.0));
        // coordinate lungo la galassia: b = distanza dal piano, l = angolo dal nucleo
        float b = dot(d, uN);
        vec3 v2 = cross(uN, uC);
        float l = atan(dot(d, v2), dot(d, uC));
        float core = exp(-l*l*1.3);
        float w = 0.135 + 0.15*core;                      // larga il 50% in più; il rigonfiamento è più spesso
        float bw = b + 0.025*sin(l*2.3) + 0.03*(fbm(d*3.0)-0.5);
        float body = exp(-bw*bw/(w*w));
        float cl = fbm(d*5.0 + 1.7);
        float gr = fbm(d*26.0);
        float lum = body * (0.25 + 1.1*cl*cl) * (0.6 + 0.8*gr) * (0.35 + 1.1*core);
        // la grande fenditura scura e le nubi di polvere
        float rift = exp(-pow((bw + 0.012*sin(l*5.0))/ (0.028 + 0.03*core), 2.0)) * smoothstep(0.35, 0.7, fbm(d*7.0+5.0));
        float dust = smoothstep(0.5, 0.78, fbm(d*11.0+9.0)) * body;
        lum *= (1.0 - 0.85*rift) * (1.0 - 0.6*dust);
        vec3 tint = mix(vec3(0.62,0.68,0.95), vec3(1.0,0.84,0.62), core*0.9);
        // polvere di stelle troppo lontane per vederle una a una
        vec3 cell = floor(d*700.0);
        float sp = step(0.9965 - 0.004*body, h(cell)) * h(cell+3.1);
        lum += sp * (0.25 + 1.5*body);
        // vicino all'orizzonte l'aria la spegne
        float ext = smoothstep(-0.02, 0.25, el);
        col += uBand * 0.11 * lum * tint * ext;
        gl_FragColor = vec4(col, 1.0);
      }`,
  }));
  scene.add(dome);

  // --- le stelle, nella loro direzione vera da qui: solo la famiglia, o tutto l'universo.
  // Nessuna deve battere la stella scelta, che è disegnata a parte e più viva di tutte.
  const list = [];
  U.stars.forEach((s, i) => { if (i !== ti && (!famMode || famSet.has(s.galaxy))) list.push(i); });
  const N = list.length;
  const sp = new Float32Array(N * 3), sc = new Float32Array(N * 3), ss = new Float32Array(N), sph = new Float32Array(N);
  const tmp = new THREE.Vector3();
  list.forEach((i, k) => {
    const s = U.stars[i];
    const d = s.pos.distanceTo(O);
    skyDir(s.pos, tmp).multiplyScalar(SKY);
    sp.set([tmp.x, tmp.y, tmp.z], k * 3);
    let b;
    if (famMode) {
      ss[k] = Math.min(3.2, 1.1 + s.size * 0.3);
      b = 0.3 + 0.03 * s.size;
      if (cl) {
        // più vicina nel tempo = più grande e più luminosa; chi è morto dopo un po' più tenue
        const q = lontano.get(i) ?? 1;
        ss[k] *= 1.8 - 0.7 * q;
        b *= (2.8 - 1.6 * Math.pow(q, 0.6)) * (s.deathY > person.deathY ? 0.85 : 1);
        if (nellaVia.has(i)) {
          // nella Via Lattea: più giovane alla morte = più luminosa (età ignota: luce media)
          const age = nellaVia.get(i), f = age == null ? 1 : 2.1 - 1.5 * Math.min(1, age / 90);
          b = 0.3 * 2.6 * f; ss[k] = Math.min(3.6, 1.6 + 0.9 * f);
        }
      }
    } else {
      // tutto l'universo: tante luci tenui, così la stella scelta spicca
      const near = Math.sqrt(500 / (d + 60));
      ss[k] = Math.min(2.6, Math.max(0.8, s.size * 0.8 * near));
      b = Math.min(0.42, Math.max(0.07, 0.5 * near));
    }
    sc.set([s.color[0] * b, s.color[1] * b, s.color[2] * b], k * 3);
    sph[k] = s.phase || i * 0.37;
  });
  const R = rng(hashSeed(personId));
  const skyMat = new THREE.ShaderMaterial({
    uniforms: { uTime, uPR: { value: renderer.getPixelRatio() }, uGain: { value: 1 } },
    vertexShader: `attribute float aSize; attribute vec3 aColor; attribute float aPh; uniform float uTime; uniform float uPR; uniform float uGain;
      varying vec3 vC;
      void main(){ vec4 mv = modelViewMatrix * vec4(position,1.0);
        float tw = 0.75 + 0.25*sin(uTime*(1.5+fract(aPh)*2.0) + aPh*6.0);
        // vicino all'orizzonte l'aria spegne le stelle
        float alt = clamp(normalize(position).y * 6.0 + 0.15, 0.0, 1.0);
        vC = aColor * tw * alt * uGain;
        gl_PointSize = aSize * uPR * (1.0 + 0.4*tw) * 1.6;
        gl_Position = projectionMatrix * mv; }`,
    fragmentShader: `varying vec3 vC;
      void main(){ float d = length(gl_PointCoord-0.5)*2.0; if(d>1.0) discard;
        float a = exp(-d*d*7.0) * (1.0 - smoothstep(0.55,1.0,d));
        gl_FragColor = vec4(vC*a*1.6, a); }`,
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
  });
  const mkPts = (pos, col, size, ph) => {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('aColor', new THREE.BufferAttribute(col, 3));
    g.setAttribute('aSize', new THREE.BufferAttribute(size, 1));
    g.setAttribute('aPh', new THREE.BufferAttribute(ph, 1));
    const pts = new THREE.Points(g, skyMat); pts.frustumCulled = false; scene.add(pts); return pts;
  };
  mkPts(sp, sc, ss, sph);

  // le galassie lontane come nuvolette, grandi quanto appaiono da qui
  const galSprites = [];
  U.galaxies.forEach((g, gi) => {
    const m = g.n ?? g.members.length;
    if (famMode || m < 8) return;  // in famiglia nessun alone: la famiglia è il cielo intero
    const d = g.center.distanceTo(O);
    const ang = Math.atan((g.R * 1.6) / Math.max(d, 1));
    if (ang < 0.004) return;  // nel cosmo intero: solo le nuvolette che si vedono davvero
    const v = skyDir(g.center).multiplyScalar(SKY * 0.98);
    const mat = new THREE.SpriteMaterial({ fog: false, map: glow, color: new THREE.Color().setHSL(g.hue, 0.45, 0.6),
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
      opacity: Math.min(0.12, 0.02 + 0.02 * Math.log2(m)) });
    const spr = new THREE.Sprite(mat);
    spr.position.copy(v); spr.scale.setScalar(Math.min(60, Math.max(6, SKY * ang * 1.6)));
    scene.add(spr); galSprites.push({ gi, v, m, d });
  });

  // la stella scelta: un punto un po' più vivo, che risponde quando la luce arriva
  const tDir = skyDir(person.pos);
  const target = new THREE.Sprite(new THREE.SpriteMaterial({ fog: false, map: glow, color: new THREE.Color(1.6, 1.4, 1.1),
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, sizeAttenuation: false }));
  target.position.copy(tDir).multiplyScalar(SKY * 0.97);
  target.scale.setScalar(0.03);
  scene.add(target);

  // ------------------------------------------------------------ terra
  const lightU = { uL: { value: new THREE.Vector3(0, -10, 0) }, uLI: { value: 0 } };
  const ground = new THREE.Mesh(new THREE.CircleGeometry(1600, 64).rotateX(-Math.PI / 2), new THREE.ShaderMaterial({
    uniforms: { ...lightU },
    vertexShader: `varying vec3 vW; void main(){ vec4 w = modelMatrix*vec4(position,1.0); vW=w.xyz; gl_Position = projectionMatrix*viewMatrix*w; }`,
    fragmentShader: `varying vec3 vW; uniform vec3 uL; uniform float uLI;
      void main(){ float d = distance(vW, uL); vec3 c = vec3(0.006,0.011,0.01) + vec3(1.0,0.55,0.2)*uLI*0.6/(1.0+d*d*0.6);
        float f = smoothstep(60.0, 700.0, length(vW.xz)); c = mix(c, vec3(0.012,0.016,0.03), f);
        gl_FragColor = vec4(c,1.0); }`,
  }));
  scene.add(ground);

  // colline e alberi lontani: sagome nere contro il chiarore dell'orizzonte
  {
    const segs = 256, pos = [], idx = [];
    for (let i = 0; i <= segs; i++) {
      const a = i / segs * Math.PI * 2, r = 700;
      const hgt = 18 + 26 * (0.5 + 0.5 * Math.sin(a * 3 + 1.3)) * (0.6 + 0.4 * Math.sin(a * 7.1)) + 8 * Math.sin(a * 23.0);
      pos.push(Math.cos(a) * r, -2, Math.sin(a) * r, Math.cos(a) * r, Math.max(6, hgt), Math.sin(a) * r);
      if (i < segs) { const k = i * 2; idx.push(k, k + 1, k + 2, k + 1, k + 3, k + 2); }
    }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setIndex(idx);
    scene.add(new THREE.Mesh(g, new THREE.MeshBasicMaterial({ color: 0x010204, side: THREE.DoubleSide })));
    const tree = mergeGeometries([
      new THREE.CylinderGeometry(0.05, 0.07, 0.2, 5).translate(0, 0.1, 0),
      new THREE.ConeGeometry(1.0, 0.45, 7).translate(0, 0.33, 0),
      new THREE.ConeGeometry(0.78, 0.4, 7).translate(0, 0.55, 0),
      new THREE.ConeGeometry(0.55, 0.36, 7).translate(0, 0.74, 0),
      new THREE.ConeGeometry(0.3, 0.3, 6).translate(0, 0.88, 0),
    ].map(g => g.toNonIndexed()));
    const trees = new THREE.InstancedMesh(tree, new THREE.MeshBasicMaterial({ color: 0x000102 }), 420);
    const m4 = new THREE.Matrix4(), q = new THREE.Quaternion();
    for (let i = 0; i < 420; i++) {
      const a = R() * Math.PI * 2, r = 120 + R() * 420;
      const x = Math.cos(a) * r, z = Math.sin(a) * r;
      if (((x - LAKE.x) / (LAKE.rx + 25)) ** 2 + ((z - LAKE.z) / (LAKE.rz + 25)) ** 2 < 1) continue;
      const h = 8 + R() * 14;
      q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), R() * 6.28);
      m4.compose(new THREE.Vector3(x, -0.5, z), q, new THREE.Vector3(h * (0.22 + R() * 0.1), h, h * (0.22 + R() * 0.1)));
      trees.setMatrixAt(i, m4);
    }
    scene.add(trees);
  }

  // il lago: uno specchio scuro che riflette cielo e lanterna
  const lake = new Reflector(new THREE.CircleGeometry(1, 96), {
    textureWidth: Math.round(innerWidth * 0.6), textureHeight: Math.round(innerHeight * 0.6),
    color: 0x6f7c8c, clipBias: 0.003,
  });
  lake.rotation.x = -Math.PI / 2;
  lake.scale.set(LAKE.rx, LAKE.rz, 1);
  lake.position.set(LAKE.x, 0.02, LAKE.z);
  scene.add(lake);
  // increspature: un velo leggero sopra lo specchio
  const ripple = new THREE.Mesh(new THREE.CircleGeometry(1, 96), new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, uniforms: { uTime, ...lightU },
    vertexShader: `varying vec3 vW; void main(){ vec4 w = modelMatrix*vec4(position,1.0); vW=w.xyz; gl_Position=projectionMatrix*viewMatrix*w; }`,
    fragmentShader: `varying vec3 vW; uniform float uTime; uniform vec3 uL; uniform float uLI;
      void main(){ float w = sin(vW.x*1.7+uTime*0.6)*sin(vW.z*2.3-uTime*0.45) + sin((vW.x+vW.z)*3.1+uTime*0.9)*0.5;
        float a = 0.06 + 0.04*w;
        vec2 dl = vW.xz - uL.xz; float g = uLI * 0.5 / (1.0 + dot(dl,dl)*0.8) * (0.7+0.3*w);
        gl_FragColor = vec4(vec3(0.01,0.015,0.03) + vec3(1.0,0.6,0.25)*g, a + g*0.5); }`,
  }));
  ripple.rotation.x = -Math.PI / 2; ripple.scale.set(LAKE.rx, LAKE.rz, 1); ripple.position.set(LAKE.x, 0.03, LAKE.z);
  scene.add(ripple);

  // erba: fili che ondeggiano, scaldati dalla candela quando è vicina
  {
    const blade = new THREE.BufferGeometry();
    blade.setAttribute('position', new THREE.Float32BufferAttribute([-0.03, 0, 0, 0.03, 0, 0, -0.02, 0.25, 0, 0.02, 0.25, 0, 0, 0.5, 0], 3));
    blade.setIndex([0, 1, 2, 1, 3, 2, 2, 3, 4]);
    const COUNT = 26000;
    const grass = new THREE.InstancedMesh(blade, new THREE.ShaderMaterial({
      side: THREE.DoubleSide, uniforms: { uTime, ...lightU },
      vertexShader: `uniform float uTime; varying float vH; varying vec3 vW;
        void main(){ vec4 w = modelMatrix * instanceMatrix * vec4(position,1.0);
          float k = position.y * 2.0; vH = k;
          float sway = sin(uTime*1.3 + w.x*0.7 + w.z*0.5)*0.12 + sin(uTime*2.7 + w.x*2.1)*0.04;
          w.x += sway*k*k; w.z += sway*0.6*k*k;
          vW = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }`,
      fragmentShader: `varying float vH; varying vec3 vW; uniform vec3 uL; uniform float uLI;
        void main(){ vec3 c = mix(vec3(0.003,0.006,0.005), vec3(0.018,0.032,0.03), vH);
          float d = distance(vW,uL); c += vec3(1.0,0.55,0.2)*uLI*(0.25+0.75*vH)*1.2/(1.0+d*d*0.9);
          gl_FragColor = vec4(c,1.0); }`,
    }), COUNT);
    const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler();
    let n = 0;
    while (n < COUNT) {
      const a = R() * Math.PI * 2, r = 2.2 + Math.pow(R(), 0.6) * 36;
      const x = Math.cos(a) * r, z = Math.sin(a) * r + 2;
      const lk = ((x - LAKE.x) / LAKE.rx) ** 2 + ((z - LAKE.z) / LAKE.rz) ** 2;
      if (lk < 1.03) continue;
      const s = 0.35 + R() * 0.5 * (lk < 1.25 ? 1.5 : 1);
      e.set((R() - 0.5) * 0.3, R() * Math.PI, (R() - 0.5) * 0.3); q.setFromEuler(e);
      m4.compose(new THREE.Vector3(x, 0, z), q, new THREE.Vector3(s, s * (0.7 + R() * 0.8), s));
      grass.setMatrixAt(n++, m4);
    }
    grass.frustumCulled = false;
    scene.add(grass);
  }

  // lucciole
  const FF = 34, ffPos = new Float32Array(FF * 3), ffBase = [];
  for (let i = 0; i < FF; i++) { ffBase.push([(R() - 0.5) * 40, 0.3 + R() * 1.6, -3 - R() * 10 + (R() < 0.4 ? 10 : 0), R() * 10]); }
  const ffGeo = new THREE.BufferGeometry(); ffGeo.setAttribute('position', new THREE.BufferAttribute(ffPos, 3));
  const ffAlpha = new Float32Array(FF); ffGeo.setAttribute('aA', new THREE.BufferAttribute(ffAlpha, 1));
  const ffMat = new THREE.ShaderMaterial({
    uniforms: { uPR: { value: renderer.getPixelRatio() } },
    vertexShader: `attribute float aA; varying float vA; uniform float uPR; void main(){ vA=aA; vec4 mv=modelViewMatrix*vec4(position,1.0); gl_PointSize = 26.0*uPR/ -mv.z + 1.5; gl_Position=projectionMatrix*mv; }`,
    fragmentShader: `varying float vA; void main(){ float d=length(gl_PointCoord-0.5)*2.0; if(d>1.0) discard; float a=exp(-d*d*6.0)*(1.0-d)*vA; gl_FragColor=vec4(vec3(0.75,1.0,0.35)*a*2.0,a); }`,
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
  });
  const ff = new THREE.Points(ffGeo, ffMat);
  ff.frustumCulled = false; scene.add(ff);

  // qualità adattiva del prato: pixel ratio e livelli di bloom seguono i fotogrammi reali
  function applyPrQuality() {
    const pr = pixelRatioNow();
    renderer.setPixelRatio(pr); composer.setPixelRatio(pr);
    skyMat.uniforms.uPR.value = pr; ffMat.uniforms.uPR.value = pr;
    bloom.livelli = qualScale < 0.7 ? 4 : qualScale < 0.86 ? 5 : 6;
  }
  let ultimoFrame = performance.now(), tempoFrame = 0, nFrame = 0, lento = 0, veloce = 0;
  function adattaPrQuality() {
    const now = performance.now(), dt = now - ultimoFrame; ultimoFrame = now;
    if (dt > 250 || document.hidden) { tempoFrame = 0; nFrame = 0; return; }
    tempoFrame += dt; nFrame++;
    if (tempoFrame < 900) return;
    const media = tempoFrame / nFrame; tempoFrame = 0; nFrame = 0;
    if (media > 27) { lento++; veloce = 0; } else if (media < 17.5) { veloce++; lento = 0; } else { lento = 0; veloce = 0; return; }
    if (lento >= 2 && qualScale > 0.56) { lento = 0; qualScale = Math.max(0.55, qualScale * 0.85); applyPrQuality(); }
    else if (veloce >= 6 && qualScale < 1) { veloce = 0; qualScale = Math.min(1, qualScale / 0.85); applyPrQuality(); }
  }

  // foschia bassa che si muove piano sull'acqua e sul bordo del prato
  const mist = new THREE.Mesh(new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2), new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, uniforms: { uTime, uFo: { value: 0.16 } },
    vertexShader: `varying vec2 vU; varying vec3 vW; void main(){ vU = uv; vec4 w = modelMatrix*vec4(position,1.0); vW = w.xyz; gl_Position = projectionMatrix*viewMatrix*w; }`,
    fragmentShader: `varying vec2 vU; varying vec3 vW; uniform float uTime; uniform float uFo;
      float h(vec2 p){ return fract(sin(dot(p, vec2(127.1,311.7))) * 43758.5453); }
      float n(vec2 p){ vec2 i=floor(p), f=fract(p); f=f*f*(3.0-2.0*f); return mix(mix(h(i),h(i+vec2(1,0)),f.x),mix(h(i+vec2(0,1)),h(i+vec2(1,1)),f.x),f.y); }
      float fbm(vec2 p){ float a=0.5,s=0.0; for(int i=0;i<4;i++){ s+=a*n(p); p*=2.1; a*=0.5; } return s; }
      void main(){ vec2 c = vU-0.5; float edge = 1.0 - smoothstep(0.25, 0.5, length(c));
        float m = fbm(vW.xz*0.06 + vec2(uTime*0.02, uTime*0.012)) ;
        float a = smoothstep(0.35, 0.8, m) * edge * uFo;
        gl_FragColor = vec4(vec3(0.10,0.13,0.18), a); }`,
  }));
  mist.scale.set(140, 1, 140); mist.position.set(LAKE.x, 0.7, LAKE.z);
  scene.add(mist);
  const mist2 = mist.clone(); mist2.position.y = 1.8; mist2.scale.set(220, 1, 220); scene.add(mist2);

  // stelle cadenti: una ogni tanto, una scia breve che si spegne
  const MET = 2, metPos = new Float32Array(MET * 6), metCol = new Float32Array(MET * 6);
  const metGeo = new THREE.BufferGeometry();
  metGeo.setAttribute('position', new THREE.BufferAttribute(metPos, 3));
  metGeo.setAttribute('color', new THREE.BufferAttribute(metCol, 3));
  const meteors = new THREE.LineSegments(metGeo, new THREE.LineBasicMaterial({ vertexColors: true, transparent: true,
    blending: THREE.AdditiveBlending, depthWrite: false, fog: false }));
  meteors.frustumCulled = false; scene.add(meteors);
  const met = Array.from({ length: MET }, (_, i) => ({ t0: 4 + i * 9 + R() * 6, dur: 0, a: new THREE.Vector3(0, 1, 0), v: new THREE.Vector3(1, 0, 0), len: 0.1 }));
  const startMeteor = (m, t) => {
    const az0 = R() * Math.PI * 2, el0 = 0.5 + R() * 0.7;
    m.a.set(Math.sin(az0) * Math.cos(el0), Math.sin(el0), -Math.cos(az0) * Math.cos(el0));
    const side = new THREE.Vector3(0, 1, 0).cross(m.a).normalize();
    m.v.copy(side).multiplyScalar(R() < 0.5 ? 1 : -1).addScaledVector(new THREE.Vector3(0, -1, 0), 0.4 + R() * 0.5).normalize();
    m.t0 = t; m.dur = 0.5 + R() * 0.7; m.len = 0.10 + R() * 0.12;
  };
  const updMeteors = t => {
    met.forEach((m, i) => {
      let u = m.dur ? (t - m.t0) / m.dur : -1;
      if (u > 1) { m.dur = 0; m.t0 = t + (T.pCadenti > 0 ? (7 + R() * 16) / T.pCadenti : 1e9); u = -1; }
      if (!m.dur && t > m.t0) { startMeteor(m, t); u = 0; }
      const k = u < 0 ? 0 : Math.sin(Math.PI * Math.min(1, u)) ** 0.7;
      const head = m.a.clone().addScaledVector(m.v, m.len * 2.2 * Math.max(0, u)).normalize().multiplyScalar(SKY * 0.9);
      const tail = m.a.clone().addScaledVector(m.v, m.len * 2.2 * Math.max(0, u) - m.len * (0.4 + 0.6 * Math.min(1, u * 3))).normalize().multiplyScalar(SKY * 0.9);
      metPos.set([head.x, head.y, head.z, tail.x, tail.y, tail.z], i * 6);
      metCol.set([1.3 * k, 1.25 * k, 1.1 * k, 0, 0, 0], i * 6);
    });
    metGeo.attributes.position.needsUpdate = true; metGeo.attributes.color.needsUpdate = true;
  };

  // ------------------------------------------------------------ la lanterna
  const lantern = new THREE.Group();
  const paper = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.15, 0.42, 24, 1, true), new THREE.ShaderMaterial({
    side: THREE.DoubleSide, transparent: true, uniforms: { uF: { value: 0 }, uTime },
    vertexShader: `varying vec2 vUv; void main(){ vUv=uv; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0); }`,
    fragmentShader: `varying vec2 vUv; uniform float uF; uniform float uTime;
      void main(){ float fl = 0.85 + 0.1*sin(uTime*13.0) + 0.05*sin(uTime*29.0);
        float rib = 1.0 - 0.35*smoothstep(0.03,0.0,abs(fract(vUv.x*8.0)-0.5)-0.46);
        vec3 off = vec3(0.16,0.14,0.12);
        vec3 on = vec3(1.0,0.5,0.16) * (1.0 + 1.8*(1.0-vUv.y)) * fl;
        gl_FragColor = vec4(mix(off, on*1.6, uF) * rib, 0.92); }`,
  }));
  paper.position.y = 0.21;
  const top = new THREE.Mesh(new THREE.CircleGeometry(0.2, 24).rotateX(-Math.PI / 2), paper.material);
  top.position.y = 0.42;
  const ring = new THREE.Mesh(new THREE.TorusGeometry(0.15, 0.006, 6, 24).rotateX(Math.PI / 2), new THREE.MeshBasicMaterial({ color: 0x1a120a }));
  const flame = new THREE.Sprite(new THREE.SpriteMaterial({ fog: false, map: glow, color: new THREE.Color(1, 0.6, 0.2), transparent: true,
    blending: THREE.AdditiveBlending, depthWrite: false, opacity: 0 }));
  flame.scale.setScalar(0.16); flame.position.y = 0.06;
  // da lontano resta un puntino caldo che non sparisce
  const spark = new THREE.Sprite(new THREE.SpriteMaterial({ fog: false, map: glow, color: new THREE.Color(1, 0.62, 0.25), transparent: true,
    blending: THREE.AdditiveBlending, depthWrite: false, sizeAttenuation: false, opacity: 0 }));
  spark.scale.setScalar(0.022); spark.position.y = 0.2;
  lantern.add(paper, top, ring, flame, spark);
  const START = new THREE.Vector3(0.9, 0.06, -8.2);
  lantern.position.copy(START);
  scene.add(lantern);

  // ------------------------------------------------------------ guardarsi intorno
  let yaw = THREE.MathUtils.degToRad(cl ? 12 : -6), pitch = THREE.MathUtils.degToRad(cl ? 14 : -6);
  let userAt = -10, drag = null;
  const look = new THREE.Vector3();
  const onDown = e => { drag = [e.clientX, e.clientY, yaw, pitch]; };
  const onMove = e => {
    if (!drag) return;
    yaw = drag[2] - (e.clientX - drag[0]) * 0.0035;
    pitch = Math.max(-0.6, Math.min(1.45, drag[3] + (e.clientY - drag[1]) * 0.0035));
    userAt = uTime.value;
  };
  const onUp = () => { drag = null; };
  canvas.addEventListener('pointerdown', onDown);
  addEventListener('pointermove', onMove);
  addEventListener('pointerup', onUp);
  const onResize = () => {
    camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix();
    renderer.setSize(innerWidth, innerHeight); composer.setSize(innerWidth, innerHeight);
  };
  addEventListener('resize', onResize);

  // ------------------------------------------------------------ nomi in cielo
  const fam = famMode ? famAll : [ti];
  const famIdx = fam.filter(i => i !== ti).sort(cl ? (a, b) => lontano.get(a) - lontano.get(b) : (a, b) => U.stars[b].size - U.stars[a].size).slice(0, cl ? Infinity : 120);
  const famDirs = famIdx.map(i => [i, skyDir(U.stars[i].pos).multiplyScalar(SKY)]);
  const galNames = famMode ? [] : galSprites.filter(g => g.gi !== tGal).sort((a, b) => b.m / Math.sqrt(b.d) - a.m / Math.sqrt(a.d)).slice(0, 16);
  const pool = [];
  const label = (k, cls) => {
    let e = pool[k];
    if (!e) { e = document.createElement('div'); labelsEl.appendChild(e); pool[k] = e; }
    e.className = cls; return e;
  };
  const proj = v => {
    tmp.copy(v).project(camera);
    if (tmp.z > 1 || Math.abs(tmp.x) > 1.1 || Math.abs(tmp.y) > 1.1) return null;
    return [(tmp.x + 1) / 2 * innerWidth, (1 - tmp.y) / 2 * innerHeight];
  };
  function updateLabels(arrived) {
    let k = 0; const items = [];
    // ogni nome resta sempre acceso e sparisce solo fuori dalla visuale (sotto il titolo e sui
    // pulsanti sfuma piano). Anti-sovrapposizione sullo schermo: dove due scritte si toccano,
    // si scostano in verticale dalla loro stella, e lo scostamento cambia morbido mentre giri lo sguardo.
    const put = (v, html, cls) => {
      const e = label(k++, cls);
      const s = v.y < SKY * 0.02 ? null : proj(v);
      if (!s) { e.style.display = 'none'; e._oy = 0; return; }
      const H = innerHeight, op = Math.min(1, Math.max(0, (s[1] - 95) / 45), Math.max(0, (H - 140 - s[1]) / 45));
      if (op <= 0) { e.style.display = 'none'; e._oy = 0; return; }
      if (e._h !== html || e.style.display === 'none') { if (e._h !== html) { e._h = html; e.innerHTML = html; } e.style.display = ''; e._w = e.offsetWidth; e._hh = e.offsetHeight; }
      items.push({ e, x: s[0] + 9, y: s[1] - 10, w: e._w || 100, h: e._hh || 30, op, fix: items.length === 0, oy: 0 });
    };
    const name = p?.name || person.name || '';
    put(target.position, `${esc(name)}<small class="d">${vita(p, person)}</small>${arrived ? `<small>${t('pr_arrived')}</small>` : ''}`, 'pr-name main');
    for (const [i, v] of famDirs) { const pp = U.stars[i]; const q = app.personOf?.(pp.id); put(v, `${esc(q?.name || '')}<small class="d">${vita(q, pp)}</small>`, 'pr-name'); }
    for (const g of galNames) put(g.v, esc(U.galaxies[g.gi].name), 'pr-name gal');
    // risolve le sovrapposizioni: spinte verticali, poche passate, chi è più in alto sale
    items.sort((A, B) => A.y - B.y);
    for (let it = 0; it < 12; it++) {
      let moved = false;
      for (let a = 0; a < items.length; a++) {
        const A = items[a];
        for (let b = a + 1; b < items.length; b++) {
          const B = items[b];
          if (B.y + B.oy - (A.y + A.oy) > 60) { if (B.y - A.y > 200) break; }
          if (!(A.x < B.x + B.w && B.x < A.x + A.w)) continue;
          const ov = Math.min(A.y + A.oy + A.h, B.y + B.oy + B.h) - Math.max(A.y + A.oy, B.y + B.oy);
          if (ov <= 0) continue;
          moved = true; const up = (A.y + A.oy) <= (B.y + B.oy) ? 1 : -1, d = ov + 1;
          if (A.fix) B.oy += up * d; else if (B.fix) A.oy -= up * d; else { A.oy -= up * d / 2; B.oy += up * d / 2; }
        }
      }
      if (!moved) break;
    }
    for (const it of items) {
      const e = it.e; e._oy = (e._oy ?? it.oy) + (it.oy - (e._oy ?? it.oy)) * 0.3;
      e.style.opacity = it.op; e.style.transform = `translate(${it.x}px, ${it.y + e._oy}px)`;
    }
    for (; k < pool.length; k++) pool[k].style.display = 'none';
  }

  // ------------------------------------------------------------ il volo
  let state = 'attesa', lit0 = 0, launch0 = 0, arrivedAt = 0;
  const pathDir = tDir.clone();
  btnLight.onclick = () => {
    if (state !== 'attesa') return;
    state = 'accesa'; lit0 = uTime.value;
    btnLight.disabled = true;
    msg.innerHTML = t('pr_flame');
    onLaunch?.();
  };
  btnBack.onclick = close;
  root.querySelector('.pr-link').onclick = e => app.copiaLink?.(e.currentTarget);

  const clock = new THREE.Clock();
  const lp = new THREE.Vector3();
  function frame() {
    const t = clock.getElapsedTime(); uTime.value = t;
    renderer.toneMappingExposure = T.pEsposizione; scene.fog.density = T.pNebbia;
    bloom.strength = T.pBloom; bloom.radius = T.pBloomR; bloom.threshold = T.pBloomS;
    skyMat.uniforms.uGain.value = T.pStelle; mist.material.uniforms.uFo.value = T.pFoschia;
    dome.material.uniforms.uBand.value = bandBase * T.pViaLattea;
    let F = 0;
    if (state === 'attesa') {
      lantern.position.set(START.x, START.y + Math.sin(t * 1.2) * 0.015, START.z);
      lantern.rotation.z = Math.sin(t * 0.9) * 0.03;
    } else {
      F = Math.min(1, (t - lit0) / 1.5);
      if (state === 'accesa' && t - lit0 > 3.2) {
        state = 'vola'; launch0 = t;
        // tr invece di t: dentro frame «t» è il tempo trascorso
        msg.innerHTML = tr('pr_rise');
      }
      if (state === 'accesa') {
        lantern.position.set(START.x, START.y + Math.sin(t * 1.2) * 0.015 + F * 0.05, START.z);
      } else if (state === 'vola' || state === 'arrivata') {
        const u = t - launch0;
        // prima sale quasi dritta, poi accelera verso la stella e diventa un puntino
        const rise = Math.min(u, 7) * 0.9 + Math.max(0, u - 7) * 0.4;
        const far = u < 6 ? 0 : 4 * (Math.exp(0.27 * (u - 6)) - 1);
        const sway = Math.exp(-u * 0.12);
        lp.set(START.x + Math.sin(u * 0.7) * 0.6 * sway, START.y + rise, START.z - u * 0.25)
          .addScaledVector(pathDir, far);
        lantern.position.copy(lp);
        lantern.rotation.z = Math.sin(u * 1.1) * 0.08 * sway;
        if (state === 'vola' && lp.distanceTo(EYE) > SKY * 0.96) {
          state = 'arrivata'; arrivedAt = t;
          msg.innerHTML = tr('pr_done', { name: esc(p?.name || '') });
          btnBack.textContent = tr('pr_back'); btnBack.classList.add('primary');
        }
      }
    }
    paper.material.uniforms.uF.value = F;
    flame.material.opacity = F * (0.85 + 0.15 * Math.sin(t * 17));
    const dEye = lantern.position.distanceTo(EYE);
    spark.material.opacity = state === 'arrivata' ? 0 : F * Math.min(1, Math.max(0, (dEye - 25) / 40)) * 0.9;
    lantern.visible = state !== 'arrivata';
    lightU.uL.value.copy(lantern.position).y += 0.15;
    lightU.uLI.value = state === 'arrivata' ? 0 : F * (0.9 + 0.1 * Math.sin(t * 13)) * Math.max(0, 1 - dEye / 60);

    // la stella risponde
    let ts = 0.028 + 0.004 * Math.sin(t * 2);
    if (state === 'arrivata') { const k = t - arrivedAt; ts = 0.034 + 0.09 * Math.exp(-k * 0.9) + 0.006 * Math.sin(t * 3); }
    target.scale.setScalar(ts);

    // lucciole
    for (let i = 0; i < FF; i++) {
      const b = ffBase[i];
      ffPos.set([b[0] + Math.sin(t * 0.3 + b[3]) * 1.5, b[1] + Math.sin(t * 0.7 + b[3] * 2) * 0.4, b[2] + Math.cos(t * 0.25 + b[3]) * 1.5], i * 3);
      ffAlpha[i] = i < T.pLucciole ? Math.max(0, Math.sin(t * (0.55 + (b[3] % 1) * 0.5) + b[3] * 3)) ** 14 * T.pLuccioleLuce : 0;
    }
    ffGeo.attributes.position.needsUpdate = true; ffGeo.attributes.aA.needsUpdate = true;
    updMeteors(t);

    // lo sguardo segue la lanterna, finché non ti guardi intorno da solo
    if (state !== 'attesa' && t - userAt > 3 && !drag) {
      const want = (state === 'arrivata' ? target.position : lantern.position).clone().sub(EYE).normalize();
      const wy = Math.atan2(want.x, -want.z), wp = Math.asin(Math.max(-1, Math.min(1, want.y)));
      let dy = wy - yaw; dy = Math.atan2(Math.sin(dy), Math.cos(dy));
      yaw += dy * 0.03; pitch += (Math.min(1.3, wp) - pitch) * 0.03;
    }
    look.set(Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), -Math.cos(yaw) * Math.cos(pitch)).add(EYE);
    camera.lookAt(look);
    composer.render();
    updateLabels(state === 'arrivata');
    adattaPrQuality();
  }
  renderer.setAnimationLoop(frame);

  function close() {
    regola?.mostraScheda?.('Universo');
    renderer.setAnimationLoop(null);
    root.classList.remove('on');
    removeEventListener('pointermove', onMove); removeEventListener('pointerup', onUp); removeEventListener('resize', onResize);
    setTimeout(() => {
      scene.traverse(o => { o.geometry?.dispose(); if (o.material) [].concat(o.material).forEach(m => m.dispose()); });
      lake.getRenderTarget?.().dispose();
      composer.dispose?.(); renderer.dispose(); root.remove();
      onClose?.(state === 'arrivata' || state === 'vola');
    }, 600);
  }
  return { close };
}

function hashSeed(s) { let h = 2166136261; for (const c of String(s)) h = Math.imul(h ^ c.charCodeAt(0), 16777619); return h >>> 0; }
