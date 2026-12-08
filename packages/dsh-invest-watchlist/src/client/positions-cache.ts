// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 「持仓」页签上次成功的一帧:挂载时先画它,订阅的第一帧到了再覆盖。
 *
 * 它不是数据源:缓存命中只让页签先有表格可画,订阅照常建立;读不到缓存才回到
 * 「正在读取持仓」。冷启动重算组合要扫执行会话与交易所快照(实测 1–3 秒),
 * 那段时间里空着比旧数据更糟 —— 旧数据的时刻会如实画在状态行上。
 *
 * 键由调用方给(工作区路径 > 会话 id > 作用域):窗口拿不到工作区路径时也不能
 * 把别的会话的持仓画进来。
 *
 * @module dsh-invest-watchlist/client/positions-cache
 */

import type { InvestAssetPortfolio } from 'dsh-invest-asset/client/service';

/** 一份可回填的持仓帧。 */
export interface CachedPositions {
  readonly portfolios: readonly InvestAssetPortfolio[];
  /** 那一帧的对时时刻(与状态行「更新时间」同源)。 */
  readonly updatedAt: number;
}

/** 键里带版本:形状变了就换前缀,不让旧值当成新格式读。 */
const KEY_PREFIX = 'dsh-invest-watchlist:positions:v2:';

function keyOf(key: string): string {
  return `${KEY_PREFIX}${key}`;
}

/** localStorage 可能被禁用;取不到就当没有缓存。 */
function storageOf(): Storage | null {
  try {
    return (globalThis as { localStorage?: Storage | null }).localStorage ?? null;
  } catch {
    return null;
  }
}

/**
 * 读缓存。
 * @param key - 作用域键。
 * @returns 上次的帧;没有或形状认不出时 undefined。
 */
export function readPositionsCache(key: string): CachedPositions | undefined {
  const storage = storageOf();
  if (storage === null) return undefined;
  let raw: string | null;
  try {
    raw = storage.getItem(keyOf(key));
  } catch {
    return undefined;
  }
  if (raw === null) return undefined;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return undefined;
  }
  return cachedOf(parsed);
}

/**
 * 写缓存。写不进去(配额/禁用)只丢这一次加速。
 * @param key - 作用域键。
 * @param cached - 刚收到的帧。
 */
export function writePositionsCache(key: string, cached: CachedPositions): void {
  const storage = storageOf();
  if (storage === null) return;
  try {
    storage.setItem(keyOf(key), JSON.stringify(cached));
  } catch {
    /* 缓存是加速层,不是正确性的一部分 */
  }
}

/** 只收拢展示层会用到的字段;坏一条整份作废,不画半份持仓。 */
function cachedOf(value: unknown): CachedPositions | undefined {
  if (typeof value !== 'object' || value === null) return undefined;
  const record = value as Record<string, unknown>;
  const updatedAt = record['updatedAt'];
  if (typeof updatedAt !== 'number' || !Number.isFinite(updatedAt)) return undefined;
  const raw = record['portfolios'];
  if (!Array.isArray(raw)) return undefined;
  const portfolios: InvestAssetPortfolio[] = [];
  for (const entry of raw) {
    const portfolio = portfolioOf(entry);
    if (portfolio === undefined) return undefined;
    portfolios.push(portfolio);
  }
  return { portfolios, updatedAt };
}

function portfolioOf(value: unknown): InvestAssetPortfolio | undefined {
  if (typeof value !== 'object' || value === null) return undefined;
  const row = value as Record<string, unknown>;
  if (typeof row['id'] !== 'string' || typeof row['label'] !== 'string') return undefined;
  const asOf = row['asOf'];
  if (typeof asOf !== 'number' || !Number.isFinite(asOf)) return undefined;
  const scope = scopeOf(row['scope']);
  if (scope === undefined) return undefined;
  const marketType = row['marketType'];
  if (marketType !== undefined && typeof marketType !== 'string') return undefined;
  if (!Array.isArray(row['positions'])) return undefined;
  const positions = [];
  for (const entry of row['positions']) {
    const position = positionOf(entry);
    if (position === undefined) return undefined;
    positions.push(position);
  }
  return {
    id: row['id'],
    label: row['label'],
    scope,
    asOf,
    ...(marketType === undefined ? {} : { marketType }),
    positions,
  };
}

function scopeOf(value: unknown): InvestAssetPortfolio['scope'] | undefined {
  if (typeof value !== 'object' || value === null) return undefined;
  const row = value as Record<string, unknown>;
  if (row['kind'] === 'account' && typeof row['accountId'] === 'string') {
    return { kind: 'account', accountId: row['accountId'] };
  }
  if (row['kind'] === 'strategy' && typeof row['strategyId'] === 'string') {
    return { kind: 'strategy', strategyId: row['strategyId'] };
  }
  return undefined;
}

function positionOf(value: unknown): InvestAssetPortfolio['positions'][number] | undefined {
  if (typeof value !== 'object' || value === null) return undefined;
  const row = value as Record<string, unknown>;
  if (typeof row['venue'] !== 'string' || typeof row['ticker'] !== 'string') return undefined;
  const numeric = ['qty', 'avgPrice', 'markPrice', 'notional', 'unrealizedPnl', 'weight'] as const;
  for (const field of numeric) {
    const fieldValue = row[field];
    if (typeof fieldValue !== 'number' || !Number.isFinite(fieldValue)) return undefined;
  }
  const market = row['market'];
  if (market !== undefined && typeof market !== 'string') return undefined;
  return {
    venue: row['venue'],
    ticker: row['ticker'],
    ...(market === undefined ? {} : { market }),
    qty: row['qty'] as number,
    avgPrice: row['avgPrice'] as number,
    markPrice: row['markPrice'] as number,
    notional: row['notional'] as number,
    unrealizedPnl: row['unrealizedPnl'] as number,
    weight: row['weight'] as number,
  };
}
