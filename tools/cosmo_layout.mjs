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

// entità: [chiave, raggio, media, seme]
const ent = [];
E.galassie.forEach(g => ent.push({ R: g.length > 7 ? raggioCluster(g[7]) : raggio(g[2]), media: g[5], seme: 'cognome:' + g[0] }));
E.singoli.forEach(p => ent.push({ R: 3, media: anno(p[3]), seme: 'stella:' + p[0] }));
const N = ent.length;
console.log(N + ' entità');

const SPAZIO = 3;
const Rmax = Math.max(200, 115 * SPAZIO * Math.cbrt(N));
const ordine = ent.map((_, i) => i).sort((a, b) => ent[a].media - ent[b].media || a - b);
const rank = new Int32Array(N); ordine.forEach((i, k) => rank[i] = k);

const wr = mulberry32(hashStr('rete-cosmica'));
const NODI = Math.max(8, Math.min(1400, Math.round(N / 45)));
const nodi = [];
for (let k = 0; k < NODI; k++) {
  const r = Rmax * 1.05 * Math.cbrt(wr()), cz = wr() * 2 - 1, a = wr() * Math.PI * 2, s2 = Math.sqrt(1 - cz * cz);
  nodi.push([Math.cos(a) * s2 * r, cz * r, Math.sin(a) * s2 * r]);
}
const d2 = (p, q) => (p[0] - q[0]) ** 2 + (p[1] - q[1]) ** 2 + (p[2] - q[2]) ** 2;
const fili = [];
nodi.forEach((p, k) => {
  nodi.map((q, j) => [j, d2(p, q)]).filter(([j]) => j !== k).sort((a, b) => a[1] - b[1]).slice(0, 3)
    .forEach(([j]) => { if (j > k || !fili.some(f => f[0] === j && f[1] === k)) fili.push([k, j]); });
});
const gauss = rnd => Math.sqrt(-2 * Math.log(rnd() + 1e-9)) * Math.cos(2 * Math.PI * rnd());
const spessore = Rmax * 0.018, ammasso = Rmax * 0.035;
function puntoRete(rnd) {
  if (rnd() < 0.3) {
    const n = nodi[Math.floor(rnd() * NODI)];
    return [n[0] + gauss(rnd) * ammasso, n[1] + gauss(rnd) * ammasso, n[2] + gauss(rnd) * ammasso];
  }
  const [a, b] = fili[Math.floor(rnd() * fili.length)], t = rnd(), A = nodi[a], B = nodi[b];
  return [A[0] + (B[0] - A[0]) * t + gauss(rnd) * spessore, A[1] + (B[1] - A[1]) * t + gauss(rnd) * spessore, A[2] + (B[2] - A[2]) * t + gauss(rnd) * spessore];
}

const pos = new Float32Array(N * 3);
for (let i = 0; i < N; i++) {
  const rnd = mulberry32(hashStr('galassia:' + ent[i].seme));
  const dist = Rmax * Math.cbrt((rank[i] + rnd()) / N);
  let best = Infinity, c = null;
  for (let t = 0; t < 12; t++) {
    const p = puntoRete(rnd), e = Math.abs(Math.hypot(...p) - dist);
    if (e < best) { best = e; c = p; }
  }
  pos.set(c, i * 3);
}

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
fs.writeFileSync(new URL('posizioni.json', DIR), JSON.stringify({ Rmax, n: N, pos: out }));
console.log('fatto: Rmax ' + Math.round(Rmax));
