// Pannello "Regola": cursori per luci ed effetti di universo e prato, letti ogni fotogramma.
// I valori restano nel browser (localStorage); "Copia valori" li dà in JSON da incollare.
const VOCI = [
  ['Universo', [
    ['Stelle', [
      ['uStelle', 'Luminosità', 0.98, 0, 4, 0.01],
      ['uStelleMin', 'Lontane (minimo)', 0.45, 0, 0.8, 0.005],
      ['uDimStelle', 'Grandezza', 3, 0.2, 6, 0.01],
      ['uBrillio', 'Brillio', 0.6, 0, 1, 0.01],
      ['uBrillioVel', 'Velocità brillio', 0.55, 0.1, 4, 0.05],
      ['uCalo', 'Calo con la distanza', 0.25, 0, 1, 0.01],
    ]],
    ['Galassie', [
      ['uAloni', 'Alone', 0.79, 0, 1.5, 0.01],
      ['uNuclei', 'Nuclei', 1.45, 0, 5, 0.05],
      ['uNebulose', 'Nebulose', 3.25, 0, 5, 0.05],
      ['uPolvere', 'Polvere', 1, 0, 5, 0.05],
      ['uLegami', 'Linee dei legami', 0.55, 0, 1, 0.01],
      ['uGradi', 'Gradi di parentela', 5, 1, 5, 1],
    ]],
    ['Bagliore', [
      ['uBloom', 'Forza', 0.74, 0, 3, 0.01],
      ['uBloomR', 'Raggio', 0.41, 0, 1, 0.01],
      ['uBloomS', 'Soglia', 0.61, 0, 1, 0.01],
    ]],
  ]],
  ['Prato', [
    ['Cielo', [
      ['pStelle', 'Stelle', 1, 0, 4, 0.01],
      ['pViaLattea', 'Via Lattea', 1, 0, 4, 0.01],
      ['pCadenti', 'Stelle cadenti: frequenza', 1, 0, 6, 0.1],
    ]],
    ['Aria e luce', [
      ['pEsposizione', 'Esposizione', 1.05, 0.2, 3, 0.01],
      ['pNebbia', 'Nebbia', 0.0019, 0, 0.01, 0.0001],
      ['pFoschia', 'Foschia sul lago', 0.16, 0, 0.6, 0.005],
    ]],
    ['Lucciole', [
      ['pLucciole', 'Quante', 34, 0, 34, 1],
      ['pLuccioleLuce', 'Luce', 1.3, 0, 5, 0.05],
    ]],
    ['Bagliore', [
      ['pBloom', 'Forza', 0.9, 0, 3, 0.01],
      ['pBloomR', 'Raggio', 0.35, 0, 1, 0.01],
      ['pBloomS', 'Soglia', 0.22, 0, 1, 0.01],
    ]],
  ]],
];

const DEF = {};
VOCI.forEach(([, sez]) => sez.forEach(([, l]) => l.forEach(([k, , v]) => DEF[k] = v)));
let salvati = {};
try { salvati = JSON.parse(localStorage.getItem('regola') || '{}'); } catch { /* valori rovinati: si riparte */ }
export const T = { ...DEF, ...salvati };
const salva = () => localStorage.setItem('regola', JSON.stringify(T));

export function pannello() {
  const css = document.createElement('style');
  css.textContent = `
  #regola-btn{position:fixed;right:14px;bottom:14px;z-index:60}
  #regola{position:fixed;right:14px;bottom:56px;z-index:60;width:300px;max-height:78vh;overflow:auto;
    background:rgba(8,10,18,.92);border:1px solid #2a2f45;border-radius:12px;padding:10px 12px;font:12px system-ui;color:#cfd3e6;user-select:none}
  #regola h4{margin:10px 0 4px;font-size:12px;color:#f0c97a;letter-spacing:.05em;text-transform:uppercase}
  #regola .schede{display:flex;gap:4px;margin-bottom:6px}
  #regola .schede button{flex:1;background:#11152a;color:#cfd3e6;border:1px solid #2a2f45;border-radius:6px;padding:4px;font:12px system-ui;cursor:pointer}
  #regola .schede button.on{background:#f0c97a;color:#111;border-color:#f0c97a}
  #regola details{border-top:1px solid #20253a;padding:2px 0}
  #regola summary{cursor:pointer;padding:5px 0;color:#e8dcc0;font-weight:600;list-style:none}
  #regola summary::before{content:'▸ ';color:#f0c97a}
  #regola details[open] summary::before{content:'▾ '}
  #regola label{display:grid;grid-template-columns:1fr 64px;gap:2px 6px;align-items:center;margin:4px 0}
  #regola input[type=range]{grid-column:1/3;width:100%;accent-color:#f0c97a}
  #regola input[type=number]{width:64px;background:#11152a;color:#fff;border:1px solid #2a2f45;border-radius:4px;font:11px monospace;padding:1px 3px}
  #regola .riga{display:flex;gap:6px;margin-top:10px}
  #regola textarea{width:100%;height:90px;margin-top:6px;background:#0c0f1e;color:#cfd3e6;border:1px solid #2a2f45;font:10px monospace}
  #regola .mod{color:#f0c97a}`;
  document.head.appendChild(css);
  const btn = document.createElement('button');
  btn.id = 'regola-btn'; btn.className = 'ghost small'; btn.textContent = '⚙ Regola';
  const box = document.createElement('div');
  box.id = 'regola'; box.hidden = true;
  btn.onclick = () => box.hidden = !box.hidden;
  const campi = [];
  const schede = document.createElement('div'); schede.className = 'schede'; box.appendChild(schede);
  const pagine = [];
  const aperte = JSON.parse(localStorage.getItem('regola-aperte') || '{}');
  for (const [titolo, sezioni] of VOCI) {
    const pag = document.createElement('div'); pagine.push(pag); box.appendChild(pag);
    const tb = Object.assign(document.createElement('button'), { textContent: titolo });
    tb.onclick = () => { pagine.forEach(p => p.hidden = p !== pag); [...schede.children].forEach(b => b.classList.toggle('on', b === tb)); localStorage.setItem('regola-scheda', titolo); };
    schede.appendChild(tb);
    for (const [nomeSez, voci] of sezioni) {
      const det = document.createElement('details'), sum = document.createElement('summary');
      const chiave = titolo + '/' + nomeSez;
      det.open = aperte[chiave] ?? true;
      det.ontoggle = () => { aperte[chiave] = det.open; localStorage.setItem('regola-aperte', JSON.stringify(aperte)); };
      sum.textContent = nomeSez; det.appendChild(sum); pag.appendChild(det);
      for (const [k, nome, , min, max, step] of voci) {
        const lab = document.createElement('label');
        const sp = document.createElement('span'); sp.textContent = nome;
        const num = Object.assign(document.createElement('input'), { type: 'number', min, max, step });
        const rng = Object.assign(document.createElement('input'), { type: 'range', min, max, step });
        const metti = v => { T[k] = +v; num.value = rng.value = T[k]; sp.classList.toggle('mod', T[k] !== DEF[k]); salva(); };
        rng.oninput = () => metti(rng.value);
        num.onchange = () => metti(num.value);
        lab.ondblclick = () => metti(DEF[k]);   // doppio clic: valore di partenza
        lab.title = 'Doppio clic: torna a ' + DEF[k];
        lab.append(sp, num, rng); det.appendChild(lab);
        campi.push(() => metti(T[k]));
      }
    }
  }
  const prima = localStorage.getItem('regola-scheda');
  [...schede.children].find(b => b.textContent === prima)?.click() ?? schede.firstChild.click();
  box.mostraScheda = nome => [...schede.children].find(b => b.textContent === nome)?.click();
  const riga = document.createElement('div'); riga.className = 'riga';
  const copia = Object.assign(document.createElement('button'), { className: 'ghost small', textContent: 'Copia valori' });
  const reset = Object.assign(document.createElement('button'), { className: 'ghost small', textContent: 'Ripristina tutto' });
  const out = document.createElement('textarea'); out.readOnly = true; out.hidden = true;
  copia.onclick = () => {
    const diff = Object.fromEntries(Object.keys(DEF).filter(k => T[k] !== DEF[k]).map(k => [k, T[k]]));
    out.value = JSON.stringify(diff, null, 1); out.hidden = false; out.select();
    navigator.clipboard?.writeText(out.value).catch(() => {});
    copia.textContent = 'Copiati ✓'; setTimeout(() => copia.textContent = 'Copia valori', 1500);
  };
  reset.onclick = () => { Object.assign(T, DEF); campi.forEach(f => f()); };
  riga.append(copia, reset); box.append(riga, out);
  campi.forEach(f => f());
  document.body.append(btn, box);
}
