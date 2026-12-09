[![make.fun · token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/vidovizio/token-launch-radar/rank.svg)](https://make.fun/bounty/token-radar-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/vidovizio/token-launch-radar/reward.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)

# token-radar-01 — Token Launch Radar

A token launch radar that ranks 758 pre-token DeFi protocols by **implied launch value** derived from fitted peer multiples (category-shrunk, growth-adjusted, maturity-tilted), combined with a **token-issuance odds model** (category base rate + watchlist signal, validated by cross-validated log-loss). Every protocol is accounted; none silently dropped.

## Features
- **Value model**: Peer mcap/TVL multiples winsorized, shrunk by category (k=10), with growth (7d TVL Δ) and maturity (days since listed) tilts — terms gated by **both** blind-miss (LOO) and walk-forward (time split) improvement.
- **Odds model**: P(token) by category + watchlist membership (40/40 slug-matched), shrunk toward global 55% base rate — watchlist term validated by 5-fold CV log-loss improvement.
- **Expected value** = Implied Value × Odds — ranks by risk-adjusted launch potential.
- **Cost-based farm plans**: Per-protocol step list with gas/opportunity cost, net $/hr verdict.
- **Integrity strip**: Unknowns declared (113 missing listed_at, 4 missing change_7d, 15 zero mcap, source field missing).
- **Dashboard**: Dark radar theme, filterable/sortable board, detail modal with farm verdict.

## Quick Start
```bash
# Generate board.json
MAKEFUN_OUTPUT_DIR=out npx tsx main.ts

# Open dashboard (serves out/board.json)
npx serve dashboard -p 3000
# Then open http://localhost:3000
```

## Competition
Built for **make.fun token-radar-01** ($1,325 prize, closes 2026-12-14 17:00 WIB).
Previous entry (vidovizio/token-launch-radar) ranked 13,906 / 22,932.

## License
MIT — see [LICENSE](LICENSE).