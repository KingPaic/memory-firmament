"""Tutti i legami di famiglia di Wikidata (licenza CC0) fra persone entrambe morte, in blocco.

Usa l'endpoint QLever (qlever.dev), che restituisce milioni di righe in una volta:
padre (P22), madre (P25), figlio (P40), coniuge (P26), fratello/sorella (P3373).

Uso:  py tools/wikidata_legami.py
Scrive:  data/raw/wikidata/legami_P*.tsv (grezzi, rilanciando non si riscaricano)
         data/wikidata_legami.csv  con colonne tipo,a,b  (parent: a è il genitore di b)
"""
import csv
import os
import time
import urllib.parse
import urllib.request

from common import DATA, RAW, UA, ensure

ENDPOINT = 'https://qlever.dev/api/wikidata'
OUT = ensure(os.path.join(RAW, 'wikidata'))
PROP = {'P22': 'padre', 'P25': 'madre', 'P40': 'figlio', 'P26': 'coniuge', 'P3373': 'fratello'}

Q = '''PREFIX wdt: <http://www.wikidata.org/prop/direct/>
SELECT ?a ?b WHERE {{ ?a wdt:{p} ?b . ?a wdt:P570 ?da . ?b wdt:P570 ?db . }}'''


def scarica(p):
    path = os.path.join(OUT, f'legami_{p}.tsv')
    if os.path.exists(path) and os.path.getsize(path) > 100:
        return path
    url = ENDPOINT + '?' + urllib.parse.urlencode({'query': Q.format(p=p)})
    req = urllib.request.Request(url, headers={'User-Agent': UA, 'Accept': 'text/tab-separated-values'})
    t = time.time()
    with urllib.request.urlopen(req, timeout=900) as r, open(path + '.part', 'wb') as fh:
        while True:
            b = r.read(1 << 20)
            if not b:
                break
            fh.write(b)
    os.replace(path + '.part', path)
    print(f'{p}: {os.path.getsize(path) // 1024} KB in {time.time() - t:.0f} s', flush=True)
    return path


def qid(s):
    # "<http://www.wikidata.org/entity/Q42>" -> "Q42"
    s = s.strip().strip('<>')
    return s.rsplit('/', 1)[-1] if '/entity/Q' in s else ''


def main():
    visti, righe, conti = set(), [], {}
    for p, nome in PROP.items():
        path = scarica(p)
        n = 0
        with open(path, encoding='utf-8') as fh:
            next(fh, None)
            for line in fh:
                parti = line.rstrip('\n').split('\t')
                if len(parti) < 2:
                    continue
                a, b = qid(parti[0]), qid(parti[1])
                if not a or not b or a == b:
                    continue
                if p in ('P22', 'P25'): e = ('parent', b, a)      # b è padre/madre di a
                elif p == 'P40': e = ('parent', a, b)             # b è figlio di a
                elif p == 'P26': e = ('spouse',) + tuple(sorted((a, b)))
                else: e = ('sibling',) + tuple(sorted((a, b)))
                if e not in visti:
                    visti.add(e); righe.append(e); n += 1
        conti[nome] = n
        time.sleep(2)
    out = os.path.join(DATA, 'wikidata_legami.csv')
    with open(out, 'w', encoding='utf-8', newline='') as fh:
        w = csv.writer(fh)
        w.writerow(['tipo', 'a', 'b'])
        w.writerows(righe)
    print('legami unici:', len(righe), conti, '->', out)


if __name__ == '__main__':
    main()
