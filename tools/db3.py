"""Costruisce i database SQLite (.db3) del cosmo, a chunk, leggeri e veloci da leggere in JS.

  data/cosmo/db3/index.db3       indice: paesi, galassie, singoli, legami, posizioni, confini
  data/cosmo/db3/p/NNNN.db3      un pezzo per ogni gruppo di cognomi (come p/NNNN.json)

I file sono veri database SQLite 3. Il contenuto pesante (JSON compatto) è compresso in gzip
dentro una colonna BLOB, così il file resta apribile con sqlite3 ma occupa molto meno.

Regola di deduplica, imposta in fase di inserimento:
  stesso nome e cognome (case-insensitive) con stessa data di nascita e di morte;
  se manca la data di nascita, stesso nome/cognome e stessa data di morte.
  Il vincolo SQLite UNIQUE(nome_norm, nascita, morte) + INSERT OR IGNORE è attivo nelle
  tabelle di appoggio usate per l'inserimento; a livello globale i chunk si passano l'insieme
  dei nomi già visti (hash blake2b) così un doppione non entra in nessun .db3.

  py tools/db3.py
"""
import array
import gzip
import hashlib
import json
import os
import re
import shutil
import sqlite3
import sys
import time
import unicodedata
from collections import Counter

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DATA = os.path.join(ROOT, 'data')
JSON_DIR = os.path.join(DATA, 'cosmo')
OUT = os.path.join(JSON_DIR, 'db3')
PEZZI = os.path.join(OUT, 'p')
sys.stdout.reconfigure(encoding='utf-8')

MAX_GAL = 200
SECOLO = 100


def norm_name(s):
    s = unicodedata.normalize('NFKC', s or '')
    return ' '.join(s.casefold().split())


def dedup_hash(name, birth, death):
    k = norm_name(name) + '\x1f' + (birth or '') + '\x1f' + (death or '')
    return hashlib.blake2b(k.encode('utf-8'), digest_size=16).digest()


def anno(d):
    m = re.match(r'^-?\d+', d or '')
    return int(m.group(0)) if m else 0


def gz(obj):
    raw = json.dumps(obj, ensure_ascii=False, separators=(',', ':')).encode('utf-8')
    return gzip.compress(raw, compresslevel=9, mtime=0)


def nuovo_db(path):
    if os.path.exists(path):
        os.remove(path)
    con = sqlite3.connect(path)
    con.execute('PRAGMA page_size=4096')
    con.execute('PRAGMA journal_mode=OFF')
    con.execute('PRAGMA synchronous=OFF')
    con.execute('PRAGMA locking_mode=EXCLUSIVE')
    return con


def singolo6(p):
    return [
        p[0] if len(p) > 0 and p[0] is not None else '',
        p[1] if len(p) > 1 and p[1] is not None else '',
        p[2] if len(p) > 2 and p[2] is not None else '',
        p[3] if len(p) > 3 and p[3] is not None else '',
        p[4] if len(p) > 4 and p[4] is not None else '',
        p[5] if len(p) > 5 and p[5] is not None else 'XX',
    ]


def schema_pezzo(con):
    con.execute('CREATE TABLE meta(chiave TEXT NOT NULL, valore TEXT NOT NULL)')
    con.execute('CREATE TABLE dati(nome TEXT NOT NULL, compressione TEXT NOT NULL, dati BLOB NOT NULL)')
    # tabelle di appoggio: il vincolo UNIQUE è quello che scarta i doppioni all'inserimento
    con.execute('''CREATE TABLE persone(
        id TEXT NOT NULL, nome TEXT NOT NULL, nome_norm TEXT NOT NULL,
        nascita TEXT NOT NULL, morte TEXT NOT NULL, luogo TEXT NOT NULL,
        chiave TEXT NOT NULL, ord INTEGER NOT NULL,
        UNIQUE(nome_norm, nascita, morte)
    )''')
    con.execute('''CREATE TABLE legami(
        tipo TEXT NOT NULL, a TEXT NOT NULL, b TEXT NOT NULL,
        UNIQUE(tipo, a, b)
    )''')


def chiudi_pezzo(con, path, n, persone_out, legami_out, eliminati, totale):
    con.execute('INSERT INTO dati(nome,compressione,dati) VALUES (?,?,?)', ('contenuto', 'gzip', gz({'persone': persone_out, 'legami': legami_out})))
    con.executemany('INSERT INTO meta(chiave,valore) VALUES (?,?)', [
        ('formato', 'db3-cosmo-1'),
        ('tipo', 'pezzo'),
        ('pezzo', str(n)),
        ('compressione', 'gzip'),
        ('persone', str(totale)),
        ('eliminati', str(eliminati)),
        ('regola_dedup', 'nome case-insensitive + nascita + morte; senza nascita solo morte'),
    ])
    con.commit()
    # togliamo le tabelle di appoggio: nel file finale resta solo il contenuto compresso
    con.execute('DROP TABLE persone')
    con.execute('DROP TABLE legami')
    con.commit()
    con.execute('VACUUM')
    con.close()


def build_pezzo(n, P, seen, dirty_years):
    path = os.path.join(PEZZI, f'{n:04d}.db3')
    con = nuovo_db(path)
    schema_pezzo(con)
    persone_out = {}
    eliminati = 0
    totale = 0
    for chiave, rows in P.get('persone', {}).items():
        batch = []
        kept = []
        anni = []
        scartato = False
        for r in rows:
            id_, nome = r[0], r[1]
            nascita = r[2] or '' if len(r) > 2 else ''
            morte = r[3] or '' if len(r) > 3 else ''
            luogo = r[4] or '' if len(r) > 4 else ''
            h = dedup_hash(nome, nascita, morte)
            if h in seen:
                eliminati += 1
                scartato = True
                continue
            seen.add(h)
            batch.append((id_, nome, norm_name(nome), nascita, morte, luogo, chiave, len(kept)))
            kept.append([id_, nome, nascita, morte, luogo])
            anni.append(anno(morte))
            totale += 1
        if batch:
            con.executemany(
                'INSERT OR IGNORE INTO persone(id,nome,nome_norm,nascita,morte,luogo,chiave,ord) VALUES (?,?,?,?,?,?,?,?)',
                batch,
            )
        persone_out[chiave] = kept
        if scartato:
            dirty_years[chiave] = anni
    legami_batch = [tuple(e[:3]) for e in P.get('legami', []) if len(e) >= 3]
    if legami_batch:
        con.executemany('INSERT OR IGNORE INTO legami(tipo,a,b) VALUES (?,?,?)', legami_batch)
    # se SQLite ha scartato qualcosa in più del previsto, rileggiamo le righe accettate
    n_db = con.execute('SELECT COUNT(*) FROM persone').fetchone()[0]
    if n_db != totale:
        persone_out = {}
        for chiave, id_, nome, nascita, morte, luogo in con.execute(
                'SELECT chiave,id,nome,nascita,morte,luogo FROM persone ORDER BY rowid'):
            persone_out.setdefault(chiave, []).append([id_, nome, nascita, morte, luogo])
        totale = n_db
    legami_out = [list(r) for r in con.execute('SELECT tipo,a,b FROM legami ORDER BY rowid')]
    chiudi_pezzo(con, path, n, persone_out, legami_out, eliminati, totale)
    return eliminati


def build_index(E, kept_singoli, removed_by_cc, galassie_out, pos_f):
    path = os.path.join(OUT, 'index.db3')
    txt = path + '.tmp'
    if os.path.exists(txt):
        os.remove(txt)
    con = nuovo_db(txt)
    con.execute('CREATE TABLE meta(chiave TEXT NOT NULL, valore TEXT NOT NULL)')
    con.execute('CREATE TABLE dati(nome TEXT NOT NULL, compressione TEXT NOT NULL, dati BLOB NOT NULL)')
    con.execute('''CREATE TABLE singoli(
        id TEXT NOT NULL, nome TEXT NOT NULL, nome_norm TEXT NOT NULL,
        nascita TEXT NOT NULL, morte TEXT NOT NULL, luogo TEXT NOT NULL, paese TEXT NOT NULL,
        orig INTEGER NOT NULL,
        UNIQUE(nome_norm, nascita, morte)
    )''')
    con.execute('''CREATE TABLE legami_singoli(
        tipo TEXT NOT NULL, a TEXT NOT NULL, b TEXT NOT NULL,
        UNIQUE(tipo, a, b)
    )''')
    rows = []
    for orig, p in kept_singoli:
        id_, nome, nascita, morte, luogo, paese = p
        rows.append((id_, nome, norm_name(nome), nascita, morte, luogo, paese, orig))
    con.executemany(
        'INSERT OR IGNORE INTO singoli(id,nome,nome_norm,nascita,morte,luogo,paese,orig) VALUES (?,?,?,?,?,?,?,?)',
        rows,
    )
    n_db = con.execute('SELECT COUNT(*) FROM singoli').fetchone()[0]
    if n_db != len(kept_singoli):
        acc = {r[0] for r in con.execute('SELECT orig FROM singoli')}
        kept_singoli = [x for x in kept_singoli if x[0] in acc]
    legami = [tuple(e[:3]) for e in E.get('legami', []) if len(e) >= 3]
    if legami:
        con.executemany('INSERT OR IGNORE INTO legami_singoli(tipo,a,b) VALUES (?,?,?)', legami)
    legami_out = [list(r) for r in con.execute('SELECT tipo,a,b FROM legami_singoli ORDER BY rowid')]

    sezioni = {
        'paesi': E.get('paesi', []),
        'galassie': galassie_out,
        'singoli': [p for _, p in kept_singoli],
        'legami': legami_out,
        'paesi_geo': [list(r) for r in E['_paesi_geo']],
        'confini': E['_confini'],
    }
    for nome, obj in sezioni.items():
        con.execute('INSERT INTO dati(nome,compressione,dati) VALUES (?,?,?)', (nome, 'gzip', gz(obj)))
    raw_pos = pos_f.tobytes()
    if sys.byteorder != 'little':
        a = array.array('f'); a.frombytes(raw_pos); a.byteswap(); raw_pos = a.tobytes()
    # le posizioni sono float32: comprimerle fa risparmiare poco e rallenta l'avvio, quindi restano grezze
    con.execute('INSERT INTO dati(nome,compressione,dati) VALUES (?,?,?)', ('posizioni', 'raw', raw_pos))
    con.executemany('INSERT INTO meta(chiave,valore) VALUES (?,?)', [
        ('formato', 'db3-cosmo-1'),
        ('tipo', 'indice'),
        ('fonte', E.get('fonte', '')),
        ('compressione', 'gzip sezioni, raw posizioni'),
        ('Rmax', repr(E['_Rmax'])),
        ('n', str(len(galassie_out) + len(kept_singoli))),
        ('galassie', str(len(galassie_out))),
        ('singoli', str(len(kept_singoli))),
        ('regola_dedup', 'nome case-insensitive + nascita + morte; senza nascita solo morte'),
    ])
    con.commit()
    con.execute('DROP TABLE singoli')
    con.execute('DROP TABLE legami_singoli')
    con.commit()
    con.execute('VACUUM')
    con.close()
    if os.path.exists(path):
        os.remove(path)
    os.replace(txt, path)


def main():
    t0 = time.time()
    os.makedirs(PEZZI, exist_ok=True)
    print('carico entita.json...', flush=True)
    with open(os.path.join(JSON_DIR, 'entita.json'), encoding='utf-8') as f:
        E = json.load(f)

    seen = set()
    kept_singoli = []
    removed_by_cc = Counter()
    eliminati = 0
    for i, raw in enumerate(E.get('singoli', [])):
        p = singolo6(raw)
        h = dedup_hash(p[1], p[2], p[3])
        if h in seen:
            eliminati += 1
            removed_by_cc[p[5]] += 1
            continue
        seen.add(h)
        kept_singoli.append((i, p))
    print(f'singoli: {len(kept_singoli)} tenuti, {eliminati} doppioni scartati', flush=True)

    dirty_years = {}
    files = sorted(f for f in os.listdir(os.path.join(JSON_DIR, 'p')) if f.endswith('.json'))
    totale_persone = 0
    totale_eliminati = 0
    for idx, fname in enumerate(files, 1):
        n = int(fname[:-5])
        with open(os.path.join(JSON_DIR, 'p', fname), encoding='utf-8') as f:
            P = json.load(f)
        elim = build_pezzo(n, P, seen, dirty_years)
        totale_eliminati += elim
        totale_persone += sum(len(v) for v in P.get('persone', {}).values()) - elim
        if idx % 100 == 0 or idx == len(files):
            print(f'pezzi {idx}/{len(files)} · {totale_persone} persone · {totale_eliminati} doppioni · {time.time() - t0:.0f}s', flush=True)

    # galassie: se qualche doppione è stato tolto, ricalcola numero, anni e cluster del cognome
    galassie_out = []
    for g in E.get('galassie', []):
        k = g[0]
        if k in dirty_years:
            ys = sorted(dirty_years[k])
            n = len(ys)
            if n:
                y0, y1 = ys[0], ys[-1]
                media = round(sum(ys) / n, 1)
                sub = None
                if n > MAX_GAL:
                    sub = []
                    a0, c = ys[0], 0
                    prev = a0
                    for y in ys:
                        if c and (c >= MAX_GAL or y - a0 >= SECOLO):
                            sub.append([a0, prev, c])
                            a0, c = y, 0
                        c += 1
                        prev = y
                    sub.append([a0, prev, c])
                g2 = [k, g[1], n, y0, y1, media, g[6]]
                if sub:
                    g2.append(sub)
                galassie_out.append(g2)
            else:
                galassie_out.append([k, g[1], 0, 0, 0, 0, g[6]])
        else:
            galassie_out.append(g)

    print('carico posizioni.json...', flush=True)
    with open(os.path.join(JSON_DIR, 'posizioni.json'), encoding='utf-8') as f:
        P0 = json.load(f)
    G = len(galassie_out)
    old_sing = len(E.get('singoli', []))
    assert len(P0['pos']) >= (G + len(kept_singoli)) * 3, 'posizioni incoerenti'
    pos_f = array.array('f')
    pos_f.frombytes(array.array('f', P0['pos'][:G * 3]).tobytes())
    if len(kept_singoli) == old_sing:
        pos_f.extend(P0['pos'][G * 3:])
    else:
        src = P0['pos']
        for orig, _ in kept_singoli:
            j = (G + orig) * 3
            pos_f.append(src[j]); pos_f.append(src[j + 1]); pos_f.append(src[j + 2])

    E['_paesi_geo'] = [
        [r[0], r[1], r[2], r[3], r[4], r[5] - removed_by_cc.get(r[0], 0)]
        for r in P0.get('paesi', [])
    ]
    E['_confini'] = P0.get('confini', [])
    E['_Rmax'] = P0.get('Rmax', 0)

    print('scrivo index.db3...', flush=True)
    build_index(E, kept_singoli, removed_by_cc, galassie_out, pos_f)

    # riepilogo dimensioni
    def size(p):
        return os.path.getsize(p) if os.path.exists(p) else 0
    idx_sz = size(os.path.join(OUT, 'index.db3'))
    p_sz = sum(size(os.path.join(PEZZI, f)) for f in os.listdir(PEZZI))
    print(f'fatto in {time.time() - t0:.0f}s')
    print(f'index.db3: {idx_sz / 1e6:.1f} MB · p/*.db3: {p_sz / 1e6:.1f} MB ({len(files)} file) · totale {(idx_sz + p_sz) / 1e6:.1f} MB')
    print(f'persone nei pezzi: {totale_persone} · singoli: {len(kept_singoli)} · doppioni scartati: {eliminati + totale_eliminati}')


if __name__ == '__main__':
    main()
