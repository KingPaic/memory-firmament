"""Scarica da Wikidata (licenza CC0) le persone italiane (Repubblica o Regno) morte in un intervallo di anni,
con nascita, morte, descrizione e parentele (padre, madre, coniuge, figli, fratelli).

Uso:  py tools/wikidata.py [anno_da] [anno_a]      (default 1900 2025)
Scrive:  data/wikidata_persone.csv, data/wikidata_legami.csv, data/wikidata_log.txt
Ogni anno scaricato resta in data/raw/wikidata/: se lo rilanci riparte da dove era.
"""
import csv
import json
import os
import sys
import time

from common import DATA, RAW, ensure, get, log

ENDPOINT = 'https://query.wikidata.org/sparql'
OUT = ensure(os.path.join(RAW, 'wikidata'))
LOG = os.path.join(DATA, 'wikidata_log.txt')

# Repubblica (Q38) e Regno d'Italia (Q172579). Niente "P31 umano": rallenta molto la query.
FILTER = '''VALUES ?paese {{ wd:Q38 wd:Q172579 }}
  ?p wdt:P27 ?paese; wdt:P570 ?d.
  FILTER(?d >= "{a}T00:00:00Z"^^xsd:dateTime && ?d < "{b}T00:00:00Z"^^xsd:dateTime)'''

Q_PEOPLE = '''SELECT ?p ?nome ?b ?d ?desc WHERE {{
  hint:Query hint:optimizer "None" .
  {f}
  OPTIONAL {{ ?p wdt:P569 ?b }}
  OPTIONAL {{ ?p rdfs:label ?nome FILTER(lang(?nome) = "it") }}
  OPTIONAL {{ ?p schema:description ?desc FILTER(lang(?desc) = "it") }}
}}'''

Q_RELS = '''SELECT ?p ?rel ?o WHERE {{
  hint:Query hint:optimizer "None" .
  {f}
  VALUES ?rel {{ wdt:P22 wdt:P25 wdt:P26 wdt:P40 wdt:P3373 }}
  ?p ?rel ?o .
}}'''

# luogo di nascita (P19), in una query a parte: così gli anni già scaricati si completano senza rifarli
Q_ORIGIN = '''SELECT ?p ?luogo WHERE {{
  hint:Query hint:optimizer "None" .
  {f}
  ?p wdt:P19 ?l .
  ?l rdfs:label ?luogo FILTER(lang(?luogo) = "it")
}}'''

REL = {'P22': 'padre', 'P25': 'madre', 'P26': 'coniuge', 'P40': 'figlio', 'P3373': 'fratello'}


# optimizer None: Wikidata segue l'ordine scritto (prima paese e data); senza, la query va in timeout.
def sparql(q):
    raw = get(ENDPOINT, {'query': q, 'format': 'json'}, accept='application/sparql-results+json', timeout=70, tries=2)
    return json.loads(raw)['results']['bindings']


def qid(uri):
    return uri.rsplit('/', 1)[-1]


def day(v):
    # "1925-03-04T00:00:00Z" -> "1925-03-04"; scarta date negative o strane
    s = v.get('value', '') if v else ''
    return s[:10] if len(s) >= 10 and s[0].isdigit() else ''


def fetch_range(a, b):
    """Una finestra di date; se Wikidata va in timeout la divide in due."""
    f = FILTER.format(a=a, b=b)
    try:
        people = sparql(Q_PEOPLE.format(f=f))
        time.sleep(1)
        rels = sparql(Q_RELS.format(f=f))
        time.sleep(1)
        return people, rels
    except Exception as e:
        y1, m1 = int(a[:4]), int(a[5:7])
        y2, m2 = int(b[:4]), int(b[5:7])
        months = (y2 - y1) * 12 + (m2 - m1)
        if months <= 1:
            log(f'  saltato {a}..{b}: {e}', LOG)
            return [], []
        half = months // 2
        mm = m1 - 1 + half
        mid = f'{y1 + mm // 12}-{mm % 12 + 1:02d}-01'
        p1, r1 = fetch_range(a, mid)
        p2, r2 = fetch_range(mid, b)
        return p1 + p2, r1 + r2


def add_origins(data, y):
    """Aggiunge 'luogo' (luogo di nascita, in italiano) a ogni persona dell'anno y; '' se manca."""
    f = FILTER.format(a=f'{y}-01-01', b=f'{y + 1}-01-01')
    try:
        rows = sparql(Q_ORIGIN.format(f=f))
    except Exception as e:  # meglio un anno senza luoghi che fermare tutto
        log(f'{y}: luoghi di nascita non scaricati ({e})', LOG)
        rows = []
    luogo = {}
    for r in rows:
        luogo.setdefault(qid(r['p']['value']), r['luogo']['value'])
    for p in data['persons']:
        p['luogo'] = luogo.get(p['id'], '')


def fetch_year(y):
    path = os.path.join(OUT, f'{y}.json')
    if os.path.exists(path):
        with open(path, encoding='utf-8') as fh:
            data = json.load(fh)
        if all('luogo' in p for p in data['persons']):
            return data
        add_origins(data, y)
        with open(path, 'w', encoding='utf-8') as fh:
            json.dump(data, fh, ensure_ascii=False)
        return data
    people, rels = fetch_range(f'{y}-01-01', f'{y + 1}-01-01')
    persons = {}
    for r in people:
        k = qid(r['p']['value'])
        p = persons.setdefault(k, {'id': k, 'nome': '', 'nascita': '', 'morte': '', 'descrizione': ''})
        p['nome'] = p['nome'] or r.get('nome', {}).get('value', '')
        p['nascita'] = p['nascita'] or day(r.get('b'))
        p['morte'] = p['morte'] or day(r.get('d'))
        p['descrizione'] = p['descrizione'] or r.get('desc', {}).get('value', '')
    edges = [(qid(r['p']['value']), REL[qid(r['rel']['value'])], qid(r['o']['value'])) for r in rels]
    data = {'persons': list(persons.values()), 'edges': edges}
    add_origins(data, y)
    with open(path, 'w', encoding='utf-8') as fh:
        json.dump(data, fh, ensure_ascii=False)
    return data


def main():
    y0 = int(sys.argv[1]) if len(sys.argv) > 1 else 1900
    y1 = int(sys.argv[2]) if len(sys.argv) > 2 else 2025
    persons, edges = {}, set()
    for y in range(y0, y1 + 1):
        d = fetch_year(y)
        for p in d['persons']:
            persons[p['id']] = p
        edges.update(tuple(e) for e in d['edges'])
        log(f'{y}: {len(d["persons"])} persone, {len(d["edges"])} legami (totale {len(persons)})', LOG)

    with open(os.path.join(DATA, 'wikidata_persone.csv'), 'w', newline='', encoding='utf-8') as fh:
        w = csv.DictWriter(fh, ['id', 'nome', 'nascita', 'morte', 'luogo', 'descrizione'], extrasaction='ignore')
        w.writeheader()
        w.writerows(sorted(persons.values(), key=lambda p: p['morte']))
    # tengo solo i legami fra persone entrambe nell'elenco
    inside = sorted(e for e in edges if e[0] in persons and e[2] in persons)
    with open(os.path.join(DATA, 'wikidata_legami.csv'), 'w', newline='', encoding='utf-8') as fh:
        w = csv.writer(fh)
        w.writerow(['da', 'legame', 'a'])
        w.writerows(inside)
    log(f'FINE: {len(persons)} persone, {len(inside)} legami interni (su {len(edges)} trovati). '
        'Fonte: Wikidata, CC0.', LOG)


if __name__ == '__main__':
    main()
