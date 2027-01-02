"""Verifica l'integrita' dei database .db3 del firmamento (data/cosmo/db3).

Due modalita' automatiche:
  - se esistono ancora i JSON intermedi (data/cosmo/entita.json e data/cosmo/p/*.json),
    confronta ogni record dei .db3 con quei JSON (e, se presente, con data/firmamento.db3);
  - se i JSON sono stati eliminati, esegue una verifica autonoma dei soli .db3:
    controlla meta', conteggi, presenza di tutte le sezioni, sequenza dei chunk,
    decodifica gzip, campi obbligatori (id, nome, data di morte) e deduplica globale
    (nessuna chiave nome+nascita+morte ripetuta fra singoli e chunk).

  py tools/verifica_db3.py
  py tools/verifica_db3.py --elimina-grande   # elimina data/firmamento.db3 solo se il controllo passa
"""
import argparse
import glob
import gzip
import hashlib
import json
import os
import re
import sqlite3
import sys
import unicodedata
from collections import Counter

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DATA = os.path.join(ROOT, 'data')
COSMO = os.path.join(DATA, 'cosmo')
DB3 = os.path.join(COSMO, 'db3')
BIG = os.path.join(DATA, 'firmamento.db3')
sys.stdout.reconfigure(encoding='utf-8')


def norm_name(s):
    s = unicodedata.normalize('NFKC', s or '')
    return ' '.join(s.casefold().split())


def h_int(s):
    return int.from_bytes(hashlib.blake2b(s.encode('utf-8'), digest_size=12).digest(), 'little')


def dedup_key(nome, nascita, morte):
    return h_int(norm_name(nome) + '\x1f' + (nascita or '') + '\x1f' + (morte or ''))


def row_key(pid, nome, nascita, morte, luogo, paese):
    return h_int('\x1f'.join([pid, nome, nascita or '', morte or '', luogo or '', paese or '']))


def singolo6(p):
    def g(i, default=''):
        return p[i] if len(p) > i and p[i] is not None else default
    return g(0), g(1), g(2), g(3), g(4), g(5, 'XX')


def leggi_index():
    path = os.path.join(DB3, 'index.db3')
    if not os.path.exists(path):
        raise SystemExit(f'indice mancante: {path}')
    con = sqlite3.connect(f'file:{path}?mode=ro', uri=True)
    meta = dict(con.execute('SELECT chiave, valore FROM meta'))
    sezioni = {}
    for nome, comp, blob in con.execute('SELECT nome, compressione, dati FROM dati'):
        if nome == 'posizioni':
            sezioni[nome] = ('raw', len(blob))
        elif nome in ('singoli', 'galassie', 'legami'):
            if comp == 'gzip':
                sezioni[nome] = json.loads(gzip.decompress(blob))
            else:
                sezioni[nome] = json.loads(blob)
        else:
            # paesi, paesi_geo, confini: verificati solo come presenza
            sezioni.setdefault('_presenti', []).append(nome)
    con.close()
    return path, meta, sezioni


def carica_atteso_json():
    """Carica tutti i record del firmamento dai JSON (sorgente di firmamento.db3)."""
    entita_path = os.path.join(COSMO, 'entita.json')
    if not os.path.exists(entita_path):
        raise SystemExit(f'JSON mancante: {entita_path}')
    with open(entita_path, encoding='utf-8') as fh:
        E = json.load(fh)
    row_hashes = set()
    dedup_hashes = set()
    totale = 0
    for raw in E.get('singoli', []):
        pid, nome, nascita, morte, luogo, paese = singolo6(raw)
        row_hashes.add(row_key(pid, nome, nascita, morte, luogo, paese))
        dedup_hashes.add(dedup_key(nome, nascita, morte))
        totale += 1
    files = sorted(glob.glob(os.path.join(COSMO, 'p', '*.json')))
    for f in files:
        with open(f, encoding='utf-8') as fh:
            P = json.load(fh)
        for chiave, righe in P.get('persone', {}).items():
            cc = chiave.rsplit('@', 1)[1] if '@' in chiave else 'IT'
            for r in righe:
                pid = r[0] if len(r) > 0 and r[0] is not None else ''
                nome = r[1] if len(r) > 1 and r[1] is not None else ''
                nascita = r[2] if len(r) > 2 and r[2] is not None else ''
                morte = r[3] if len(r) > 3 and r[3] is not None else ''
                luogo = r[4] if len(r) > 4 and r[4] is not None else ''
                row_hashes.add(row_key(pid, nome, nascita, morte, luogo, cc))
                dedup_hashes.add(dedup_key(nome, nascita, morte))
                totale += 1
    return totale, row_hashes, dedup_hashes, len(files)


def verifica_attuale(expected_row_hashes, check_big):
    """Legge index.db3 e tutti i chunk .db3 e confronta con i record attesi."""
    path_idx, meta, sez = leggi_index()
    galassie = sez.get('galassie', [])
    singoli = sez.get('singoli', [])
    errori = []
    problemi = []

    if str(len(singoli)) != str(meta.get('singoli')):
        errori.append(f'index meta singoli={meta.get("singoli")} ma dati={len(singoli)}')
    if str(len(galassie)) != str(meta.get('galassie')):
        errori.append(f'index meta galassie={meta.get("galassie")} ma dati={len(galassie)}')
    if str(len(singoli) + len(galassie)) != str(meta.get('n')):
        errori.append(f'index meta n={meta.get("n")} != {len(singoli) + len(galassie)}')
    n_pos = sez.get('posizioni', ('raw', 0))[1] // 4 // 3
    if n_pos != len(singoli) + len(galassie):
        errori.append(f'posizioni={n_pos} != entita={len(singoli) + len(galassie)}')

    attesi_pezzi = (max((g[6] for g in galassie if len(g) > 6), default=-1) + 1)
    files = sorted(glob.glob(os.path.join(DB3, 'p', '*.db3')))
    nomi = [os.path.basename(f) for f in files]
    nomi_attesi = [f'{n:04d}.db3' for n in range(attesi_pezzi)]
    if nomi != nomi_attesi:
        errori.append(f'chunk: trovati {len(nomi)} file, attesi {attesi_pezzi} (0000..{attesi_pezzi - 1:04d})')

    actual_dedup = set()
    actual_rows = set() if check_big else None
    extra_rows = 0
    duplicati_attuali = 0
    tot_singoli = 0
    tot_chunk = 0
    esempio_extra = []

    def controlla_riga(pid, nome, nascita, morte, luogo, paese, dove):
        nonlocal extra_rows, duplicati_attuali
        rk = row_key(pid, nome, nascita, morte, luogo, paese)
        if rk not in expected_row_hashes:
            extra_rows += 1
            if len(esempio_extra) < 5:
                esempio_extra.append((dove, pid, nome, nascita, morte, luogo, paese))
        if actual_rows is not None:
            actual_rows.add(rk)
        dh = dedup_key(nome, nascita, morte)
        if dh in actual_dedup:
            duplicati_attuali += 1
        else:
            actual_dedup.add(dh)

    # singoli in index.db3
    for raw in singoli:
        pid, nome, nascita, morte, luogo, paese = singolo6(raw)
        controlla_riga(pid, nome, nascita, morte, luogo, paese, 'index/singoli')
        tot_singoli += 1

    # chunk p/NNNN.db3
    for n, f in enumerate(files):
        con = sqlite3.connect(f'file:{f}?mode=ro', uri=True)
        m = dict(con.execute('SELECT chiave, valore FROM meta'))
        row = con.execute("SELECT dati FROM dati WHERE nome='contenuto'").fetchone()
        con.close()
        if not row:
            errori.append(f'chunk {os.path.basename(f)}: manca contenuto')
            continue
        if str(m.get('pezzo')) != str(n):
            errori.append(f'chunk {os.path.basename(f)}: meta pezzo={m.get("pezzo")} != {n}')
        try:
            P = json.loads(gzip.decompress(row[0]))
        except Exception as e:
            errori.append(f'chunk {os.path.basename(f)}: decodifica fallita: {e}')
            continue
        n_righe = 0
        for chiave, righe in P.get('persone', {}).items():
            cc = chiave.rsplit('@', 1)[1] if '@' in chiave else 'IT'
            for r in righe:
                pid = r[0] if len(r) > 0 and r[0] is not None else ''
                nome = r[1] if len(r) > 1 and r[1] is not None else ''
                nascita = r[2] if len(r) > 2 and r[2] is not None else ''
                morte = r[3] if len(r) > 3 and r[3] is not None else ''
                luogo = r[4] if len(r) > 4 and r[4] is not None else ''
                controlla_riga(pid, nome, nascita, morte, luogo, cc, os.path.basename(f))
                n_righe += 1
        if str(m.get('persone')) != str(n_righe):
            errori.append(f'chunk {os.path.basename(f)}: meta persone={m.get("persone")} != righe={n_righe}')
        tot_chunk += n_righe

    if extra_rows:
        errori.append(f'righe nei .db3 non presenti nei JSON/sorgente: {extra_rows}')
    if duplicati_attuali:
        errori.append(f'doppioni residui nei .db3: {duplicati_attuali}')

    return {
        'index_meta': meta,
        'n_singoli': tot_singoli,
        'n_chunk': tot_chunk,
        'n_attuale': tot_singoli + tot_chunk,
        'actual_dedup': actual_dedup,
        'actual_rows': actual_rows,
        'errori': errori,
        'extra_rows': extra_rows,
        'esempio_extra': esempio_extra,
        'n_file_chunk': len(files),
    }


def verifica_grande(actual_rows, actual_dedup):
    """Confronta la tabella firmamento di data/firmamento.db3 con i .db3 piccoli."""
    if not os.path.exists(BIG):
        return None
    con = sqlite3.connect(f'file:{BIG}?mode=ro', uri=True)
    tabelle = {r[0] for r in con.execute("SELECT name FROM sqlite_master WHERE type='table'")}
    if 'firmamento' not in tabelle:
        con.close()
        raise SystemExit(f'{BIG}: tabella firmamento mancante')
    n = 0
    esatti = 0
    per_dedup = 0
    mancanti = 0
    esempi = []
    for pid, paese, nome, nascita, morte, luogo in con.execute(
            'SELECT pid, paese, nome, data_nascita, data_morte, luogo FROM firmamento'):
        n += 1
        pid = pid or ''
        paese = paese or 'XX'
        nome = nome or ''
        nascita = nascita or ''
        morte = morte or ''
        luogo = luogo or ''
        if row_key(pid, nome, nascita, morte, luogo, paese) in actual_rows:
            esatti += 1
        elif dedup_key(nome, nascita, morte) in actual_dedup:
            per_dedup += 1
        else:
            mancanti += 1
            if len(esempi) < 5:
                esempi.append((pid, nome, nascita, morte, luogo, paese))
    con.close()
    return {'totale': n, 'esatti': esatti, 'per_dedup': per_dedup,
            'mancanti': mancanti, 'esempi': esempi}


def verifica_autonoma():
    """Verifica i soli .db3, senza JSON di riferimento."""
    path_idx, meta, sez = leggi_index()
    errori = []
    avvisi = []

    if meta.get('formato') != 'db3-cosmo-1':
        errori.append(f'index: formato inatteso {meta.get("formato")!r}')
    if meta.get('tipo') != 'indice':
        errori.append(f'index: tipo inatteso {meta.get("tipo")!r}')
    presenti = set(sez.get('_presenti', [])) | {k for k in ('singoli', 'galassie', 'legami', 'posizioni') if k in sez}
    for req in ('paesi', 'galassie', 'singoli', 'legami', 'paesi_geo', 'confini', 'posizioni'):
        if req not in presenti:
            errori.append(f'index: sezione mancante {req}')

    galassie = sez.get('galassie', [])
    singoli = sez.get('singoli', [])
    if str(len(singoli)) != str(meta.get('singoli')):
        errori.append(f'index meta singoli={meta.get("singoli")} ma dati={len(singoli)}')
    if str(len(galassie)) != str(meta.get('galassie')):
        errori.append(f'index meta galassie={meta.get("galassie")} ma dati={len(galassie)}')
    if str(len(singoli) + len(galassie)) != str(meta.get('n')):
        errori.append(f'index meta n={meta.get("n")} != {len(singoli) + len(galassie)}')
    n_pos = sez.get('posizioni', ('raw', 0))[1] // 4 // 3
    if n_pos != len(singoli) + len(galassie):
        errori.append(f'posizioni={n_pos} != entita={len(singoli) + len(galassie)}')

    for i, g in enumerate(galassie):
        if not isinstance(g, list) or len(g) < 7:
            errori.append(f'galassia #{i} malformata')
            break
        if not isinstance(g[6], int) or g[6] < 0:
            errori.append(f'galassia #{i} pezzo non valido: {g[6]!r}')
            break

    attesi_pezzi = (max((g[6] for g in galassie if isinstance(g, list) and len(g) > 6), default=-1) + 1)
    files = sorted(glob.glob(os.path.join(DB3, 'p', '*.db3')))
    nomi = [os.path.basename(f) for f in files]
    nomi_attesi = [f'{n:04d}.db3' for n in range(attesi_pezzi)]
    if nomi != nomi_attesi:
        errori.append(f'chunk: trovati {len(nomi)} file, attesi {attesi_pezzi} (0000..{attesi_pezzi - 1:04d})')

    dedup_visti = set()
    tot_singoli = 0
    tot_chunk = 0
    doppioni = 0
    campi_mancanti = Counter()
    esempi_mancanti = []
    date_sospette = 0
    esempi_date = []
    legami_non_validi = 0
    pezzi_meta_errati = 0

    re_data = re.compile(r'^\d{4}(-\d{2}-\d{2})?$')

    def controlla(pid, nome, nascita, morte, luogo, dove):
        nonlocal doppioni, date_sospette
        for etichetta, val in (('id', pid), ('nome', nome), ('morte', morte), ('luogo', luogo)):
            if not str(val or '').strip():
                campi_mancanti[etichetta] += 1
                if len(esempi_mancanti) < 5:
                    esempi_mancanti.append((dove, etichetta, pid, nome, nascita, morte, luogo))
        if morte and not re_data.match(str(morte)):
            date_sospette += 1
            if len(esempi_date) < 5:
                esempi_date.append((dove, pid, morte))
        dh = dedup_key(nome, nascita, morte)
        if dh in dedup_visti:
            doppioni += 1
        else:
            dedup_visti.add(dh)

    for raw in singoli:
        pid, nome, nascita, morte, luogo, paese = singolo6(raw)
        controlla(pid, nome, nascita, morte, luogo, 'index/singoli')
        tot_singoli += 1

    for n, f in enumerate(files):
        con = sqlite3.connect(f'file:{f}?mode=ro', uri=True)
        try:
            m = dict(con.execute('SELECT chiave, valore FROM meta'))
            row = con.execute("SELECT dati FROM dati WHERE nome='contenuto'").fetchone()
        finally:
            con.close()
        b = os.path.basename(f)
        if not row:
            errori.append(f'chunk {b}: manca contenuto')
            continue
        if str(m.get('pezzo')) != str(n):
            errori.append(f'chunk {b}: meta pezzo={m.get("pezzo")} != {n}')
        if m.get('formato') != 'db3-cosmo-1' or m.get('tipo') != 'pezzo':
            errori.append(f'chunk {b}: meta formato/tipo inattesi ({m.get("formato")!r}, {m.get("tipo")!r})')
        try:
            P = json.loads(gzip.decompress(row[0]))
        except Exception as e:
            errori.append(f'chunk {b}: decodifica fallita: {e}')
            continue
        n_righe = 0
        for chiave, righe in P.get('persone', {}).items():
            if '@' not in chiave:
                errori.append(f'chunk {b}: chiave senza paese: {chiave!r}')
                continue
            cc = chiave.rsplit('@', 1)[1]
            for r in righe:
                pid = r[0] if len(r) > 0 and r[0] is not None else ''
                nome = r[1] if len(r) > 1 and r[1] is not None else ''
                nascita = r[2] if len(r) > 2 and r[2] is not None else ''
                morte = r[3] if len(r) > 3 and r[3] is not None else ''
                luogo = r[4] if len(r) > 4 and r[4] is not None else ''
                controlla(pid, nome, nascita, morte, luogo, b)
                n_righe += 1
        legami = P.get('legami', [])
        for e in legami:
            if not isinstance(e, (list, tuple)) or len(e) < 3 or not all(isinstance(x, str) and x for x in e[:3]):
                legami_non_validi += 1
        if str(m.get('persone')) != str(n_righe):
            pezzi_meta_errati += 1
            errori.append(f'chunk {b}: meta persone={m.get("persone")} != righe={n_righe}')
        tot_chunk += n_righe
        if (n + 1) % 200 == 0:
            print(f'  letti {n + 1}/{len(files)} chunk...', flush=True)

    # confronti globali
    sum_gal = 0
    for g in galassie:
        if isinstance(g, list) and len(g) > 6:
            try:
                sum_gal += int(g[2])
            except Exception:
                errori.append('galassia con n non numerico')
                break
    if sum_gal != tot_chunk:
        errori.append(f'somma persone delle galassie={sum_gal} != righe nei chunk={tot_chunk}')
    if doppioni:
        errori.append(f'doppioni residui (stessa chiave nome+nascita+morte): {doppioni}')
    if legami_non_validi:
        errori.append(f'legami malformati nei chunk: {legami_non_validi}')
    for etichetta, n in campi_mancanti.items():
        if n:
            errori.append(f'righe senza campo obbligatorio {etichetta}: {n}')
            for e in esempi_mancanti:
                if e[1] == etichetta:
                    print(f'  esempio senza {etichetta}: {e}', flush=True)
                    break
    if date_sospette:
        avvisi.append(f'date di morte in formato inatteso: {date_sospette} (es. {esempi_date[:2]})')
    if pezzi_meta_errati:
        pass  # gia' segnalati sopra

    totale = tot_singoli + tot_chunk
    if totale != len(dedup_visti):
        errori.append(f'totale righe={totale} != chiavi di dedup uniche={len(dedup_visti)}')

    return {
        'index_meta': meta,
        'n_singoli': tot_singoli,
        'n_chunk': tot_chunk,
        'n_attuale': totale,
        'n_file_chunk': len(files),
        'chiavi_uniche': len(dedup_visti),
        'errori': errori,
        'avvisi': avvisi,
    }


def main():
    ap = argparse.ArgumentParser(description='Verifica i .db3 piccoli contro il firmamento.')
    ap.add_argument('--elimina-grande', action='store_true',
                    help='elimina data/firmamento.db3 solo se tutti i controlli passano')
    args = ap.parse_args()

    entita = os.path.join(COSMO, 'entita.json')
    json_presenti = os.path.exists(entita) and bool(glob.glob(os.path.join(COSMO, 'p', '*.json')))
    if not json_presenti:
        print('JSON intermedi assenti: verifica autonoma dei soli .db3...', flush=True)
        R = verifica_autonoma()
        print(f'  index.db3: {R["index_meta"].get("n")} entita '
              f'({R["index_meta"].get("galassie")} galassie + {R["index_meta"].get("singoli")} singoli); '
              f'chunk: {R["n_file_chunk"]} file', flush=True)
        print(f'  record nei .db3: {R["n_attuale"]} '
              f'({R["n_chunk"]} nei chunk + {R["n_singoli"]} singoli); '
              f'chiavi di dedup uniche: {R["chiavi_uniche"]}', flush=True)
        for w in R['avvisi']:
            print('  avviso:', w, flush=True)
        if R['errori']:
            print('VERIFICA FALLITA:', flush=True)
            for e in R['errori']:
                print('  -', e, flush=True)
            sys.exit(1)
        print(f'VERIFICA OK: {R["n_attuale"]} record unici nei .db3, nessun doppione, '
              f'{R["n_file_chunk"]} chunk coerenti con index.db3.', flush=True)
        if args.elimina_grande and os.path.exists(BIG):
            print(f'Nota: {BIG} non e\' stato toccato in modalita\' autonoma.', flush=True)
        return

    print('Carico riferimenti JSON del firmamento...', flush=True)
    tot_atteso, expected_rows, expected_dedup, n_json = carica_atteso_json()
    print(f'  JSON: {tot_atteso} record in {n_json} pezzi + singoli; '
          f'{len(expected_dedup)} chiavi uniche (dedup), '
          f'{tot_atteso - len(expected_dedup)} doppioni attesi', flush=True)

    check_big = os.path.exists(BIG)
    print('Leggo index.db3 e i chunk .db3...', flush=True)
    R = verifica_attuale(expected_rows, check_big)
    print(f'  index.db3: {R["index_meta"].get("n")} entita '
          f'({R["index_meta"].get("galassie")} galassie + {R["index_meta"].get("singoli")} singoli); '
          f'chunk: {R["n_file_chunk"]} file', flush=True)
    print(f'  record nei piccoli .db3: {R["n_attuale"]} '
          f'({R["n_chunk"]} nei chunk + {R["n_singoli"]} singoli)', flush=True)

    errori = list(R['errori'])
    mancanti = expected_dedup - R['actual_dedup']
    extra_dedup = R['actual_dedup'] - expected_dedup
    if mancanti:
        errori.append(f'chiavi di dedup attese ma assenti nei .db3: {len(mancanti)}')
    if extra_dedup:
        errori.append(f'chiavi di dedup nei .db3 non presenti nei JSON: {len(extra_dedup)}')
    if R['n_attuale'] != len(expected_dedup):
        errori.append(f'totale .db3={R["n_attuale"]} != chiavi uniche attese={len(expected_dedup)}')
    if R['extra_rows']:
        for e in R['esempio_extra']:
            print(f'  esempio riga non attesa: {e}', flush=True)

    print(f'Copertura: {R["n_attuale"]}/{len(expected_dedup)} chiavi uniche; '
          f'doppioni scartati attesi={tot_atteso - len(expected_dedup)}', flush=True)

    big_res = None
    if check_big:
        print(f'Confronto con {BIG}...', flush=True)
        big_res = verifica_grande(R['actual_rows'], R['actual_dedup'])
        print(f'  firmamento: {big_res["totale"]} record -> '
              f'{big_res["esatti"]} esatti, {big_res["per_dedup"]} coperti via dedup, '
              f'{big_res["mancanti"]} mancanti', flush=True)
        if big_res['mancanti']:
            errori.append(f'record di data/firmamento.db3 non trovati nei .db3 piccoli: {big_res["mancanti"]}')
            for e in big_res['esempi']:
                print(f'  esempio mancante: {e}', flush=True)
    else:
        print(f'{BIG} non presente: uso i JSON come sorgente equivalente (gia\' verificato).', flush=True)

    if errori:
        print('VERIFICA FALLITA:', flush=True)
        for e in errori:
            print('  -', e, flush=True)
        sys.exit(1)
    print('VERIFICA OK: tutti i record del firmamento sono coperti dai piccoli .db3.', flush=True)

    if args.elimina_grande:
        if os.path.exists(BIG):
            size_mb = os.path.getsize(BIG) / (1024 * 1024)
            os.remove(BIG)
            for suf in ('-wal', '-shm'):
                try:
                    os.remove(BIG + suf)
                except FileNotFoundError:
                    pass
            print(f'Eliminato {BIG} ({size_mb:.1f} MB).', flush=True)
        else:
            print(f'{BIG} gia\' assente: niente da eliminare.', flush=True)


if __name__ == '__main__':
    main()
