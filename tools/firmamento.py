"""Converte i dati scaricati nel formato del firmamento (data/<nome>.json).
Il sito lo apre con  http://localhost:5317/?dati=<nome>

  py tools/firmamento.py wikidata  [--max 3000] [--nome wikidata]
  py tools/firmamento.py pantheon  [--paese Italy] [--dal 1800] [--max 3000] [--nome pantheon-italia]
  py tools/firmamento.py crossver  [--paese Italy] ...

Il sito fa una galassia per cognome (le famiglie di Wikidata, con i loro legami, ci finiscono intere)
e dentro ogni galassia un settore per provenienza (luogo di nascita, o il paese se manca).
Per scegliere chi tenere quando sono troppi si alterna fra decenni di morte, così ci sono tutte le epoche.
"""
import argparse
import csv
import glob
import json
import os
import random
import re
import unicodedata
from collections import defaultdict

from common import DATA, RAW, write_json

csv.field_size_limit(1 << 30)


def year_of(s):
    m = re.match(r'^(\d{3,4})', s or '')
    return int(m.group(1)) if m else None


def norm_date(s):
    """'1950-03-04' resta; '1950-01-01' (precisione d'anno su Wikidata) e '1950' diventano '1950'."""
    s = (s or '').strip()
    if re.match(r'^\d{4}-\d{2}-\d{2}$', s):
        return s[:4] if s.endswith('-01-01') else s
    if re.match(r'^\d{3,4}$', s):
        return s.zfill(4)
    return ''


PAESI = {'Italy': 'Italia', 'France': 'Francia', 'Germany': 'Germania', 'Spain': 'Spagna',
         'United Kingdom': 'Regno Unito', 'United States': 'Stati Uniti', 'Switzerland': 'Svizzera'}


def cluster_name(paese, death):
    y = year_of(death) or 0
    where = PAESI.get(paese, paese) or 'Senza paese'
    if y >= 1900:
        return f"{where} · anni '{(y // 10 * 10) % 100:02d}" if y < 2000 else f'{where} · anni {y // 10 * 10}'
    roman = ['', 'I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X', 'XI', 'XII', 'XIII', 'XIV',
             'XV', 'XVI', 'XVII', 'XVIII', 'XIX', 'XX']
    c = y // 100 + 1
    return f'{where} · {roman[c] if c < len(roman) else c} secolo'


def person(pid, name, birth, death, bio, origin=''):
    # campi vuoti omessi: il sito mette i valori di default (file più leggero con 100.000 stelle)
    p = {'id': pid, 'name': name, 'death': death}
    if birth: p['birth'] = birth
    if bio: p['bio'] = bio
    if origin: p['origin'] = origin
    return p


def cap_clusters(people, max_n, per_cluster):
    """Tiene al massimo per_cluster persone per decennio di morte e max_n in tutto, alternando i decenni."""
    by = defaultdict(list)
    for p in people:
        by[cluster_name('', p['death'])].append(p)
    lists = [v[:per_cluster] for v in by.values()]
    out, i = [], 0
    while len(out) < max_n and any(i < len(l) for l in lists):
        out += [l[i] for l in lists if i < len(l)]
        i += 1
    return out[:max_n]


def from_wikidata(a):
    persons, raw_edges = {}, set()
    files = sorted(glob.glob(os.path.join(RAW, 'wikidata', '*.json')))
    if not files:
        raise SystemExit('Nessun anno scaricato: prima  py tools/wikidata.py 1990 1995')
    for f in files:
        with open(f, encoding='utf-8') as fh:
            d = json.load(fh)
        for p in d['persons']:
            if p['nome'] and p['morte']:
                persons[p['id']] = p
        raw_edges.update(tuple(e) for e in d['edges'])

    edges, seen = [], set()
    for x, rel, y in raw_edges:
        if x not in persons or y not in persons or x == y:
            continue
        if rel in ('padre', 'madre'):
            e = ('parent', y, x)
        elif rel == 'figlio':
            e = ('parent', x, y)
        elif rel == 'coniuge':
            e = ('spouse',) + tuple(sorted((x, y)))
        else:
            e = ('sibling',) + tuple(sorted((x, y)))
        if e not in seen:
            seen.add(e)
            edges.append(e)

    linked = {q for e in edges for q in e[1:]}
    out = []
    for q, p in persons.items():
        bio = (p['descrizione'][:1].upper() + p['descrizione'][1:] + '. ') if p['descrizione'] else ''
        bio += f'Fonte: Wikidata {q} (CC0).'
        out.append(person('wd-' + q, p['nome'], norm_date(p['nascita']), norm_date(p['morte']), bio,
                          p.get('luogo') or 'Italia'))

    family = [p for p in out if p['id'][3:] in linked]
    alone = cap_clusters([p for p in out if p['id'][3:] not in linked], max(0, a.max - len(family)), a.per_ammasso)
    keep = family[:a.max] + alone
    ids = {p['id'] for p in keep}
    E = [{'type': t, 'a': 'wd-' + x, 'b': 'wd-' + y} for t, x, y in edges if 'wd-' + x in ids and 'wd-' + y in ids]
    return keep, E, f'{len(family)} con parenti, {len(alone)} senza, {len(E)} legami'


PARTICELLE = {'di', 'de', 'del', 'della', 'dello', 'dei', 'degli', 'da', 'dal', 'dalla', 'lo', 'la', 'li',
              'van', 'von', 'der', 'du', 'le', "d'"}


EPITETI = {'younger', 'elder', 'great', 'jüngere', 'ältere', 'große', 'giovane', 'vecchio', 'grande', 'jeune', 'ancien',
           'grand', 'mozo', 'viejo', 'saint', 'pious', 'bald', 'fat', 'good', 'wise', 'bold'}
ARTICOLI = {'the', 'der', 'die', 'il', 'lo', 'le', 'el', 'la'}


def surname_key(name):
    """Stessa regola di js/layout.js: ultima parola, con le particelle, senza numeri d'ordine."""
    w = re.sub(r',.*$', '', re.sub(r'\s*\(.*$', '', name)).split() or ['']
    while True:
        if len(w) > 1 and re.match(r'^([IVXLC]+|jr\.?|sr\.?|junior|senior),?$', w[-1], re.I):
            w.pop(); continue
        if len(w) > 2 and w[-1].lower() in EPITETI and w[-2].lower() in ARTICOLI:
            del w[-2:]; continue
        break
    k = len(w) - 1
    while k > 1 and w[k - 1].lower() in PARTICELLE:
        k -= 1
    s = unicodedata.normalize('NFD', ' '.join(w[k:]))
    s = ''.join(c for c in s if not unicodedata.combining(c)).lower()
    return '~' + name if len(name.split()) == 1 else s   # una parola sola = nome proprio, non cognome


def by_family(people, max_n, cap=300):
    """Campione per famiglie: cognomi interi (fino a cap persone l'uno) in ordine casuale ma fisso,
    prima i cognomi con almeno 2 persone; quelli isolati entrano solo se avanza posto."""
    fam = defaultdict(list)
    for p in people:
        fam[surname_key(p['name'])].append(p)
    keys = sorted(fam)
    random.Random(7).shuffle(keys)
    out = []
    for k in keys:
        if len(fam[k]) >= 2:
            out += fam[k][:cap]
            if len(out) >= max_n:
                return out[:max_n]
    for k in keys:
        if len(fam[k]) == 1:
            out += fam[k]
            if len(out) >= max_n:
                break
    return out[:max_n]


def from_csv(a, fonte, label):
    path = os.path.join(DATA, f'{fonte}_persone.csv')
    if not os.path.exists(path):
        raise SystemExit(f'Manca {path}: prima  py tools/elenchi_aperti.py {fonte}')
    people, per_qid, per_gnd = [], {}, {}
    with open(path, encoding='utf-8') as fh:
        for i, r in enumerate(csv.DictReader(fh)):
            if a.paese and r['paese'] != a.paese:
                continue
            death = norm_date(r['morte'])
            y = year_of(death)
            if not death or y is None or (a.dal and y < a.dal):
                continue
            origin = r.get('luogo') or PAESI.get(r['paese'], r['paese'])
            # Cross-verified scrive Nome_Cognome e a volte aggiunge note: "Mario_Rossi_(politician)"
            nome = re.sub(r'\s*\(.*$', '', r['nome'].replace('_', ' ')).strip()
            if not nome:
                continue
            q, g = r.get('qid', ''), r.get('gnd') or (r.get('id', '') if fonte == 'gnd' else '')
            pid = f'wd-{q}' if q else (f'gnd-{g}' if g else f'{fonte}-{i}')
            if q: per_qid[q] = pid
            if g: per_gnd[g] = pid
            people.append(person(pid, nome, norm_date(r['nascita']), death, '', origin))
    edges = list(dict.fromkeys(legami_gnd(per_gnd) + legami_wikidata(per_qid)))
    linked = {x for e in edges for x in e[1:]}
    fam = [p for p in people if p['id'] in linked][:a.max]
    rest = [p for p in people if p['id'] not in linked]
    n = a.max - len(fam)
    keep = fam + ((by_family(rest, n) if a.famiglie else cap_clusters(rest, n, a.per_ammasso)) if n > 0 else [])
    for p in keep: p.setdefault('bio', f'Fonte: {label}.') if len(keep) <= 20000 else None
    ids = {p['id'] for p in keep}
    E = [{'type': t, 'a': x, 'b': y} for t, x, y in edges if x in ids and y in ids]
    return keep, E, f'{len(keep)} tenute (su {len(people)} che passano il filtro), {len(fam)} con parenti, {len(E)} legami'


REL_GND = {'Vater': 'genitore', 'Mutter': 'genitore', 'Sohn': 'figlio', 'Tochter': 'figlio',
           'Ehefrau': 'spouse', 'Ehemann': 'spouse', 'Ehepartner': 'spouse', 'Partnerin': 'spouse', 'Partner': 'spouse',
           'Bruder': 'sibling', 'Schwester': 'sibling', 'Geschwister': 'sibling'}


def legami_wikidata(per_qid):
    """Legami di famiglia di Wikidata (data/wikidata_legami.csv, da wikidata_legami.py) fra le persone presenti."""
    path = os.path.join(DATA, 'wikidata_legami.csv')
    if not os.path.exists(path):
        return []
    out = []
    with open(path, encoding='utf-8') as fh:
        for r in csv.DictReader(fh):
            x, y = per_qid.get(r['a']), per_qid.get(r['b'])
            if x and y and x != y:
                out.append((r['tipo'], x, y))
    return out


def legami_gnd(per_gnd):
    """Legami di famiglia della GND (data/gnd_legami.csv) fra le persone presenti."""
    path = os.path.join(DATA, 'gnd_legami.csv')
    if not os.path.exists(path):
        return []
    out, seen = [], set()
    with open(path, encoding='utf-8') as fh:
        for r in csv.DictReader(fh):
            x, y = per_gnd.get(r['id']), per_gnd.get(r['id_parente'])
            rel = REL_GND.get(r['relazione'].split(',')[0].strip())
            if not rel or not x or not y or x == y:
                continue
            if rel == 'genitore': e = ('parent', y, x)
            elif rel == 'figlio': e = ('parent', x, y)
            else: e = (rel,) + tuple(sorted((x, y)))
            if e not in seen:
                seen.add(e); out.append(e)
    return out


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('fonte', choices=['wikidata', 'pantheon', 'crossver', 'unite'])
    ap.add_argument('--max', type=int, default=3000, help='stelle in tutto')
    ap.add_argument('--per-ammasso', type=int, default=150, help='stelle per decennio di morte')
    ap.add_argument('--paese', default='', help='solo Pantheon/Cross-verified, es. Italy')
    ap.add_argument('--famiglie', action='store_true', help='campione per cognomi interi (meno galassie da una stella)')
    ap.add_argument('--dal', type=int, default=0, help='anno di morte minimo')
    ap.add_argument('--nome', default='', help='nome del file in data/ (default: la fonte)')
    a = ap.parse_args()

    if a.fonte == 'wikidata':
        persons, edges, info = from_wikidata(a)
    elif a.fonte == 'pantheon':
        persons, edges, info = from_csv(a, 'pantheon', 'Pantheon, MIT Media Lab')
    elif a.fonte == 'unite':
        persons, edges, info = from_csv(a, 'unite', 'Cross-verified database, Pantheon e GND, uniti')
    else:
        persons, edges, info = from_csv(a, 'crossver', 'Cross-verified database of notable people')
    name = re.sub(r'[^\w-]', '', a.nome or a.fonte)
    fonte = {'wikidata': 'Wikidata (CC0)', 'pantheon': 'Pantheon, MIT Media Lab',
             'crossver': 'Cross-verified database of notable people (Laouenan et al. 2022)',
             'unite': 'Cross-verified database (Laouenan et al. 2022) + Pantheon, MIT Media Lab + GND, Deutsche Nationalbibliothek (CC0)'}[a.fonte]
    write_json(os.path.join(DATA, name + '.json'), {'fonte': fonte, 'persons': persons, 'edges': edges})
    print(f'{name}.json: {len(persons)} stelle; {info}. Apri  http://localhost:5317/?dati={name}')


if __name__ == '__main__':
    main()
