# Python Tools in `tools/`

This folder contains all the Python scripts used to download open data sources, parse raw records, clean and merge them, layout the 3D universe, and pack the data into optimized SQLite (`.db3`) databases for the web application.

## Core Runtime & Verification Scripts

- **`db3.py`**
  - **Purpose:** Packs JSON intermediates (`entita.json`, `p/*.json`, `posizioni.json`) into the final runtime SQLite databases (`data/cosmo/db3/index.db3` and chunks `data/cosmo/db3/p/NNNN.db3`).
  - **Details:** Uses gzip compression (level 9) inside BLOB columns for the bulk data. Enforces strict global deduplication using `blake2b` hashes and SQLite `UNIQUE` constraints.
  - **Usage:** `py tools/db3.py`

- **`verifica_db3.py`**
  - **Purpose:** Validates the structural and logical integrity of the runtime `.db3` files.
  - **Details:** Supports both legacy JSON-comparison mode and a robust **autonomous standalone mode** (`verifica_autonoma()`) that inspects index metadata, chunk sequence, gzip integrity, required fields (`id`, `nome`, `morte`, `luogo`), galaxy counts, and global uniqueness without needing JSON intermediates.
  - **Usage:** `py tools/verifica_db3.py`

## Merge & Layout Pipeline

- **`cosmo.py`**
  - **Purpose:** Reads open-data base people (`data/unite_persone.csv`) and scrapers' CSV outputs from `scrap/`, normalizes names/dates, applies merge deduplication rules, and generates `data/cosmo/entita.json` and chunked `data/cosmo/p/*.json`.
  - **Usage:** `py tools/cosmo.py`

- **`cosmo_layout.mjs`** (Node.js)
  - **Purpose:** Computes 3D coordinates for all galaxies, clusters, and lone stars using `data/cosmo/entita.json` and `data/cosmo/centri.json`.
  - **Output:** Writes `data/cosmo/posizioni.json` (used by runtime and `db3.py`).
  - **Usage:** `node tools/cosmo_layout.mjs`

- **`common.py`**
  - **Purpose:** Shared utility module for HTTP requests with exponential backoff (handling HTTP 429 and 5xx errors), file downloads, directory creation (`ensure`), JSON helpers, and logging.

## Open-Data Source Converters & Base Builders

- **`unisci.py`**
  - **Purpose:** Merges open biographical datasets (`pantheon_persone.csv`, `crossver_persone.csv`, `gnd_persone.csv`) into a single deduplicated `data/unite_persone.csv`.
  - **Usage:** `py tools/unisci.py`

- **`wikidata.py`**
  - **Purpose:** Queries the Wikidata SPARQL endpoint for deceased Italian figures across specified year ranges (CC0 license).
  - **Output:** `data/wikidata_persone.csv`, `data/wikidata_legami.csv`.
  - **Usage:** `py tools/wikidata.py [anno_da] [anno_a]`

- **`wikidata_legami.py`**
  - **Purpose:** Fetches family relations (parents, spouses, children, siblings) in bulk from the Wikidata QLever endpoint.
  - **Output:** `data/wikidata_legami.csv`.
  - **Usage:** `py tools/wikidata_legami.py`

- **`gnd.py`**
  - **Purpose:** Downloads and parses the German National Library (DND) GND EntityFacts NDJSON dump (`entityfacts.ndjson.gz`) for deceased persons and family relations.
  - **Output:** `data/gnd_persone.csv`, `data/gnd_legami.csv`.
  - **Usage:** `py tools/gnd.py`

- **`elenchi_aperti.py`**
  - **Purpose:** Downloads and normalizes open notable people datasets (Pantheon MIT Media Lab and Cross-verified database by Laouenan et al.).
  - **Output:** `data/pantheon_persone.csv`, `data/crossver_persone.csv`.
  - **Usage:** `py tools/elenchi_aperti.py`

- **`paesi.py`**
  - **Purpose:** Country name normalization library mapping localized names, abbreviations, and aliases to ISO 3166-1 alpha-2 country codes (e.g. `'Germania' -> 'DE'`) along with centroid coordinates (`CENTRO`) used for positioning.

- **`firmamento.py`**
  - **Purpose:** Core data processing library containing helper functions for date normalization (`norm_date`), surname key extraction (`surname_key`), family clustering (`by_family`), and CSV parsing.

- **`rebuild_unite.py`**
  - **Purpose:** Utility script to reconstruct `data/unite_persone.csv` from existing Cosmo chunk JSONs if needed.
  - **Usage:** `py tools/rebuild_unite.py`

## Typical Execution Order (Full Build from Raw Data)

```bash
# 1. Download/build base open datasets
py tools/wikidata.py
py tools/wikidata_legami.py
py tools/gnd.py
py tools/elenchi_aperti.py
py tools/unisci.py

# 2. Merge base data and cemetery CSVs into JSON intermediates
py tools/cosmo.py

# 3. Compute 3D galaxy layouts
node tools/cosmo_layout.mjs

# 4. Pack everything into optimized SQLite runtime databases
py tools/db3.py

# 5. Verify database integrity
py tools/verifica_db3.py
```
