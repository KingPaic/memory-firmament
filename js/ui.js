// Interfaccia: scheda della persona, form, ricerca, anniversari, scorrere del tempo.
import {
  store, getPerson, relationsOf, edgesAsRows, setPersonEdges, deletePerson, markEdited,
  addCandle, addMemory, addVisit, litToday, save, uid,
} from './store.js';
import { anniversaryOffset, parseDate, hashStr, surnameKey } from './layout.js';
import { openMeadow } from './prato.js';
import { nomePaese, bandiera } from './paesi.js';
import { t, lang } from './i18n.js';

const norm = s => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();

const $ = s => document.querySelector(s);

/** Crea elementi senza mai interpretare testo come HTML. */
function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'class') el.className = v;
    else if (k === 'style') el.style.cssText = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const c of children.flat()) if (c != null && c !== false) el.append(c instanceof Node ? c : String(c));
  return el;
}

const fmtDate = s => {
  if (/^\d{3,4}$/.test(s || '')) return String(+s);
  const d = parseDate(s);
  return d ? d.toLocaleDateString(lang, { day: 'numeric', month: 'long', year: 'numeric' }) : '';
};

function ageAt(birth, death) {
  const b = parseDate(birth), d = parseDate(death);
  if (!b || !d) return null;
  let a = d.getFullYear() - b.getFullYear();
  if (d.getMonth() < b.getMonth() || (d.getMonth() === b.getMonth() && d.getDate() < b.getDate())) a--;
  return a;
}

function sinceText(death) {
  const d = parseDate(death);
  if (!d) return '';
  const days = Math.floor((Date.now() - d) / 86400000);
  if (days < 0) return '';
  if (days < 14) return t('since_days');
  if (days < 60) return t('since_weeks', { n: Math.round(days / 7) });
  if (days < 365) return t('since_months', { n: Math.round(days / 30.4) });
  return t('since_years', { n: Math.floor(days / 365.25) });
}

function annText(off, isDeath) {
  if (off === null || Math.abs(off) > 3) return null;
  const what = t(isDeath ? 'ann_death' : 'birthday');
  if (off === 0) return t('ann_today', { what });
  return t(off < 0 ? 'ann_in' : 'ann_ago', { what, n: Math.abs(off) });
}

function portrait(p) {
  if (p.photo) return h('img', { class: 'portrait', src: p.photo, alt: p.name });
  const hue = hashStr(p.id) % 360;
  const initials = p.name.split(/\s+/).filter(Boolean).map(w => w[0]).slice(0, 2).join('').toUpperCase();
  return h('div', {
    class: 'portrait avatar',
    style: `background: radial-gradient(circle at 35% 30%, hsl(${hue} 45% 45%), hsl(${(hue + 40) % 360} 40% 14%));`,
  }, initials);
}

export function initUI(app) {
  const panel = $('#panel');
  let current = null;

  // la barra in alto può andare a capo (finestre strette, lingue con testi lunghi):
  // schede, anniversari e chip si tengono sotto la sua altezza reale
  const topbar = $('#topbar');
  if (topbar) {
    const syncTop = () => document.documentElement.style.setProperty('--top-h', Math.ceil(topbar.getBoundingClientRect().height) + 8 + 'px');
    syncTop();
    if (window.ResizeObserver) new ResizeObserver(syncTop).observe(topbar);
    else addEventListener('resize', syncTop);
  }

  // ------------------------------------------------------------ scheda
  function showPerson(id) {
    const p = getPerson(id);
    if (!p) return;
    current = id;
    addVisit(id);
    const rel = relationsOf(id);
    const chips = (label, ids) => ids.length ? h('div', { class: 'rel-group' },
      h('div', { class: 'k' }, label),
      ids.map(o => h('button', { class: 'chip', onclick: () => app.select(o) }, getPerson(o).name))) : null;
    const age = ageAt(p.birth, p.death);
    const ann = annText(anniversaryOffset(p.death), true) || annText(anniversaryOffset(p.birth), false);
    const lit = litToday(id);
    const mems = p.memories || [];

    const memForm = h('form', { class: 'mem-form' },
      h('input', { name: 'author', placeholder: t('your_name'), maxlength: 60 }),
      h('textarea', { name: 'text', placeholder: t('memory_ph'), maxlength: 1500, required: true }),
      h('button', { type: 'submit', class: 'primary small' }, t('leave_memory')));
    memForm.addEventListener('submit', e => {
      e.preventDefault();
      const text = memForm.elements.text.value.trim();
      if (!text) return;
      if (addMemory(id, memForm.elements.author.value.trim(), text)) {
        app.rebuild(); app.flash(id); showPerson(id);
      }
    });

    panel.replaceChildren(...[
      h('button', { class: 'close ghost', title: t('close'), onclick: hidePanel }, '×'),
      portrait(p),
      h('h2', {}, p.name),
      h('div', { class: 'dates' }, [p.birth ? fmtDate(p.birth) : null, fmtDate(p.death)].filter(Boolean).join(' – '),
        age !== null ? ' · ' + t('age', { n: age }) : ''),
      h('div', { class: 'since' }, sinceText(p.death)),
      p.origin ? h('div', { class: 'since' }, t('from', { place: p.origin })) : null,
      p.bio ? h('div', { class: 'since', style: 'opacity: 0.85; font-style: italic;' }, p.bio) : null,
      ann ? h('span', { class: 'badge' }, '✦ ' + ann) : null,

      (rel.parents.length + rel.children.length + rel.spouses.length + rel.siblings.length)
        ? h('div', {}, h('h3', {}, t('constellation')),
          chips(t('parents'), rel.parents), chips(t('spouse'), rel.spouses),
          chips(t('siblings'), rel.siblings), chips(t('children'), rel.children))
        : h('p', { class: 'note' }, t('lonely')),

      h('h3', {}, t('a_light')),
      h('div', { class: 'candle-row' },
        h('button', {
          class: 'primary', disabled: lit,
          onclick: () => {
            apriCandela(id);
          },
        }, lit ? t('lit_today') : t('light_star')),
        h('span', { class: 'count' }, t('candles', { n: p.candles || 0 }))),
      h('p', { class: 'note' }, t('light_note')),

      h('h3', {}, t('memories') + (mems.length ? ` (${mems.length})` : '')),
      mems.length ? mems.slice().reverse().map(m => h('div', { class: 'memory' },
        h('p', {}, m.text), h('div', { class: 'by' }, `${m.author} · ${fmtDate(m.date)}`)))
        : h('p', { class: 'note' }, t('no_memories')),
      memForm,

      h('div', { class: 'panel-foot' }, h('button', { class: 'ghost small', onclick: () => openForm(id) }, t('edit'))),
    ].flat().filter(Boolean));
    panel.hidden = false;
    panel.scrollTop = 0;
    app.setPanelOpen(true);
  }

  // il prato della candela: la lanterna parte dal lago e sale fino alla sua stella
  function apriCandela(id) {
    app.paused = true; app.inPrato = id;
    let done = false;
    openMeadow({ universe: app.universe, personOf: getPerson, copiaLink: b => copiaLink(b) }, id, {
      onLaunch: () => { done = addCandle(id); },
      onClose: () => { app.paused = false; app.inPrato = null; if (done) { app.rebuild(); app.flash(id); } showPerson(id); },
    });
  }

  function hidePanel() {
    panel.hidden = true;
    current = null;
    app.deselect();
    app.setPanelOpen(false);
  }

  // ------------------------------------------------------------ form
  const dlg = $('#person-dialog'), form = $('#person-form'), rowsBox = $('#relation-rows');
  const F = form.elements;
  let editing = null, photoData = null;
  const REL = [['figlio', t('rel_child')], ['genitore', t('rel_parent')], ['coniuge', t('rel_spouse')], ['fratello', t('rel_sibling')]];

  function relRow(row = { rel: 'figlio', other: '' }) {
    const others = store.persons.filter(p => p.id !== editing).sort((a, b) => a.name.localeCompare(b.name));
    const r = h('div', { class: 'rel-row' },
      h('select', { name: 'rel' }, REL.map(([v, t]) => h('option', { value: v, selected: v === row.rel }, t))),
      h('select', { name: 'other' }, h('option', { value: '' }, t('choose_person')),
        others.map(p => h('option', { value: p.id, selected: p.id === row.other }, `${p.name} (${(p.death || '').slice(0, 4)})`))),
      h('button', { type: 'button', class: 'ghost small', title: t('remove_title'), onclick: () => r.remove() }, '×'));
    rowsBox.append(r);
  }

  function setPhotoPreview(src) {
    photoData = src;
    $('#photo-preview').hidden = !src;
    $('#photo-clear').hidden = !src;
    if (src) $('#photo-preview').src = src;
  }

  function openForm(id = null) {
    editing = id;
    const p = id ? getPerson(id) : null;
    form.reset();
    rowsBox.replaceChildren();
    $('#form-title').textContent = p ? t('form_edit', { name: p.name }) : t('form_add');
    $('#btn-delete').hidden = !p;
    F.name.value = p?.name || '';
    F.birth.value = p?.birth || '';
    F.death.value = p?.death || '';
    F.origin.value = p?.origin || '';
    $('#origins').replaceChildren(...[...new Set(store.persons.map(x => x.origin).filter(Boolean))].sort().map(o => h('option', { value: o })));
    setPhotoPreview(p?.photo || null);
    (p ? edgesAsRows(id) : []).forEach(relRow);
    dlg.showModal();
  }

  F.photo.addEventListener('change', async () => {
    const f = F.photo.files[0];
    if (!f) return;
    setPhotoPreview(await shrinkImage(f, 360));
  });
  $('#photo-clear').addEventListener('click', () => { F.photo.value = ''; setPhotoPreview(null); });
  $('#add-relation').addEventListener('click', () => relRow());
  $('#btn-cancel').addEventListener('click', () => dlg.close());
  $('#btn-delete').addEventListener('click', () => {
    const p = getPerson(editing);
    if (!p || !confirm(t('confirm_delete', { name: p.name }))) return;
    deletePerson(editing);
    dlg.close(); hidePanel(); app.rebuild(); refreshLists();
  });

  form.addEventListener('submit', e => {
    e.preventDefault();
    const name = F.name.value.trim(), death = F.death.value;
    if (!name || !death) return;
    if (F.birth.value && F.birth.value > death) { alert(t('err_birth_after')); return; }
    let p = editing ? getPerson(editing) : null;
    if (!p) {
      p = { id: uid(), candles: 0, visits: 0, memories: [] };
      store.persons.push(p);
    }
    Object.assign(p, { name, birth: F.birth.value || '', death, origin: F.origin.value.trim(), photo: photoData });
    markEdited(p.id);
    const rows = [...rowsBox.querySelectorAll('.rel-row')].map(r => ({ rel: r.querySelector('[name=rel]').value, other: r.querySelector('[name=other]').value }));
    setPersonEdges(p.id, rows);
    if (!save()) return;
    dlg.close();
    app.rebuild();
    refreshLists();
    app.flash(p.id);
    app.select(p.id);
  });

  // ------------------------------------------------------------ ricerca e anniversari
  function refreshLists() {
    const near = store.persons
      .map(p => ({ p, off: anniversaryOffset(p.death) }))
      .filter(x => x.off !== null && Math.abs(x.off) <= 3)
      .sort((a, b) => Math.abs(a.off) - Math.abs(b.off));
    const box = $('#anniversaries');
    box.hidden = !near.length;
    // con molte stelle (dati importati) mostro i più vicini a oggi e conto gli altri
    const shown = near.slice(0, 6);
    box.replaceChildren(h('div', {}, t('anniv_head')),
      ...shown.map(({ p }) => h('button', { class: 'ghost', onclick: () => app.select(p.id) }, '✦ ' + p.name)),
      near.length > shown.length ? h('span', { class: 'more' }, t('and_more', { n: near.length - shown.length })) : '');
  }
  // ricerca: prima le famiglie (galassie) per cognome, poi le persone. Suggerimenti calcolati mentre si scrive.
  // Nel cosmo le persone dei cognomi non sono ancora scaricate: il cognome porta alla galassia, la si
  // scarica e lì si cerca il nome intero. Una persona: la sua stella. Più omonimi: tutti accesi.
  const search = $('#search');
  let nameIdx = null, galIdx = null, idxFor = null;
  const nG = g => g.n ?? g.members.length;
  function indexes() {
    const U = app.universe;
    if (idxFor === U) return;
    idxFor = U;
    nameIdx = store.persons.map(p => norm(p.name));
    const C = app.cosmo;
    if (C) {
      // un cognome = una voce, anche se è un cluster di più galassie
      if (!galIdx) galIdx = [...C.perChiave].map(([key, ids]) => ({ gi: ids[0], k: key, key: key.split('@')[0], m: ids.reduce((s, g) => s + C.galaxies[g].n, 0) }))
        .sort((a, b) => b.m - a.m);
    } else galIdx = U.galaxies.map((g, gi) => ({ gi, key: g.key.startsWith('cognome:') ? g.key.slice(8) : norm(g.name), m: nG(g) }))
      .sort((a, b) => b.m - a.m);
  }
      const galLabel = (gi, m) => {
    const g = app.universe.galaxies[gi];
    const dates = [g.first, g.latest].filter(Boolean).join('–');
    return `${g.name}${dates ? ` (${dates})` : ''}${g.paese ? ` · ${bandiera(g.paese)} ${nomePaese(g.paese)}` : ''} · ${t('stars', { n: m })}`;
  };
  function matches(q, max = 12) {
    indexes();
    const out = [];
    const fq = q.replace(/^famiglia\s+/, '');
    const w = fq.split(/\s+/).filter(Boolean);
    // galassie: cognome uguale prima, poi che inizia con, poi che contiene; le più grandi davanti
    const gal = [[], [], []];
    for (const x of galIdx) {
      if (x.m < 2) continue;
      if (x.key === fq) gal[0].push(x); else if (x.key.startsWith(fq)) gal[1].push(x); else if (fq.length > 2 && x.key.includes(fq)) gal[2].push(x);
      if (gal[0].length + gal[1].length >= max) break;
    }
    for (const x of gal.flat().slice(0, Math.ceil(max / 2))) out.push({ kind: 'g', gi: x.gi, key: x.key, label: galLabel(x.gi, x.m) });
    for (let i = 0; i < nameIdx.length && out.length < max; i++) {
      const p = store.persons[i], n = nameIdx[i];
      if (w.every(word => n.includes(word))) {
        const details = [
          [p.birth ? yearOf(p.birth) : null, yearOf(p.death)].filter(Boolean).join('–'),
          p.origin ? `${bandiera(p.origin.length === 2 ? p.origin : '') || ''} ${p.origin}` : null
        ].filter(Boolean).join(' · ');
        const label = `${p.name}${details ? ' · ' + details : ''}`;
        out.push({ kind: 'p', id: p.id, label });
      }
    }
    return out;
  }
  let sugg = [];
  search.addEventListener('input', () => {
    const q = norm(search.value);
    const hit = sugg.find(s => s.label === search.value || s.label.startsWith(search.value) || search.value.startsWith(s.label));
    if (hit) return go(hit);
    sugg = q.length >= 2 ? matches(q) : [];
    $('#names').replaceChildren(...sugg.map(s => h('option', { value: s.label })));
  });
  async function go(s) {
    search.blur();
    app.evidenzia(); risultati(); app.cercaGalassie();
    if (s.kind === 'p') return app.select(s.id);
    app.ui.setYear(app.universe.nowY);
    // un cognome: tutte le sue galassie accese e inquadrate, con la lista per sceglierne una
    const tutte = galassieDi(s.key);
    risultati(tutte);
    app.cercaGalassie(tutte);
  }
  function galassieDi(key) {
    indexes();
    const C = app.cosmo, n = gi => app.universe.galaxies[gi].n ?? app.universe.galaxies[gi].members.length;
    // nel cosmo un cognome grande è un cluster di galassie (una per epoca): ognuna è una possibilità
    const out = galIdx.filter(x => x.key === key && x.m >= 2).flatMap(x => C ? C.perChiave.get(x.k) : [x.gi])
      .sort((a, b) => n(b) - n(a));
    return out.length ? out : galIdx.filter(x => x.key === key).slice(0, 1).map(x => x.gi);
  }
  const boxRis = h('div', { id: 'risultati', hidden: true });
  document.body.appendChild(boxRis);
  function risultati(gis = []) {
    boxRis.hidden = gis.length < 2;
    if (boxRis.hidden) return boxRis.replaceChildren();
    const U = app.universe, n = gi => U.galaxies[gi].n ?? U.galaxies[gi].members.length;
    const tot = gis.reduce((a, gi) => a + n(gi), 0);
    boxRis.replaceChildren(
      h('div', { class: 'ris-titolo' }, `${U.galaxies[gis[0]].name} · ${gis.length} · ${t('stars', { n: tot })}`,
        h('button', { class: 'ris-x', title: '×', onclick: () => { risultati(); app.cercaGalassie(); } }, '×')),
      ...gis.map(gi => {
        const g = U.galaxies[gi];
        const dates = [g.first, g.latest].filter(Boolean).join('–');
        return h('button', { class: 'ris-voce', onclick: () => app.flyToGalaxy(gi, true) },
          h('span', {}, `${g.paese ? bandiera(g.paese) + ' ' + nomePaese(g.paese) : '—'}${g.sub ? ' · ' + g.sub : ''}${dates ? ` (${dates})` : ''}`), h('small', {}, String(n(gi))));
      }));
  }
  // persone (caricate) il cui nome contiene tutte le parole cercate
  const trova = q => {
    indexes();
    const w = q.split(/\s+/).filter(Boolean), out = [];
    for (let i = 0; i < nameIdx.length; i++) {
      const n = nameIdx[i];
      if (w.every(word => n.includes(word))) out.push(i);
    }
    return out;
  };
  const doSearch = async () => {
    const q = norm(search.value);
    if (!q) return;
    const s = sugg.find(x => x.label === search.value || x.label.includes(search.value) || search.value.includes(x.label));
    if (s) return go(s);
    // una parola sola che è un cognome: tutte le sue galassie, non una persona qualunque
    if (!/\s/.test(q)) {
      indexes();
      const fq = q.replace(/^famiglia\s+/, '');
      const x = galIdx.find(x => x.key === fq);
      if (x) return go({ kind: 'g', gi: x.gi, key: x.key });
    }
    const C = app.cosmo;
    // nome e cognome: si scarica la galassia del cognome, poi si cerca il nome intero
    if (C && /\s/.test(q)) {
      const k = surnameKey(search.value.trim());
      await Promise.all((C.perCognome.get(k) || []).map(c => app.caricaCognome(c)));
    }
    const hit = trova(q);
    const U = app.universe;
    if (hit.length === 1) { app.evidenzia(); search.blur(); return app.select(store.persons[hit[0]].id); }
    if (hit.length > 1) {
      // omonimi: tutti accesi, si vola sulla galassia dove ce ne sono di più
      app.evidenzia(hit.map(i => store.persons[i].id));
      const cnt = new Map();
      for (const i of hit) { const g = U.stars[i].galaxy; cnt.set(g, (cnt.get(g) || 0) + 1); }
      const gi = [...cnt].sort((a, b) => b[1] - a[1])[0][0];
      search.blur();
      app.ui.setYear(U.nowY);
      const ids = hit.map(i => store.persons[i].id);
      app.flyToGalaxy(gi, true);
      app.evidenzia(ids);
      return;
    }
    // solo un cognome
    const g = matches(q, 1)[0];
    if (g) return go(g);
  };
  // copia il link di ciò che si sta guardando (l'indirizzo lo segue già)
  const copiaLink = async btn => {
    const url = location.href;
    try { await navigator.clipboard.writeText(url); } catch { prompt(t('copy_link_prompt'), url); return; }
    const t = btn.textContent; btn.textContent = t('link_copied'); setTimeout(() => { btn.textContent = t; }, 1600);
  };
  app.copiaLink = copiaLink;
  document.getElementById('btn-link')?.addEventListener('click', e => copiaLink(e.currentTarget));
  const cerca = new URLSearchParams(location.search).get('cerca');
  if (cerca) {
    const t = setInterval(() => {
      if (!app.pronto) return;
      clearInterval(t);
      search.value = cerca;
      doSearch();
    }, 300);
  }
  search.addEventListener('keydown', e => { if (e.key === 'Enter') doSearch(); });

  $('#btn-add').addEventListener('click', () => openForm());
  $('#btn-overview').addEventListener('click', () => { panel.hidden = true; current = null; app.setPanelOpen(false); app.overview(); });
  addEventListener('keydown', e => { if (e.key === 'Escape' && !dlg.open && !panel.hidden) hidePanel(); });

  // ------------------------------------------------------------ tempo
  const slider = $('#year'), label = $('#year-label'), play = $('#btn-play');
  let playing = null;
  // range: null = tutto il cielo (fino a oggi); [prima, ultima] morte di ciò che si sta guardando
  let range = null, atEnd = true;
  function syncRange() {
    const U = app.universe;
    const wasEnd = atEnd;
    if (range) { slider.min = Math.floor(range[0]) - 1; slider.max = (Math.floor(range[1]) + 1).toFixed(2); }
    else { slider.min = Math.floor(U.minYear) - 1; slider.max = U.nowY.toFixed(2); }
    if (slider.min === slider.max) slider.min = parseFloat(slider.max) - 2;
    return wasEnd;
  }
  function setRange(r) {
    if (playing) stopPlay();
    range = r;
    const wasEnd = syncRange();
    setYear(wasEnd ? parseFloat(slider.max) : Math.max(parseFloat(slider.min), parseFloat(slider.value)));
  }
  function setYear(y) {
    const max = parseFloat(slider.max);
    y = Math.min(max, y);
    slider.value = y;
    const end = y >= max - 0.01; atEnd = end;
    app.setYear(end ? 9999 : y);
    label.textContent = end ? (range ? t('all_until', { y: Math.floor(range[1]) }) : t('today')) : t('sky_in', { y: Math.floor(y) });
  }
  slider.addEventListener('input', () => { stopPlay(); setYear(parseFloat(slider.value)); });
  function stopPlay() { if (playing) { cancelAnimationFrame(playing); playing = null; play.textContent = '▶'; } }
  play.addEventListener('click', () => {
    if (playing) return stopPlay();
    const min = parseFloat(slider.min), max = parseFloat(slider.max);
    let y = parseFloat(slider.value) >= max - 0.01 ? min : parseFloat(slider.value);
    let last = performance.now();
    play.textContent = '❚❚';
    const step = now => {
      y += (now - last) / 1000 * (max - min) / 24; // tutto il secolo in ~24 secondi
      last = now;
      setYear(y);
      if (y >= max) return stopPlay();
      playing = requestAnimationFrame(step);
    };
    playing = requestAnimationFrame(step);
  });

  // ------------------------------------------------------------ introduzione
  const intro = $('#intro');
  if (!localStorage.getItem('firmamento-intro')) intro.hidden = false;
  $('#btn-enter').addEventListener('click', () => { intro.hidden = true; localStorage.setItem('firmamento-intro', '1'); });

  const origRebuild = app.rebuild;
  app.rebuild = () => { origRebuild(); syncRange(); };
  app.ui = {
    showPerson, hidePanel, apriCandela,
    risultati,
    setYear: y => { stopPlay(); setYear(y); },
    setRange,
  };
  syncRange();
  setYear(parseFloat(slider.max));
  refreshLists();
}

/** Riduce la foto a un lato massimo e la trasforma in JPEG (dataURL). */
function shrinkImage(file, max) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      const k = Math.min(1, max / Math.max(img.width, img.height));
      const c = document.createElement('canvas');
      c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
      URL.revokeObjectURL(img.src);
      resolve(c.toDataURL('image/jpeg', 0.82));
    };
    img.onerror = reject;
    img.src = URL.createObjectURL(file);
  });
}
