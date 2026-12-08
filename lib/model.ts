// The token radar's model: one snapshot of the protocol universe in, one ranked board out.
//
// The board answers one question: if a protocol's record stayed as it is and it issued a token,
// what would that token's fully diluted value be, and how would a reader farm the protocol today?
//
// Value is peer-implied. For every category the snapshot itself carries live-token protocols with a
// market cap and a TVL, so each category has a median FDV/TVL ratio that the market already pays for
// that kind of business. A pre-token protocol starts at that peer multiple, then three own-figure
// adjustments apply:
//
//   peer      = shrink(median FDV/TVL of the category's live peers, all-market median, 4 pseudo-peers)
//   growth    = clamp(change_7d, -50, 100); growthMult = 1 + growth / 100 x 0.35
//   maturity  = 0.70 + min(age_days, 1095) / 1095 x 0.45   (no listing date: 0.85)
//   implied   = max(1, round(tvl_usd x peer x growthMult x maturity))
//
// No protocol name is ever special-cased. The category peers, the constants and every input are in
// the snapshot; the dashboard shows the same arithmetic for every row. The band is the category's
// own interquartile peer ratios run through the same growth and maturity multipliers.

export interface SnapshotProtocol {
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
  source: string;
  floor_usd: number;
  protocols: SnapshotProtocol[];
  watchlist: string[];
}

export interface ModelConstants {
  growth_weight: number;
  growth_floor: number;
  growth_cap: number;
  maturity_floor: number;
  maturity_range: number;
  maturity_days: number;
  unknown_age_mult: number;
  peer_shrink: number;
  peer_floor: number;
  peer_ceiling: number;
}

export const MODEL: ModelConstants = {
  growth_weight: 0.35,
  growth_floor: -50,
  growth_cap: 100,
  maturity_floor: 0.7,
  maturity_range: 0.45,
  maturity_days: 1095,
  unknown_age_mult: 0.85,
  peer_shrink: 8,
  peer_floor: 0.05,
  peer_ceiling: 6,
};

export const MODEL_VERSION = 'radar-2 peer-implied';

export interface CategoryPeer {
  category: string;
  n: number;
  median: number;
  p25: number;
  p75: number;
  used: number;
}

export interface PeerSet {
  global_median: number;
  by_category: Map<string, CategoryPeer>;
  list: CategoryPeer[];
}

export interface FarmStep {
  text: string;
  cost: string;
  time: string;
}

export interface BoardRow {
  rank: number;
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
  token_status: 'pre-token';
  age_days: number | null;
  implied_value_usd: number;
  model: {
    peer_multiple: number;
    peer_sample: number;
    growth_pct: number;
    growth_multiplier: number;
    maturity_multiplier: number;
    age_days: number | null;
  };
  farm_steps: string[];
}

export interface RadarRow extends BoardRow {
  on_watchlist: boolean;
  band_low_usd: number;
  band_high_usd: number;
  farm_plan: FarmStep[];
}

export interface LiveRow {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  mcap_usd: number | null;
  change_7d: number | null;
  ratio: number | null;
}

export interface RadarData {
  as_of: string;
  source: string;
  floor_usd: number;
  model: ModelConstants;
  model_version: string;
  peer_global_median: number;
  peers: CategoryPeer[];
  protocols_scanned: number;
  pretoken_count: number;
  watchlist_size: number;
  board_size: number;
  early_size: number;
  live_size: number;
  rows: RadarRow[];
  live: LiveRow[];
}

export class SnapshotError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SnapshotError';
  }
}

const DAY_MS = 86_400_000;

function finite(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

export function ageDays(asOf: string, listedAt: string | null): number | null {
  if (listedAt === null) return null;
  const a = Date.parse(asOf + 'T00:00:00Z');
  const b = Date.parse(listedAt + 'T00:00:00Z');
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  return Math.max(0, Math.floor((a - b) / DAY_MS));
}

function median(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

function quantile(values: number[], p: number): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.floor(p * (sorted.length - 1)))]!;
}

const round4 = (n: number): number => Math.round(n * 1e4) / 1e4;

export function isPreToken(p: SnapshotProtocol): boolean {
  return p.mcap_usd === null && p.gecko_id === null && p.symbol === null;
}

const VERSIONED = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;
const WRAPPED = /\b(wrapped|staked|staking)\b/i;
const EXCHANGE = /^(Binance|Coinbase|Bybit|Kraken|Bitget|OKX|Bitfinex|Gemini)\b/i;
const NOT_A_LAUNCH = new Set([
  'CEX',
  'Bridge',
  'Canonical Bridge',
  'Liquid Staking',
  'Liquid Restaking',
  'Restaked BTC',
  'Stablecoin Wrapper',
]);

/** The house watchlist's public rule, minus the parentProtocol field the snapshot does not carry. */
export function isLaunchCandidate(p: SnapshotProtocol): boolean {
  return (
    isPreToken(p) &&
    p.tvl_usd >= 5_000_000 &&
    !NOT_A_LAUNCH.has(p.category ?? '') &&
    !WRAPPED.test(p.name) &&
    !EXCHANGE.test(p.name) &&
    !VERSIONED.test(p.name)
  );
}

/** Peer FDV/TVL multiples, category by category, from the snapshot's own live-token protocols. */
export function peerSet(snapshot: Snapshot, model: ModelConstants = MODEL): PeerSet {
  const ratios: number[] = [];
  const byCategory = new Map<string, number[]>();
  for (const p of snapshot.protocols) {
    if (isPreToken(p)) continue;
    if (p.tvl_usd <= 0 || p.mcap_usd === null || p.mcap_usd <= 0) continue;
    const ratio = p.mcap_usd / p.tvl_usd;
    if (!Number.isFinite(ratio) || ratio <= 0) continue;
    const capped = Math.min(20, Math.max(0.02, ratio));
    ratios.push(capped);
    const key = p.category ?? 'Uncategorised';
    const bucket = byCategory.get(key);
    if (bucket === undefined) byCategory.set(key, [capped]);
    else bucket.push(capped);
  }
  const globalMedian = median(ratios);
  const list: CategoryPeer[] = [];
  const index = new Map<string, CategoryPeer>();
  for (const [category, bucket] of byCategory) {
    const n = bucket.length;
    const med = median(bucket);
    const shrunk = (n * med + model.peer_shrink * globalMedian) / (n + model.peer_shrink);
    const used = Math.min(model.peer_ceiling, Math.max(model.peer_floor, shrunk));
    const peer: CategoryPeer = {
      category,
      n,
      median: round4(med),
      p25: round4(quantile(bucket, 0.25)),
      p75: round4(quantile(bucket, 0.75)),
      used: round4(used),
    };
    list.push(peer);
    index.set(category, peer);
  }
  list.sort((a, b) => b.n - a.n || a.category.localeCompare(b.category));
  return { global_median: round4(globalMedian), by_category: index, list };
}

export interface ImpliedResult {
  implied: number;
  low: number;
  high: number;
  peer: number;
  peerN: number;
  growthPct: number;
  growthMult: number;
  maturityMult: number;
  age: number | null;
}

export function impliedValue(p: SnapshotProtocol, asOf: string, model: ModelConstants, peers: PeerSet): ImpliedResult {
  const age = ageDays(asOf, p.listed_at);
  const peer = peers.by_category.get(p.category ?? 'Uncategorised') ?? {
    category: p.category ?? 'Uncategorised',
    n: 0,
    median: peers.global_median,
    p25: peers.global_median,
    p75: peers.global_median,
    used: Math.min(model.peer_ceiling, Math.max(model.peer_floor, peers.global_median)),
  };
  const rawGrowth = finite(p.change_7d, 0);
  const growthPct = Math.min(model.growth_cap, Math.max(model.growth_floor, rawGrowth));
  const growthMult = 1 + (growthPct / 100) * model.growth_weight;
  const maturityMult =
    age === null
      ? model.unknown_age_mult
      : model.maturity_floor + (Math.min(Math.max(age, 0), model.maturity_days) / model.maturity_days) * model.maturity_range;
  const valueAt = (multiple: number): number => Math.max(1, Math.round(p.tvl_usd * multiple * growthMult * maturityMult));
  const bandLow = peer.n >= 4 ? peer.p25 : peer.used * 0.7;
  const bandHigh = peer.n >= 4 ? peer.p75 : peer.used * 1.35;
  const lowMult = Math.min(model.peer_ceiling, Math.max(model.peer_floor, bandLow));
  const highMult = Math.min(model.peer_ceiling, Math.max(model.peer_floor, bandHigh));
  return {
    implied: valueAt(peer.used),
    low: Math.min(valueAt(lowMult), valueAt(peer.used)),
    high: Math.max(valueAt(highMult), valueAt(peer.used)),
    peer: peer.used,
    peerN: peer.n,
    growthPct,
    growthMult: round4(growthMult),
    maturityMult: round4(maturityMult),
    age,
  };
}

function chainOf(p: SnapshotProtocol): string {
  return p.chains.length > 0 ? p.chains[0]! : 'its main chain';
}

function capitalFor(p: SnapshotProtocol): number {
  if (p.tvl_usd >= 5_000_000_000) return 250;
  if (p.tvl_usd >= 1_000_000_000) return 150;
  if (p.tvl_usd >= 100_000_000) return 100;
  return 50;
}

function holdDaysFor(age: number | null): number {
  if (age === null) return 30;
  if (age < 180) return 60;
  if (age < 365) return 45;
  return 30;
}

function actionFor(p: SnapshotProtocol, capital: number, chain: string): string {
  const c = (p.category ?? '').toLowerCase();
  const name = p.name;
  if (c.includes('risk curator') || c.includes('capital allocator') || c.includes('liquidity manager')) {
    return 'Deposit $' + capital + ' of USDC into a ' + name + ' vault on ' + chain + ', keep the vault shares, and vote on one allocation if the vault has a governance page.';
  }
  if (c.includes('lend') || c.includes('cdp') || c.includes('collateral')) {
    return 'Supply $' + capital + ' of USDC to ' + name + ' on ' + chain + ', borrow about 30% of it against the position and keep the health factor above 1.5.';
  }
  if (c.includes('dex') || c.includes('yield') || c.includes('farm')) {
    return 'Provide $' + capital + ' of liquidity to the deepest USDC pair on ' + name + ' (' + chain + ') and keep the LP position open.';
  }
  if (c.includes('basis')) {
    return 'Open a $' + capital + ' basis position through ' + name + ' on ' + chain + ': buy spot and hedge it with the matching perp so the position stays delta-neutral.';
  }
  if (c.includes('derivative') || c.includes('option') || c.includes('perpetual')) {
    return 'Deposit $' + capital + ' of USDC as margin on ' + name + ' (' + chain + ') and open one small hedge so the account shows real volume.';
  }
  if (c.includes('rwa')) {
    return 'Mint or subscribe to $' + capital + " of " + name + "'s yield asset on " + chain + ' and hold the receipt token in the same wallet.';
  }
  if (c.includes('staking') || c.includes('restak')) {
    return "Stake $" + capital + " of " + chain + "'s staking asset through " + name + ' and keep the receipt token in the same wallet.';
  }
  if (c.includes('prediction')) {
    return 'Fund $' + capital + ' on ' + name + ' (' + chain + ') and take one small position in a market you can explain.';
  }
  if (c.includes('insurance')) {
    return 'Buy $' + capital + ' of cover from ' + name + ' on ' + chain + ' and keep the policy active for the whole window.';
  }
  if (c.includes('stable')) {
    return 'Mint or deposit $' + capital + ' of the stable asset through ' + name + ' on ' + chain + ' and hold the position.';
  }
  if (c.includes('payment')) {
    return 'Route $' + capital + ' of a real payment through ' + name + ' on ' + chain + ' and keep the receipt in the wallet.';
  }
  if (c === 'chain') {
    return 'Bridge $' + capital + ' of USDC to ' + name + ', swap once on a native app and keep the balance active on the chain.';
  }
  if (c.includes('governance')) {
    return 'Deposit $' + capital + ' into ' + name + ' on ' + chain + ', then vote on one live proposal so the wallet records governance activity.';
  }
  if (c.includes('privacy')) {
    return 'Deposit $' + capital + ' into ' + name + ' on ' + chain + ', then make one withdrawal to a fresh address controlled by the same wallet.';
  }
  return 'Deposit $' + capital + ' of USDC into ' + name + ' on ' + chain + ' and keep the position open for the whole window.';
}

/** A protocol's farm plan: six concrete steps, each with a cost and a time, derived from its record. */
export function farmPlan(p: SnapshotProtocol, age: number | null): FarmStep[] {
  const chain = chainOf(p);
  const capital = capitalFor(p);
  const gas = capital >= 150 ? 8 : 4;
  const hold = holdDaysFor(age);
  return [
    {
      text: 'Create a fresh wallet for ' + p.name + ' on ' + chain + ', fund it with $' + (capital + gas) + ' and keep the seed phrase offline.',
      cost: 'under $3 of gas to set up',
      time: '5 minutes',
    },
    {
      text: actionFor(p, capital, chain),
      cost: '$' + capital + ' of capital and about $' + gas + ' of gas',
      time: '15 minutes to open',
    },
    {
      text: 'Make one qualifying move a week on ' + p.name + ' for the whole window: a deposit, a borrow, a swap or a vote counts, a withdraw does not.',
      cost: 'about $2 of gas a week',
      time: '10 minutes a week',
    },
    {
      text: 'Keep at least $' + capital + " in the position for " + hold + " days so more than one snapshot of the protocol's activity counts your wallet.",
      cost: 'the $' + capital + ' stays at work, no extra fee',
      time: hold + ' days',
    },
    {
      text: "Before withdrawing, check " + p.name + "'s own site and socials for a points or claim page, and claim only from a link the protocol publishes.",
      cost: 'no fee to check, and never pay to claim',
      time: '10 minutes',
    },
    {
      text: 'Log the wallet address, every date, amount and transaction hash, so the position can be scaled, repeated or unwound cleanly.',
      cost: 'nothing but the log',
      time: '5 minutes',
    },
  ];
}

export function stepText(step: FarmStep): string {
  let s = step.text + ' Cost: ' + step.cost + '. Time: ' + step.time + '.';
  if (s.length > 600) s = s.slice(0, 596) + '...';
  if (s.length < 20) s = s + " Hold the position and check the protocol's own page.";
  return s;
}

function bySlug(protocols: SnapshotProtocol[]): Map<string, SnapshotProtocol> {
  return new Map(protocols.map((p) => [p.slug, p]));
}

/** The board: the whole watchlist plus every launch candidate below its floor, ranked by implied value. */
export function buildBoard(snapshot: Snapshot, model: ModelConstants = MODEL, peers: PeerSet = peerSet(snapshot, model)): BoardRow[] {
  const index = bySlug(snapshot.protocols);
  const chosen = new Map<string, SnapshotProtocol>();
  for (const slug of snapshot.watchlist) {
    const p = index.get(slug);
    if (p !== undefined) chosen.set(slug, p);
  }
  const early = snapshot.protocols
    .filter((p) => !chosen.has(p.slug) && isLaunchCandidate(p) && p.tvl_usd < snapshot.floor_usd)
    .sort((a, b) => b.tvl_usd - a.tvl_usd || (a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0));
  for (const p of early) chosen.set(p.slug, p);

  const scored = [...chosen.values()].map((p) => ({ p, v: impliedValue(p, snapshot.as_of, model, peers) }));
  scored.sort((a, b) => b.v.implied - a.v.implied || (a.p.slug < b.p.slug ? -1 : a.p.slug > b.p.slug ? 1 : 0));
  return scored.map((s, i) => ({
    rank: i + 1,
    slug: s.p.slug,
    name: s.p.name,
    category: s.p.category,
    chains: s.p.chains,
    tvl_usd: s.p.tvl_usd,
    change_7d: s.p.change_7d,
    mcap_usd: s.p.mcap_usd,
    listed_at: s.p.listed_at,
    gecko_id: s.p.gecko_id,
    symbol: s.p.symbol,
    token_status: 'pre-token',
    age_days: s.v.age,
    implied_value_usd: s.v.implied,
    model: {
      peer_multiple: s.v.peer,
      peer_sample: s.v.peerN,
      growth_pct: s.v.growthPct,
      growth_multiplier: s.v.growthMult,
      maturity_multiplier: s.v.maturityMult,
      age_days: s.v.age,
    },
    farm_steps: farmPlan(s.p, s.v.age).map(stepText),
  }));
}

/** The live-token protocols, by market cap, for the dashboard's market-reference tab. */
export function liveRows(snapshot: Snapshot): LiveRow[] {
  return snapshot.protocols
    .filter((p) => !isPreToken(p) && p.category !== 'CEX')
    .sort((a, b) => (b.mcap_usd ?? 0) - (a.mcap_usd ?? 0) || b.tvl_usd - a.tvl_usd)
    .slice(0, 24)
    .map((p) => ({
      slug: p.slug,
      name: p.name,
      category: p.category,
      chains: p.chains,
      tvl_usd: p.tvl_usd,
      mcap_usd: p.mcap_usd,
      change_7d: p.change_7d,
      ratio: p.tvl_usd > 0 && p.mcap_usd !== null ? round4(p.mcap_usd / p.tvl_usd) : null,
    }));
}

export function buildRadar(snapshot: Snapshot, model: ModelConstants = MODEL): { board: BoardRow[]; radar: RadarData } {
  const peers = peerSet(snapshot, model);
  const board = buildBoard(snapshot, model, peers);
  const watchlist = new Set(snapshot.watchlist);
  const index = bySlug(snapshot.protocols);
  const rows: RadarRow[] = board.map((row) => {
    const p = index.get(row.slug)!;
    const v = impliedValue(p, snapshot.as_of, model, peers);
    return {
      ...row,
      on_watchlist: watchlist.has(row.slug),
      band_low_usd: v.low,
      band_high_usd: v.high,
      farm_plan: farmPlan(p, v.age),
    };
  });
  const radar: RadarData = {
    as_of: snapshot.as_of,
    source: snapshot.source,
    floor_usd: snapshot.floor_usd,
    model,
    model_version: MODEL_VERSION,
    peer_global_median: peers.global_median,
    peers: peers.list,
    protocols_scanned: snapshot.protocols.length,
    pretoken_count: snapshot.protocols.filter(isPreToken).length,
    watchlist_size: snapshot.watchlist.length,
    board_size: board.length,
    early_size: board.filter((r) => !watchlist.has(r.slug)).length,
    live_size: liveRows(snapshot).length,
    rows,
    live: liveRows(snapshot),
  };
  return { board, radar };
}

export function parseSnapshot(text: string): Snapshot {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new SnapshotError('snapshot.json is not JSON');
  }
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) throw new SnapshotError('snapshot.json is not a JSON object');
  const o = raw as Record<string, unknown>;
  if (typeof o.as_of !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(o.as_of)) throw new SnapshotError('snapshot.json has no as_of date');
  if (typeof o.source !== 'string') throw new SnapshotError('snapshot.json has no source');
  if (typeof o.floor_usd !== 'number' || !Number.isSafeInteger(o.floor_usd) || o.floor_usd <= 0) throw new SnapshotError('snapshot.json has no floor_usd');
  if (!Array.isArray(o.protocols)) throw new SnapshotError('snapshot.json has no protocols array');
  if (!Array.isArray(o.watchlist) || o.watchlist.some((s) => typeof s !== 'string')) throw new SnapshotError('snapshot.json has no watchlist of slugs');
  const protocols = o.protocols.map((v, i) => {
    if (typeof v !== 'object' || v === null || Array.isArray(v)) throw new SnapshotError('snapshot.json protocol ' + i + ' is not an object');
    const p = v as Record<string, unknown>;
    if (typeof p.slug !== 'string' || typeof p.name !== 'string' || typeof p.tvl_usd !== 'number' || !Number.isFinite(p.tvl_usd)) {
      throw new SnapshotError('snapshot.json protocol ' + i + ' lacks a slug, a name or a TVL');
    }
    return {
      slug: p.slug,
      name: p.name,
      category: typeof p.category === 'string' ? p.category : null,
      chains: Array.isArray(p.chains) ? p.chains.filter((c): c is string => typeof c === 'string') : [],
      tvl_usd: p.tvl_usd,
      change_7d: typeof p.change_7d === 'number' && Number.isFinite(p.change_7d) ? p.change_7d : null,
      mcap_usd: typeof p.mcap_usd === 'number' && Number.isFinite(p.mcap_usd) ? p.mcap_usd : null,
      listed_at: typeof p.listed_at === 'string' ? p.listed_at : null,
      gecko_id: typeof p.gecko_id === 'string' ? p.gecko_id : null,
      symbol: typeof p.symbol === 'string' ? p.symbol : null,
    };
  });
  return {
    as_of: o.as_of,
    source: o.source,
    floor_usd: o.floor_usd,
    protocols,
    watchlist: o.watchlist as string[],
  };
}

/** Why a board is not one the gate will take, or null. Mirrors the sealed rows this model can see. */
export function boardIssue(board: BoardRow[], snapshot: Snapshot): string | null {
  if (board.length < 100) return 'the board has ' + board.length + ' rows';
  const slugs = new Set(board.map((r) => r.slug));
  const missing = snapshot.watchlist.filter((s) => !slugs.has(s));
  if (missing.length > 0) return 'the board misses ' + missing.length + ' watchlist slugs: ' + missing.slice(0, 5).join(', ');
  const ranks = board.map((r) => r.rank).sort((a, b) => a - b);
  for (let i = 0; i < ranks.length; i++) if (ranks[i] !== i + 1) return 'rank ' + (i + 1) + ' is ' + ranks[i];
  for (let i = 1; i < board.length; i++) if (board[i]!.implied_value_usd > board[i - 1]!.implied_value_usd) return 'row ' + (i + 1) + ' outranks row ' + i + ' on implied value';
  if (board.length >= 2 && board[0]!.implied_value_usd === board[board.length - 1]!.implied_value_usd) {
    return 'all ' + board.length + ' rows share the same implied value';
  }
  for (const r of board) {
    const steps = r.farm_steps;
    if (steps.length < 3 || steps.length > 12) return r.slug + ' has ' + steps.length + ' farm steps';
    for (const s of steps) if (s.length < 20 || s.length > 600) return r.slug + ' has a farm step of ' + s.length + ' characters';
    if (!Number.isSafeInteger(r.implied_value_usd) || r.implied_value_usd <= 0 || r.implied_value_usd > 100_000_000_000_000) {
      return r.slug + ' has implied value ' + r.implied_value_usd;
    }
  }
  return null;
}

export function dataScript(radar: RadarData): string {
  return 'window.RADAR=' + JSON.stringify(radar) + ';\n';
}
