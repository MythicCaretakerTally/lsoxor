/**
 * 实盘用到的市场解析：Gamma 的 token/position 身份 + CLOB `/book` 的交易约束。
 *
 * 目录/历史用的 `tokens.ts` 只认 `clobTokenIds`；2026-12 的 Protocol V2 市场用
 * `positionIds` 作为能交易的 assetId，且订单簿 `version: "v2"` 决定签名域是
 * ExchangeV3 / 域版本 3。这里**只读** Gamma 原始记录补齐这两点，不改旧切面。
 *
 * 证据：https://docs.polymarket.com/migrate/polymarket-v2/api-integrations.md
 *
 * @module dsh-invest-provider-polymarket/host/clob-market
 */

import { finiteNumberOf, stringArrayOf } from './parse.ts';
import { tickerOf } from './symbol.ts';

/** 订单簿一档。 */
export interface PolymarketBookLevel {
  readonly price: number;
  readonly size: number;
}

/** CLOB 订单簿的交易约束（`GET /book?token_id=...`）。 */
export interface PolymarketBook {
  readonly assetId?: string;
  /** 只有 Protocol V2 订单簿才写 `"v2"`；CTF 订单簿省略。 */
  readonly version?: 'v2';
  readonly negRisk: boolean;
  readonly tickSize?: string;
  readonly minOrderSize?: string;
  readonly bids: readonly PolymarketBookLevel[];
  readonly asks: readonly PolymarketBookLevel[];
}

/** Gamma 市场记录里与交易有关的字段。 */
export interface PolymarketMarketInfo {
  readonly marketId: string;
  readonly conditionId?: string;
  /** 只有 Protocol V2 市场写 `'v2'`。 */
  readonly version?: 'v2';
  readonly outcomes: readonly string[];
  readonly clobTokenIds: readonly string[];
  readonly positionIds: readonly string[];
  readonly negRisk: boolean;
  readonly closed: boolean;
  readonly acceptingOrders?: boolean;
  readonly tickSize?: number;
  readonly minOrderSize?: number;
}

function recordOf(value: unknown): Record<string, unknown> | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : undefined;
}

function textOf(value: unknown): string | undefined {
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  if (typeof value !== 'string') return undefined;
  const text = value.trim();
  return text === '' ? undefined : text;
}

function marketIdOf(value: unknown): string | undefined {
  const text = textOf(value);
  return text !== undefined && /^[1-9]\d{0,15}$/.test(text) ? text : undefined;
}

/**
 * 解析 Gamma 的一条市场记录。
 * @param raw - `GET /markets/<id>` 或 `/markets?condition_ids=` 的一条。
 * @param expectedId - 期望的数字 market id；不符时 undefined。
 * @returns 交易所需的市场信息；版本不支持/字段缺失时 undefined。
 */
export function parseGammaMarketInfo(raw: unknown, expectedId?: string): PolymarketMarketInfo | undefined {
  const record = recordOf(raw);
  if (record === undefined) return undefined;
  const marketId = marketIdOf(record['id']);
  if (marketId === undefined) return undefined;
  if (expectedId !== undefined && marketId !== expectedId) return undefined;

  const rawVersion = textOf(record['version']);
  if (rawVersion !== undefined && rawVersion !== 'v1' && rawVersion !== 'v2') return undefined;
  const version: 'v2' | undefined = rawVersion === 'v2' ? 'v2' : undefined;
  const outcomes = stringArrayOf(record['outcomes']);
  if (outcomes.length === 0) return undefined;
  const clobTokenIds = stringArrayOf(record['clobTokenIds']);
  const positionIds = stringArrayOf(record['positionIds']);
  if (version === 'v2' && positionIds.length !== outcomes.length) return undefined;
  if (version === undefined && clobTokenIds.length !== outcomes.length) return undefined;

  const conditionId = textOf(record['conditionId']);
  const tickSize = finiteNumberOf(record['orderPriceMinTickSize']);
  const minOrderSize = finiteNumberOf(record['orderMinSize']);
  return {
    marketId,
    ...(conditionId === undefined ? {} : { conditionId }),
    ...(version === undefined ? {} : { version }),
    outcomes,
    clobTokenIds,
    positionIds,
    negRisk: record['negRisk'] === true,
    closed: record['closed'] === true,
    ...(typeof record['acceptingOrders'] === 'boolean' ? { acceptingOrders: record['acceptingOrders'] as boolean } : {}),
    ...(tickSize === undefined ? {} : { tickSize }),
    ...(minOrderSize === undefined ? {} : { minOrderSize }),
  };
}

/**
 * 市场里第 index 个 outcome 的可交易 assetId。
 * @param market - 已解析市场。
 * @param outcomeIndex - outcome 下标。
 * @returns assetId 与标签；越界或缺失时 undefined。
 */
export function outcomeAssetOf(
  market: PolymarketMarketInfo,
  outcomeIndex: number,
): { readonly assetId: string; readonly outcome: string } | undefined {
  const asset = market.version === 'v2' ? market.positionIds[outcomeIndex] : market.clobTokenIds[outcomeIndex];
  const outcome = market.outcomes[outcomeIndex];
  if (asset === undefined || asset === '' || outcome === undefined) return undefined;
  return { assetId: asset, outcome };
}

/**
 * assetId 在市场里的下标；找不到时退回 outcome 标签匹配。
 * @param market - 已解析市场。
 * @param assetId - CLOB 的 token id 或 position id。
 * @param outcome - 可选 outcome 标签（来自订单/成交行）。
 * @returns 下标；认不出时 undefined。
 */
export function outcomeIndexOfAsset(
  market: PolymarketMarketInfo,
  assetId: string,
  outcome?: string,
): number | undefined {
  const assets = market.version === 'v2' ? market.positionIds : market.clobTokenIds;
  const byAsset = assets.indexOf(assetId);
  if (byAsset !== -1) return byAsset;
  // 有的行同时给出两套 id；另一套里匹配到也算。
  const byOther = market.clobTokenIds.indexOf(assetId);
  if (byOther !== -1) return byOther;
  const byPosition = market.positionIds.indexOf(assetId);
  if (byPosition !== -1) return byPosition;
  if (outcome !== undefined) {
    const byOutcome = market.outcomes.findIndex((label) => label === outcome);
    if (byOutcome !== -1) return byOutcome;
  }
  return undefined;
}

/**
 * 带 outcome 下标与 assetId 的完整交易身份。
 * @param market - 已解析市场。
 * @param outcomeIndex - outcome 下标。
 * @returns 身份；越界时 undefined。
 */
export function marketOutcomeOf(
  market: PolymarketMarketInfo,
  outcomeIndex: number,
): { readonly market: PolymarketMarketInfo; readonly assetId: string; readonly outcome: string; readonly ticker: string } | undefined {
  const asset = outcomeAssetOf(market, outcomeIndex);
  if (asset === undefined) return undefined;
  return {
    market,
    ...asset,
    ticker: tickerOf(market.marketId, outcomeIndex),
  };
}

function levelsOf(value: unknown): PolymarketBookLevel[] {
  if (!Array.isArray(value)) return [];
  const levels: PolymarketBookLevel[] = [];
  for (const item of value) {
    const record = recordOf(item);
    if (record === undefined) continue;
    const price = finiteNumberOf(record['price']);
    const size = finiteNumberOf(record['size']);
    if (price === undefined || size === undefined || price < 0 || size < 0) continue;
    levels.push({ price, size });
  }
  return levels;
}

/**
 * 解析 `/book` 响应。
 * @param raw - JSON。
 * @returns 订单簿；缺 `bids`/`asks` 或结构不对时 undefined。
 */
export function parseBook(raw: unknown): PolymarketBook | undefined {
  const record = recordOf(raw);
  if (record === undefined || !Array.isArray(record['bids']) || !Array.isArray(record['asks'])) return undefined;
  const tickSize = textOf(record['tick_size']);
  const minOrderSize = textOf(record['min_order_size']);
  const version = record['version'] === 'v2' ? 'v2' : undefined;
  const assetId = textOf(record['asset_id']);
  const bids = levelsOf(record['bids']).sort((left, right) => right.price - left.price);
  const asks = levelsOf(record['asks']).sort((left, right) => left.price - right.price);
  return {
    ...(assetId === undefined ? {} : { assetId }),
    ...(version === undefined ? {} : { version }),
    negRisk: record['neg_risk'] === true,
    ...(tickSize === undefined ? {} : { tickSize }),
    ...(minOrderSize === undefined ? {} : { minOrderSize }),
    bids,
    asks,
  };
}

/**
 * 市价单要用的可成交限价：从盘口逐档吃到 qty 的数量，返回最后一档的价格。
 *
 * BUY 吃 asks（从低到高），SELL 吃 bids（从高到低）。深度不够时返回最差一档
 * （订单仍可 FAK 部分成交；FOK 会整单失败）。盘口为空返回 undefined，由调用方
 * 决定回退 `referencePrice` 还是拒绝。
 * @param book - 订单簿。
 * @param side - 买/卖。
 * @param qty - 要成交的份额。
 * @returns 可成交的价格；没有档位时 undefined。
 */
export function marketablePriceOf(
  book: PolymarketBook,
  side: 'buy' | 'sell',
  qty: number,
): number | undefined {
  const levels = side === 'buy' ? book.asks : book.bids;
  if (levels.length === 0) return undefined;
  let filled = 0;
  for (const level of levels) {
    filled += level.size;
    if (filled >= qty) return level.price;
  }
  return levels[levels.length - 1]!.price;
}

/**
 * 按 condition id 找 Gamma 市场的 URL。
 * @param base - Gamma origin。
 * @param conditionId - 0x 的 condition id。
 * @returns URL。
 */
export function conditionMarketsUrl(base: string, conditionId: string): string {
  const params = new URLSearchParams();
  params.append('condition_ids', conditionId);
  // 已结算但尚未赎回的持仓也算 OPEN；Gamma 默认只返回未关闭市场。
  params.set('closed', 'any');
  params.set('limit', '10');
  return `${base.replace(/\/+$/, '')}/markets?${params.toString()}`;
}

/**
 * 从 Gamma 的列表响应里按 conditionId 选出市场。
 * @param body - `GET /markets?condition_ids=` 的 JSON。
 * @param conditionId - 期望的 condition id（大小写不敏感）。
 * @returns 市场信息；找不到时 undefined。
 */
export function marketForCondition(body: unknown, conditionId: string): PolymarketMarketInfo | undefined {
  if (!Array.isArray(body)) return undefined;
  const wanted = conditionId.toLowerCase();
  for (const item of body) {
    const record = recordOf(item);
    if (record === undefined || typeof record['conditionId'] !== 'string') continue;
    if (record['conditionId'].toLowerCase() !== wanted) continue;
    return parseGammaMarketInfo(item);
  }
  return undefined;
}
