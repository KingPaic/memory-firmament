import csv, glob, json, os
from common import DATA

def main():
    out = os.path.join(DATA, 'unite_persone.csv')
    print("Ricostruzione unite_persone.csv da data/cosmo/p/*.json...")
    scrap_prefixes = ('mb-', 'af-', 'ni-', 'mo-', 'bg-', 'bg_au-', 'fg_it-', 'fg_es-', 'fg_nz-',
                      'fg_fr-', 'fg_de-', 'bg_fr-', 'bg_de-', 'bg_es-', 'bg_nz-')
    
    rows = []
    for f in glob.glob(os.path.join(DATA, 'cosmo', 'p', '*.json')):
        with open(f, encoding='utf-8') as fh:
            d = json.load(fh)
        persone = d.get('persone', {})
        for k, plist in persone.items():
            cc = k.split('@')[1] if '@' in k else 'IT'
            for p in plist:
                pid = p[0]
                if any(pid.startswith(pref) for pref in scrap_prefixes):
                    continue
                # p: [pid, name, birth, death, origin]
                qid = pid[3:] if pid.startswith('wd-') else ''
                gnd = pid[4:] if pid.startswith('gnd-') else ''
                rows.append({
                    'qid': qid,
                    'gnd': gnd,
                    'nome': p[1],
                    'nascita': p[2] if len(p) > 2 else '',
                    'morte': p[3] if len(p) > 3 else '',
                    'luogo': p[4] if len(p) > 4 else '',
                    'paese': cc,
                    'sesso': ''
                })
    
    with open(out, 'w', encoding='utf-8', newline='') as fh:
        writer = csv.DictWriter(fh, fieldnames=['qid', 'gnd', 'nome', 'nascita', 'morte', 'luogo', 'paese', 'sesso'])
        writer.writeheader()
        writer.writerows(rows)
    print(f"Scritti {len(rows)} record in {out}")

if __name__ == '__main__':
    main()
