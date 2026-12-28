# Memory Firmament

**Firmamento della Memoria**: un universo in 3D dove ogni stella è una persona scomparsa.
Le persone con lo stesso cognome formano una galassia, le famiglie grandi un ammasso di galassie;
le stelle sono legate dalle parentele (genitori e figli, coniugi, fratelli).

**Guardalo online:** https://kingpaic.github.io/memory-firmament/

- circa 500.000 persone, 195.952 galassie di cognome e 308.774 stelle sole
- cerca un nome o un cognome, entra in una famiglia, clicca una stella per vederne i legami
- la barra del tempo fa nascere il cielo anno per anno
- ogni vista ha un link da condividere

## Fonti dei dati

Solo fonti aperte, unite dagli script in `tools/`:

- [Wikidata](https://www.wikidata.org/) (CC0)
- [GND, Deutsche Nationalbibliothek](https://www.dnb.de/gnd) (CC0)
- Cross-verified database of notable people, Laouenan et al. 2022 (Scientific Data)
- [Pantheon](https://pantheon.world/), MIT Media Lab

I dati in `data/cosmo/` derivano da queste fonti e restano sotto le loro licenze; chi li riusa
deve citarle.

## Avviarlo in locale

```
py -m http.server 5317
```

poi apri http://localhost:5317/?dati=cosmo

## Rigenerare i dati

```
py tools/wikidata.py; py tools/gnd.py; py tools/unisci.py
py tools/cosmo.py
node tools/cosmo_layout.mjs
```

## Licenza

Codice: MIT (vedi `LICENSE`). Dati: le licenze delle fonti sopra.
