"""Unisce gli elenchi aperti (Cross-verified, Pantheon e GND) in un solo data/unite_persone.csv, senza doppioni.

Stessa persona = stesso nome (senza accenti, maiuscole, note fra parentesi) e stesso anno di morte.
Quando la persona c'è in tutte e due, tiene le date più precise e il luogo di nascita se uno lo ha.
Uso:  py tools/unisci.py
"""
import csv, os, re, sys, unicodedata

DATA = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'data')
FONTI = ['pantheon', 'crossver', 'gnd']   # la prima ha le date più precise: vince a parità


def chiave(nome, morte):
    n = re.sub(r'\s*\(.*$', '', nome.replace('_', ' '))
    n = unicodedata.normalize('NFKD', n).encode('ascii', 'ignore').decode().lower()
    n = re.sub(r'[^a-z ]', ' ', n)
    n = ' '.join(n.split())
    y = re.match(r'-?\d+', (morte or '').strip())
    return (n, int(y.group()) if y else None)


def piu_precisa(a, b):
    return b if len(b or '') > len(a or '') else a


def main():
    tutti, ordine = {}, []
    conti = {}
    for f in FONTI:
        path = os.path.join(DATA, f + '_persone.csv')
        if not os.path.exists(path):
            print('manca', path); continue
        letti = nuovi = 0
        with open(path, encoding='utf-8') as fh:
            for r in csv.DictReader(fh):
                letti += 1
                k = chiave(r['nome'], r['morte'])
                if not k[0] or k[1] is None:
                    continue
                if k in tutti:
                    v = tutti[k]
                    v['nascita'] = piu_precisa(v['nascita'], r['nascita'])
                    v['morte'] = piu_precisa(v['morte'], r['morte'])
                    v['luogo'] = v['luogo'] or r.get('luogo', '')
                    v['paese'] = v['paese'] or r['paese']
                    v['qid'] = v['qid'] or r.get('qid', '')
                    if f == 'gnd': v['gnd'] = v['gnd'] or r.get('id', '')
                    if f not in v['fonte'].split('+'):
                        v['fonte'] += '+' + f
                else:
                    tutti[k] = {'nome': r['nome'], 'nascita': r['nascita'], 'morte': r['morte'],
                                'paese': r['paese'], 'luogo': r.get('luogo', ''), 'fonte': f,
                                'qid': r.get('qid', ''), 'gnd': r.get('id', '') if f == 'gnd' else ''}
                    ordine.append(k); nuovi += 1
        conti[f] = (letti, nuovi)
        print(f'{f}: {letti} righe, {nuovi} nuove', flush=True)
    out = os.path.join(DATA, 'unite_persone.csv')
    with open(out, 'w', encoding='utf-8', newline='') as fh:
        w = csv.DictWriter(fh, ['nome', 'nascita', 'morte', 'paese', 'luogo', 'fonte', 'qid', 'gnd'])
        w.writeheader()
        for k in ordine:
            w.writerow(tutti[k])
    doppie = sum(1 for v in tutti.values() if '+' in v['fonte'])
    print(f'unite_persone.csv: {len(ordine)} persone, {doppie} trovate in entrambe le fonti')


if __name__ == '__main__':
    sys.exit(main())
