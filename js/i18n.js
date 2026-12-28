// Lingue: i testi stanno in lang/<codice>.json (it.json è l'originale, gli altri le traduzioni).
// Scelta: ?lang=xx, poi quella salvata, poi la lingua del browser, altrimenti inglese.
// Cambiare lingua salva la scelta e ricarica la pagina (link e vista restano).

export const LANGS = [
  ['it', 'it', 'Italiano'], ['en', 'gb', 'English'], ['es', 'es', 'Español'], ['fr', 'fr', 'Français'],
  ['de', 'de', 'Deutsch'], ['pt', 'pt', 'Português'], ['nl', 'nl', 'Nederlands'], ['pl', 'pl', 'Polski'],
  ['ru', 'ru', 'Русский'], ['uk', 'ua', 'Українська'], ['zh', 'cn', '中文'], ['ja', 'jp', '日本語'],
];
const KEY = 'firmamento-lingua';
const CODES = LANGS.map(l => l[0]);
const pick = c => (c && CODES.includes(c.slice(0, 2).toLowerCase())) ? c.slice(0, 2).toLowerCase() : null;

export const lang = pick(new URLSearchParams(location.search).get('lang')) || pick(localStorage.getItem(KEY))
  || (navigator.languages || [navigator.language]).map(pick).find(Boolean) || 'en';

const get = async c => { try { const r = await fetch(`lang/${c}.json`); return r.ok ? await r.json() : {}; } catch { return {}; } };
const [BASE, MINE] = await Promise.all([get('it'), lang === 'it' ? {} : get(lang)]);
const plural = new Intl.PluralRules(lang);

/** Testo tradotto; {x} prende vars.x. Un testo con forme plurali è un oggetto {one, few, many, other}: decide vars.n. */
export function t(key, vars = {}) {
  let s = MINE[key] ?? BASE[key] ?? key;
  if (typeof s === 'object') s = s[plural.select(vars.n ?? 0)] ?? s.other;
  return s.replace(/\{(\w+)\}/g, (_, k) => (k === 'n' && typeof vars.n === 'number' ? vars.n.toLocaleString(lang) : vars[k] ?? ''));
}

const flag = c => `https://cdn.jsdelivr.net/npm/flag-icons@7.2.3/flags/4x3/${c}.svg`;

/** Traduce l'HTML statico (data-i18n, data-i18n-ph, data-i18n-title) e mette le bandierine nella barra in alto. */
export function applyI18n() {
  document.documentElement.lang = lang;
  for (const e of document.querySelectorAll('[data-i18n]')) e.textContent = t(e.dataset.i18n);
  for (const e of document.querySelectorAll('[data-i18n-ph]')) e.placeholder = t(e.dataset.i18nPh);
  for (const e of document.querySelectorAll('[data-i18n-title]')) e.title = t(e.dataset.i18nTitle);
  document.title = t('title');

  const cur = LANGS.find(l => l[0] === lang);
  const box = document.createElement('div');
  box.id = 'lingua';
  box.innerHTML = `<button class="ghost lang-btn" title="${t('language')}"><img src="${flag(cur[1])}" alt="${cur[2]}"></button>
    <div class="lang-menu" hidden>${LANGS.map(([c, f, n]) =>
      `<button class="ghost${c === lang ? ' on' : ''}" data-l="${c}"><img src="${flag(f)}" alt="">${n}</button>`).join('')}</div>`;
  const menu = box.querySelector('.lang-menu');
  box.querySelector('.lang-btn').onclick = e => { e.stopPropagation(); menu.hidden = !menu.hidden; };
  document.addEventListener('click', () => { menu.hidden = true; });
  menu.onclick = e => {
    const c = e.target.closest('[data-l]')?.dataset.l;
    if (!c || c === lang) return;
    localStorage.setItem(KEY, c);
    const u = new URL(location.href); u.searchParams.delete('lang');
    location.href = u.href;
  };
  document.querySelector('#topbar .actions')?.appendChild(box);
}
