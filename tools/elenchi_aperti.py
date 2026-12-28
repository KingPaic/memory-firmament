"""Scarica due elenchi aperti di persone note e li riduce a un CSV comune
(nome, nascita, morte, paese, luogo di nascita, fonte). Le date di queste fonti sono spesso solo l'anno.

  pantheon  -> Pantheon (MIT Media Lab), pagina dei dataset di pantheon.world
  crossver  -> "Cross-verified database of notable people" (Laouenan e altri 2022),
               Dataverse di Sciences Po, DOI 10.21410/7E4/RDAG3O

Uso:  py tools/elenchi_aperti.py [pantheon] [crossver]      (senza argomenti: entrambi)
Scrive: data/<fonte>_persone.csv e data/elenchi_log.txt (con la licenza letta dalla fonte).
"""
import bz2
import csv
import gzip
import io
import json
import os
import re
import sys
import zipfile

from common import DATA, RAW, download, ensure, get, log

LOG = os.path.join(DATA, 'elenchi_log.txt')
csv.field_size_limit(1 << 30)

# nomi di colonna possibili, in ordine di preferenza
COLS = {
    'nome': ['name', 'Name', 'full_name', 'name_en', 'label'],
    'nascita': ['birthdate', 'birth', 'birthyear', 'birth_year', 'birth_min'],
    'morte': ['deathdate', 'death', 'deathyear', 'death_year', 'death_min'],
    'paese': ['bplace_country', 'citizenship_1_b', 'citizenship', 'country', 'un_subregion', 'bplace_name'],
    'luogo': ['bplace_name', 'birth_place', 'birthplace', 'place_of_birth'],
    'qid': ['wikidata_code', 'wd_id', 'wikidata_id', 'qid'],
}


def open_text(path):
    if path.endswith('.bz2'):
        return io.TextIOWrapper(bz2.open(path, 'rb'), encoding='utf-8', errors='replace')
    if path.endswith('.gz'):
        return io.TextIOWrapper(gzip.open(path, 'rb'), encoding='utf-8', errors='replace')
    if path.endswith('.zip'):
        z = zipfile.ZipFile(path)
        inner = max((n for n in z.namelist() if n.lower().endswith(('.csv', '.tab', '.tsv'))),
                    key=lambda n: z.getinfo(n).file_size)
        return io.TextIOWrapper(z.open(inner), encoding='utf-8', errors='replace')
    return open(path, encoding='utf-8', errors='replace')


def normalize(path, fonte):
    """Legge il file scaricato e scrive data/<fonte>_persone.csv. Tiene solo chi ha una data di morte."""
    with open_text(path) as fh:
        first = fh.readline()
        delim = '\t' if first.count('\t') > first.count(',') else (';' if first.count(';') > first.count(',') else ',')
        header = next(csv.reader([first], delimiter=delim))
        pick = {k: next((c for c in v if c in header), None) for k, v in COLS.items()}
        log(f'[{fonte}] colonne: {len(header)} -> usate {pick}', LOG)
        if not pick['nome'] or not pick['morte']:
            log(f'[{fonte}] non trovo nome/morte; intestazione: {header[:40]}', LOG)
            return
        idx = {k: header.index(c) if c else None for k, c in pick.items()}
        out_path = os.path.join(DATA, f'{fonte}_persone.csv')
        n = tot = 0
        with open(out_path, 'w', newline='', encoding='utf-8') as out:
            w = csv.writer(out)
            w.writerow(['nome', 'nascita', 'morte', 'paese', 'luogo', 'fonte', 'qid'])
            for row in csv.reader(fh, delimiter=delim):
                tot += 1
                val = lambda k: (row[idx[k]].strip() if idx[k] is not None and idx[k] < len(row) else '')
                morte = clean_date(val('morte'))
                if not val('nome') or not morte:
                    continue
                q = val('qid')
                q = q if q.startswith('Q') else ('Q' + q if q.isdigit() else '')
                w.writerow([val('nome'), clean_date(val('nascita')), morte, val('paese'), val('luogo'), fonte, q])
                n += 1
        log(f'[{fonte}] {n} persone con data di morte su {tot} righe -> {out_path}', LOG)


def clean_date(s):
    s = s.strip().strip('"')
    if not s or s.lower() in ('na', 'nan', 'none', 'null'):
        return ''
    m = re.match(r'^(\d{3,4})(?:\.0)?$', s)  # solo anno, anche "1950.0"
    if m:
        return m.group(1).zfill(4)
    m = re.match(r'^(\d{4}-\d{2}-\d{2})', s)
    return m.group(1) if m else ''


def pantheon():
    page = get('https://pantheon.world/data/datasets').decode('utf-8', 'replace')
    links = set(re.findall(r'https?://[^"\'\s<>]+?\.(?:csv|tsv)(?:\.bz2|\.gz|\.zip)?', page))
    people = sorted((u for u in links if 'person' in u.lower()), key=lambda u: ('2025' not in u, '2020' not in u, u))
    log(f'[pantheon] link trovati: {len(links)}; persone: {people[:5]}', LOG)
    lic = re.search(r'(CC[- ]BY[^<"]{0,20})', page)
    log(f'[pantheon] licenza indicata sulla pagina: {lic.group(1) if lic else "non trovata, controllare a mano"}', LOG)
    if not people:
        log('[pantheon] nessun file "person" sulla pagina: fermo qui.', LOG)
        return
    url = people[0]
    dest = os.path.join(ensure(os.path.join(RAW, 'pantheon')), url.rsplit('/', 1)[-1])
    log(f'[pantheon] scarico {url}', LOG)
    normalize(download(url, dest), 'pantheon')


def crossver():
    base = 'https://data.sciencespo.fr'
    meta = json.loads(get(f'{base}/api/datasets/:persistentId/', {'persistentId': 'doi:10.21410/7E4/RDAG3O'}))
    v = meta['data']['latestVersion']
    lic = v.get('license') or v.get('termsOfUse') or 'non indicata'
    log(f'[crossver] licenza: {json.dumps(lic)[:200]}', LOG)
    files = [f['dataFile'] for f in v.get('files', [])]
    for f in files:
        log(f'[crossver] file: {f.get("filename")} {f.get("filesize", 0) // 1_000_000} MB', LOG)
    tables = [f for f in files if re.search(r'\.(csv|tab|tsv)(\.gz|\.bz2|\.zip)?$|\.zip$', f.get('filename', ''), re.I)]
    if not tables:
        log('[crossver] nessuna tabella trovata: fermo qui.', LOG)
        return
    f = max(tables, key=lambda f: f.get('filesize', 0))
    dest = os.path.join(ensure(os.path.join(RAW, 'crossver')), f['filename'])
    log(f'[crossver] scarico {f["filename"]}', LOG)
    # format=original evita la versione convertita da Dataverse per i file tabellari
    normalize(download(f'{base}/api/access/datafile/{f["id"]}?format=original', dest), 'crossver')


def main():
    which = sys.argv[1:] or ['pantheon', 'crossver']
    for name in which:
        try:
            {'pantheon': pantheon, 'crossver': crossver}[name]()
        except Exception as e:
            log(f'[{name}] errore: {e!r}', LOG)


if __name__ == '__main__':
    main()
