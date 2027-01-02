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
from datetime import date

from common import DATA, ROOT, write_json
from paesi import codice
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


def necrologi(people):
    """Necrologi italiani di scrap/*.csv (solo in locale, la cartella scrap non si pubblica).
    Scarta chi non ha data di morte. Doppione = stesso nome e stesse date di nascita e morte,
    oppure stesso nome e stesso comune con data di morte entro 10 giorni."""
    if '--senza-necrologi' in sys.argv:
        return 0
    iso = lambda d: '-'.join(reversed(d.split('/'))) if re.match(r'^\d{2}/\d{2}/\d{4}$', d or '') else ''
    chiave = lambda s: re.sub(r'[^a-z]', '', unicodedata.normalize('NFKD', s.lower()))
    fonti = [('mb', 'memoriesbooks.csv', 'IT', 'Italia'),
             ('af', 'annuncifunebri.csv', 'IT', 'Italia'),
             ('ni', 'necrologi_italia.csv', 'IT', 'Italia'),
             ('mo', 'monrif.csv', 'IT', 'Italia'),
             ('bg', 'billiongraves.csv', 'IT', 'Italia'),
             ('bg_au', 'billiongraves_au.csv', 'AU', 'Australia'),
             ('fg_it', 'findagrave_it.csv', 'IT', 'Italia'),
             ('fg_es', 'findagrave_es.csv', 'ES', 'Spagna'),
             ('fg_nz', 'findagrave_nz.csv', 'NZ', 'Nuova Zelanda'),
             ('fg_fr', 'findagrave_fr.csv', 'FR', 'Francia'),
             ('fg_de', 'findagrave_de.csv', 'DE', 'Germania'),
             ('bg_fr', 'billiongraves_fr.csv', 'FR', 'Francia'),
             ('bg_de', 'billiongraves_de.csv', 'DE', 'Germania'),
             ('bg_es', 'billiongraves_es.csv', 'ES', 'Spagna'),
             ('bg_nz', 'billiongraves_nz.csv', 'NZ', 'Nuova Zelanda')]
    viste, per_luogo, n, doppi = set(), defaultdict(list), 0, 0
    # le persone gia' nel firmamento (Wikidata/GND/Unite) non vanno duplicate:
    # stesso nome e cognome con stesse date di nascita e morte (o stesso luogo entro 10 giorni)
    for p in people:
        nome, birth, death, luogo = p[1], p[2], p[3], p[4]
        nk = chiave(nome)
        viste.add((nk, birth, death))
        kl = (nk, chiave(re.sub(r'\s*\(.*', '', luogo)))
        parti = death.split('-')
        if len(parti) == 3:
            try:
                per_luogo[kl].append(date(*map(int, parti)).toordinal())
            except ValueError:
                pass
    for pre, nomefile, cc, default_luogo in fonti:
        f = os.path.join(ROOT, 'scrap', nomefile)
        if not os.path.exists(f):
            continue
        with open(f, encoding='utf-8') as fh:
            for r in csv.DictReader(fh):
                death = iso(r['data_morte'])
                if not death and r.get('death_year') and re.match(r'^\d{4}$', r['death_year'].strip()):
                    death = f"{r['death_year'].strip()}-01-01"
                nome = r['nome'].strip()
                if not death or not nome:
                    continue
                birth = iso(r['data_nascita'])
                if not birth and r.get('birth_year') and re.match(r'^\d{4}$', r['birth_year'].strip()):
                    birth = f"{r['birth_year'].strip()}-01-01"
                if birth == death:
                    birth = ''
                luogo = r['luogo_morte'] or r['luogo_nascita'] or default_luogo
                nk = chiave(nome)
                k = (nk, birth, death)
                kl = (nk, chiave(re.sub(r'\s*\(.*', '', luogo)))
                if k in viste:
                    doppi += 1
                    continue
                parti = death.split('-')
                if len(parti) == 3:
                    try:
                        dd = date(*map(int, parti)).toordinal()
                        if any(abs(dd - x) <= 10 for x in per_luogo[kl]):
                            doppi += 1
                            continue
                        per_luogo[kl].append(dd)
                    except ValueError:
                        pass
                viste.add(k)
                people.append([f"{pre}-{r['id']}", nome, birth, death, luogo, cc])
                n += 1
        print(f'necrologi: {pre} {n} cumulativi', flush=True)
    print(f'necrologi: {doppi} doppioni tolti', flush=True)
    return n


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
            people.append([pid, nome, norm_date(r['nascita']) or '', death, r.get('luogo') or PAESI.get(r['paese'], r['paese']) or '', codice(r['paese'])])
        print(f'base: {len(people)} persone', flush=True)
    print(f'{necrologi(people)} necrologi italiani', flush=True)
    edges = list(dict.fromkeys(legami_gnd(per_gnd) + legami_wikidata(per_qid)))
    print(f'{len(people)} persone, {len(edges)} legami', flush=True)

    # una galassia per cognome e paese: 'bach@DE'; ogni paese è un universo
    fam = defaultdict(list)
    paesi = Counter()
    for p in people:
        cc = p.pop()
        paesi[cc] += 1
        k = surname_key(p[1])
        fam[(k, cc)].append(p)
    del people
    riga = lambda p: p

    galassie, singoli, dove = [], [], {}   # dove: id persona -> numero del pezzo (-1 = singolo)
    for k in list(fam):
        if len(fam[k]) == 1 or k[0].startswith('~'):
            for p in fam.pop(k):
                singoli.append(riga(p) + [k[1]]); dove[p[0]] = -1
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

    for kc in sorted(fam):
        k = kc[0] + '@' + kc[1]
        mem = sorted(fam[kc], key=lambda p: (anno(p[3]), p[0]))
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
        'paesi': paesi.most_common(), 'galassie': galassie, 'singoli': singoli, 'legami': E1})
    nc = sum(1 for g in galassie if len(g) > 7)
    print(f'entita.json: {len(galassie)} galassie ({nc} cluster, {sum(len(g[7]) for g in galassie if len(g) > 7)} galassie nei cluster), '
          f'{len(singoli)} singoli, {len(E1)} legami fra singoli; {n_pezzo} pezzi')


if __name__ == '__main__':
    main()
