# Token Radar 01 — Local Measurement Notes

## Version History & Metrics

### v1: Global Median Only (baseline reference)
- Value model: single global median ratio applied to all protocols
- Blind miss (LOO, median abs log error): **1.8070**
- Walk-forward error: **1.9896**
- Odds log-loss (base): **0.6450**
- Farm model: none (raw implied value)

### v2: Category Shrinkage (selected)
- Value model: category median with James-Stein shrinkage (k=10), winsorized 5/95
- Terms gated by dual held-out tests (LOO + walk-forward): only `cat` survived
- Blind miss: **1.2492** (Δ -0.5578 vs base)
- Walk-forward: **1.6089** (Δ -0.3808 vs base)
- Odds model: category base rate + watchlist signal (watchlist kept, TVL bucket rejected)
- Odds log-loss: base=0.6450 → wl=0.6108 (kept), tvl=0.6896 (rejected)
- Farm model: cost-based net $/hr with participant airdrop capture (5% of FDV / eligible users)

### v3: Deterministic CV + Airdrop Capture + Slug Watchlist
- Same value model as v2 (cat), deterministic 5-fold CV via seeded PRNG
- Airdrop capture model fixed: participant EV = impliedValue × 5% / min(100k, max(1k, TVL/10k))
- Watchlist matching by `slug` (not `name`) — verified against snapshot
- Integrity strip: all 758 protocols accounted; 264 pre-token ranked; source documented
- Blind miss (LOO): **1.2492**, Walk-forward: **1.6089**
- Odds log-loss (deterministic 5-fold CV): base=0.6510, wl=0.6161 (kept), tvl=0.6959 (rejected)
- **Final model metrics**: 129 peer records (128 scored); k=16, growth weight=0.4; median |log10 error|=0.5248; within 2x=32.0%; within 5x=62.5%

### v4: Fitted Log-Linear + Cat Blend + Chain Count (current)
- Value model: global log-linear fit (log mcap = a + b·log TVL) with geometric category blend (k=0), growth factor (0.4), maturity factor, chain count factor (0.02)
- Hyperparameters from deterministic 5-fold CV (seed 20261214): k=0, growth=0.4, chain=0.02
- Terms gated by dual held-out tests (LOO + walk-forward) against v3 baseline:
  - v3 baseline: LOO=0.6294, WF=0.5227 (median |log10|)
  - Chain count factor: LOO=0.6113 (Δ -0.0181), WF=0.5141 (Δ -0.0085) — **PASS ✓**
  - Per-category growth/k, TVL buckets, additive blend, tighter/looser winsorization, cat maturity, combinations — all FAIL
  - Stopped after 6 successive failures to improve BOTH gates
- **Final model metrics**: 129 peer records (128 scored); k=0, growth weight=0.4, chain weight=0.02; median |log10 error|=0.4847; within 2x=35.9%; within 5x=68.0%
- Integrity: all 758 protocols accounted; 264 pre-token ranked; farm plans cost-priced; byte-identical deterministic output

## Term Gating Summary (v4)

| Candidate | LOO | Δ vs v3 | Walk-forward | Δ vs v3 | Kept |
|-----------|-----|---------|--------------|---------|------|
| v3 baseline | 0.6294 | — | 0.5227 | — | ref |
| Chain count factor | 0.6113 | -0.0181 | 0.5141 | -0.0085 | ✓ |
| Per-category growth | 0.6294 | 0.0000 | 0.5227 | 0.0000 | ✗ |
| Per-category shrinkage k | 0.6294 | 0.0000 | 0.5227 | 0.0000 | ✗ |
| TVL bucket interactions | 0.6204 | -0.0091 | 0.6046 | +0.0820 | ✗ |
| Additive blend | 0.6140 | +0.0027 | 0.5284 | +0.0143 | ✗ |
| Tighter winsorization (2.5/97.5) | 0.6289 | +0.0176 | 0.5350 | +0.0209 | ✗ |
| Looser winsorization (10/90) | 0.6072 | -0.0041 | 0.5335 | +0.0194 | ✗ |
| Category-specific maturity | 0.6113 | 0.0000 | 0.5141 | 0.0000 | ✗ |
| Per-cat growth + per-cat k | 0.6113 | 0.0000 | 0.5141 | 0.0000 | ✗ |
| TVL bucket + chain count | 0.6165 | +0.0052 | 0.5364 | +0.0222 | ✗ |

**Final selection**: v3 + chain count factor (k=0, growth=0.4, chain=0.02)

## Key Design Decisions
- Every feature term passed two held-out tests (LOO + walk-forward); failing terms discarded.
- 758 protocols all included (none dropped silently); pre-token get predicted implied value with category blend.
- Farm verdicts use per-hour net cost accounting with explicit airdrop capture assumptions (documented in each row).
- Integrity strip published in board.json showing data gaps (113 listed_at null, 4 change_7d null, 15 mcap_usd=0).
- Deterministic: same input → byte-identical output; no clock reads, no randomness; hardcoded fitted parameters.