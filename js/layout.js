// L'algoritmo del cielo. Tutto è deterministico: stessi dati → stesso universo.
//
//  - Una persona = una stella.
//  - Famiglia (persone unite da legami di sangue) = una galassia a spirale.
//  - Dentro la galassia, chi è scomparso da più tempo sta nel nucleo (stelle vecchie, dorate),
//    chi è scomparso da poco nei bracci (stelle giovani, azzurre). Ogni generazione ha il suo braccio.
//  - Coniugi della stessa famiglia = stella doppia che orbita attorno a un centro comune.
//  - Un matrimonio fra due famiglie non le fonde: getta un ponte di luce fra due galassie.
//    Si fondono quando nascono figli in comune (allora sono davvero una famiglia sola).
//  - L'universo è una rete cosmica (ammassi, filamenti e vuoti) dentro una sfera: le famiglie con la
//    media di morte più antica stanno al centro, quelle più giovani verso l'esterno.
//  - Luci, ricordi e visite rendono le stelle più grandi e luminose e le galassie più ricche di polvere.

import * as THREE from 'three';
import { t as tr } from './i18n.js';

export function hashStr(str) {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619); }
  return h >>> 0;
}

export function mulberry32(a) {
  return function () {
    a |= 0; a = a + 0x6D2B79F5 | 0;
    let t = Math.imul(a ^ a >>> 15, 1 | a);
    t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
    return ((t ^ t >>> 14) >>> 0) / 4294967296;
  };
}

// "AAAA" = si conosce solo l'anno (dati importati): vale come metà anno, senza anniversario.
export const isYearOnly = s => /^\d{3,4}$/.test(s || '');
export const parseDate = s => {
  if (!s) return null;
  if (isYearOnly(s)) { const y = new Date(2000, 6, 1, 12); y.setFullYear(+s); return y; }
  const d = new Date(s + 'T12:00:00');
  return isNaN(d) ? null : d;
};

export function yearFrac(date) {
  const y = date.getFullYear();
  const a = new Date(y, 0, 1), b = new Date(y + 1, 0, 1);
  return y + (date - a) / (b - a);
}

/** Giorni dall'anniversario più vicino (negativo = deve ancora venire). */
export function anniversaryOffset(dateStr, now = new Date()) {
  if (isYearOnly(dateStr)) return null;
  const d = parseDate(dateStr);
  if (!d) return null;
  let best = null;
  for (const y of [now.getFullYear() - 1, now.getFullYear(), now.getFullYear() + 1]) {
    const a = new Date(y, d.getMonth(), d.getDate(), 12);
    const diff = Math.round((now - a) / 86400000);
    if (best === null || Math.abs(diff) < Math.abs(best)) best = diff;
  }
  return best;
}

/** Colore della stella secondo gli anni dalla scomparsa: azzurra se recente, oro e poi rame se antica. */
export function starColor(years) {
  const stops = [[0, [0.66, 0.80, 1.0]], [12, [0.92, 0.95, 1.0]], [35, [1.0, 0.88, 0.66]], [70, [1.0, 0.72, 0.45]], [140, [1.0, 0.56, 0.36]]];
  if (years <= 0) return stops[0][1];
  for (let i = 1; i < stops.length; i++) {
    if (years <= stops[i][0]) {
      const [y0, c0] = stops[i - 1], [y1, c1] = stops[i];
      const t = (years - y0) / (y1 - y0);
      return c0.map((v, k) => v + (c1[k] - v) * t);
    }
  }
  return stops[stops.length - 1][1];
}

export function starSize(p) {
  const s = 1.5 + 0.75 * Math.log2(1 + (p.candles || 0)) + 0.12 * Math.min((p.memories || []).length, 20)
    + 0.12 * Math.log2(1 + (p.visits || 0));
  return Math.min(s, 7);
}

// luce per l'età alla morte: da bambino 1.6 volte, oltre i 90 anni 0.7; età ignota 1
export function ageLight(p, dY) {
  const b = parseDate(p.birth); if (!b || dY == null) return 1;
  const age = dY - yearFrac(b);
  return age >= 0 && age < 120 ? 1.6 - 0.9 * Math.min(1, age / 90) : 1;
}

// cognome: quello dato nei dati (p.surname) o l'ultima parola del nome, con le particelle
// italiane e straniere ("Di Vittorio", "De Filippo", "van Gogh").
const PARTICLES = new Set(['di', 'de', 'del', 'della', 'dello', 'dei', 'degli', 'da', 'dal', 'dalla', 'lo', 'la', 'li', 'van', 'von', 'der', 'du', 'le', "d'"]);
const EPITETI = new Set(['younger', 'elder', 'great', 'jüngere', 'ältere', 'große', 'giovane', 'vecchio', 'grande', 'jeune', 'ancien', 'grand', 'mozo', 'viejo', 'saint', 'pious', 'bald', 'fat', 'good', 'wise', 'bold']);
const ARTICOLI = new Set(['the', 'der', 'die', 'il', 'lo', 'le', 'el', 'la']);
const surname = p => {
  if (p && typeof p === 'object') { if (p.surname) return p.surname.trim(); p = p.name; }
  // via le note tra parentesi e i numeri d'ordine (Luigi XIV, John Smith Jr.)
  // via anche i titoli dopo la virgola ("Elisabeth of Austria, Duchess of Lorraine")
  const w = (p || '').replace(/\s*\(.*$/, '').replace(/,.*$/, '').trim().split(/\s+/);
  // via numeri d'ordine e appellativi ("il Giovane", "der Jüngere", "the Elder")
  for (;;) {
    if (w.length > 1 && /^([IVXLC]+|jr\.?|sr\.?|junior|senior),?$/i.test(w[w.length - 1])) { w.pop(); continue; }
    if (w.length > 2 && EPITETI.has(w[w.length - 1].toLowerCase()) && ARTICOLI.has(w[w.length - 2].toLowerCase())) { w.length -= 2; continue; }
    break;
  }
  let k = w.length - 1;
  while (k > 1 && PARTICLES.has(w[k - 1].toLowerCase())) k--;
  return w.slice(k).join(' ');
};

const originKey = o => (o || '').trim();
export const surnameKey = p => {
  const s = surname(p);
  const k = s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  // un nome di una sola parola (re, santi: "Konstantin") non è un cognome: non entra nelle famiglie
  const full = (p && typeof p === 'object') ? (p.surname ? '' : p.name) : p;
  return full && !/\s/.test(full.replace(/\s*\(.*$/, '').trim()) ? '~' + k + '#' + (p.id ?? full) : k;
};
/** Settori della galassia: uno per provenienza, ampi in proporzione alle persone (minimo 1/12 di giro). */
function sectorsOf(origins) {
  const cnt = new Map();
  origins.forEach(o => { const k = originKey(o); cnt.set(k, (cnt.get(k) || 0) + 1); });
  const list = [...cnt].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1));
  const weights = list.map(([, c]) => Math.max(c, origins.length / 12));
  const tot = weights.reduce((a, b) => a + b, 0);
  let a = 0;
  return list.map(([origin, count], i) => {
    const w = weights[i] / tot * Math.PI * 2;
    const S = { origin, count, a0: a, a1: a + w };
    a += w;
    return S;
  });
}

/**
 * Allontana le galassie che si toccano (distanza minima R1 + R2 + gap).
 * Griglia spaziale: ogni galassia sta in tutte le celle che il suo raggio copre, e si confronta
 * solo con chi divide una cella. Regge decine di migliaia di galassie.
 */
function separate(galaxies, gap) {
  const G = galaxies.length;
  if (G < 2) return;
  const radii = galaxies.map(g => g.R).sort((a, b) => a - b);
  const cell = Math.max(20, 2 * radii[G >> 1] + gap);
  const passes = G > 30000 ? 8 : G > 300 ? 20 : 60;
  const c = galaxies.map(g => g.center);
  for (let it = 0; it < passes; it++) {
    const grid = new Map();
    for (let i = 0; i < G; i++) {
      const r = galaxies[i].R + gap / 2, p = c[i];
      const x0 = Math.floor((p.x - r) / cell), x1 = Math.floor((p.x + r) / cell);
      const y0 = Math.floor((p.y - r) / cell), y1 = Math.floor((p.y + r) / cell);
      const z0 = Math.floor((p.z - r) / cell), z1 = Math.floor((p.z + r) / cell);
      for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) for (let z = z0; z <= z1; z++) {
        const k = x + ',' + y + ',' + z;
        const l = grid.get(k);
        if (l) l.push(i); else grid.set(k, [i]);
      }
    }
    let moved = false;
    const done = new Set();
    for (const l of grid.values()) {
      if (l.length < 2) continue;
      for (let a = 0; a < l.length; a++) for (let b = a + 1; b < l.length; b++) {
        const i = l[a], j = l[b];
        const key = i < j ? i * G + j : j * G + i;
        if (done.has(key)) continue;
        done.add(key);
        const A = c[i], B = c[j];
        let dx = B.x - A.x, dy = B.y - A.y, dz = B.z - A.z;
        const min = galaxies[i].R + galaxies[j].R + gap;
        const l2 = dx * dx + dy * dy + dz * dz;
        if (l2 >= min * min) continue;
        let len = Math.sqrt(l2);
        if (len < 1e-3) { dx = 1; dy = dz = 0; len = 1; }
        const k = (min - len) / len / 2;
        A.x -= dx * k; A.y -= dy * k; A.z -= dz * k;
        B.x += dx * k; B.y += dy * k; B.z += dz * k;
        moved = true;
      }
    }
    if (!moved) break;
  }
}

export function computeUniverse(persons, edges, now = new Date()) {
  const n = persons.length;
  const nowY = yearFrac(now);
  const idx = new Map(persons.map((p, i) => [p.id, i]));
  const deathY = persons.map(p => { const d = parseDate(p.death); return d ? yearFrac(d) : nowY; });
  const valid = edges.filter(e => idx.has(e.a) && idx.has(e.b) && e.a !== e.b);

  // --- famiglie: legami di sangue; un coniuge senza altri legami entra nella famiglia dell'altro
  const root = persons.map((_, i) => i);
  const size = persons.map(() => 1);
  const find = i => { while (root[i] !== i) { root[i] = root[root[i]]; i = root[i]; } return i; };
  const union = (a, b) => { a = find(a); b = find(b); if (a !== b) { root[b] = a; size[a] += size[b]; } };
  for (const e of valid) if (e.type !== 'spouse') union(idx.get(e.a), idx.get(e.b));
  for (const e of valid) if (e.type === 'spouse') {
    const a = idx.get(e.a), b = idx.get(e.b);
    if (find(a) !== find(b) && (size[find(a)] === 1 || size[find(b)] === 1)) union(a, b);
  }

  // --- generazioni
  const gen = new Array(n).fill(0);
  // tetto alle passate: nei dati veri c'è chi risulta antenato di sé stesso, e il giro non finirebbe mai
  for (let it = 0; it < 64; it++) {
    let changed = false;
    for (const e of valid) {
      const a = idx.get(e.a), b = idx.get(e.b);
      if (e.type === 'parent') {
        if (gen[b] < gen[a] + 1) { gen[b] = gen[a] + 1; changed = true; }
      } else if (find(a) === find(b)) {
        const m = Math.max(gen[a], gen[b]);
        if (gen[a] !== m || gen[b] !== m) { gen[a] = gen[b] = m; changed = true; }
      }
    }
    if (!changed) break;
  }

  // --- galassie
  // una galassia per cognome: ogni famiglia di sangue (con i coniugi entrati) prende il cognome più
  // frequente fra i suoi membri, e le famiglie con lo stesso cognome stanno nella stessa galassia.
  // ogni persona va nella galassia del proprio cognome: le dinastie imparentate fra loro restano
  // galassie diverse, unite dai legami (che si vedono cliccando una persona)
  const groups = new Map();
  persons.forEach((p, i) => {
    const sk = surnameKey(p);
    if (!groups.has(sk)) groups.set(sk, []);
    groups.get(sk).push(i);
  });
  const galaxies = [];
  // SPAZIO: quanto sono lontane le galassie tra loro (più alto = universo meno denso)
  const SPAZIO = 3;
  // sfera piena a densità costante: raggio massimo ∝ radice cubica del numero di galassie
  const Rmax = Math.max(200, 115 * SPAZIO * Math.cbrt(groups.size));
  // posto in classifica per media dell'anno di morte: 0 = famiglia più antica (al centro)
  const meanOf = new Map([...groups].map(([sk, mem]) => [sk, mem.reduce((s, i) => s + deathY[i], 0) / mem.length]));
  const rank = new Map([...meanOf].sort((a, b) => a[1] - b[1] || (a[0] < b[0] ? -1 : 1)).map(([sk], k) => [sk, k]));
  // la rete cosmica: nodi (ammassi) uniti da filamenti; fra un filamento e l'altro grandi vuoti.
  // Ogni galassia sceglie un punto della rete alla distanza dal centro che le spetta per età.
  const wr = mulberry32(hashStr('rete-cosmica'));
  const NODI = Math.max(8, Math.min(420, Math.round(groups.size / 45)));
  const nodi = [];
  for (let k = 0; k < NODI; k++) {
    const r = Rmax * 1.05 * Math.cbrt(wr()), cz = wr() * 2 - 1, a = wr() * Math.PI * 2, s2 = Math.sqrt(1 - cz * cz);
    nodi.push(new THREE.Vector3(Math.cos(a) * s2 * r, cz * r, Math.sin(a) * s2 * r));
  }
  const fili = [];
  nodi.forEach((p, k) => {
    nodi.map((q, j) => [j, p.distanceToSquared(q)]).filter(([j]) => j !== k)
      .sort((a, b) => a[1] - b[1]).slice(0, 3).forEach(([j]) => { if (j > k || !fili.some(f => f[0] === j && f[1] === k)) fili.push([k, j]); });
  });
  const gauss = rnd => Math.sqrt(-2 * Math.log(rnd() + 1e-9)) * Math.cos(2 * Math.PI * rnd());
  const spessore = Rmax * 0.018, ammasso = Rmax * 0.035;
  const puntoRete = (rnd, out) => {
    if (rnd() < 0.3) {  // dentro un ammasso: più denso, sferico
      out.copy(nodi[Math.floor(rnd() * NODI)]);
      return out.set(out.x + gauss(rnd) * ammasso, out.y + gauss(rnd) * ammasso, out.z + gauss(rnd) * ammasso);
    }
    const [a, b] = fili[Math.floor(rnd() * fili.length)];
    out.copy(nodi[a]).lerp(nodi[b], rnd());
    return out.set(out.x + gauss(rnd) * spessore, out.y + gauss(rnd) * spessore, out.z + gauss(rnd) * spessore);
  };
  const cand = new THREE.Vector3();
  for (const [sk, members] of groups) {
    const key = 'cognome:' + sk;
    const rnd = mulberry32(hashStr('galassia:' + key));
    const m = members.length;
    const counts = {};
    members.forEach(i => { const s = surname(persons[i]); counts[s] = (counts[s] || 0) + 1; });
    const top = Object.entries(counts).sort((a, b) => b[1] - a[1])[0];
    let latest = -Infinity, first = Infinity;
    for (const i of members) { if (deathY[i] > latest) latest = deathY[i]; if (deathY[i] < first) first = deathY[i]; }
    const R = m === 1 ? 3 : 6 + 5 * Math.sqrt(m);
    // radice cubica del posto in classifica: ogni guscio ha tante galassie quante ne tiene il suo volume
    const dist = Rmax * Math.cbrt((rank.get(sk) + rnd()) / groups.size);
    // fra 28 punti della rete prende quello col raggio più vicino al suo
    const center = new THREE.Vector3(); let best = Infinity;
    for (let t = 0; t < 28; t++) {
      puntoRete(rnd, cand);
      const e = Math.abs(cand.length() - dist);
      if (e < best) { best = e; center.copy(cand); }
    }
    galaxies.push({
      key, members, R, latest, first,
      name: m === 1 ? persons[members[0]].name : tr('family_of', { name: top[0] }),
      sectors: sectorsOf(members.map(i => persons[i].origin)),
      arms: 2 + Math.floor(rnd() * 3), // solo per la polvere
      hue: rnd(),
      center,
      quat: new THREE.Quaternion().setFromEuler(new THREE.Euler((rnd() - 0.5) * 1.1, rnd() * Math.PI * 2, (rnd() - 0.5) * 1.1)),
      candles: members.reduce((s, i) => s + (persons[i].candles || 0), 0),
      memories: members.reduce((s, i) => s + (persons[i].memories || []).length, 0),
      visits: members.reduce((s, i) => s + (persons[i].visits || 0), 0),
    });
  }
  galaxies.sort((a, b) => a.key < b.key ? -1 : 1);

  // allontana le galassie che si sovrappongono
  separate(galaxies, galaxies.length > 80 ? 25 : 55);

  // --- stelle dentro la galassia
  const local = persons.map(() => new THREE.Vector3());
  const galOf = new Array(n);
  galaxies.forEach((g, gi) => { g.members.forEach(i => galOf[i] = gi); placeMembers(g, persons, deathY, local); });
  return finish(persons, valid, idx, galaxies, galOf, local, deathY, gen, nowY, now);
}

/** Stelle dentro una galassia: chi è morto per ultimo vicino al centro, un settore per origine. */
function placeMembers(g, persons, deathY, local) {
  const sorted = g.members.slice().sort((a, b) => deathY[a] - deathY[b] || (persons[a].id < persons[b].id ? -1 : 1));
  const m = sorted.length;
  if (m === 1) return;
  const minD = deathY[sorted[0]], span = Math.max(deathY[sorted[m - 1]] - minD, 1);
  const sec = new Map(g.sectors.map(x => [x.origin, x]));
  sorted.forEach((i, k) => {
    const pr = mulberry32(hashStr('stella:' + persons[i].id));
    // 0 = morto per ultimo (vicino al centro), 1 = morto per primo (al bordo)
    const u = 1 - (0.5 * (deathY[i] - minD) / span + 0.5 * k / (m - 1));
    // area uniforme (radice): le famiglie grandi non si ammassano al centro; resta l'ordine per data
    const r = 1.5 + Math.sqrt(u) * g.R;
    const S = sec.get(originKey(persons[i].origin));
    const w = S.a1 - S.a0;
    const th = S.a0 + w * (0.12 + 0.76 * pr()) + r * 0.05;
    local[i].set(Math.cos(th) * r, (pr() - 0.5) * 1.2, Math.sin(th) * r);
  });
  for (let it = 0; it < (m > 300 ? 0 : m > 80 ? 8 : 30); it++) {
    for (let a = 0; a < m; a++) for (let b = a + 1; b < m; b++) {
      const A = local[g.members[a]], B = local[g.members[b]];
      const d = new THREE.Vector3().subVectors(B, A);
      const len = d.length() || 1e-3;
      if (len >= 2.4) continue;
      d.multiplyScalar((2.4 - len) / len / 2);
      A.sub(d); B.add(d);
    }
  }
}

/** Stelle doppie, posizioni nel mondo, legami: uguale per l'universo piccolo e per il cosmo. */
function finish(persons, valid, idx, galaxies, galOf, local, deathY, gen, nowY, now) {
  // --- stelle doppie (coniugi nella stessa galassia)
  const binaries = [];
  const inBinary = new Set();
  for (const e of valid) {
    if (e.type !== 'spouse') continue;
    const a = idx.get(e.a), b = idx.get(e.b);
    if (galOf[a] !== galOf[b] || inBinary.has(a) || inBinary.has(b)) continue;
    inBinary.add(a); inBinary.add(b);
    const c = local[a].clone().add(local[b]).multiplyScalar(0.5);
    local[a].copy(c); local[b].copy(c);
    const pr = mulberry32(hashStr('binaria:' + e.a + e.b));
    binaries.push({ a, b, radius: 0.85, speed: 0.12 + pr() * 0.1, phase: pr() * Math.PI * 2 });
  }

  // --- posizioni nel mondo e aspetto
  const stars = persons.map((p, i) => {
    const g = galaxies[galOf[i]];
    const years = nowY - deathY[i];
    const ann = anniversaryOffset(p.death, now);
    return {
      id: p.id, index: i, galaxy: galOf[i], gen: gen[i], deathY: deathY[i], years,
      pos: local[i].clone().applyQuaternion(g.quat).add(g.center),
      color: starColor(years),
      size: starSize(p) * ageLight(p, deathY[i]), // chi è morto più giovane brilla di più
      pulse: ann !== null && Math.abs(ann) <= 3 ? 1 : 0,
      phase: (hashStr(p.id) % 1000) / 1000 * Math.PI * 2,
      memories: Math.min((p.memories || []).length, 12),
    };
  });

  // --- linee delle costellazioni
  const links = [];
  const seen = new Set();
  const addLink = (a, b, type) => {
    const k = Math.min(a, b) + ':' + Math.max(a, b);
    if (seen.has(k)) return;
    seen.add(k);
    links.push({ a, b, type, bridge: galOf[a] !== galOf[b] });
  };
  for (const e of valid) addLink(idx.get(e.a), idx.get(e.b), e.type);
  // fratelli dedotti dai genitori in comune: una catena per età, non una rete fitta
  const childrenOf = new Map();
  for (const e of valid) if (e.type === 'parent') {
    if (!childrenOf.has(e.a)) childrenOf.set(e.a, new Set());
    childrenOf.get(e.a).add(idx.get(e.b));
  }
  for (const kids of childrenOf.values()) {
    const arr = [...kids].sort((a, b) => (persons[a].birth || '').localeCompare(persons[b].birth || ''));
    for (let k = 1; k < arr.length; k++) addLink(arr[k - 1], arr[k], 'sibling');
  }

  const n = persons.length;
  const minYear = n ? deathY.reduce((a, b) => Math.min(a, b), Infinity) : nowY - 10;
  return { stars, galaxies, links, binaries, nowY, minYear };
}

// ------------------------------------------------------------------ il cosmo intero, a pezzi
// tools/cosmo.py + tools/cosmo_layout.mjs: un'entità per cognome (galassia) e una per ogni persona
// con un cognome solo. Le persone di una galassia arrivano quando la si apre.
export const raggioGalassia = m => 8 + 7 * Math.sqrt(m);
const raggioCluster = sub => 1.6 * Math.sqrt(sub.reduce((s, x) => s + raggioGalassia(x[2]) ** 2, 0));

/**
 * Le galassie del cosmo, una volta sola: centro, raggio, nome. Un cognome oltre 200 persone è un
 * cluster: una galassia ogni 100 anni o 200 persone, distribuite in un ammasso 3D organico e irregolare attorno al centro comune.
 * I singoli sono le prime S persone di store.persons, una galassia di una stella ciascuno.
 */
export function cosmoGalaxies(E, pos) {
  const out = [], perChiave = new Map(), perCognome = new Map();
  const cap = s => s.charAt(0).toUpperCase() + s.slice(1);
  const base = (key, i, rnd) => ({
    key, members: [], sectors: [], arms: 2 + Math.floor(rnd() * 3), hue: rnd(),
    center: new THREE.Vector3(pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2]),
    quat: new THREE.Quaternion().setFromEuler(new THREE.Euler((rnd() - 0.5) * 1.1, rnd() * Math.PI * 2, (rnd() - 0.5) * 1.1)),
    candles: 0, memories: 0, visits: 0,
  });
  E.galassie.forEach((r, i) => {
    const [k, nome, n, y0, y1, , pezzo, sub] = r;
    const rnd = mulberry32(hashStr('galassia:cognome:' + k));
    const ids = [];
    if (!sub) {
      ids.push(out.length);
      out.push(Object.assign(base('cognome:' + k, i, rnd), { name: tr('family_of', { name: cap(nome) }), n, R: raggioGalassia(n), first: y0, latest: y1, pezzo, chiave: k }));
    } else {
      const C = base('cognome:' + k, i, rnd), Rc = raggioCluster(sub), K = sub.length;
      sub.forEach(([a0, a1, c], j) => {
        const subRnd = mulberry32(hashStr('cluster:' + k + ':' + j));
        const rDist = Rc * 0.78 * Math.cbrt(subRnd());
        const theta = subRnd() * Math.PI * 2;
        const phi = Math.acos(subRnd() * 2 - 1);
        const off = new THREE.Vector3(
          rDist * Math.sin(phi) * Math.cos(theta),
          rDist * Math.sin(phi) * Math.sin(theta) * 0.85,
          rDist * Math.cos(phi)
        ).applyQuaternion(C.quat);
        const q = C.quat.clone().multiply(new THREE.Quaternion().setFromEuler(new THREE.Euler(0.9 * Math.sin(theta), theta, 0.9 * Math.cos(phi))));
        ids.push(out.length);
        out.push(Object.assign(base('cognome:' + k + '#' + j, i, rnd), {
          name: tr('family_of', { name: cap(nome) }), sub: a0 === a1 ? String(a0) : a0 + '–' + a1, n: c, R: raggioGalassia(c),
          first: a0, latest: a1, pezzo, chiave: k, cluster: { R: Rc, k: K, j, centro: C.center },
          center: C.center.clone().add(off), quat: q, hue: (C.hue + j * 0.04) % 1,
        }));
      });
    }
    perChiave.set(k, ids);
    // lo stesso cognome in più paesi: 'bach' -> ['bach@DE', 'bach@US', ...]
    const cg = k.split('@')[0];
    if (!perCognome.has(cg)) perCognome.set(cg, []);
    perCognome.get(cg).push(k);
    for (const gi of ids) out[gi].paese = k.split('@')[1] || 'XX';
  });
  const G = E.galassie.length;
  E.singoli.forEach((p, s) => {
    const rnd = mulberry32(hashStr('galassia:stella:' + p[0]));
    const y = parseInt(p[3], 10);
    out.push(Object.assign(base('stella:' + p[0], G + s, rnd), { name: p[1], n: 1, R: 3, first: y, latest: y, members: [s], singolo: s, paese: p[5] || 'XX' }));
  });
  return { galaxies: out, perChiave, perCognome };
}

/** Come computeUniverse, ma le galassie (e dove stanno) sono già fatte: qui solo le persone caricate. */
export function computeCosmo(galaxies, persons, edges, galOfPerson, now = new Date()) {
  const n = persons.length;
  const nowY = yearFrac(now);
  const idx = new Map(persons.map((p, i) => [p.id, i]));
  const deathY = persons.map(p => { const d = parseDate(p.death); return d ? yearFrac(d) : nowY; });
  const valid = edges.filter(e => idx.has(e.a) && idx.has(e.b) && e.a !== e.b);
  const gen = new Array(n).fill(0);
  for (let it = 0; it < 64; it++) {
    let changed = false;
    for (const e of valid) if (e.type === 'parent') {
      const a = idx.get(e.a), b = idx.get(e.b);
      if (gen[b] < gen[a] + 1) { gen[b] = gen[a] + 1; changed = true; }
    }
    if (!changed) break;
  }
  const local = persons.map(() => new THREE.Vector3());
  const galOf = galOfPerson;
  for (const g of galaxies) if (g.members.length > 1) {
    if (!g.sectors.length) g.sectors = sectorsOf(g.members.map(i => persons[i].origin));
    g.candles = g.members.reduce((s, i) => s + (persons[i].candles || 0), 0);
    g.memories = g.members.reduce((s, i) => s + (persons[i].memories || []).length, 0);
    g.visits = g.members.reduce((s, i) => s + (persons[i].visits || 0), 0);
    placeMembers(g, persons, deathY, local);
  }
  return finish(persons, valid, idx, galaxies, galOf, local, deathY, gen, nowY, now);
}
