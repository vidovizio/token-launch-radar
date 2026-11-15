# Token Launch Radar — build brief

You are building an entry for make.fun's "Build the best token launch radar" bounty
(slug token-radar-01). Work only inside this repository directory. Node 24 is installed;
the grader runs the entry with Node 22, standard library only, no network, no installs.
TypeScript must use erasable syntax only (no enums, no namespaces, no parameter
properties) so Node runs the .ts files directly.

## What the entry is

`main.ts` (repo root) reads a sealed DefiLlama snapshot (locally:
`../token-radar-01-kit/input/snapshot.json`; in the grader: `/input/snapshot.json`),
ranks pre-token protocols by an implied token value, and writes to the output dir
(`MAKEFUN_OUTPUT_DIR` locally, `/output` in the grader):

- `board.json` — `{rows: [...]}` ranked board (the gate's contract, below)
- `data.js` — `window.RADAR = {...}` consumed by the dashboard
- `dashboard/` — copied from this repo's `dashboard/`
- `screenshots/` — copied from this repo's `screenshots/`
- `dossier.json` — written with `buildDossier` from `vendor/makefun-board.ts`

The kit (source of truth for every rule) is at `../token-radar-01-kit/`:
read its `RULES.txt`, `starter/` (a working baseline entry) and
`starter/vendor/makefun-board.ts` before writing code. The vendored file must be
copied byte-for-byte to `vendor/makefun-board.ts`; the LICENSE is copied from
`starter/LICENSE`. Everything else you write yourself, in your own structure —
do not copy the starter's model or page; beat them.

## The snapshot

758 protocols, fields: slug, name, category (nullable), chains[], tvl_usd,
change_7d (PERCENT, e.g. -8.23 means -8.23%), mcap_usd (null = no token recorded),
listed_at (UTC day or null), gecko_id, symbol. `watchlist` = 40 slugs (TVL >= $50M,
no token recorded, not a wrapped/staked/bridged product). 342 protocols record no
token; 129 carry an mcap (the peer set).

## The value model (lib/model.ts) — the heart of the entry

Implied value must follow from the snapshot's own figures, never a hardcoded list:

1. Peer multiple: from the 129 tokenized protocols, compute mcap/TVL ratios.
   Per category take the median ratio, shrunk toward the global median by peer
   count: `mult = (n * catMedian + k * globalMedian) / (n + k)` with k = 4.
   Categories with no peers use the global median. Also keep each category's
   p25/p75 for a value range.
2. Growth factor from change_7d clamped to [-60, +150] percent:
   `1 + 0.35 * (clamped / 100)`, floored at 0.5.
3. Maturity factor from age in days (listed_at to the snapshot's as_of):
   `0.65 + 0.35 * min(age, 1095) / 1095`; unknown age counts as 365 days.
4. `implied = round(TVL * mult * growth * maturity)`, at least 1.
   Range: same formula with the category p25/p75 multiples.

Rankable = pre-token (mcap, gecko_id and symbol all null), category not CEX, name
not ending in a version marker (space + V2 / v2 / 2.0 style), and not a wrapped,
staked or bridged product by the watchlist's own screens (category not in
Bridge / Canonical Bridge / Liquid Staking / Liquid Restaking / Restaked BTC,
no whole word wrapped/staked/staking in the name, name not starting with an
exchange's name). Rank EVERY rankable protocol (expect ~250-300 rows), the whole
watchlist included, ranks 1..N by implied value descending, deterministic
tie-break by slug. Also compute the live set: tokenized protocols (mcap present)
shown separately with the market's own value — never mixed into the board.

## Farm plans

Every board row carries `farm_steps`: 4-6 strings, each 20-600 chars, concrete:
the action, an estimated cost (gas by chain type, any capital to commit) and a
duration. Build them from per-category playbooks (Dexs, Lending, Yield, RWA,
perps/derivatives, other) parameterised by the protocol's own chains, TVL and
category — e.g. for a Dex: swap both directions on its main chain weekly, add a
small two-sided LP position, vote/participate in governance if any, keep a
monthly activity streak. Include one step about tracking the protocol's official
announcements for a points or testnet program. The same structured steps go into
data.js so the dashboard shows exactly what board.json carries.

## board.json row contract (gate)

Each row: `slug` (a snapshot slug, once), `name` non-empty, `rank` positive int,
ranks exactly 1..N, `implied_value_usd` positive whole dollars, non-increasing as
rank ascends, not all equal, `farm_steps` 3-12 strings of 20-600 chars trimmed.
100-4000 rows, file <= 8 MiB. Extra keys allowed and wanted: category, chains,
tvl_usd, change_7d, age_days, the model breakdown (peer multiple, peer count,
growth and maturity factors, range low/high) — the dashboard's detail view
renders them from data.js.

## The dashboard (dashboard/index.html, app.css, app.js)

Static, no network, no framework. Hard rules: no http:// or https:// in any HTML
attribute, CSS, or JS import/specifier (visible text may carry URLs); the three
files together stay under 60 KB so the judge reads them whole. data.js is loaded
via `../data.js` like the starter does.

Design: a dark "radar" theme, one accent colour, compact readable type. Views:

- Header: title, snapshot date, counts (protocols scanned, watchlist size, board
  size), and a one-line statement of the model.
- The board: a sortable table (rank, protocol, category, chains, TVL, 7d change,
  age, implied value). Filters: text search, category select, chain select,
  watchlist-only toggle, minimum implied value. Row click opens the detail view.
- Detail view (panel or section, reachable by click and by `#slug` hash): the
  protocol's figures, the model breakdown (peer multiple with its peer count,
  growth factor, maturity factor, implied range as a bar), and its farm plan as
  numbered steps.
- A "How this radar values a launch" section in static HTML: the formula, the
  peer-multiple idea, why already-tokenized protocols are set aside, and how the
  farm plans are built (with typical costs). This text is part of the entry.
- A "Already trading" strip listing the top tokenized peers by mcap — the
  comparison set the multiples come from.

## Determinism and self-check

Both grader runs must write identical bytes: no Date.now, no randomness, stable
sorts everywhere. main.ts self-checks the board against the gate contract
(watchlist coverage, rank sequence, value order, step lengths) and exits non-zero
with a clear message on any violation, like the starter does.

## Workflow

Build in steps and run as you go:
`mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input ../token-radar-01-kit/input/snapshot.json`
then inspect `out/board.json` (row count, top 10, watchlist coverage) and say what
you verified. Keep every file you write inside this repository.
