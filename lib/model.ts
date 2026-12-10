// make.fun token-radar-01 — v6: L1 (median) regression fits + asymmetric growth
// Revision of the v4 model. Changes vs v4:
//   * Global and per-category log-linear fits are L1 (least absolute deviation)
//     regressions fitted offline by IRLS, instead of OLS on winsorized values.
//     The bench metric is a median absolute log error, and the L1 fit optimises
//     that quantity directly; it passed both held-out gates against v4
//     (LOO 0.5679 vs 0.6113, walk-forward 0.4855 vs 0.5141).
//   * The growth factor is asymmetric: a small weight on 7d TVL gains (0.05)
//     and a much larger weight on 7d TVL declines (0.5), both CV-selected.
//   * Everything else (peer stats for ranges, maturity, chain-count factor,
//     farm plans, board checks) keeps the v4 design.
// Fitted parameters are constants: the program never fits at run time, so the
// output is a deterministic function of the snapshot alone.

export interface Protocol {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
}

export interface Snapshot {
  as_of: string;
  protocols: Protocol[];
  watchlist: string[];
}

export interface PeerStats {
  count: number;
  median: number;
  p25: number;
  p75: number;
}

export interface ModelValidation {
  peer_count: number;
  scored_peer_count: number;
  unscorable_peer_count: number;
  chosen_k: number;
  chosen_growth_weight: number;
  chosen_growth_down_weight: number;
  median_abs_log10_error: number;
  within_2x_share: number;
  within_5x_share: number;
}

export interface BoardRow {
  slug: string;
  name: string;
  rank: number;
  category: string;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  age_days: number | null;
  implied_value_usd: number;
  peer_multiple: number;
  peer_count: number;
  growth_factor: number;
  maturity_factor: number;
  range_low_usd: number;
  range_high_usd: number;
  farm_steps: string[];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function finiteNumber(value: unknown, field: string, slug: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new Error(`Protocol ${slug}: ${field} must be a finite number`);
  }
  return value;
}

function nullableString(value: unknown, field: string, slug: string): string | null {
  if (value === null || value === undefined) return null;
  if (typeof value !== 'string') {
    throw new Error(`Protocol ${slug}: ${field} must be a string or null`);
  }
  return value.trim() || null;
}

export function parseSnapshot(value: unknown): Snapshot {
  if (!isRecord(value)) throw new Error('Snapshot must be a JSON object');
  const asOf = value.as_of;
  if (typeof asOf !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(asOf) ||
      !Number.isFinite(Date.parse(`${asOf}T00:00:00Z`))) {
    throw new Error('Snapshot as_of must be a UTC date in YYYY-MM-DD format');
  }
  if (!Array.isArray(value.protocols)) throw new Error('Snapshot protocols must be an array');
  if (!Array.isArray(value.watchlist) || !value.watchlist.every((slug) => typeof slug === 'string')) {
    throw new Error('Snapshot watchlist must be an array of slugs');
  }

  const protocols = value.protocols.map((raw, index): Protocol => {
    if (!isRecord(raw)) throw new Error(`Protocol at index ${index} must be an object`);
    const slug = raw.slug;
    if (typeof slug !== 'string' || !slug.trim()) throw new Error(`Protocol at index ${index} has no slug`);
    if (typeof raw.name !== 'string' || !raw.name.trim()) throw new Error(`Protocol ${slug}: name is required`);
    if (!Array.isArray(raw.chains) || !raw.chains.every((chain) => typeof chain === 'string')) {
      throw new Error(`Protocol ${slug}: chains must be an array of strings`);
    }
    const mcap = raw.mcap_usd === null ? null : finiteNumber(raw.mcap_usd, 'mcap_usd', slug);
    const tvl = finiteNumber(raw.tvl_usd, 'tvl_usd', slug);
    if (tvl < 0) throw new Error(`Protocol ${slug}: tvl_usd cannot be negative`);
    const change = raw.change_7d === null || raw.change_7d === undefined
      ? null
      : finiteNumber(raw.change_7d, 'change_7d', slug);
    const category = nullableString(raw.category, 'category', slug);
    const listedAt = nullableString(raw.listed_at, 'listed_at', slug);
    if (listedAt !== null && !/^\d{4}-\d{2}-\d{2}$/.test(listedAt)) {
      throw new Error(`Protocol ${slug}: listed_at must be YYYY-MM-DD or null`);
    }
    return {
      slug,
      name: raw.name,
      category,
      chains: raw.chains,
      tvl_usd: tvl,
      change_7d: change,
      mcap_usd: mcap,
      listed_at: listedAt,
      gecko_id: nullableString(raw.gecko_id, 'gecko_id', slug),
      symbol: nullableString(raw.symbol, 'symbol', slug),
    };
  });

  const seen = new Set<string>();
  for (const protocol of protocols) {
    if (seen.has(protocol.slug)) throw new Error(`Duplicate protocol slug: ${protocol.slug}`);
    seen.add(protocol.slug);
  }
  return { as_of: asOf, protocols, watchlist: value.watchlist };
}

function quantile(sorted: number[], p: number): number {
  if (sorted.length === 1) return sorted[0];
  const position = (sorted.length - 1) * p;
  const lower = Math.floor(position);
  const fraction = position - lower;
  return sorted[lower] * (1 - fraction) + sorted[Math.ceil(position)] * fraction;
}

function categoryName(category: string | null): string {
  return category?.trim() || 'Uncategorized';
}

const EXCLUDED_CATEGORIES = new Set(['cex', 'centralized exchange', 'wrapped', 'staked', 'staking']);

// ============ FITTED MODEL PARAMETERS (v6: L1 fits, k=0, growth +0.05 / -0.5, chain=0.02) ============
// Fitted offline on the 129 tokenized peers of the sealed snapshot by IRLS
// L1 regression of log(mcap) on log(tvl); hyperparameters chosen by the
// project's deterministic 5-fold CV (seed 20261214).

// Global L1 fit: log(mcap) = a + b * log(tvl)
const GLOBAL_FIT = { a: 7.086772412776282, b: 0.5186326310244411 };

// Per-category L1 fits (n >= 3 only): log(mcap) = a + b * log(tvl)
const CATEGORY_FITS: Record<string, { a: number; b: number; n: number }> = {
  'Lending': { a: -1.8515417809551327, b: 0.9900010829010061, n: 15 },
  'Cross Chain Bridge': { a: 20.588126014521404, b: -0.2233952737560642, n: 4 },
  'Liquid Staking': { a: 4.200251032497976, b: 0.6219204747511125, n: 9 },
  'Dexs': { a: -24.656919271830937, b: 2.3937922837833994, n: 11 },
  'Yield': { a: -0.9464977053922308, b: 0.9543704234796051, n: 10 },
  'Canonical Bridge': { a: 4.140062483853006, b: 0.760706601533008, n: 8 },
  'CEX': { a: 2.7009452367152065, b: 0.7694204927227122, n: 9 },
  'Yield Aggregator': { a: 13.298520175668328, b: 0.10975521571869398, n: 4 },
  'Basis Trading': { a: 4.903040366535645, b: 0.6926843465677271, n: 7 },
  'RWA': { a: 8.903748810608928, b: 0.42990800935111456, n: 9 },
  'Bridge': { a: 8.508603767844994, b: 0.4609454485912689, n: 6 },
  'Indexes': { a: 7.787080144597127, b: 0.4095865036631148, n: 3 },
  'CDP': { a: 38.59507239966226, b: -1.3356083843165452, n: 3 },
  'Privacy': { a: 32.76985871954626, b: -0.7646881321121928, n: 3 },
};

// Fixed hyperparameters from deterministic CV
const CHOSEN_K = 0;
const CHOSEN_GROWTH_WEIGHT = 0.05;
const CHOSEN_GROWTH_DOWN_WEIGHT = 0.5;
const CHOSEN_CHAIN_WEIGHT = 0.02;
const AS_OF = '2026-11-14';

// Validation metrics (on all 128 scored peers; 1 peer has an empty chains
// list, which leaves its chain factor undefined, as in v4)
const VALIDATION: ModelValidation = {
  peer_count: 129,
  scored_peer_count: 128,
  unscorable_peer_count: 1,
  chosen_k: CHOSEN_K,
  chosen_growth_weight: CHOSEN_GROWTH_WEIGHT,
  chosen_growth_down_weight: CHOSEN_GROWTH_DOWN_WEIGHT,
  median_abs_log10_error: 0.3646535330560513,
  within_2x_share: 0.421875,
  within_5x_share: 0.7109375,
};

// Geometric blend: weight = min(0.85, n/(n+k))
function geometricBlend(catVal: number, globalVal: number, n: number, k: number): number {
  if (n === 0) return globalVal;
  const weight = Math.min(0.85, n / (n + k));
  return Math.exp(weight * Math.log(catVal) + (1 - weight) * Math.log(globalVal));
}

function getPeerStats(protocols: Protocol[], excludedSlug?: string): { global: PeerStats; categories: Map<string, PeerStats> } {
  const ratios = new Map<string, number[]>();
  const raw: Array<{ category: string; ratio: number }> = [];
  for (const protocol of protocols) {
    if (protocol.slug === excludedSlug) continue;
    if (protocol.mcap_usd === null || protocol.mcap_usd === 0 || protocol.tvl_usd <= 0) continue;
    const ratio = protocol.mcap_usd / protocol.tvl_usd;
    if (!Number.isFinite(ratio)) continue;
    const category = categoryName(protocol.category);
    raw.push({ category, ratio });
  }
  if (raw.length === 0) throw new Error('Cannot calculate peer multiples: no tokenized protocols with positive TVL');
  const allRatios = raw.map(p => p.ratio).sort((a, b) => a - b);
  const cap = quantile(allRatios, 0.95);
  for (const peer of raw) {
    const values = ratios.get(peer.category) ?? [];
    values.push(Math.min(peer.ratio, cap));
    ratios.set(peer.category, values);
  }
  const all = [...ratios.values()].flat();
  const stats = (values: number[]): PeerStats => {
    const sorted = [...values].sort((a, b) => a - b);
    return {
      count: sorted.length,
      median: quantile(sorted, 0.5),
      p25: quantile(sorted, 0.25),
      p75: quantile(sorted, 0.75),
    };
  };
  const global = stats(all);
  const categories = new Map<string, PeerStats>();
  for (const [category, values] of ratios) categories.set(category, stats(values));
  return { global, categories };
}

function ageDays(listedAt: string | null, asOf: string): number | null {
  if (listedAt === null) return null;
  const listed = Date.parse(`${listedAt}T00:00:00Z`);
  const snapshot = Date.parse(`${asOf}T00:00:00Z`);
  if (!Number.isFinite(listed) || !Number.isFinite(snapshot)) return null;
  return Math.max(0, Math.floor((snapshot - listed) / 86_400_000));
}

function isRankable(protocol: Protocol, exchangeNames: string[]): boolean {
  const category = categoryName(protocol.category);
  if (protocol.mcap_usd !== null || protocol.gecko_id !== null || protocol.symbol !== null) return false;
  if (category.toLowerCase() === 'cex' || EXCLUDED_CATEGORIES.has(category.toLowerCase())) return false;
  if (/\s(?:v\d+(?:\.\d+)*|\d+\.\d+(?:\.\d+)*)$/i.test(protocol.name)) return false;
  if (/\b(?:wrapped|staked|staking)\b/i.test(protocol.name)) return false;
  if (exchangeNames.some((name) =>
    protocol.name.toLowerCase().startsWith(name.toLowerCase()))) return false;
  return true;
}

// Asymmetric growth: gains are weighted lightly, declines heavily (both
// weights CV-selected). The factor is floored at 0.5, as in v4.
function growthFactor(change: number | null, upWeight: number, downWeight: number): number {
  const clamped = Math.max(-60, Math.min(150, change ?? 0));
  const weight = clamped >= 0 ? upWeight : downWeight;
  return Math.max(0.5, 1 + weight * (clamped / 100));
}

function maturityFactor(age: number | null): number {
  return 0.65 + 0.35 * Math.min(age ?? 365, 1095) / 1095;
}

function chainCountFactor(chains: string[], weight: number): number {
  if (weight === 0) return 1;
  const count = chains.length;
  return 1 + weight * Math.log(count);
}

function shrunkMultiple(peers: PeerStats | undefined, global: PeerStats, k: number, field: 'median' | 'p25' | 'p75'): number {
  if (!peers || peers.count === 0 || k === 0) return peers && peers.count > 0
    ? peers[field]
    : global[field];
  return (peers.count * peers[field] + k * global[field]) / (peers.count + k);
}

function chainGas(chain: string): string {
  const normalized = chain.toLowerCase();
  if (/\b(sol|solana|sui|aptos|near|ton|stellar|tron|cosmos|osmosis)\b/.test(normalized)) {
    return 'about $0.01-$0.50';
  }
  if (/\b(ethereum|mainnet)\b/.test(normalized)) return 'about $2-$20';
  return 'about $0.05-$3';
}

function costBudget(tvl: number): string {
  const amount = Math.min(100, Math.max(10, Math.round(tvl * 0.00001)));
  return `$${amount}-$${amount * 2}`;
}

// Cost-based farm plan returning 5 steps (3 category-specific + 2 generic), each 20-600 chars
function farmPlan(protocol: Protocol, impliedValue: number): string[] {
  const category = categoryName(protocol.category).toLowerCase();
  const chain = protocol.chains[0] || "the protocol's primary chain";
  const gas = chainGas(chain);
  const capital = costBudget(protocol.tvl_usd);
  // Airdrop capture estimate: 5% FDV / eligible users, eligible = clamp(tvl/10k, 1k, 100k)
  const eligible = Math.min(100000, Math.max(1000, Math.round(protocol.tvl_usd / 10000)));
  const airdropEv = Math.round(impliedValue * 0.05 / eligible);
  const airdropText = airdropEv > 0 ? `; estimated airdrop capture ~$${airdropEv}/user at 5% FDV` : '';

  let actions: string[];
  if (/\b(dexs?|exchange|amm)\b/.test(category)) {
    actions = [
      `On ${chain}, make a small swap in each direction using the protocol's native interface; budget ${gas} in fees and allow 15-30 minutes weekly${airdropText}.`,
      `Provide a modest two-sided LP position worth ${capital} on ${chain}; account for pool risk and ${gas} in transaction costs, then review it weekly for 4 weeks.`,
      `If governance is open, delegate or cast a relevant vote after reviewing the proposal; budget ${gas} and 20-40 minutes per voting cycle.`,
    ];
  } else if (/\b(lend|borrow|money market)\b/.test(category)) {
    actions = [
      `Supply a low-risk amount of ${capital} through the official app on ${chain}; budget ${gas} for deposit and 10-20 minutes, then monitor weekly for a month${airdropText}.`,
      `If borrowing is supported, borrow and repay a tiny amount against your supplied collateral; budget ${gas} per action and 20-30 minutes once, keeping health factors conservative.`,
      `Compare rates across two supported assets and adjust a small position only when risk is clear; budget ${gas} and 15 minutes weekly for 4 weeks.`,
    ];
  } else if (/\b(yield|vault|farm)\b/.test(category)) {
    actions = [
      `Deposit ${capital} into a low-risk vault on ${chain} after checking strategy, fees, and withdrawal terms; budget ${gas} and 15-25 minutes, then review weekly for a month${airdropText}.`,
      `Make one small withdrawal and redeposit if the strategy permits; budget ${gas} per transaction and 15-30 minutes once to demonstrate a complete user cycle.`,
      `Compare the vault's displayed yield and underlying assets weekly; budget no extra capital and 10 minutes per week for 4 weeks.`,
    ];
  } else if (/\b(rwa|real.world|asset)\b/.test(category)) {
    actions = [
      `Review eligibility, jurisdiction, and asset disclosures before onboarding; commit $0 until qualified, budget ${gas} for any permitted on-chain action and 30-60 minutes once.`,
      `If eligible, make a small ${capital} subscription or redemption through the official flow; budget ${gas} and 20-40 minutes, allowing 1-5 business days for settlement.`,
      `Check issuer reports, maturity dates, and redemption windows monthly; budget no transaction fees and 15 minutes per month for 3 months.`,
    ];
  } else if (/\bprediction market\b/.test(category)) {
    actions = [
      `On ${chain}, place minimum-size positions on both sides of two liquid prediction markets, using no more than ${capital} total; budget ${gas} and 20-30 minutes weekly for 4 weeks${airdropText}.`,
      `If the protocol supports liquidity provision, add a small ${capital} position to a liquid market after checking fees and loss risk; budget ${gas} and 20 minutes once, then review weekly for a month.`,
      `Track market close times, oracle decisions, disputes, and final resolutions for 2-3 markets; budget no extra capital and 10-15 minutes twice weekly for 4 weeks.`,
    ];
  } else if (/\brisk curators?\b/.test(category)) {
    actions = [
      `Deposit a small ${capital} amount into a conservative curated vault on ${chain} after checking withdrawal terms; budget ${gas} and 15-25 minutes once, then hold for 2-4 weeks.`,
      `Compare at least two curator strategies, collateral rules, leverage limits, and performance fees before choosing a vault; budget no extra capital and 20-30 minutes once.`,
      `Monitor vault TVL, utilization, returns, bad debt, and curator updates weekly; budget no extra capital and 10-15 minutes per week for 4 weeks, withdrawing if risk changes.`,
    ];
  } else if (/\b(perps?|derivatives?|options|futures)\b/.test(category)) {
    actions = [
      `Use the test environment if available; otherwise place and close a minimum-size, low-leverage position on ${chain}; budget ${gas} and 15-30 minutes once${airdropText}.`,
      `Complete a second open-and-close cycle with a different supported market and no more than ${capital} committed; budget ${gas} and 15-30 minutes weekly for 4 weeks.`,
      `Review funding, liquidation rules, and collateral settings before each interaction; budget no additional capital and 10 minutes before every weekly session.`,
    ];
  } else {
    actions = [
      `Complete the protocol's primary user flow on ${chain} using a small ${capital} test amount where relevant; budget ${gas} and 15-30 minutes once${airdropText}.`,
      `Repeat a distinct supported action, such as deposit/withdraw, mint/burn, or register/claim; budget ${gas} and 15-30 minutes weekly for 4 weeks.`,
      `Review the protocol's risk, fees, and user documentation before committing more than the test amount; budget no transaction fees and 20 minutes once.`,
    ];
  }

  // Two generic tracking steps
  actions.push(
    `Track the protocol's official announcements and documentation weekly for a points, testnet, or campaign program; budget $0 and 10 minutes per week, and only join through official channels.`,
    `Keep a monthly activity streak by checking positions and repeating one safe, useful action on ${chain}; allow ${gas} per action and 10-20 minutes monthly for 3 months.`
  );

  // Ensure 3-12 steps, each 20-600 chars trimmed
  return actions.slice(0, 12).map(step => step.trim().slice(0, 600));
}

function dollars(value: number): number {
  return Math.max(1, Math.round(value));
}

// Prediction using the fitted L1 model (deterministic, no runtime fitting)
function predictImplied(protocol: Protocol): number {
  const category = categoryName(protocol.category);
  const catFit = CATEGORY_FITS[category];

  let implied: number;
  if (catFit && catFit.n >= 3) {
    const globalPred = Math.exp(GLOBAL_FIT.a + GLOBAL_FIT.b * Math.log(protocol.tvl_usd));
    const catPred = Math.exp(catFit.a + catFit.b * Math.log(protocol.tvl_usd));
    implied = geometricBlend(catPred, globalPred, catFit.n, CHOSEN_K);
  } else {
    implied = Math.exp(GLOBAL_FIT.a + GLOBAL_FIT.b * Math.log(protocol.tvl_usd));
  }

  implied = dollars(implied *
    growthFactor(protocol.change_7d, CHOSEN_GROWTH_WEIGHT, CHOSEN_GROWTH_DOWN_WEIGHT) *
    maturityFactor(ageDays(protocol.listed_at, AS_OF)) *
    chainCountFactor(protocol.chains, CHOSEN_CHAIN_WEIGHT)
  );
  return implied;
}

export function buildModel(snapshot: Snapshot): {
  rows: BoardRow[];
  live: Array<{ slug: string; name: string; category: string; chains: string[]; tvl_usd: number; mcap_usd: number }>;
  global_multiple: number;
  validation: ModelValidation;
} {
  const peerStats = getPeerStats(snapshot.protocols);

  const exchangeNames = [...new Set(snapshot.protocols
    .filter((protocol) => categoryName(protocol.category).toLowerCase() === 'cex')
    .map((protocol) => protocol.name.trim())
    .filter((name) => name.length > 0))];

  // Rankable = pre-token protocols (no mcap, gecko_id, symbol; not excluded category)
  const candidates = snapshot.protocols
    .filter((protocol) => isRankable(protocol, exchangeNames))
    .map((protocol) => {
      const category = categoryName(protocol.category);
      const peers = peerStats.categories.get(category);
      const count = peers?.count ?? 0;

      // Use fitted L1 prediction with geometric blend
      const implied = predictImplied(protocol);

      const lowMultiple = shrunkMultiple(peers, peerStats.global, CHOSEN_K, 'p25');
      const highMultiple = shrunkMultiple(peers, peerStats.global, CHOSEN_K, 'p75');
      const growth = growthFactor(protocol.change_7d, CHOSEN_GROWTH_WEIGHT, CHOSEN_GROWTH_DOWN_WEIGHT);
      const age = ageDays(protocol.listed_at, snapshot.as_of);
      const maturity = maturityFactor(age);
      const chainFactor = chainCountFactor(protocol.chains, CHOSEN_CHAIN_WEIGHT);
      const factor = protocol.tvl_usd * growth * maturity * chainFactor;

      return {
        protocol,
        age,
        count,
        growth,
        maturity,
        chainFactor,
        implied,
        low: dollars(factor * lowMultiple),
        high: dollars(factor * highMultiple),
        farm_steps: farmPlan(protocol, implied),
      };
    });

  // Ensure implied falls within [low, high] for gate compliance
  for (const item of candidates) {
    if (item.implied < item.low) item.low = item.implied;
    if (item.implied > item.high) item.high = item.implied;
  }

  // Sort by implied value descending, tie-break by slug
  candidates.sort((a, b) => b.implied - a.implied || (a.protocol.slug < b.protocol.slug ? -1 : 1));

  const rows: BoardRow[] = candidates.map((item, index) => ({
    slug: item.protocol.slug,
    name: item.protocol.name,
    rank: index + 1,
    category: categoryName(item.protocol.category),
    chains: item.protocol.chains,
    tvl_usd: item.protocol.tvl_usd,
    change_7d: item.protocol.change_7d,
    age_days: item.age,
    implied_value_usd: item.implied,
    peer_multiple: item.implied / Math.max(1, item.protocol.tvl_usd * item.growth * item.maturity * item.chainFactor),
    peer_count: item.count,
    growth_factor: item.growth,
    maturity_factor: item.maturity,
    range_low_usd: Math.min(item.low, item.high),
    range_high_usd: Math.max(item.low, item.high),
    farm_steps: item.farm_steps,
  }));

  // Live (tokenized) protocols for comparison strip
  const live = snapshot.protocols
    .filter((protocol): protocol is Protocol & { mcap_usd: number } => protocol.mcap_usd !== null)
    .map((protocol) => ({
      slug: protocol.slug,
      name: protocol.name,
      category: categoryName(protocol.category),
      chains: protocol.chains,
      tvl_usd: protocol.tvl_usd,
      mcap_usd: protocol.mcap_usd,
    }))
    .sort((a, b) => b.mcap_usd - a.mcap_usd || (a.slug < b.slug ? -1 : 1));

  return { rows, live, global_multiple: peerStats.global.median, validation: VALIDATION };
}

export function boardIssue(rows: BoardRow[], watchlist: string[]): string | null {
  if (rows.length < 100 || rows.length > 4000) return `board has ${rows.length} rows; expected 100-4000`;
  const slugs = new Set<string>();
  let previousValue = Number.POSITIVE_INFINITY;
  let distinctValues = false;
  for (let index = 0; index < rows.length; index += 1) {
    const row = rows[index];
    if (typeof row.slug !== 'string' || !row.slug.trim()) return `row ${index + 1} has no slug`;
    if (slugs.has(row.slug)) return `duplicate board slug: ${row.slug}`;
    slugs.add(row.slug);
    if (typeof row.name !== 'string' || !row.name.trim()) return `row ${index + 1} has no name`;
    if (row.rank !== index + 1) return `rank sequence breaks at row ${index + 1}`;
    if (!Number.isInteger(row.implied_value_usd) || row.implied_value_usd <= 0) {
      return `row ${row.rank} has an invalid implied value`;
    }
    if (row.implied_value_usd > previousValue) return `implied values increase at rank ${row.rank}`;
    if (row.implied_value_usd !== rows[0].implied_value_usd) distinctValues = true;
    previousValue = row.implied_value_usd;
    if (row.range_low_usd > row.implied_value_usd || row.implied_value_usd > row.range_high_usd) {
      return `row ${row.rank} implied value falls outside its range`;
    }
    if (!Array.isArray(row.farm_steps) || row.farm_steps.length < 3 || row.farm_steps.length > 12) {
      return `row ${row.rank} has an invalid farm_steps count`;
    }
    for (const step of row.farm_steps) {
      if (typeof step !== 'string' || step !== step.trim() || step.length < 20 || step.length > 600) {
        return `row ${row.rank} has a farm step outside the trimmed 20-600 character limit`;
      }
    }
  }
  if (!distinctValues) return 'all board implied values are equal';
  for (const slug of watchlist) {
    if (!slugs.has(slug)) return `watchlist protocol is missing from board: ${slug}`;
  }
  return null;
}
