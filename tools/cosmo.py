"""Prepara il cosmo intero (tutte le persone di data/unite_persone.csv) per il sito, a pezzi:

  data/cosmo/entita.json   una riga per galassia di cognome (>= 2 persone) e una per ogni persona
                           con un cognome solo; le galassie oltre le 200 persone hanno i loro
                           pezzi per data di morte (ogni 100 anni o 200 persone) e diventano un cluster
  data/cosmo/p/NNNN.json   le persone delle galassie, per cognome, con i loro legami: il sito
                           scarica il pezzo quando si clicca la galassia o la ricerca la trova

Poi  node tools/cosmo_layout.mjs  calcola le posizioni e scrive data/cosmo/universo.json.

  py tools/cosmo.py
"""
import csv
import glob
import os
import re
import sys
import unicodedata
from collections import Counter, defaultdict

from common import DATA, write_json
from firmamento import norm_date, year_of, PAESI, legami_gnd, legami_wikidata, surname_key, PARTICELLE, EPITETI, ARTICOLI

csv.field_size_limit(1 << 30)
sys.stdout.reconfigure(encoding='utf-8')
OUT = os.path.join(DATA, 'cosmo')
PEZZO = 3000       # persone per file
MAX_GAL = 200      # oltre: cluster
SECOLO = 100       # anni per galassia del cluster


def cognome(name):
    """Il cognome così come è scritto (stessa regola di surname_key, senza normalizzare)."""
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
    return ' '.join(w[k:])


def anno(d):
    y = year_of(d)
    return y if y is not None else 0


def main():
    people, per_qid, per_gnd = [], {}, {}
    with open(os.path.join(DATA, 'unite_persone.csv'), encoding='utf-8') as fh:
        for i, r in enumerate(csv.DictReader(fh)):
            death = norm_date(r['morte'])
            if not death or year_of(death) is None:
                continue
            nome = re.sub(r'\s*\(.*$', '', r['nome'].replace('_', ' ')).strip()
            if not nome:
                continue
            q, g = r.get('qid', ''), r.get('gnd', '')
            pid = f'wd-{q}' if q else (f'gnd-{g}' if g else f'unite-{i}')
            if q: per_qid[q] = pid
            if g: per_gnd[g] = pid
            people.append([pid, nome, norm_date(r['nascita']) or '', death, r.get('luogo') or PAESI.get(r['paese'], r['paese']) or ''])
    edges = list(dict.fromkeys(legami_gnd(per_gnd) + legami_wikidata(per_qid)))
    print(f'{len(people)} persone, {len(edges)} legami', flush=True)

    fam = defaultdict(list)
    for p in people:
        k = surname_key(p[1])
        fam[k].append(p)
    del people
    riga = lambda p: p

    galassie, singoli, dove = [], [], {}   # dove: id persona -> numero del pezzo (-1 = singolo)
    for k in list(fam):
        if len(fam[k]) == 1 or k.startswith('~'):
            for p in fam.pop(k):
                singoli.append(riga(p)); dove[p[0]] = -1
    for f in glob.glob(os.path.join(OUT, 'p', '*.json')):
        os.remove(f)
    os.makedirs(os.path.join(OUT, 'p'), exist_ok=True)
    per_id_legami = defaultdict(list)
    for t, x, y in edges:
        per_id_legami[x].append([t, x, y]); per_id_legami[y].append([t, x, y])

    pezzo, persone_pezzo, n_pezzo = {}, 0, 0

    def chiudi():
        nonlocal pezzo, persone_pezzo, n_pezzo
        if not pezzo:
            return
        ids = {r[0] for l in pezzo.values() for r in l}
        E = list({tuple(e): e for i in ids for e in per_id_legami.get(i, ())}.values())
        write_json(os.path.join(OUT, 'p', f'{n_pezzo:04d}.json'), {'persone': pezzo, 'legami': E})
        pezzo, persone_pezzo, n_pezzo = {}, 0, n_pezzo + 1

    for k in sorted(fam):
        mem = sorted(fam[k], key=lambda p: (anno(p[3]), p[0]))
        if persone_pezzo and persone_pezzo + len(mem) > PEZZO:
            chiudi()
        pezzo[k] = [riga(p) for p in mem]; persone_pezzo += len(mem)
        for p in mem: dove[p[0]] = n_pezzo
        ys = [anno(p[3]) for p in mem]
        nome = Counter(cognome(p[1]) for p in mem).most_common(1)[0][0]
        g = [k, nome, len(mem), ys[0], ys[-1], round(sum(ys) / len(ys), 1), n_pezzo]
        if len(mem) > MAX_GAL:
            sub, a0, c = [], ys[0], 0
            for y in ys:
                if c and (c >= MAX_GAL or y - a0 >= SECOLO):
                    sub.append([a0, prev, c]); a0, c = y, 0
                c += 1; prev = y
            sub.append([a0, prev, c])
            g.append(sub)
        galassie.append(g)
    chiudi()
    # legami fra due persone singole: stanno nel file principale
    E1 = [[t, x, y] for t, x, y in edges if dove.get(x) == -1 and dove.get(y) == -1]
    write_json(os.path.join(OUT, 'entita.json'), {
        'fonte': 'Cross-verified database (Laouenan et al. 2022) + Pantheon, MIT Media Lab + GND, Deutsche Nationalbibliothek (CC0) + Wikidata (CC0)',
        'galassie': galassie, 'singoli': singoli, 'legami': E1})
    nc = sum(1 for g in galassie if len(g) > 7)
    print(f'entita.json: {len(galassie)} galassie ({nc} cluster, {sum(len(g[7]) for g in galassie if len(g) > 7)} galassie nei cluster), '
          f'{len(singoli)} singoli, {len(E1)} legami fra singoli; {n_pezzo} pezzi')


if __name__ == '__main__':
    main()
