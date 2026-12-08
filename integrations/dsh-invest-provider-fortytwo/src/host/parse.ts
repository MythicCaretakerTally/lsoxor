// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 42 响应形状解析。
 *
 * 上游仍在 Alpha；这里只认本文用到的字段，缺字段时返回 `undefined` 或跳过坏点，
 * 不把 `null` 编成 0。数字接受 number 与数字字符串（索引器有时会发字符串）。
 *
 * @module dsh-invest-provider-fortytwo/host/parse
 */

/** 一个结果代币。 */
export interface OutcomeRecord {
  readonly tokenId: string;
  readonly name: string;
  readonly index: number;
  readonly price?: number;
  readonly payout?: number;
  readonly volume?: number;
  readonly marketCap?: number;
}

/** 一个事件市场。 */
export interface MarketRecord {
  readonly address: string;
  readonly question: string;
  readonly title: string;
  readonly status?: string;
  readonly endDate?: string;
  readonly resolutionTime?: string;
  readonly volume?: number;
  readonly totalMarketCap?: number;
  readonly description?: string;
  readonly outcomes: readonly OutcomeRecord[];
}

/** 目录的一页。 */
export interface MarketPage {
  readonly markets: readonly MarketRecord[];
  readonly hasMore: boolean;
}

/** 一根 OHLC 点（时间仍是 Unix 秒）。 */
export interface OhlcPoint {
  readonly t: number;
  readonly o: number;
  readonly h: number;
  readonly l: number;
  readonly c: number;
  readonly v?: number;
}

/** 当前价格的一行。 */
export interface PriceRecord {
  readonly tokenId: string;
  readonly price?: number;
  readonly updatedAt?: string;
  readonly outcome?: string;
}

function recordOf(value: unknown): Record<string, unknown> | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : undefined;
}

function numberOf(value: unknown): number | undefined {
  if (typeof value === 'number') return Number.isFinite(value) ? value : undefined;
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : undefined;
  }
  return undefined;
}

function textOf(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined;
}

/** 解析一个 outcome。 */
function outcomeOf(raw: unknown): OutcomeRecord | undefined {
  const record = recordOf(raw);
  if (record === undefined) return undefined;
  const tokenRaw = record['tokenId'];
  const tokenId = typeof tokenRaw === 'string'
    ? tokenRaw.trim()
    : typeof tokenRaw === 'number' && Number.isInteger(tokenRaw) && tokenRaw >= 0
      ? String(tokenRaw)
      : undefined;
  const index = numberOf(record['index']);
  if (tokenId === undefined || tokenId === '' || index === undefined || !Number.isInteger(index) || index < 0) {
    return undefined;
  }
  const translation = recordOf(record['translation']);
  const name = textOf(translation?.['name']) ?? textOf(record['name']) ?? `Outcome ${String(index)}`;
  const price = numberOf(record['price']);
  const payout = numberOf(record['payout']);
  const volume = numberOf(record['volume']);
  const marketCap = numberOf(record['marketCap']);
  return {
    tokenId: tokenId.replace(/^0+(?=\d)/u, ''),
    name,
    index,
    ...(price === undefined ? {} : { price }),
    ...(payout === undefined ? {} : { payout }),
    ...(volume === undefined ? {} : { volume }),
    ...(marketCap === undefined ? {} : { marketCap }),
  };
}

/** 解析一个市场。 */
export function parseMarket(raw: unknown): MarketRecord | undefined {
  const record = recordOf(raw);
  if (record === undefined) return undefined;
  const address = textOf(record['address'])?.toLowerCase();
  const question = textOf(record['question']);
  if (address === undefined || question === undefined || !Array.isArray(record['outcomes'])) return undefined;
  const outcomes = record['outcomes']
    .map(outcomeOf)
    .filter((one): one is OutcomeRecord => one !== undefined)
    .sort((left, right) => left.index - right.index);
  const translation = recordOf(record['translation']);
  const title = textOf(translation?.['title']) ?? question;
  const status = textOf(record['status']);
  const endDate = textOf(record['endDate']);
  const resolutionTime = textOf(record['resolutionTime']);
  const volume = numberOf(record['volume']);
  const totalMarketCap = numberOf(record['totalMarketCap']);
  const description = textOf(record['description']) ?? textOf(record['metadataDescription']);
  return {
    address,
    question,
    title,
    ...(status === undefined ? {} : { status }),
    ...(endDate === undefined ? {} : { endDate }),
    ...(resolutionTime === undefined ? {} : { resolutionTime }),
    ...(volume === undefined ? {} : { volume }),
    ...(totalMarketCap === undefined ? {} : { totalMarketCap }),
    ...(description === undefined ? {} : { description }),
    outcomes,
  };
}

/**
 * 解析目录页。
 * @param body - 响应正文。
 * @returns 市场页；形状不认时 undefined。
 */
export function parseMarketPage(body: unknown): MarketPage | undefined {
  const record = recordOf(body);
  if (record === undefined || !Array.isArray(record['data'])) return undefined;
  const pagination = recordOf(record['pagination']);
  return {
    markets: record['data']
      .map(parseMarket)
      .filter((one): one is MarketRecord => one !== undefined),
    hasMore: pagination?.['hasMore'] === true,
  };
}

/**
 * 解析 OHLC。
 * @param body - 响应正文。
 * @returns 数据点；形状不认时 undefined。
 */
export function parseOhlc(body: unknown): OhlcPoint[] | undefined {
  const record = recordOf(body);
  if (record === undefined || !Array.isArray(record['data'])) return undefined;
  const points: OhlcPoint[] = [];
  for (const raw of record['data']) {
    const point = recordOf(raw);
    if (point === undefined) continue;
    const t = numberOf(point['t']);
    const o = numberOf(point['o']);
    const h = numberOf(point['h']);
    const l = numberOf(point['l']);
    const c = numberOf(point['c']);
    if (t === undefined || o === undefined || h === undefined || l === undefined || c === undefined) continue;
    const v = numberOf(point['v']);
    points.push({ t, o, h, l, c, ...(v === undefined ? {} : { v }) });
  }
  return points;
}

/**
 * 解析当前价格。
 * @param body - 响应正文。
 * @returns 价格行；形状不认时 undefined。
 */
export function parsePrices(body: unknown): PriceRecord[] | undefined {
  if (!Array.isArray(body)) return undefined;
  const rows: PriceRecord[] = [];
  for (const raw of body) {
    const record = recordOf(raw);
    if (record === undefined) continue;
    const token = record['tokenId'];
    const tokenId = typeof token === 'string'
      ? token.trim().replace(/^0+(?=\d)/u, '')
      : typeof token === 'number' && Number.isInteger(token) && token >= 0
        ? String(token)
        : undefined;
    if (tokenId === undefined || tokenId === '') continue;
    const price = numberOf(record['price']);
    const updatedAt = textOf(record['updatedAt']);
    const outcome = textOf(record['outcome']);
    rows.push({
      tokenId,
      ...(price === undefined ? {} : { price }),
      ...(updatedAt === undefined ? {} : { updatedAt }),
      ...(outcome === undefined ? {} : { outcome }),
    });
  }
  return rows;
}
