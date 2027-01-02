"""Unisce gli elenchi aperti (Cross-verified, Pantheon e GND) in un solo data/unite_persone.csv, senza doppioni.

Stessa persona = stesso nome (senza accenti, maiuscole, note fra parentesi) e stesso anno di morte.
Quando la persona c'è in tutte e due, tiene le date più precise e il luogo di nascita se uno lo ha.
Uso:  py tools/unisci.py
"""
import csv, os, re, sys, unicodedata

DATA = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'data')
FONTI = ['pantheon', 'crossver', 'gnd']   # la prima ha le date più precise: vince a parità


def anno_nascita(nascita):
    y = re.match(r'-?\d+', (nascita or '').strip())
    return int(y.group()) if y else None


def anno_morte(morte):
    y = re.match(r'-?\d+', (morte or '').strip())
    return int(y.group()) if y else None


def piu_precisa(a, b):
    return b if len(b or '') > len(a or '') else a


def main():
    from collections import defaultdict
    tutti, ordine = defaultdict(list), []
    conti = {}
    for f in FONTI:
        path = os.path.join(DATA, f + '_persone.csv')
        if not os.path.exists(path):
            print('manca', path); continue
        letti = nuovi = 0
        with open(path, encoding='utf-8') as fh:
            for r in csv.DictReader(fh):
                letti += 1
                n = re.sub(r'\s*\(.*$', '', r['nome'].replace('_', ' '))
                n_norm = unicodedata.normalize('NFKD', n).encode('ascii', 'ignore').decode().lower()
                n_norm = re.sub(r'[^a-z ]', ' ', n_norm)
                n_norm = ' '.join(n_norm.split())
                dy = anno_morte(r['morte'])
                if not n_norm or dy is None:
                    continue
                by = anno_nascita(r['nascita'])
                q = r.get('qid', '').strip()
                gnd_id = r.get('id', '').strip() if f == 'gnd' else ''

                k = (n_norm, dy)
                matched = None
                for v in tutti[k]:
                    v_by = anno_nascita(v['nascita'])
                    v_q = v.get('qid', '').strip()
                    v_gnd = v.get('gnd', '').strip()

                    if q and v_q and q == v_q:
                        matched = v; break
                    if gnd_id and v_gnd and gnd_id == v_gnd:
                        matched = v; break
                    if by is not None and v_by is not None:
                        if abs(by - v_by) > 1:
                            continue
                    matched = v; break

                if matched:
                    v = matched
                    v['nascita'] = piu_precisa(v['nascita'], r['nascita'])
                    v['morte'] = piu_precisa(v['morte'], r['morte'])
                    v['luogo'] = v['luogo'] or r.get('luogo', '')
                    v['paese'] = v['paese'] or r['paese']
                    v['qid'] = v['qid'] or q
                    if f == 'gnd': v['gnd'] = v['gnd'] or gnd_id
                    if f not in v['fonte'].split('+'):
                        v['fonte'] += '+' + f
                else:
                    item = {'nome': r['nome'], 'nascita': r['nascita'], 'morte': r['morte'],
                            'paese': r['paese'], 'luogo': r.get('luogo', ''), 'fonte': f,
                            'qid': q, 'gnd': gnd_id}
                    tutti[k].append(item)
                    ordine.append(item)
                    nuovi += 1
        conti[f] = (letti, nuovi)
        print(f'{f}: {letti} righe, {nuovi} nuove', flush=True)
    out = os.path.join(DATA, 'unite_persone.csv')
    with open(out, 'w', encoding='utf-8', newline='') as fh:
        w = csv.DictWriter(fh, ['nome', 'nascita', 'morte', 'paese', 'luogo', 'fonte', 'qid', 'gnd'])
        w.writeheader()
        for item in ordine:
            w.writerow(item)
    doppie = sum(1 for lst in tutti.values() for v in lst if '+' in v['fonte'])
    print(f'unite_persone.csv: {len(ordine)} persone, {doppie} trovate in entrambe le fonti')


if __name__ == '__main__':
    sys.exit(main())
