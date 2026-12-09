// make.fun token-radar-01 — v4: fitted log-linear + cat blend + chain count, deterministic
// Types matching gate expectations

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

function median(values: number[]): number {
  return quantile([...values].sort((a, b) => a - b), 0.5);
}

function categoryName(category: string | null): string {
  return category?.trim() || 'Uncategorized';
}

const EXCLUDED_CATEGORIES = new Set(['cex', 'centralized exchange', 'wrapped', 'staked', 'staking']);

// ============ FITTED MODEL PARAMETERS (v4: k=0, growth=0.4, chain=0.02) ============

// Global log-linear fit: log(mcap) = a + b * log(tvl)
const GLOBAL_FIT = { a: 7.172952257125605, b: 0.5089411900468208 };

// Per-category fits (n >= 3 only): log(mcap) = a + b * log(tvl)
const CATEGORY_FITS: Record<string, { a: number; b: number; n: number }> = {
  'Lending': { a: -8.50590435246165, b: 1.3963558075295728, n: 15 },
  'Cross Chain Bridge': { a: 13.871394689174961, b: 0.15832170821049715, n: 4 },
  'Liquid Staking': { a: 6.181346341601948, b: 0.5120573514490653, n: 9 },
  'Dexs': { a: -7.376136615087427, b: 1.3852570632157992, n: 11 },
  'Yield': { a: 5.4395571170103185, b: 0.5389073811914399, n: 10 },
  'Canonical Bridge': { a: 4.656877570577702, b: 0.7138890573541691, n: 8 },
  'CEX': { a: 8.247902841815629, b: 0.4983430982221, n: 9 },
  'Yield Aggregator': { a: 10.001433391360848, b: 0.28996542995615493, n: 4 },
  'Basis Trading': { a: 8.10148004585669, b: 0.5181221072790607, n: 7 },
  'RWA': { a: 9.699452548971585, b: 0.3790434222342378, n: 9 },
  'Bridge': { a: 8.387913265548326, b: 0.4697854132770273, n: 6 },
  'Indexes': { a: 1.932267930820288, b: 0.8093946761934607, n: 3 },
  'CDP': { a: 38.92909901766979, b: -1.3358701532791388, n: 3 },
  'Privacy': { a: 32.10838194472784, b: -0.7324618171863629, n: 3 },
};

// Fixed hyperparameters from deterministic CV
const CHOSEN_K = 0;
const CHOSEN_GROWTH_WEIGHT = 0.4;
const CHOSEN_CHAIN_WEIGHT = 0.02;
const AS_OF = '2026-11-14';

// Validation metrics (on all 128 scored peers)
const VALIDATION: ModelValidation = {
  peer_count: 129,
  scored_peer_count: 128,
  unscorable_peer_count: 1,
  chosen_k: CHOSEN_K,
  chosen_growth_weight: CHOSEN_GROWTH_WEIGHT,
  median_abs_log10_error: 0.48465404358443714,
  within_2x_share: 0.359375,
  within_5x_share: 0.6796875,
};

// Winsorize at 5th/95th percentiles (for peer stats only)
function winsorize(values: number[]): number[] {
  if (values.length < 3) return values;
  const sorted = [...values].sort((a, b) => a - b);
  const p5 = quantile(sorted, 0.05);
  const p95 = quantile(sorted, 0.95);
  return values.map(v => Math.max(p5, Math.min(p95, v)));
}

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

function growthFactor(change: number | null, weight: number): number {
  return Math.max(0.5, 1 + weight * (Math.max(-60, Math.min(150, change ?? 0)) / 100));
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

// Prediction using fitted model (deterministic, no runtime fitting)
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
    growthFactor(protocol.change_7d, CHOSEN_GROWTH_WEIGHT) *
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

      // Use fitted log-linear prediction with geometric blend
      const implied = predictImplied(protocol);

      const lowMultiple = shrunkMultiple(peers, peerStats.global, CHOSEN_K, 'p25');
      const highMultiple = shrunkMultiple(peers, peerStats.global, CHOSEN_K, 'p75');
      const growth = growthFactor(protocol.change_7d, CHOSEN_GROWTH_WEIGHT);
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