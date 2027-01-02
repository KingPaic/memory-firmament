import { t } from './i18n.js';
// Dati del firmamento: persone, legami, luci e ricordi.
// Prototipo: tutto vive nel localStorage del browser. Un sito vero userà un backend.

// ?dati=nome carica data/nome.json (creato da tools/firmamento.py) con chiavi di salvataggio sue.
// online (GitHub Pages) senza ?dati si apre subito il cosmo intero
const DATASET = (new URLSearchParams(location.search).get('dati') || (location.hostname.endsWith('github.io') ? 'cosmo' : '')).replace(/[^\w-]/g, '');
const SUFFIX = DATASET ? ':' + DATASET : '';
const KEY = 'firmamento-memoria-v1' + SUFFIX;
const LIT_KEY = 'firmamento-luci-v1' + SUFFIX;
const VISIT_KEY = 'firmamento-visite' + SUFFIX;

// provenienza: ogni galassia ha un settore per luogo d'origine
const ORIGINI = {
  giovanni: 'Cremona', teresa: 'Cremona', luigi: 'Cremona', anna: 'Cremona', maria: 'Mantova', paolo: 'Milano', elena: 'Milano',
  ernesto: 'Bergamo', rosa: 'Bergamo', carlo: 'Bergamo', lucia: 'Brescia', marco: 'Milano',
  vittorio: 'Napoli', adele: 'Napoli', giulia: 'Roma', franco: 'Napoli', sara: 'Roma',
  antonio: 'Bari', carla: 'Bari', davide: 'Torino', ida: 'Firenze', tommaso: 'Palermo',
};

export const store = { persons: [], edges: [] };

export function uid(prefix = 'p') {
  return prefix + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
}

// dataset importato: id delle persone e chiavi dei legami del file, per salvare solo ciò che cambia qui
let baseIds = null, baseEdges = null;
const edited = new Set();
const edgeKey = e => e.type + e.a + '|' + e.b;
/** Segna una persona del file come modificata a mano (va salvata intera). */
export function markEdited(id) { edited.add(id); }

// valori che il file può omettere per restare leggero
function withDefaults(p, fonte = '') {
  p.birth ??= ''; p.death ??= ''; 
  if (!p.bio) {
    const f = p.id.startsWith('wd-') ? 'Wikidata (CC0)' :
              p.id.startsWith('gnd-') ? 'Gemeinsame Normdatei (GND)' :
              p.id.startsWith('fg-') ? 'Find a Grave' :
              p.id.startsWith('pantheon-') ? 'Pantheon, MIT Media Lab' :
              p.id.startsWith('crossver-') ? 'Cross-verified database (Laouenan et al. 2022)' : fonte;
    p.bio = f ? t('source', { s: f }) : '';
  }
  p.origin ??= ''; p.photo ??= null;
  p.candles ??= 0; p.visits ??= 0; p.memories ??= [];
  return p;
}

// ------------------------------------------------------------------ il cosmo intero (?dati=cosmo)
export const COSMO = DATASET === 'cosmo';
/** Scarica un file JSON mostrando quanto manca (onProgress riceve i byte arrivati e il totale). */
export async function fetchJson(url, onProgress) {
  const r = await fetch(url, { cache: 'no-cache' });
  if (!r.ok) throw new Error(url + ' ' + r.status);
  const tot = +r.headers.get('content-length') || 0;
  if (!r.body || !onProgress) return r.json();
  const rd = r.body.getReader(), parts = [];
  let got = 0;
  for (;;) {
    const { done, value } = await rd.read();
    if (done) break;
    parts.push(value); got += value.length;
    onProgress(got, tot);
  }
  const buf = new Uint8Array(got);
  let o = 0;
  for (const p of parts) { buf.set(p, o); o += p.length; }
  return JSON.parse(new TextDecoder().decode(buf));
}
let savedCosmo = null;
const rowToPerson = (r, fonte) => {
  const s = savedCosmo.get(r[0]);
  const p = { id: r[0], name: r[1], birth: r[2], death: r[3], origin: r[4] };
  if (s) { if (s._edited) { edited.add(r[0]); const c = { ...s }; delete c._edited; return withDefaults(c); } Object.assign(p, { candles: s.candles, visits: s.visits, memories: s.memories, photo: s.photo }); }
  return withDefaults(p, fonte);
};
const rowToEdge = ([type, a, b]) => ({ type, a, b });
/** Persone sole (una stella ciascuna) e i loro legami; le galassie arrivano poi con addCosmoPersons. */
export function startCosmo(E) {
  let saved = { persons: [], edges: [] };
  try { saved = JSON.parse(localStorage.getItem(KEY)) || saved; } catch { /* niente */ }
  savedCosmo = new Map(saved.persons.map(p => [p.id, p]));
  store.fonte = E.fonte;
  store.persons = E.singoli.map(r => rowToPerson(r, E.fonte));
  baseIds = new Set(store.persons.map(p => p.id));
  store.edges = E.legami.map(rowToEdge);
  baseEdges = new Set(store.edges.map(edgeKey));
  reindex();
}
/** Aggiunge le persone di un pezzo (righe del file) e i loro legami. Ritorna gli indici nuovi. */
export function addCosmoPersons(rows, legami) {
  const start = store.persons.length;
  for (const r of rows) { const p = rowToPerson(r, store.fonte); store.persons.push(p); baseIds.add(p.id); byId.set(p.id, p); }
  for (const l of legami) {
    const e = rowToEdge(l), k = edgeKey(e);
    if (baseEdges.has(k)) continue;
    baseEdges.add(k); store.edges.push(e);
  }
  return start;
}

export async function load() {
  if (COSMO) return; // il cosmo si carica a pezzi da main.js
  if (DATASET) {
    // il file importato si rilegge sempre (così si può rigenerare); sopra ci metto quanto salvato qui:
    // luci, visite, ricordi, foto, le schede modificate e le persone e i legami aggiunti a mano.
    try {
      const d = await (await fetch(`data/${DATASET}.json`, { cache: 'no-cache' })).json();
      let saved = { persons: [], edges: [] };
      try { saved = JSON.parse(localStorage.getItem(KEY)) || saved; } catch { /* niente */ }
      const mine = new Map(saved.persons.map(p => [p.id, p]));
      baseIds = new Set(d.persons.map(p => p.id));
      store.persons = d.persons.map(p => {
        const s = mine.get(p.id);
        if (!s) return withDefaults(p, d.fonte);
        if (s._edited) edited.add(p.id);
        return withDefaults(s._edited ? { ...s } : { ...p, candles: s.candles, visits: s.visits, memories: s.memories, photo: s.photo || p.photo });
      }).concat(saved.persons.filter(p => !baseIds.has(p.id)).map(withDefaults));
      store.persons.forEach(p => delete p._edited);
      baseEdges = new Set(d.edges.map(edgeKey));
      const removed = new Set(saved.removedEdges || []);
      store.edges = d.edges.filter(e => !removed.has(edgeKey(e))).concat(saved.edges.filter(e => !baseEdges.has(edgeKey(e))));
      reindex();
      return;
    } catch (e) { console.warn('Dati importati non trovati:', DATASET, e); }
  }
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) {
      const d = JSON.parse(raw);
      store.persons = d.persons || [];
      store.edges = d.edges || [];
      store.persons.forEach(p => { if (p.origin === undefined && p.id.startsWith('s-')) p.origin = ORIGINI[p.id.slice(2)] || ''; });
      reindex();
      return;
    }
  } catch (e) { /* dati rovinati: si riparte dall'esempio */ }
  resetToSample();
}

export function save() {
  try {
    let data = { persons: store.persons, edges: store.edges };
    if (baseIds) {
      // dataset: solo le interazioni e le aggiunte, non le migliaia di stelle del file
      const persons = store.persons.filter(p => !baseIds.has(p.id) || edited.has(p.id)
        || p.candles || p.visits || p.memories.length || p.photo)
        .map(p => edited.has(p.id) ? { ...p, _edited: true } : p);
      const now = new Set(store.edges.map(edgeKey));
      data = {
        persons,
        edges: store.edges.filter(e => !baseEdges.has(edgeKey(e))),
        removedEdges: [...baseEdges].filter(k => !now.has(k)),
      };
    }
    localStorage.setItem(KEY, JSON.stringify(data));
    reindex();
    return true;
  } catch (e) {
    alert(t('storage_full'));
    return false;
  }
}

export function resetToSample() {
  const s = sample();
  store.persons = s.persons;
  store.edges = s.edges;
  save();
}

let byId = new Map();
function reindex() { byId = new Map(store.persons.map(p => [p.id, p])); }
export const getPerson = id => byId.get(id) || store.persons.find(p => p.id === id);

/** Parenti di una persona, dal suo punto di vista. I fratelli includono chi ha un genitore in comune. */
export function relationsOf(id) {
  const parents = new Set(), children = new Set(), spouses = new Set(), siblings = new Set();
  const allRelIds = new Set();
  for (const e of store.edges) {
    if (e.type === 'parent') {
      if (e.b === id) { parents.add(e.a); allRelIds.add(e.a); }
      if (e.a === id) { children.add(e.b); allRelIds.add(e.b); }
    } else if (e.type === 'spouse') {
      if (e.a === id) { spouses.add(e.b); allRelIds.add(e.b); }
      if (e.b === id) { spouses.add(e.a); allRelIds.add(e.a); }
    } else if (e.type === 'sibling') {
      if (e.a === id) { siblings.add(e.b); allRelIds.add(e.b); }
      if (e.b === id) { siblings.add(e.a); allRelIds.add(e.a); }
    }
  }
  for (const e of store.edges) {
    if (e.type === 'parent' && parents.has(e.a) && e.b !== id) { siblings.add(e.b); allRelIds.add(e.b); }
  }
  const p = getPerson(id);
  const parseY = d => { const m = /^-?\d+/.exec(d || ''); return m ? +m[0] : 2000; };
  const pDeath = p ? parseY(p.death) : 2000;

  const allRel = [...allRelIds].map(x => getPerson(x)).filter(Boolean);
  allRel.sort((a, b) => Math.abs(parseY(a.death) - pDeath) - Math.abs(parseY(b.death) - pDeath));
  const allowed = new Set(allRel.slice(0, 100).map(x => x.id));

  const ok = s => [...s].filter(x => allowed.has(x) && getPerson(x));
  return { parents: ok(parents), children: ok(children), spouses: ok(spouses), siblings: ok(siblings) };
}

/** Legami espliciti di una persona come righe del form: { rel, other }. */
export function edgesAsRows(id) {
  const rows = [];
  for (const e of store.edges) {
    if (e.type === 'parent' && e.b === id) rows.push({ rel: 'figlio', other: e.a });
    else if (e.type === 'parent' && e.a === id) rows.push({ rel: 'genitore', other: e.b });
    else if (e.type === 'spouse' && (e.a === id || e.b === id)) rows.push({ rel: 'coniuge', other: e.a === id ? e.b : e.a });
    else if (e.type === 'sibling' && (e.a === id || e.b === id)) rows.push({ rel: 'fratello', other: e.a === id ? e.b : e.a });
  }
  return rows;
}

export function setPersonEdges(id, rows) {
  store.edges = store.edges.filter(e => e.a !== id && e.b !== id);
  const seen = new Set();
  for (const r of rows) {
    if (!r.other || r.other === id || !getPerson(r.other)) continue;
    let e;
    if (r.rel === 'figlio') e = { type: 'parent', a: r.other, b: id };
    else if (r.rel === 'genitore') e = { type: 'parent', a: id, b: r.other };
    else if (r.rel === 'coniuge') e = { type: 'spouse', a: id, b: r.other };
    else e = { type: 'sibling', a: id, b: r.other };
    const k = e.type + e.a + e.b;
    if (!seen.has(k)) { seen.add(k); store.edges.push(e); }
  }
}

export function deletePerson(id) {
  store.persons = store.persons.filter(p => p.id !== id);
  store.edges = store.edges.filter(e => e.a !== id && e.b !== id);
  save();
}

const todayStr = () => new Date().toISOString().slice(0, 10);

function litMap() {
  try { return JSON.parse(localStorage.getItem(LIT_KEY)) || {}; } catch { return {}; }
}
/** Una luce al giorno per stella da questo dispositivo. */
export const litToday = id => litMap()[id] === todayStr();

export function addCandle(id) {
  const p = getPerson(id);
  if (!p || litToday(id)) return false;
  p.candles = (p.candles || 0) + 1;
  const m = litMap(); m[id] = todayStr();
  localStorage.setItem(LIT_KEY, JSON.stringify(m));
  return save();
}

export function addMemory(id, author, text) {
  const p = getPerson(id);
  if (!p) return false;
  (p.memories ||= []).push({ author: author || 'Anonimo', text, date: todayStr() });
  return save();
}

/** Una visita per stella per sessione. */
export function addVisit(id) {
  const k = VISIT_KEY + ':' + id;
  if (sessionStorage.getItem(k)) return;
  sessionStorage.setItem(k, '1');
  const p = getPerson(id);
  if (p) { p.visits = (p.visits || 0) + 1; save(); }
}

// ---------------------------------------------------------------- esempio
// Famiglie e persone inventate, solo per mostrare come si forma il cielo.
function sample() {
  const M = (author, text, date) => ({ author, text, date });
  const P = (id, name, birth, death, bio, x = {}) => ({
    id: 's-' + id, name, birth, death, bio, photo: null,
    candles: x.c || 0, visits: x.v || 0, memories: x.m || [],
  });
  const persons = [
    // Rinaldi
    P('giovanni', 'Giovanni Rinaldi', '1898-03-12', '1971-11-02', 'Falegname a Cremona. Costruì da solo il tavolo attorno a cui la famiglia ha mangiato per settant\'anni.', { c: 14, v: 30, m: [M('Paolo', 'Il profumo di segatura nella bottega, le domeniche mattina.', '2025-11-02')] }),
    P('teresa', 'Teresa Galli', '1902-07-25', '1988-01-19', 'Sarta. Cantava mentre cuciva e non sbagliava mai una misura.', { c: 9, v: 21 }),
    P('luigi', 'Luigi Rinaldi', '1926-05-04', '2003-09-14', 'Ferroviere per quarant\'anni sulla linea Milano–Venezia.', { c: 6, v: 18 }),
    P('anna', 'Anna Rinaldi', '1929-10-30', '2015-04-08', 'Maestra elementare. Tre generazioni di bambini del paese hanno imparato a leggere con lei.', { c: 22, v: 40, m: [M('Una sua alunna', 'Mi ha insegnato che si può sbagliare a voce alta.', '2024-04-08'), M('Elena', 'Zia, il tuo quaderno di poesie è ancora sul mio comodino.', '2025-04-08')] }),
    P('maria', 'Maria Ferri', '1931-02-17', '2019-12-01', 'Amava il giardino e le rose rampicanti.', { c: 11, v: 15 }),
    P('paolo', 'Paolo Rinaldi', '1955-08-09', '2021-03-27', 'Ingegnere, appassionato di montagna e di stelle.', { c: 18, v: 26, m: [M('Chiara', 'Papà, ogni volta che guardo Orione penso a te.', '2025-03-27')] }),
    P('elena', 'Elena Rinaldi', '1958-12-12', '2024-06-20', 'Bibliotecaria. Sposò Marco Bellandi e unì due famiglie.', { c: 7, v: 12 }),
    // Bellandi
    P('ernesto', 'Ernesto Bellandi', '1910-01-08', '1979-05-30', 'Pescatore sul lago d\'Iseo.', { c: 4, v: 9 }),
    P('rosa', 'Rosa Pini', '1914-09-03', '1996-10-11', 'Faceva il pane per tutto il vicinato.', { c: 8, v: 10 }),
    P('carlo', 'Carlo Bellandi', '1938-04-22', '2010-02-14', 'Musicista di banda, tromba e flicorno.', { c: 3, v: 7 }),
    P('lucia', 'Lucia Bellandi', '1941-06-06', '2022-12-29', 'Infermiera. Non ha mai lasciato nessuno da solo.', { c: 12, v: 14 }),
    P('marco', 'Marco Bellandi', '1956-11-19', '2025-12-24', 'Cuoco. La sua cucina era sempre aperta.', { c: 25, v: 33, m: [M('Elisa', 'Il primo Natale senza di te. Abbiamo fatto i tuoi tortelli.', '2026-12-24')] }),
    // Conti
    P('vittorio', 'Vittorio Conti', '1889-02-02', '1944-08-15', 'Contadino nelle colline piacentine.', { c: 2, v: 4 }),
    P('adele', 'Adele Marini', '1893-05-19', '1967-03-03', 'Crebbe da sola due figli negli anni della guerra.', { c: 5, v: 6 }),
    P('giulia', 'Giulia Conti', '1920-09-09', '2008-07-07', 'Ricamatrice.', { c: 3, v: 5 }),
    P('franco', 'Franco Conti', '1923-12-01', '1999-01-25', 'Meccanico, riparava qualsiasi motore.', { c: 4, v: 6 }),
    P('sara', 'Sara Conti', '1960-03-14', '2018-10-10', 'Fotografa di matrimoni e di nuvole.', { c: 10, v: 11 }),
    // Moretti
    P('antonio', 'Antonio Moretti', '1935-07-07', '2012-05-05', 'Barbiere in piazza per cinquant\'anni.', { c: 6, v: 8 }),
    P('carla', 'Carla Moretti', '1937-03-21', '2020-04-02', 'Lettrice instancabile.', { c: 9, v: 9 }),
    P('davide', 'Davide Moretti', '1968-10-02', '2023-08-18', 'Allenatore di calcio dei ragazzi.', { c: 15, v: 20 }),
    // Stelle solitarie
    P('ida', 'Ida Valli', '1930-06-30', '2017-09-09', 'Poetessa. Nessuno sa molto di lei, ma i suoi versi girano ancora.', { c: 5, v: 7 }),
    P('tommaso', 'Tommaso Greco', '1999-01-15', '2020-11-11', 'Studente di astronomia.', { c: 31, v: 44, m: [M('I compagni di corso', 'Ti abbiamo dedicato un asteroide, Tommi.', '2025-11-11')] }),
  ];
  const E = (type, a, b) => ({ type, a: 's-' + a, b: 's-' + b });
  const kids = (p1, p2, ...cs) => cs.flatMap(c => [E('parent', p1, c), E('parent', p2, c)]);
  const edges = [
    E('spouse', 'giovanni', 'teresa'), ...kids('giovanni', 'teresa', 'luigi', 'anna'),
    E('spouse', 'luigi', 'maria'), ...kids('luigi', 'maria', 'paolo', 'elena'),
    E('spouse', 'ernesto', 'rosa'), ...kids('ernesto', 'rosa', 'carlo', 'lucia', 'marco'),
    E('spouse', 'elena', 'marco'),
    E('spouse', 'vittorio', 'adele'), ...kids('vittorio', 'adele', 'giulia', 'franco'),
    E('parent', 'franco', 'sara'),
    E('spouse', 'antonio', 'carla'), ...kids('antonio', 'carla', 'davide'),
  ];
  persons.forEach(p => { p.origin = ORIGINI[p.id.slice(2)] || ''; });
  return { persons, edges };
}
