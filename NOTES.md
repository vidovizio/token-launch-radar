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

### v4: Fitted Log-Linear + Cat Blend + Chain Count
- Value model: global log-linear fit (log mcap = a + b·log TVL) with geometric category blend (k=0), growth factor (0.4), maturity factor, chain count factor (0.02)
- Hyperparameters from deterministic 5-fold CV (seed 20261214): k=0, growth=0.4, chain=0.02
- Terms gated by dual held-out tests (LOO + walk-forward) against v3 baseline:
  - v3 baseline: LOO=0.6294, WF=0.5227 (median |log10|)
  - Chain count factor: LOO=0.6113 (Δ -0.0181), WF=0.5141 (Δ -0.0085) — **PASS ✓**
  - Per-category growth/k, TVL buckets, additive blend, tighter/looser winsorization, cat maturity, combinations — all FAIL
  - Stopped after 6 successive failures to improve BOTH gates
- **Final model metrics**: 129 peer records (128 scored); k=0, growth weight=0.4, chain weight=0.02; median |log10 error|=0.4847; within 2x=35.9%; within 5x=68.0%
- Integrity: all 758 protocols accounted; 264 pre-token ranked; farm plans cost-priced; byte-identical deterministic output

### v6: L1 (Median) Regression Fits + Asymmetric Growth (current)
- Value model: same architecture as v4, but the global and per-category
  log-linear fits are **L1 (least absolute deviation) regressions** fitted
  offline by IRLS (eps=0.02) instead of OLS — the bench metric is a median
  absolute log error, and the L1 fit optimises that quantity directly.
  Fitted coefficients ship as constants; nothing is fitted at run time.
- Growth factor is **asymmetric**: weight 0.05 on 7d TVL gains, 0.5 on 7d
  TVL declines (CV-selected); blend k=0, maturity and chain-count (0.02)
  factors unchanged from v4.
- Gated against v4 on the project's own bench (re-measured first: v4
  LOO=0.6113, WF=0.5141, reproduced exactly):
  - L1 fit alone: LOO=0.5839 (Δ -0.0274), WF=0.5089 (Δ -0.0052) — **PASS ✓**
  - L1 eps refined {0.005…0.05}: LOO=0.5715, WF=0.4965 — **PASS ✓**
  - L1 + asymmetric growth: LOO=0.5679 (Δ -0.0434 vs v4), WF=0.4855
    (Δ -0.0286 vs v4) — **PASS ✓, adopted**
  - Everything else failed at least one gate (see gating summary below);
    iteration stopped after 8 successive failures past the adoption.
- **Final model metrics**: 129 peer records (128 scored); k=0, growth
  +0.05/-0.5, chain weight=0.02; median |log10 error|=0.3647;
  within 2x=42.2%; within 5x=71.1%; 5-fold CV median=0.4195 (v4: 0.4902)
- Integrity: all 758 protocols accounted; 264 pre-token ranked; farm plans
  cost-priced; board rows byte-identical across runs; every board implied
  value cross-checked against the bench's independent prediction path
  (264/264 exact).

## Term Gating Summary (v6, vs v4 gates LOO=0.6113 / WF=0.5141)

| Candidate | LOO | WF | Kept |
|-----------|-----|-----|------|
| Huber robust fit | 0.5969 | 0.5245 | ✗ (WF) |
| **L1 robust fit** | **0.5839** | **0.5089** | ✓ |
| Category offset (replace blend) | 0.6062 | 0.5638 | ✗ (WF) |
| Category offset (add on blend) | 0.6050 | 0.5379 | ✗ (WF) |
| Ratio-median ensemble | 0.6136 | 0.5129 | ✗ (LOO) |
| Asymmetric growth (on OLS) | 0.6108 | 0.5637 | ✗ (WF) |
| Chain factor, sqrt shape | 0.6062 | 0.5095 | pass vs v4, dominated by L1 |
| Chain weight, finer grid | 0.6080 | 0.5727 | ✗ (WF) |
| Fit set excluding CEX | 0.6134 | 0.5362 | ✗ (both) |
| Blend cap / fractional k | 0.6236 | 0.5141 | ✗ (LOO) |
| Hinge global fit | 0.6101 | 0.5428 | ✗ (WF) |
| Maturity shape tuned | 0.6419 | 0.5566 | ✗ (both) |
| L1 + eps refined | 0.5715 | 0.4965 | ✓ |
| **L1 + asymmetric growth** | **0.5679** | **0.4855** | ✓ final |
| L1 + ratio ensemble | 0.5550 | 0.5961 | ✗ (WF) |
| L1 + finer chain grid | 0.5695 | 0.5304 | ✗ (WF) |
| L1 + sqrt chain shape | 0.5726 | 0.4832 | ✗ (LOO vs final) |
| L1 + exclude CEX | 0.5669 | 0.5003 | ✗ (WF vs final) |
| L1 + category offset (add) | 0.5609 | 0.5455 | ✗ (WF) |
| L1 + hinge | 0.5821 | 0.6949 | ✗ (WF) |
| L1 + maturity tuned | 0.5791 | 0.5040 | ✗ (vs final) |
| L1 + asym + refined eps | 0.5657 | 0.4864 | ✗ (WF vs final, by 0.0009) |
| L1 + asym + sqrt chain | 0.5696 | 0.4817 | ✗ (LOO vs final) |

**Final selection**: L1 fits (eps=0.02) + geometric blend k=0 + asymmetric
growth (+0.05 / -0.5) + maturity + chain count 0.02.

## Key Design Decisions
- Every feature term passed two held-out tests (LOO + walk-forward); failing terms discarded.
- 758 protocols all included (none dropped silently); pre-token get predicted implied value with category blend.
- Farm verdicts use per-hour net cost accounting with explicit airdrop capture assumptions (documented in each row).
- Integrity strip published in board.json showing data gaps (113 listed_at null, 4 change_7d null, 15 mcap_usd=0).
- Deterministic: same input → byte-identical output; no clock reads, no randomness; hardcoded fitted parameters.
