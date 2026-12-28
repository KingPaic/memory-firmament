// Calcola una volta le posizioni del cosmo intero (data/cosmo/entita.json, da tools/cosmo.py)
// e le scrive in data/cosmo/universo.json: il sito non rifà questo conto a ogni apertura.
//
//  - un'entità per galassia di cognome e una per ogni persona con cognome unico
//  - rete cosmica (ammassi e filamenti) dentro una sfera; media di morte più antica = più al centro
//  - le galassie oltre 200 persone sono un cluster: le sue galassie (ogni 100 anni o 200 persone)
//    girano intrecciate attorno a un asse comune
//
//   node tools/cosmo_layout.mjs
import fs from 'node:fs';

const DIR = new URL('../data/cosmo/', import.meta.url);
const E = JSON.parse(fs.readFileSync(new URL('entita.json', DIR), 'utf8'));

function hashStr(str) {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619); }
  return h >>> 0;
}
function mulberry32(a) {
  return function () {
    a |= 0; a = a + 0x6D2B79F5 | 0;
    let t = Math.imul(a ^ a >>> 15, 1 | a);
    t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
    return ((t ^ t >>> 14) >>> 0) / 4294967296;
  };
}
const anno = d => { const m = /^-?\d+/.exec(d || ''); return m ? +m[0] : 2000; };

// raggio di una galassia (uguale a js/layout.js) e di un cluster
const raggio = m => 6 + 5 * Math.sqrt(m);
const raggioCluster = sub => 1.6 * Math.sqrt(sub.reduce((s, x) => s + raggio(x[2]) ** 2, 0));

// entità: [chiave, raggio, media, seme, paese]
const ent = [];
E.galassie.forEach(g => ent.push({ R: g.length > 7 ? raggioCluster(g[7]) : raggio(g[2]), media: g[5], seme: 'cognome:' + g[0], cc: g[0].split('@')[1] || 'XX' }));
E.singoli.forEach(p => ent.push({ R: 3, media: anno(p[3]), seme: 'stella:' + p[0], cc: p[5] || 'XX' }));
const N = ent.length;
console.log(N + ' entità');

// ------------------------------------------------------------ un universo per paese, sulla mappa
const CENTRI = JSON.parse(fs.readFileSync(new URL('centri.json', DIR), 'utf8'));
const persone = new Map(E.paesi || []);
const perPaese = new Map();
ent.forEach((e, i) => { if (!perPaese.has(e.cc)) perPaese.set(e.cc, []); perPaese.get(e.cc).push(i); });
const SPAZIO = 3;
const GRADO = 1800;           // unità per grado sulla mappa, prima di separare gli universi
const paesi = [...perPaese].map(([cc, ids]) => {
  const [lat, lon] = CENTRI[cc] || CENTRI.XX;
  const R = Math.max(200, 115 * SPAZIO * Math.cbrt(ids.length));
  return { cc, ids, R, ax: lon * GRADO, az: -lat * GRADO, x: lon * GRADO, z: -lat * GRADO };
}).sort((a, b) => b.ids.length - a.ids.length);
// gli universi non si toccano: si spingono via restando vicini al loro posto sulla mappa
const vuoto = R => 0.18 * R + 600;
for (let it = 0; it < 1500; it++) {
  let mosse = 0;
  for (let a = 0; a < paesi.length; a++) for (let b = a + 1; b < paesi.length; b++) {
    const A = paesi[a], B = paesi[b];
    let dx = B.x - A.x, dz = B.z - A.z;
    const min = A.R + B.R + vuoto(Math.min(A.R, B.R)), q = dx * dx + dz * dz;
    if (q >= min * min) continue;
    let len = Math.sqrt(q); if (len < 1) { dx = 1; dz = 0; len = 1; }
    const k = (min - len) / len, wa = B.R ** 2 / (A.R ** 2 + B.R ** 2), wb = 1 - wa;
    A.x -= dx * k * wa; A.z -= dz * k * wa; B.x += dx * k * wb; B.z += dz * k * wb; mosse++;
  }
  for (const P of paesi) { P.x += (P.ax - P.x) * 0.01; P.z += (P.az - P.z) * 0.01; }
  if (!mosse && it > 50) break;
}
// ultima passata senza richiamo: nessuna sovrapposizione rimasta
for (let it = 0; it < 200; it++) {
  let mosse = 0;
  for (let a = 0; a < paesi.length; a++) for (let b = a + 1; b < paesi.length; b++) {
    const A = paesi[a], B = paesi[b], dx = B.x - A.x, dz = B.z - A.z;
    const min = A.R + B.R + vuoto(Math.min(A.R, B.R)) * 0.8, len = Math.hypot(dx, dz) || 1;
    if (len >= min) continue;
    const k = (min - len) / len, wa = B.R ** 2 / (A.R ** 2 + B.R ** 2), wb = 1 - wa;
    A.x -= dx * k * wa; A.z -= dz * k * wa; B.x += dx * k * wb; B.z += dz * k * wb; mosse++;
  }
  if (!mosse) break;
}

const gauss = rnd => Math.sqrt(-2 * Math.log(rnd() + 1e-9)) * Math.cos(2 * Math.PI * rnd());
const d2 = (p, q) => (p[0] - q[0]) ** 2 + (p[1] - q[1]) ** 2 + (p[2] - q[2]) ** 2;
const pos = new Float32Array(N * 3);
for (const P of paesi) {
  // dentro il paese: rete cosmica (ammassi e filamenti); media di morte più antica = più al centro
  const n = P.ids.length, Rmax = P.R;
  const ordine = P.ids.slice().sort((a, b) => ent[a].media - ent[b].media || a - b);
  const rank = new Map(); ordine.forEach((i, k) => rank.set(i, k));
  const wr = mulberry32(hashStr('rete-cosmica:' + P.cc));
  const NODI = Math.max(8, Math.min(1400, Math.round(n / 45)));
  const nodi = [];
  for (let k = 0; k < NODI; k++) {
    const r = Rmax * 1.05 * Math.cbrt(wr()), cz = wr() * 2 - 1, a = wr() * Math.PI * 2, s2 = Math.sqrt(1 - cz * cz);
    nodi.push([Math.cos(a) * s2 * r, cz * r, Math.sin(a) * s2 * r]);
  }
  const fili = [];
  nodi.forEach((p, k) => {
    nodi.map((q, j) => [j, d2(p, q)]).filter(([j]) => j !== k).sort((a, b) => a[1] - b[1]).slice(0, 3)
      .forEach(([j]) => { if (j > k || !fili.some(f => f[0] === j && f[1] === k)) fili.push([k, j]); });
  });
  const spessore = Rmax * 0.018, ammasso = Rmax * 0.035;
  const puntoRete = rnd => {
    if (rnd() < 0.3) {
      const c = nodi[Math.floor(rnd() * NODI)];
      return [c[0] + gauss(rnd) * ammasso, c[1] + gauss(rnd) * ammasso, c[2] + gauss(rnd) * ammasso];
    }
    const [a, b] = fili[Math.floor(rnd() * fili.length)], t = rnd(), A = nodi[a], B = nodi[b];
    return [A[0] + (B[0] - A[0]) * t + gauss(rnd) * spessore, A[1] + (B[1] - A[1]) * t + gauss(rnd) * spessore, A[2] + (B[2] - A[2]) * t + gauss(rnd) * spessore];
  };
  for (const i of P.ids) {
    const rnd = mulberry32(hashStr('galassia:' + ent[i].seme));
    const dist = Rmax * Math.cbrt((rank.get(i) + rnd()) / n);
    let best = Infinity, c = null;
    for (let t = 0; t < 12; t++) {
      const p = puntoRete(rnd), e = Math.abs(Math.hypot(...p) - dist);
      if (e < best) { best = e; c = p; }
    }
    // una sfera: chi esce dalla rete torna dentro il suo paese
    const h = Math.hypot(...c), lim = Rmax * 1.08;
    if (h > lim) c = c.map(v => v * lim / h);
    pos.set([P.x + c[0], c[1], P.z + c[2]], i * 3);
  }
}

// ------------------------------------------------------------ confini astrali (diagramma di potenza)
// ogni paese tiene i punti più vicini a lui (pesati col raggio), entro 1.5 raggi dal suo centro;
// il lato fra due celle è il confine fra i due universi
const confini = [];
paesi.forEach((A, a) => {
  const M = 72, rc = A.R * 1.5 + 1500;
  let poly = Array.from({ length: M }, (_, k) => ({ x: A.x + Math.cos(k / M * 2 * Math.PI) * rc, z: A.z + Math.sin(k / M * 2 * Math.PI) * rc, l: -1 }));
  paesi.forEach((B, b) => {
    if (a === b) return;
    const dx = B.x - A.x, dz = B.z - A.z;
    if (Math.hypot(dx, dz) > rc + B.R * 1.5 + 1500) return;
    // punto x nella cella di A: 2 x·(B-A) <= |B|² - |A|² + Ra² - Rb²
    const c = B.x * B.x + B.z * B.z - A.x * A.x - A.z * A.z + A.R * A.R - B.R * B.R;
    const f = p => 2 * (p.x * dx + p.z * dz) - c;
    const out = [];
    for (let k = 0; k < poly.length; k++) {
      const P = poly[k], Q = poly[(k + 1) % poly.length], fp = f(P), fq = f(Q);
      if (fp <= 0) out.push(P);
      if ((fp <= 0) !== (fq <= 0)) {
        const t = fp / (fp - fq);
        // il nuovo vertice: il lato che parte da lui è di B se entriamo, di P se usciamo
        out.push({ x: P.x + (Q.x - P.x) * t, z: P.z + (Q.z - P.z) * t, l: fp <= 0 ? b : P.l });
      }
    }
    poly = out;
  });
  // lato k va da poly[k] a poly[k+1] e appartiene all'etichetta di poly[k]
  for (let k = 0; k < poly.length; k++) {
    const P = poly[k], Q = poly[(k + 1) % poly.length];
    if (P.l > a || P.l === -1) confini.push([P.x, P.z, Q.x, Q.z, a, P.l].map((v, j) => j < 4 ? Math.round(v) : v));
  }
});
console.log(paesi.length + ' paesi, ' + confini.length + ' tratti di confine');
// separa chi si tocca (griglia spaziale)
const gap = 6;
const R = Float32Array.from(ent, e => e.R);
const cell = 40;
for (let it = 0; it < 10; it++) {
  const grid = new Map();
  for (let i = 0; i < N; i++) {
    const r = R[i] + gap / 2, x = pos[i * 3], y = pos[i * 3 + 1], z = pos[i * 3 + 2];
    for (let gx = Math.floor((x - r) / cell); gx <= Math.floor((x + r) / cell); gx++)
      for (let gy = Math.floor((y - r) / cell); gy <= Math.floor((y + r) / cell); gy++)
        for (let gz = Math.floor((z - r) / cell); gz <= Math.floor((z + r) / cell); gz++) {
          const k = gx + ',' + gy + ',' + gz, l = grid.get(k);
          if (l) l.push(i); else grid.set(k, [i]);
        }
  }
  let mosse = 0;
  for (const l of grid.values()) {
    if (l.length < 2) continue;
    for (let a = 0; a < l.length; a++) for (let b = a + 1; b < l.length; b++) {
      const i = l[a], j = l[b];
      let dx = pos[j * 3] - pos[i * 3], dy = pos[j * 3 + 1] - pos[i * 3 + 1], dz = pos[j * 3 + 2] - pos[i * 3 + 2];
      const min = R[i] + R[j] + gap, q = dx * dx + dy * dy + dz * dz;
      if (q >= min * min) continue;
      let len = Math.sqrt(q);
      if (len < 1e-3) { dx = 1; dy = dz = 0; len = 1; }
      const k = (min - len) / len / 2;
      pos[i * 3] -= dx * k; pos[i * 3 + 1] -= dy * k; pos[i * 3 + 2] -= dz * k;
      pos[j * 3] += dx * k; pos[j * 3 + 1] += dy * k; pos[j * 3 + 2] += dz * k;
      mosse++;
    }
  }
  console.log('passata ' + it + ': ' + mosse + ' spostamenti');
  if (!mosse) break;
}

const out = Array.from(pos, v => Math.round(v * 10) / 10);
const Rtot = Math.max(...paesi.map(P => Math.hypot(P.x, P.z) + P.R));
fs.writeFileSync(new URL('posizioni.json', DIR), JSON.stringify({
  Rmax: Rtot, n: N, pos: out, confini,
  paesi: paesi.map(P => [P.cc, Math.round(P.x), Math.round(P.z), Math.round(P.R), persone.get(P.cc) || 0, P.ids.length]),
}));
console.log('fatto: raggio del tutto ' + Math.round(Rtot));
