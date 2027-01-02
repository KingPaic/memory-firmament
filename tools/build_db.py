"""Costruisce il database SQLite (.db3) con tutti i dati raccolti in scrap/.

Uso:
  py tools/build_db.py [--out data/firmamento.db3]

Tabelle:
  meta        informazioni e contatori
  cimiteri    liste cimiteriali Find a Grave / BillionGraves
  record      tutti i record grezzi dei CSV scrap/*.csv
  persone     persone unificate deduplicate (stesse regole di tools/cosmo.py)
"""
import csv
import glob
import json
import os
import re
import sqlite3
import sys
import unicodedata
from collections import defaultdict
from datetime import date, datetime

from common import DATA, ROOT

csv.field_size_limit(1 << 30)
sys.stdout.reconfigure(encoding='utf-8')

SCRAP = os.path.join(ROOT, 'scrap')

# nome file CSV -> (prefisso fonte usato in cosmo.py, paese ISO, paese leggibile)
FONTI = {
    'memoriesbooks.csv': ('mb', 'IT', 'Italia'),
    'annuncifunebri.csv': ('af', 'IT', 'Italia'),
    'necrologi_italia.csv': ('ni', 'IT', 'Italia'),
    'monrif.csv': ('mo', 'IT', 'Italia'),
    'billiongraves.csv': ('bg', 'IT', 'Italia'),
    'billiongraves_au.csv': ('bg_au', 'AU', 'Australia'),
    'billiongraves_fr.csv': ('bg_fr', 'FR', 'Francia'),
    'billiongraves_de.csv': ('bg_de', 'DE', 'Germania'),
    'billiongraves_es.csv': ('bg_es', 'ES', 'Spagna'),
    'billiongraves_nz.csv': ('bg_nz', 'NZ', 'Nuova Zelanda'),
    'findagrave_it.csv': ('fg_it', 'IT', 'Italia'),
    'findagrave_es.csv': ('fg_es', 'ES', 'Spagna'),
    'findagrave_nz.csv': ('fg_nz', 'NZ', 'Nuova Zelanda'),
    'findagrave_fr.csv': ('fg_fr', 'FR', 'Francia'),
    'findagrave_de.csv': ('fg_de', 'DE', 'Germania'),
}

FILE_PAESE = {
    'italy': ('IT', 'Italia'), 'italia': ('IT', 'Italia'),
    'australia': ('AU', 'Australia'),
    'france': ('FR', 'Francia'), 'francia': ('FR', 'Francia'),
    'germany': ('DE', 'Germania'), 'germania': ('DE', 'Germania'),
    'spain': ('ES', 'Spagna'), 'spagna': ('ES', 'Spagna'),
    'new_zealand': ('NZ', 'Nuova Zelanda'), 'nuova_zelanda': ('NZ', 'Nuova Zelanda'),
}


def chiave(s):
    return re.sub(r'[^a-z]', '', unicodedata.normalize('NFKD', (s or '').lower()))


def iso(d):
    d = (d or '').strip()
    if re.match(r'^\d{2}/\d{2}/\d{4}$', d):
        return '-'.join(reversed(d.split('/')))
    if re.match(r'^\d{4}-\d{2}-\d{2}$', d):
        return d
    return ''


def country_of(filename):
    base = os.path.basename(filename).replace('.json', '')
    for k, (cc, nome) in FILE_PAESE.items():
        if base.lower().endswith(k):
            return cc, nome
    return '', ''


def create_schema(conn):
    conn.executescript('''
        PRAGMA journal_mode=WAL;
        PRAGMA synchronous=NORMAL;
        PRAGMA cache_size=-131072;
        DROP TABLE IF EXISTS meta;
        DROP TABLE IF EXISTS cimiteri;
        DROP TABLE IF EXISTS record;
        DROP TABLE IF EXISTS persone;
        DROP TABLE IF EXISTS firmamento;
        CREATE TABLE meta (
            chiave TEXT PRIMARY KEY,
            valore TEXT
        );
        CREATE TABLE cimiteri (
            id INTEGER PRIMARY KEY,
            fonte TEXT NOT NULL,
            paese TEXT,
            paese_nome TEXT,
            cemetery_id TEXT NOT NULL,
            nome TEXT,
            citta TEXT,
            contea TEXT,
            stato TEXT,
            lat REAL,
            lon REAL,
            num_record INTEGER DEFAULT 0,
            UNIQUE(fonte, cemetery_id)
        );
        CREATE TABLE record (
            id INTEGER PRIMARY KEY,
            fonte TEXT NOT NULL,
            paese TEXT,
            paese_nome TEXT,
            record_id TEXT NOT NULL,
            nome TEXT,
            nome_key TEXT,
            data_nascita TEXT,
            data_morte TEXT,
            anno_morte INTEGER,
            luogo TEXT,
            provincia TEXT,
            cemetery_id TEXT,
            url TEXT,
            coniuge TEXT,
            eta TEXT,
            luogo_nascita TEXT,
            extra TEXT,
            UNIQUE(fonte, record_id)
        );
        CREATE TABLE persone (
            id INTEGER PRIMARY KEY,
            pid TEXT UNIQUE,
            fonte TEXT,
            paese TEXT,
            paese_nome TEXT,
            nome TEXT,
            data_nascita TEXT,
            data_morte TEXT,
            luogo TEXT
        );
        CREATE TABLE firmamento (
            id INTEGER PRIMARY KEY,
            pid TEXT UNIQUE,
            fonte TEXT,
            paese TEXT,
            nome TEXT,
            data_nascita TEXT,
            data_morte TEXT,
            luogo TEXT
        );
    ''')


def import_cemeteries(conn):
    n = 0
    paths = []
    for d, fonte in ((os.path.join(SCRAP, 'findagrave'), 'fg'),
                     (os.path.join(SCRAP, 'billiongraves'), 'bg')):
        for p in sorted(glob.glob(os.path.join(d, 'cemeteries_*.json'))):
            paths.append((p, fonte))
    for p, fonte in paths:
        try:
            with open(p, encoding='utf-8') as fh:
                lista = json.load(fh)
        except Exception as e:
            print(f'  salto {p}: {e}')
            continue
        if not isinstance(lista, list) or not lista:
            continue
        cc_file, nome_file = country_of(p)
        rows = []
        for c in lista:
            if not isinstance(c, dict):
                continue
            if 'cemetery_id' in c:  # BillionGraves
                cid = str(c.get('cemetery_id', ''))
                nome = c.get('cemetery_name', '')
                citta = c.get('cemetery_city', '')
                contea = c.get('cemetery_county', '')
                stato = c.get('cemetery_state', '')
                cc = c.get('cemetery_country') or cc_file
                num_rec = int(c.get('numRecords') or 0)
                lat = c.get('lat')
                lon = c.get('lon')
            else:  # Find a Grave
                cid = str(c.get('id', ''))
                names = c.get('names') or [{}]
                nome = (names[0] or {}).get('name', '') if isinstance(names[0], dict) else str(names[0])
                loc = (c.get('locations') or [{}])[0] or {}
                citta = loc.get('city', '')
                contea = loc.get('county', '')
                stato = loc.get('state', '')
                cc = loc.get('country') or cc_file
                num_rec = int(c.get('memorialCount') or 0)
                coords = c.get('coordinates') or {}
                lat = coords.get('latitude') if isinstance(coords, dict) else None
                lon = coords.get('longitude') if isinstance(coords, dict) else None
            if not cid:
                continue
            # normalizza il paese a codice ISO quando possibile
            cc_iso = cc
            if cc and len(str(cc)) > 2:
                key = str(cc).lower()
                cc_iso = {'france': 'FR', 'germany': 'DE', 'spain': 'ES', 'italy': 'IT',
                          'australia': 'AU', 'new zealand': 'NZ'}.get(key, cc_file or '')
            rows.append((fonte + '_' + (cc_file or 'xx').lower(), cc_iso, nome_file or cc,
                         cid, nome, citta, contea, stato, lat, lon, num_rec))
        if rows:
            conn.executemany('''INSERT OR IGNORE INTO cimiteri
                (fonte, paese, paese_nome, cemetery_id, nome, citta, contea, stato, lat, lon, num_record)
                VALUES (?,?,?,?,?,?,?,?,?,?,?)''', rows)
            n += len(rows)
            print(f'  cimiteri {os.path.basename(p)} ({fonte}): {len(rows)}')
    return n


def import_records(conn):
    totale = 0
    conteggi = {}
    for base, (fonte, cc, paese_nome) in FONTI.items():
        f = os.path.join(SCRAP, base)
        if not os.path.exists(f):
            continue
        with open(f, encoding='utf-8', newline='') as fh:
            reader = csv.DictReader(fh)
            cols = reader.fieldnames or []
            extra_cols = [c for c in cols if c not in {
                'id', 'nome', 'coniuge', 'eta', 'luogo_nascita', 'data_nascita',
                'luogo_morte', 'data_morte', 'provincia', 'url', 'cemetery_id'}]
            batch = []
            n_file = 0
            inseriti_prima = conn.total_changes
            for r in reader:
                rid = (r.get('id') or '').strip()
                if not rid:
                    continue
                morte = iso(r.get('data_morte'))
                if not morte and r.get('death_year') and re.match(r'^\d{4}$', r['death_year'].strip()):
                    morte = r['death_year'].strip() + '-01-01'
                morte_iso = ''
                if morte:
                    try:
                        y, m, d = map(int, morte.split('-'))
                        morte_iso = date(y, m, d).isoformat()
                    except Exception:
                        morte_iso = morte
                nascita = iso(r.get('data_nascita'))
                if not nascita and r.get('birth_year') and re.match(r'^\d{4}$', r['birth_year'].strip()):
                    nascita = r['birth_year'].strip() + '-01-01'
                nome = (r.get('nome') or '').strip()
                luogo = (r.get('luogo_morte') or r.get('luogo_nascita') or paese_nome or '').strip()
                extra = {k: r.get(k, '') for k in extra_cols if r.get(k) not in (None, '')}
                anno = int(morte_iso[:4]) if re.match(r'^\d{4}', morte_iso) and not morte_iso.startswith('-') else None
                batch.append((
                    fonte, cc, paese_nome, rid, nome, chiave(nome),
                    nascita, morte_iso, anno, luogo, r.get('provincia', ''),
                    r.get('cemetery_id', ''), r.get('url', ''), r.get('coniuge', ''),
                    r.get('eta', ''), r.get('luogo_nascita', ''),
                    json.dumps(extra, ensure_ascii=False) if extra else ''
                ))
                n_file += 1
                if len(batch) >= 10000:
                    conn.executemany('''INSERT OR IGNORE INTO record
                        (fonte, paese, paese_nome, record_id, nome, nome_key,
                         data_nascita, data_morte, anno_morte, luogo, provincia,
                         cemetery_id, url, coniuge, eta, luogo_nascita, extra)
                        VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)''', batch)
                    batch.clear()
            if batch:
                conn.executemany('''INSERT OR IGNORE INTO record
                    (fonte, paese, paese_nome, record_id, nome, nome_key,
                     data_nascita, data_morte, anno_morte, luogo, provincia,
                     cemetery_id, url, coniuge, eta, luogo_nascita, extra)
                    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)''', batch)
            conn.commit()
            inseriti = conn.total_changes - inseriti_prima
            conteggi[fonte] = conteggi.get(fonte, 0) + inseriti
            totale += inseriti
            print(f'  {base} ({fonte}/{cc}): letti {n_file}, inseriti {inseriti}', flush=True)
    return totale, conteggi


def build_persone(conn):
    """Dedup con le stesse regole di tools/cosmo.py."""
    print('Costruzione tabella persone deduplicate...')
    viste = set()
    per_luogo = defaultdict(list)
    n = 0
    doppi = 0
    # ordine fonti analogo a cosmo.py
    ordine = ['mb', 'af', 'ni', 'mo', 'bg', 'bg_au', 'fg_it', 'fg_es', 'fg_nz',
              'fg_fr', 'fg_de', 'bg_fr', 'bg_de', 'bg_es', 'bg_nz']
    def rank(v):
        try:
            return ordine.index(v)
        except ValueError:
            return 999
    fonti_presenti = [r[0] for r in conn.execute('SELECT DISTINCT fonte FROM record')]
    fonti_presenti.sort(key=rank)
    batch = []
    cur = conn.cursor()
    letti = 0
    for fonte in fonti_presenti:
        cur.execute('''SELECT fonte, paese, paese_nome, record_id, nome, nome_key,
                              data_nascita, data_morte, luogo
                       FROM record WHERE fonte=? AND data_morte <> '' AND nome <> '' ''', (fonte,))
        while True:
            rows = cur.fetchmany(20000)
            if not rows:
                break
            for fnt, cc, pn, rid, nome, nk, nasc, morte, luogo in rows:
                letti += 1
                k = (nk, nasc, morte)
                if k in viste:
                    doppi += 1
                    continue
                kl = (nk, chiave(re.sub(r'\s*\(.*', '', luogo or '')))
                try:
                    dd = date(*map(int, morte.split('-')))
                    if any(abs(dd.toordinal() - x) <= 10 for x in per_luogo[kl]):
                        doppi += 1
                        continue
                    per_luogo[kl].append(dd.toordinal())
                except Exception:
                    pass
                viste.add(k)
                batch.append((f'{fnt}-{rid}', fnt, cc, pn, nome, nasc, morte, luogo))
                n += 1
                if len(batch) >= 10000:
                    conn.executemany('''INSERT OR IGNORE INTO persone
                        (pid, fonte, paese, paese_nome, nome, data_nascita, data_morte, luogo)
                        VALUES (?,?,?,?,?,?,?,?)''', batch)
                    batch.clear()
            if letti % 500000 < 20000:
                print(f'  dedup: letti {letti}, tenuti {n}, doppi {doppi}', flush=True)
        print(f'  dedup dopo {fonte}: letti {letti}, tenuti {n}, doppi {doppi}', flush=True)
    if batch:
        conn.executemany('''INSERT OR IGNORE INTO persone
            (pid, fonte, paese, paese_nome, nome, data_nascita, data_morte, luogo)
            VALUES (?,?,?,?,?,?,?,?)''', batch)
    conn.commit()
    print(f'  persone: {n} (doppioni tolti: {doppi})', flush=True)
    return n, doppi


def import_firmamento(conn):
    """Importa le persone del firmamento finale da data/cosmo/p/*.json e da
    entita.json (singoli, cioe' le persone con cognome unico)."""
    files = sorted(glob.glob(os.path.join(DATA, 'cosmo', 'p', '*.json')))
    if not files:
        print('  firmamento JSON non trovato, tabella firmamento vuota')
        return 0
    print(f'Importazione firmamento da {len(files)} pezzi...')
    n = 0
    n_sing = 0
    batch = []
    def flush():
        nonlocal batch
        if batch:
            conn.executemany('''INSERT OR IGNORE INTO firmamento
                (pid, fonte, paese, nome, data_nascita, data_morte, luogo)
                VALUES (?,?,?,?,?,?,?)''', batch)
            batch = []
    for p in files:
        try:
            with open(p, encoding='utf-8') as fh:
                d = json.load(fh)
        except Exception as e:
            print(f'  salto {p}: {e}')
            continue
        persone = d.get('persone', {})
        for k, plist in persone.items():
            cc = k.split('@')[1] if '@' in k else 'IT'
            for row in plist:
                if not row:
                    continue
                pid = str(row[0])
                fonte = pid.split('-', 1)[0] if '-' in pid else 'unite'
                nome = row[1] if len(row) > 1 else ''
                nasc = row[2] if len(row) > 2 else ''
                morte = row[3] if len(row) > 3 else ''
                luogo = row[4] if len(row) > 4 else ''
                batch.append((pid, fonte, cc, nome, nasc, morte, luogo))
                n += 1
                if len(batch) >= 10000:
                    flush()
        # i singoli stanno in entita.json, non nei pezzi
    entita = os.path.join(DATA, 'cosmo', 'entita.json')
    if os.path.exists(entita):
        try:
            with open(entita, encoding='utf-8') as fh:
                e = json.load(fh)
        except Exception as ex:
            print(f'  salto singoli entita.json: {ex}')
            e = {}
        for row in e.get('singoli', []):
            if not row:
                continue
            pid = str(row[0])
            fonte = pid.split('-', 1)[0] if '-' in pid else 'unite'
            cc = row[5] if len(row) > 5 else 'IT'
            nome = row[1] if len(row) > 1 else ''
            nasc = row[2] if len(row) > 2 else ''
            morte = row[3] if len(row) > 3 else ''
            luogo = row[4] if len(row) > 4 else ''
            batch.append((pid, fonte, cc, nome, nasc, morte, luogo))
            n += 1
            n_sing += 1
            if len(batch) >= 10000:
                flush()
    flush()
    print(f'  firmamento: {n} persone ({n - n_sing} da pezzi + {n_sing} singoli)')
    return n


def main():
    out = os.path.join(DATA, 'firmamento.db3')
    if '--out' in sys.argv:
        out = os.path.abspath(sys.argv[sys.argv.index('--out') + 1])
    if '--solo-firmamento' in sys.argv:
        if not os.path.exists(out):
            print(f'Database non trovato: {out}')
            sys.exit(1)
        print(f'Aggiorno solo la tabella firmamento in {out}...')
        conn = sqlite3.connect(out)
        conn.executescript('''
            PRAGMA journal_mode=WAL;
            PRAGMA synchronous=NORMAL;
            PRAGMA cache_size=-131072;
            DROP TABLE IF EXISTS firmamento;
            CREATE TABLE firmamento (
                id INTEGER PRIMARY KEY,
                pid TEXT UNIQUE,
                fonte TEXT,
                paese TEXT,
                nome TEXT,
                data_nascita TEXT,
                data_morte TEXT,
                luogo TEXT
            );
        ''')
        nfirm = import_firmamento(conn)
        conn.executescript('''
            CREATE INDEX IF NOT EXISTS idx_firmamento_morte ON firmamento(data_morte);
            CREATE INDEX IF NOT EXISTS idx_firmamento_nome ON firmamento(nome);
            CREATE INDEX IF NOT EXISTS idx_firmamento_paese ON firmamento(paese);
            CREATE INDEX IF NOT EXISTS idx_firmamento_fonte ON firmamento(fonte);
        ''')
        conn.commit()
        nfirm_eff = conn.execute('SELECT COUNT(*) FROM firmamento').fetchone()[0]
        conn.execute('INSERT OR REPLACE INTO meta (chiave, valore) VALUES (?,?)',
                     ('firmamento_persone', str(nfirm_eff)))
        conn.execute('INSERT OR REPLACE INTO meta (chiave, valore) VALUES (?,?)',
                     ('aggiornato_il', datetime.now().isoformat(timespec='seconds')))
        conn.commit()
        conn.execute('PRAGMA optimize')
        conn.commit()
        conn.close()
        print(f'Fatto: {out} - {nfirm_eff} persone uniche nel firmamento')
        return
    if os.path.exists(out):
        try:
            os.remove(out)
        except PermissionError:
            print(f'Impossibile sovrascrivere {out}: file aperto da altro processo.')
            sys.exit(1)
    for suffix in ('-wal', '-shm'):
        try:
            os.remove(out + suffix)
        except FileNotFoundError:
            pass
    os.makedirs(os.path.dirname(out), exist_ok=True)
    print(f'Creazione database {out}...')
    conn = sqlite3.connect(out)
    create_schema(conn)
    print('Importazione cimiteri...')
    ncim = import_cemeteries(conn)
    print('Importazione record...')
    nrec, conteggi = import_records(conn)
    print('Indici...')
    conn.executescript('''
        CREATE INDEX idx_record_morte ON record(data_morte);
        CREATE INDEX idx_record_anno ON record(anno_morte);
        CREATE INDEX idx_record_nome ON record(nome_key);
        CREATE INDEX idx_record_luogo ON record(luogo);
        CREATE INDEX idx_record_paese ON record(paese);
        CREATE INDEX idx_record_fonte ON record(fonte);
        CREATE INDEX idx_persone_morte ON persone(data_morte);
        CREATE INDEX idx_persone_nome ON persone(nome);
        CREATE INDEX idx_persone_paese ON persone(paese);
        CREATE INDEX idx_cimiteri_paese ON cimiteri(paese);
    ''')
    conn.commit()
    npers, doppi = build_persone(conn)
    conn.commit()
    nfirm = import_firmamento(conn)
    conn.executescript('''
        CREATE INDEX IF NOT EXISTS idx_firmamento_morte ON firmamento(data_morte);
        CREATE INDEX IF NOT EXISTS idx_firmamento_nome ON firmamento(nome);
        CREATE INDEX IF NOT EXISTS idx_firmamento_paese ON firmamento(paese);
        CREATE INDEX IF NOT EXISTS idx_firmamento_fonte ON firmamento(fonte);
    ''')
    conn.commit()
    ncim_eff = conn.execute('SELECT COUNT(*) FROM cimiteri').fetchone()[0]
    nrec_eff = conn.execute('SELECT COUNT(*) FROM record').fetchone()[0]
    npers_eff = conn.execute('SELECT COUNT(*) FROM persone').fetchone()[0]
    nfirm_eff = conn.execute('SELECT COUNT(*) FROM firmamento').fetchone()[0]
    # meta
    meta = {
        'costruito_il': datetime.now().isoformat(timespec='seconds'),
        'schema_version': '1',
        'cimiteri': str(ncim_eff),
        'record_grezzi': str(nrec_eff),
        'persone_dedup': str(npers_eff),
        'firmamento_persone': str(nfirm_eff),
        'doppioni_tolti': str(doppi),
        'fonti': json.dumps(conteggi, ensure_ascii=False),
        'fonte_db': os.path.basename(out),
    }
    conn.executemany('INSERT OR REPLACE INTO meta (chiave, valore) VALUES (?,?)', list(meta.items()))
    conn.commit()
    conn.execute('PRAGMA optimize')
    conn.commit()
    conn.close()
    size_mb = round(os.path.getsize(out) / (1024 * 1024), 2)
    print(f'Fatto: {out} ({size_mb} MB) - {ncim_eff} cimiteri, {nrec_eff} record, {npers_eff} persone deduplicate, {nfirm_eff} persone nel firmamento', flush=True)


if __name__ == '__main__':
    main()
