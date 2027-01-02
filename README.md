# Memory Firmament

**A memorial universe in 3D: every star is a person who has passed away.**

People who share a surname form a galaxy, large families form clusters of galaxies, and family
bonds (parents and children, spouses, siblings) draw constellations between the stars.

### [▶ Open it online](https://kingpaic.github.io/memory-firmament/)

![Flying through the universe of 500,000 stars](media/universe.gif)

## What you can do

- **Explore over 6.7 million people**: 438,041 surname galaxies and 250,996 lone stars across 181 countries.
- **Search** a name or a surname, enter a family, click a star to see all its bonds.
- **Light a candle** for someone and send a lantern up to their star.
- **Let time flow**: the time bar makes the sky grow year after year.
- **Share** any view: every view has its own link.
- **12 languages**, chosen from the flag menu: English, Italiano, Español, Français, Deutsch,
  Português, Nederlands, Polski, Русский, Українська, 中文, 日本語.

### A family: the Bachs

![The Bach family constellation](media/family.gif)

### A light for someone

![Lighting a candle in the meadow](media/candle.gif)

### The sky through the centuries

![The sky growing over time](media/time.gif)

## Data sources

Only open sources, merged by the scripts in `tools/`:

- [Wikidata](https://www.wikidata.org/) (CC0)
- [GND, Deutsche Nationalbibliothek](https://www.dnb.de/gnd) (CC0)
- Cross-verified database of notable people, Laouenan et al. 2022 (Scientific Data)
- [Pantheon](https://pantheon.world/), MIT Media Lab

The data in `data/cosmo/` comes from these sources and stays under their licences; please credit
them if you reuse it.

The web app reads the compressed SQLite databases in `data/cosmo/db3/` (`index.db3` plus one
`p/NNNN.db3` chunk per surname group). At insert time duplicates are ignored: same name and surname (case-insensitive)
with the same birth and death date, or with the same death date when birth is missing
(`UNIQUE(nome_norm, nascita, morte)` + `INSERT OR IGNORE`), with global `blake2b` deduplication across chunks.

## Run it locally

```
py -m http.server 5317
```

then open http://localhost:5317/?dati=cosmo

Add `&lang=en` (or any other language code) to force a language.

## Rebuild the data

```
py tools/wikidata.py; py tools/gnd.py; py tools/unisci.py
py tools/cosmo.py
node tools/cosmo_layout.mjs
py tools/db3.py
```

## Translations

Every visible text lives in `lang/<code>.json`. `lang/it.json` is the base: a missing key falls
back to it. To add a language, copy `en.json`, translate the values and add the language to
`LANGS` in `js/i18n.js`.

## Licence

Code: MIT (see `LICENSE`). Data: the licences of the sources above.
