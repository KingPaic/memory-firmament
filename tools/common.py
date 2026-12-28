"""Funzioni comuni degli script di raccolta dati."""
import json
import os
import time
import urllib.error
import urllib.parse
import urllib.request

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DATA = os.path.join(ROOT, 'data')
RAW = os.path.join(DATA, 'raw')
UA = 'FirmamentoMemoria/0.1 (prototipo didattico; python-urllib)'


def ensure(path):
    os.makedirs(path, exist_ok=True)
    return path


def get(url, params=None, accept=None, timeout=90, tries=5):
    """GET con pause crescenti su errori temporanei (429, 5xx, timeout)."""
    if params:
        url += ('&' if '?' in url else '?') + urllib.parse.urlencode(params)
    headers = {'User-Agent': UA}
    if accept:
        headers['Accept'] = accept
    wait = 5
    for i in range(tries):
        try:
            with urllib.request.urlopen(urllib.request.Request(url, headers=headers), timeout=timeout) as r:
                return r.read()
        except urllib.error.HTTPError as e:
            if e.code in (429, 500, 502, 503, 504) and i < tries - 1:
                ra = e.headers.get('Retry-After')
                time.sleep(int(ra) if ra and ra.isdigit() else wait)
                wait *= 2
                continue
            raise
        except (urllib.error.URLError, TimeoutError, OSError):
            if i < tries - 1:
                time.sleep(wait)
                wait *= 2
                continue
            raise


def download(url, dest, chunk=1 << 20):
    """Scarica un file grande su disco, a pezzi. Salta se esiste già."""
    if os.path.exists(dest) and os.path.getsize(dest) > 0:
        return dest
    tmp = dest + '.part'
    req = urllib.request.Request(url, headers={'User-Agent': UA})
    with urllib.request.urlopen(req, timeout=120) as r, open(tmp, 'wb') as f:
        while True:
            b = r.read(chunk)
            if not b:
                break
            f.write(b)
    os.replace(tmp, dest)
    return dest


def write_json(path, obj):
    with open(path, 'w', encoding='utf-8') as f:
        json.dump(obj, f, ensure_ascii=False)


def log(msg, path=None):
    print(msg, flush=True)
    if path:
        with open(path, 'a', encoding='utf-8') as f:
            f.write(msg + '\n')
