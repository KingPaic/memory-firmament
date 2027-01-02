// Lettore minimo di database SQLite (.db3) per il firmamento.
// I file .db3 sono veri database SQLite (creati da tools/db3.py):
//   data/cosmo/db3/index.db3       entità, posizioni, paesi e legami fra i singoli
//   data/cosmo/db3/p/NNNN.db3      persone e legami di un pezzo (cognomi)
// I dati pesanti sono compressi in gzip dentro colonne BLOB: il file resta un valido .db3
// (apribile con sqlite3) ma occupa molto meno. Qui leggiamo direttamente le pagine B-tree
// delle tabelle con fetch + TypedArray + DecompressionStream, senza WASM e senza scaricare
// tutto il database in memoria.
//
// Formato supportato: SQLite 3, pagine 4096/65536, tabelle rowid (non WITHOUT ROWID),
// record UTF-8, interi, float, blob anche su pagine overflow.

let PAGE_SIZE = 4096, RESERVED = 0, USABLE = 4096, MAX_LOCAL = 4061, MIN_LOCAL = 489;
const DEC = new TextDecoder('utf-8');
let _vi = 0, _vp = 0;

function u16(b, o) { return (b[o] << 8) | b[o + 1]; }
function u32(b, o) { return ((b[o] << 24) | (b[o + 1] << 16) | (b[o + 2] << 8) | b[o + 3]) >>> 0; }

// varint SQLite (7 bit per byte, l'ultimo byte può usare tutti gli 8 bit)
function rv(b, o) {
  let v = 0;
  for (let i = 0; i < 8; i++) {
    const c = b[o++];
    v = v * 128 + (c & 0x7f);
    if (!(c & 0x80)) { _vi = v; _vp = o; return; }
  }
  const c = b[o++];
  _vi = v * 256 + c; _vp = o;
}

function readPayload(b, pos, size) {
  let local = size;
  if (size > MAX_LOCAL) {
    local = MIN_LOCAL + ((size - MIN_LOCAL) % (USABLE - 4));
    if (local > MAX_LOCAL) local = MIN_LOCAL;
  }
  if (local === size) return b.subarray(pos, pos + size);
  const out = new Uint8Array(size);
  out.set(b.subarray(pos, pos + local), 0);
  let next = u32(b, pos + local);
  let off = local;
  while (next && off < size) {
    const ps = (next - 1) * PAGE_SIZE;
    next = u32(b, ps);
    const take = Math.min(USABLE - 4, size - off);
    out.set(b.subarray(ps + 4, ps + 4 + take), off);
    off += take;
  }
  return out;
}

// Decodifica un record SQLite. `want` è la lista (1-based) delle colonne da tenere:
// le altre vengono saltate senza decodificare le stringhe.
function decodeRecord(payload, want, wantPos) {
  rv(payload, 0);
  const hdr = _vi;
  let o = _vp;
  const row = new Array(want.length);
  let bpos = hdr;
  for (let col = 1; o < hdr; col++) {
    rv(payload, o); o = _vp;
    const st = _vi, target = wantPos[col];
    let len = 0, val;
    if (st === 0) val = null;
    else if (st === 1) { val = (payload[bpos] << 24) >> 24; len = 1; }
    else if (st === 2) { val = ((payload[bpos] << 8) | payload[bpos + 1]) << 16 >> 16; len = 2; }
    else if (st === 3) { val = ((payload[bpos] << 16) | (payload[bpos + 1] << 8) | payload[bpos + 2]) << 8 >> 8; len = 3; }
    else if (st === 4) { val = (payload[bpos] << 24) | (payload[bpos + 1] << 16) | (payload[bpos + 2] << 8) | payload[bpos + 3]; len = 4; }
    else if (st === 5) {
      val = (((payload[bpos] << 8 | payload[bpos + 1]) << 16 >> 16) * 4294967296) +
        (((payload[bpos + 2] << 24) | (payload[bpos + 3] << 16) | (payload[bpos + 4] << 8) | payload[bpos + 5]) >>> 0);
      len = 6;
    } else if (st === 6) {
      const hi = (payload[bpos] << 24) | (payload[bpos + 1] << 16) | (payload[bpos + 2] << 8) | payload[bpos + 3];
      const lo = ((payload[bpos + 4] << 24) | (payload[bpos + 5] << 16) | (payload[bpos + 6] << 8) | payload[bpos + 7]) >>> 0;
      val = hi * 4294967296 + lo; len = 8;
    } else if (st === 7) {
      if (target >= 0) {
        // float64 big-endian
        const sign = payload[bpos] >> 7 ? -1 : 1;
        const exp = ((payload[bpos] & 0x7f) << 4) | (payload[bpos + 1] >> 4);
        const mant = (payload[bpos + 1] & 0x0f) * 281474976710656 +
          payload[bpos + 2] * 1099511627776 + payload[bpos + 3] * 4294967296 +
          (((payload[bpos + 4] << 24) | (payload[bpos + 5] << 16) | (payload[bpos + 6] << 8) | payload[bpos + 7]) >>> 0);
        val = exp === 0 ? sign * mant * 2 ** -1074 : exp === 2047 ? (mant ? NaN : sign * Infinity) : sign * (1 + mant / 4503599627370496) * 2 ** (exp - 1023);
      }
      len = 8;
    } else if (st === 8) val = 0;
    else if (st === 9) val = 1;
    else if (st >= 12) len = (st - 12) >> 1;
    else len = 0;
    if (target >= 0) {
      if (st >= 12) {
        if ((st & 1) === 0) val = payload.subarray(bpos, bpos + len);
        else val = DEC.decode(payload.subarray(bpos, bpos + len));
      }
      row[target] = val;
    }
    bpos += len;
  }
  return row;
}

function walkTable(b, rootPage, want, onRow) {
  const wantPos = [];
  wantPos.length = Math.max(...want, 0) + 1;
  wantPos.fill(-1);
  want.forEach((c, i) => { wantPos[c] = i; });
  const stack = [rootPage];
  while (stack.length) {
    const pg = stack.pop();
    const pageStart = (pg - 1) * PAGE_SIZE;
    const base = pageStart + (pg === 1 ? 100 : 0);
    const type = b[base];
    const n = u16(b, base + 3);
    if (type === 0x0d) { // leaf table
      const ptrs = base + 8;
      for (let i = 0; i < n; i++) {
        let cp = pageStart + u16(b, ptrs + i * 2);
        rv(b, cp); const size = _vi; cp = _vp;
        rv(b, cp); cp = _vp; // rowid
        const payload = readPayload(b, cp, size);
        onRow(decodeRecord(payload, want, wantPos));
      }
    } else if (type === 0x05) { // interior table
      const ptrs = base + 12;
      const children = new Array(n + 1);
      for (let i = 0; i < n; i++) {
        const cp = pageStart + u16(b, ptrs + i * 2);
        children[i] = u32(b, cp);
      }
      children[n] = u32(b, base + 8);
      for (let i = n; i >= 0; i--) stack.push(children[i]);
    } else {
      throw new Error('db3: pagina B-tree non supportata (' + type + ') a pagina ' + pg);
    }
  }
}

/** Legge le tabelle elencate in `spec` (nome -> colonne 1-based da tenere). */
export function parseDb3(bytes, spec) {
  if (bytes.length < 100 || DEC.decode(bytes.subarray(0, 15)) !== 'SQLite format 3') throw new Error('db3: intestazione SQLite non valida');
  PAGE_SIZE = u16(bytes, 16); if (PAGE_SIZE === 1) PAGE_SIZE = 65536;
  RESERVED = bytes[20]; USABLE = PAGE_SIZE - RESERVED;
  MAX_LOCAL = USABLE - 35;
  MIN_LOCAL = Math.floor(((USABLE - 12) * 32) / 255) - 23;
  if (bytes[56] !== 1 && bytes[56] !== 0) throw new Error('db3: codifica testo non supportata');
  const schema = [];
  walkTable(bytes, 1, [1, 2, 3, 4], r => schema.push(r));
  const roots = new Map();
  for (const r of schema) if (r[0] === 'table' && r[1]) roots.set(r[1], r[3]);
  const out = {};
  for (const name of Object.keys(spec)) {
    const root = roots.get(name);
    const rows = [];
    if (root) walkTable(bytes, root, spec[name], r => rows.push(r));
    out[name] = rows;
  }
  return out;
}

export async function gunzip(u8) {
  if (typeof DecompressionStream === 'undefined') throw new Error('db3: DecompressionStream non supportato dal browser');
  const st = new Blob([u8]).stream().pipeThrough(new DecompressionStream('gzip'));
  return new Uint8Array(await new Response(st).arrayBuffer());
}

async function fetchBytes(url, onProgress) {
  const r = await fetch(url, { cache: 'no-cache' });
  if (!r.ok) throw new Error(url + ' ' + r.status);
  const tot = +r.headers.get('content-length') || 0;
  if (!r.body || !onProgress) return new Uint8Array(await r.arrayBuffer());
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
  return buf;
}

async function readDati(t) {
  const meta = {};
  for (const [k, v] of t.meta) meta[k] = v;
  const sezioni = {};
  let posBytes = null;
  for (const [nome, comp, dati] of t.dati) {
    const raw = comp === 'gzip' ? await gunzip(dati) : dati;
    if (nome === 'posizioni') posBytes = raw;
    else sezioni[nome] = JSON.parse(DEC.decode(raw));
  }
  return { meta, sezioni, posBytes };
}

/** Legge index.db3 e restituisce gli stessi oggetti E (entità) e P (posizioni) dei JSON. */
export async function decodeIndexDb3(bytes) {
  const t = parseDb3(bytes, { meta: [1, 2], dati: [1, 2, 3] });
  const { meta, sezioni: s, posBytes } = await readDati(t);
  const E = {
    fonte: meta.fonte || '',
    paesi: s.paesi || [],
    galassie: s.galassie || [],
    singoli: s.singoli || [],
    legami: s.legami || [],
  };
  const n = +meta.n;
  const pos = new Float32Array(n * 3);
  const u8 = new Uint8Array(pos.buffer);
  if (posBytes.length !== u8.length) throw new Error(`db3: posizioni ${posBytes.length} != ${u8.length}`);
  u8.set(posBytes);
  if (!new Uint8Array(new Uint16Array([1]).buffer)[0]) { // big-endian: inverti ogni float
    for (let i = 0; i < u8.length; i += 4) { const a = u8[i]; u8[i] = u8[i + 3]; u8[i + 3] = a; const b = u8[i + 1]; u8[i + 1] = u8[i + 2]; u8[i + 2] = b; }
  }
  const P = {
    Rmax: +meta.Rmax, n, pos,
    confini: s.confini || [],
    paesi: s.paesi_geo || [],
  };
  return { E, P };
}

export async function loadIndexDb3(url, onProgress) {
  return decodeIndexDb3(await fetchBytes(url, onProgress));
}

/** Legge un pezzo p/NNNN.db3 e restituisce { persone: { chiave: righe }, legami }. */
export async function decodeChunkDb3(bytes) {
  const t = parseDb3(bytes, { meta: [1, 2], dati: [1, 2, 3] });
  const { sezioni } = await readDati(t);
  const c = sezioni.contenuto || {};
  return { persone: c.persone || {}, legami: c.legami || [] };
}

export async function loadChunkDb3(url, onProgress) {
  return decodeChunkDb3(await fetchBytes(url, onProgress));
}
