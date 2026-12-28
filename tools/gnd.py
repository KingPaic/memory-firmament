"""GND (Gemeinsame Normdatei, Deutsche Nationalbibliothek), licenza CC0.

Scarica il dump EntityFacts (circa 1,4 GB, riprende se interrotto) in data/raw/gnd/ e tiene le persone
con data di morte:
  data/gnd_persone.csv  nome, nascita, morte, paese, luogo, fonte, id
  data/gnd_legami.csv   id, id_parente, relazione   (Vater, Mutter, Sohn, Ehefrau, ...)
Uso:  py tools/gnd.py            (scarica se manca, poi converte)
"""
import csv, gzip, json, os, re, sys, time, urllib.request

URL = 'https://data.dnb.de/opendata/authorities-gnd_entityfacts.ndjson.gz'
DATA = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'data')
RAW = os.path.join(DATA, 'raw', 'gnd')
FILE = os.path.join(RAW, 'entityfacts.ndjson.gz')
UA = {'User-Agent': 'firmamento-memoria/1.0 (open data import)'}

# nomi tedeschi dei paesi più frequenti → come li scrivono le altre fonti
PAESI = {'Deutschland': 'Germany', 'Österreich': 'Austria', 'Schweiz': 'Switzerland', 'Italien': 'Italy',
         'Frankreich': 'France', 'Großbritannien': 'United Kingdom', 'USA': 'United States',
         'Polen': 'Poland', 'Niederlande': 'Netherlands', 'Belgien': 'Belgium', 'Spanien': 'Spain',
         'Tschechische Republik': 'Czech Republic', 'Ungarn': 'Hungary', 'Russland': 'Russia',
         'Dänemark': 'Denmark', 'Schweden': 'Sweden', 'Norwegen': 'Norway'}


def scarica():
    os.makedirs(RAW, exist_ok=True)
    req = urllib.request.Request(URL, method='HEAD', headers=UA)
    tot = int(urllib.request.urlopen(req, timeout=60).headers['Content-Length'])
    have = os.path.getsize(FILE) if os.path.exists(FILE) else 0
    if have >= tot:
        print(f'[gnd] dump già scaricato ({tot >> 20} MB)'); return
    print(f'[gnd] scarico {tot >> 20} MB (già presenti {have >> 20} MB)', flush=True)
    req = urllib.request.Request(URL, headers={**UA, 'Range': f'bytes={have}-'})
    t0, last = time.time(), 0
    with urllib.request.urlopen(req, timeout=120) as r, open(FILE, 'ab') as fh:
        while True:
            b = r.read(1 << 20)
            if not b: break
            fh.write(b); have += len(b)
            if have - last > (100 << 20):
                last = have
                print(f'[gnd] {have >> 20}/{tot >> 20} MB  {have / max(1, time.time() - t0) / 1e6:.1f} MB/s', flush=True)
    print('[gnd] scaricato', flush=True)


def first(v, key='preferredName'):
    if isinstance(v, list): v = v[0] if v else None
    if isinstance(v, dict): v = v.get(key)
    return v or ''


def data_iso(s):
    """'12.03.1850' → '1850-03-12'; '1850' resta '1850'; altro → ''."""
    s = (s or '').strip()
    m = re.match(r'^(\d{1,2})\.(\d{1,2})\.(\d{3,4})$', s)
    if m: return f'{int(m[3]):04d}-{int(m[2]):02d}-{int(m[1]):02d}'
    m = re.match(r'^(\d{3,4})(-\d{2}-\d{2})?$', s)
    if m: return s
    m = re.search(r'(\d{4})', s)
    return m[1] if m else ''


def nome_leggibile(n):
    # la GND scrive "Cognome, Nome": lo giriamo
    n = re.sub(r'\s*\(.*$', '', n).strip()
    if n.count(',') == 1:
        c, p = [x.strip() for x in n.split(',')]
        if c and p: return f'{p} {c}'
    return n


def converti():
    persone = legami = righe = 0
    gid = lambda u: (u or '').rsplit('/', 1)[-1]
    with gzip.open(FILE, 'rt', encoding='utf-8') as fh, \
         open(os.path.join(DATA, 'gnd_persone.csv'), 'w', encoding='utf-8', newline='') as fp, \
         open(os.path.join(DATA, 'gnd_legami.csv'), 'w', encoding='utf-8', newline='') as fl:
        wp = csv.writer(fp); wp.writerow(['nome', 'nascita', 'morte', 'paese', 'luogo', 'fonte', 'id'])
        wl = csv.writer(fl); wl.writerow(['id', 'id_parente', 'relazione'])
        for line in fh:
            righe += 1
            if righe % 2_000_000 == 0:
                print(f'[gnd] {righe:,} righe lette, {persone:,} persone, {legami:,} legami', flush=True)
            if '"dateOfDeath"' not in line: continue
            try: o = json.loads(line)
            except ValueError: continue
            if isinstance(o, list): o = o[0]
            if str(o.get('@type', '')).lower() != 'person': continue
            morte = data_iso(first(o.get('dateOfDeath')))
            if not morte: continue
            me = gid(o.get('@id'))
            paese = first(o.get('associatedCountry'))
            wp.writerow([nome_leggibile(o.get('preferredName', '')), data_iso(first(o.get('dateOfBirth'))), morte,
                         PAESI.get(paese, paese), first(o.get('placeOfBirth')), 'gnd', me])
            persone += 1
            for rel in o.get('familialRelationships') or []:
                other = gid(rel.get('@id'))
                if other:
                    wl.writerow([me, other, rel.get('relationship', '')]); legami += 1
    print(f'[gnd] finito: {righe:,} righe, {persone:,} persone con data di morte, {legami:,} legami di famiglia')


if __name__ == '__main__':
    if '--solo-converti' not in sys.argv: scarica()
    converti()
