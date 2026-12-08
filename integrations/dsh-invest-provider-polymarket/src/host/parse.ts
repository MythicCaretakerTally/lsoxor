// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 上游响应的解析:Gamma 的市场元数据 + CLOB 的概率序列。
 *
 * 三个必须钉住的形状(上游改一处,`tests/parse.spec.ts` 先红):
 *
 *  · Gamma 的 `outcomes` / `outcomePrices` / `clobTokenIds` 是**字符串化的 JSON
 *    数组**(`'["Yes","No"]'`)。按数组读会把整段当成一个 outcome,或者抛一个
 *    与真实原因无关的 TypeError。
 *  · `prices-history` 给的是 `{history:[{t,p}]}` —— `t` 是**秒**,`p` 是概率,
 *    没有 OHLC,也没有成交量。K 线由本包按桶从点聚出来,成交量留 `undefined`
 *    (上游没有这个数,补 0 就是把「没有」写成「成交为零」)。
 *  · `volume` / `liquidity` 在 Gamma 里既有 number 又有数字字符串;`''` / `'-'`
 *    不是 0。
 *
 * @module dsh-invest-provider-polymarket/host/parse
 */

import { tickerOf } from './symbol.ts';

/** Gamma 的一条市场记录(只声明用到的字段)。 */
interface GammaMarketRecord {
  readonly id?: unknown;
  readonly question?: unknown;
  readonly slug?: unknown;
  readonly groupItemTitle?: unknown;
  readonly description?: unknown;
  readonly outcomes?: unknown;
  readonly outcomePrices?: unknown;
  readonly clobTokenIds?: unknown;
  readonly closed?: unknown;
  readonly active?: unknown;
  readonly enableOrderBook?: unknown;
  readonly acceptingOrders?: unknown;
  readonly endDate?: unknown;
  readonly volumeNum?: unknown;
  readonly volume?: unknown;
  readonly volume24hr?: unknown;
  readonly liquidityNum?: unknown;
  readonly liquidity?: unknown;
  readonly oneDayPriceChange?: unknown;
  readonly orderPriceMinTickSize?: unknown;
  readonly lastTradePrice?: unknown;
  readonly bestBid?: unknown;
  readonly bestAsk?: unknown;
  /**
   * 所属事件。列表接口(`/markets`)会给,单条查询(`/markets/{id}`)不给,
   * `/events` 里嵌套的 market 也不给 —— 后者由调用方自己把事件传进来。
   */
  readonly events?: unknown;
}

/** 一个 outcome 的可交易身份 + 展示字段。 */
export interface OutcomeRow {
  /** `<marketId>.<outcomeIndex>`。 */
  readonly ticker: string;
  readonly marketId: string;
  readonly outcomeIndex: number;
  /** CLOB 的 token id(`clobTokenIds[i]`)。 */
  readonly tokenId: string;
  readonly question: string;
  /** outcome 标签(`Yes` / `No` / 候选人名)。 */
  readonly outcome: string;
  /** 最新概率(0–1);上游没给时 undefined。 */
  readonly price?: number;
  /** 24 小时涨跌幅(百分数,`1.5` = +1.5%);只有第一个 outcome 有。 */
  readonly changePct?: number;
  /** 24 小时计价成交额。 */
  readonly quoteVolume?: number;
  /** 累计成交额。 */
  readonly volume?: number;
  /** 当前流动性。 */
  readonly liquidity?: number;
  /** 结算时间(上游的 ISO 串)。 */
  readonly endDate?: string;
  /** 最小价格变动。 */
  readonly mintick?: number;
  /** 所属事件 id / 标题;市场记录自带时用它的,不依赖单独的 `/events` 请求。 */
  readonly eventId?: string;
  readonly eventTitle?: string;
  /** 市场是否已关闭(目录会过滤掉,但详情仍可能需要)。 */
  readonly closed: boolean;
}

/** 一个市场的不可变元数据(用于回到上游取价格序列)。 */
export interface MarketMetadata {
  readonly marketId: string;
  readonly tokens: readonly string[];
  readonly outcomes: readonly string[];
  readonly question: string;
  readonly endDate?: string;
}

/** 价格序列上的一个点。 */
export interface PricePoint {
  /** epoch 毫秒。 */
  readonly time: number;
  /** 概率 0–1。 */
  readonly price: number;
}

/**
 * 把上游的「数组或字符串化 JSON 数组」读成字符串数组。
 *
 * 字符串元素逐个 trim,并丢掉空串 —— 空 outcome 不是 outcome。
 * @param value - 上游字段。
 * @returns 数组;认不出时空数组。
 */
export function stringArrayOf(value: unknown): string[] {
  let source: unknown = value;
  if (typeof value === 'string') {
    const text = value.trim();
    if (text === '') return [];
    try {
      source = JSON.parse(text);
    } catch {
      return [];
    }
  }
  if (!Array.isArray(source)) return [];
  const out: string[] = [];
  for (const item of source as readonly unknown[]) {
    if (typeof item === 'string' || typeof item === 'number') {
      const text = String(item).trim();
      if (text !== '') out.push(text);
    }
  }
  return out;
}

/**
 * 读一个有限数:接受 number 与数字字符串,`''` / `'-'` / `null` / 布尔都是 undefined。
 *
 * `0` 是合法值(概率 0 是真实的「市场认为不可能」),不能当缺失去猜。
 * @param value - 上游字段。
 * @returns 有限数或 undefined。
 */
export function finiteNumberOf(value: unknown): number | undefined {
  if (typeof value === 'number') return Number.isFinite(value) ? value : undefined;
  if (typeof value === 'string') {
    const text = value.trim();
    if (text === '') return undefined;
    const parsed = Number(text);
    return Number.isFinite(parsed) ? parsed : undefined;
  }
  return undefined;
}

/** 读一个非空字符串(trim);其它都是 undefined。 */
function textOf(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const text = value.trim();
  return text === '' ? undefined : text;
}

/**
 * 读市场 id:上游可能给 number 或 string;只接受十进制数字写法。
 *
 * `1e6` / `0x10` / `" 559652 "` 之外的写法会让 ticker 语法与上游 id 对不上,
 * 一律当没有这个市场。
 * @param value - 上游字段。
 * @returns 规范 id 或 undefined。
 */
function marketIdOf(value: unknown): string | undefined {
  const text = typeof value === 'number' ? String(value) : textOf(value);
  if (text === undefined || !/^[1-9]\d{0,15}$/.test(text)) return undefined;
  return text;
}

/**
 * 一个市场是否还能交易。
 *
 * `acceptingOrders === false` 与 `closed === true` 都不进目录;`enableOrderBook`
 * 缺失时按「有订单簿」处理(老市场的这条字段历史上缺过)。
 */
function tradeableOf(market: GammaMarketRecord): boolean {
  if (market.closed === true) return false;
  if (market.enableOrderBook === false) return false;
  if (market.acceptingOrders === false) return false;
  return true;
}

/**
 * 从一条 Gamma 市场记录读出不可变元数据。
 * @param market - 上游记录。
 * @returns 元数据;缺 id / outcomes / token 时 undefined。
 */
export function metadataOf(market: GammaMarketRecord | undefined): MarketMetadata | undefined {
  if (market === undefined) return undefined;
  const marketId = marketIdOf(market.id);
  if (marketId === undefined) return undefined;
  const outcomes = stringArrayOf(market.outcomes);
  const tokens = stringArrayOf(market.clobTokenIds);
  if (outcomes.length === 0 || tokens.length !== outcomes.length) return undefined;
  return {
    marketId,
    tokens,
    outcomes,
    question: textOf(market.question) ?? `market ${marketId}`,
    ...(textOf(market.endDate) === undefined ? {} : { endDate: textOf(market.endDate) as string }),
  };
}

/**
 * 市场记录自带的所属事件。
 *
 * `/markets` 的每一条都带 `events: [{id,title,...}]`(实测 100/100),而
 * `/markets/{id}` 与 `/events` 里嵌套的 market 都不带。读它可以让目录行的事件
 * 分组覆盖到**每一个**市场,不必先筛出 negRisk 多 outcome 事件再回填。
 * @param market - 上游记录。
 * @returns 事件 id 与标题;没有或形状不符时 undefined。
 */
function eventOf(market: GammaMarketRecord): { id: string; title: string } | undefined {
  const events = Array.isArray(market.events) ? market.events : [];
  const first = events[0];
  if (typeof first !== 'object' || first === null) return undefined;
  const record = first as Record<string, unknown>;
  const rawId = record['id'];
  const id = typeof rawId === 'number' ? String(rawId) : textOf(rawId);
  const title = textOf(record['title'])?.trim();
  if (id === undefined || title === undefined || title === '') return undefined;
  return { id, title };
}

/**
 * 一条市场记录 → 它的全部 outcome 行。
 *
 * 跳过:不可交易、缺 token、outcome 与 token 数量对不上。**不**跳过
 * `price` 缺失的市场 —— 价格是快照的事,目录要能把标的列出来。
 * @param market - 上游记录。
 * @param maxOutcomes - 本页还要多少个 outcome(超了就截断)。
 * @returns 行(可能为空)。
 */
export function rowsOfMarket(market: GammaMarketRecord, maxOutcomes: number): OutcomeRow[] {
  if (!tradeableOf(market)) return [];
  const metadata = metadataOf(market);
  if (metadata === undefined) return [];
  const prices = stringArrayOf(market.outcomePrices);
  const changePct = changePctOf(market, prices[0]);
  const mintick = finiteNumberOf(market.orderPriceMinTickSize);
  const volume = finiteNumberOf(market.volumeNum) ?? finiteNumberOf(market.volume);
  const liquidity = finiteNumberOf(market.liquidityNum) ?? finiteNumberOf(market.liquidity);
  const quoteVolume = finiteNumberOf(market.volume24hr);
  const event = eventOf(market);
  const rows: OutcomeRow[] = [];
  for (let index = 0; index < metadata.outcomes.length; index += 1) {
    if (rows.length >= maxOutcomes) break;
    const tokenId = metadata.tokens[index];
    const outcome = metadata.outcomes[index];
    if (tokenId === undefined || outcome === undefined) continue;
    const price = finiteNumberOf(prices[index]);
    const row: OutcomeRow = {
      ticker: tickerOf(metadata.marketId, index),
      marketId: metadata.marketId,
      outcomeIndex: index,
      tokenId,
      question: metadata.question,
      outcome,
      closed: market.closed === true,
      ...(price === undefined ? {} : { price }),
      // 24h 涨跌是市场级的(按 YES 价),套到 NO 上会变成反号 —— 只给第一个 outcome。
      ...(index === 0 && changePct !== undefined ? { changePct } : {}),
      ...(quoteVolume === undefined ? {} : { quoteVolume }),
      ...(volume === undefined ? {} : { volume }),
      ...(liquidity === undefined ? {} : { liquidity }),
      ...(metadata.endDate === undefined ? {} : { endDate: metadata.endDate }),
      ...(mintick === undefined ? {} : { mintick }),
      ...(event === undefined ? {} : { eventId: event.id, eventTitle: event.title }),
    };
    rows.push(row);
  }
  return rows;
}

/**
 * 24 小时涨跌幅(%)= delta / 前值。
 *
 * `oneDayPriceChange` 是概率的绝对差(0.01 = 涨 1 个百分点),而快照列问的是
 * 涨跌百分比。前值算不出来(≤0)时不编一个数。
 * @param market - 上游记录。
 * @param current - 当前概率(字符串形式)。
 * @returns 百分数或 undefined。
 */
function changePctOf(market: GammaMarketRecord, current: string | undefined): number | undefined {
  const delta = finiteNumberOf(market.oneDayPriceChange);
  const price = finiteNumberOf(current);
  if (delta === undefined || price === undefined) return undefined;
  const previous = price - delta;
  if (!Number.isFinite(previous) || previous <= 0) return undefined;
  return (delta / previous) * 100;
}

/**
 * 把 Gamma 的市场列表响应解析成行。
 *
 * @param body - 响应正文(必须是数组)。
 * @param maxOutcomes - outcome 总数上限。
 * @returns 行与「市场 id → 元数据」(用于把 token id 记进缓存)。
 * @throws 正文不是数组时抛可读错误(把网关的 HTML 当成「没有市场」会让目录静默变空)。
 */
export function parseGammaMarketList(
  body: unknown,
  maxOutcomes: number,
): {
  readonly rows: readonly OutcomeRow[];
  readonly metadata: readonly MarketMetadata[];
  /** 上游这一页的原始条数(用来判断「短页 = 到底了」)。 */
  readonly rawCount: number;
} {
  if (!Array.isArray(body)) {
    throw new TypeError('gamma /markets 的响应不是数组(上游形状变了或被网关拦下)');
  }
  const rows: OutcomeRow[] = [];
  const metadata: MarketMetadata[] = [];
  for (const entry of body as readonly unknown[]) {
    if (typeof entry !== 'object' || entry === null) continue;
    const record = entry as GammaMarketRecord;
    const meta = metadataOf(record);
    if (meta !== undefined && tradeableOf(record)) metadata.push(meta);
    const remaining = maxOutcomes - rows.length;
    if (remaining <= 0) continue;
    rows.push(...rowsOfMarket(record, remaining));
  }
  return { rows, metadata, rawCount: body.length };
}

/**
 * 解析一条 Gamma 市场详情(详情面与 token 回查共用)。
 * @param body - 响应正文。
 * @returns 记录;形状不符时 undefined。
 */
export function parseGammaMarket(body: unknown): GammaMarketRecord | undefined {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) return undefined;
  const record = body as GammaMarketRecord;
  return marketIdOf(record.id) === undefined ? undefined : record;
}

/**
 * 一条市场记录上的展示字段(详情面用)。
 * @param market - 上游记录。
 * @returns 只含解析成败已确定的字段。
 */
export interface MarketFacts {
  readonly marketId: string;
  readonly question: string;
  readonly slug?: string;
  readonly description?: string;
  readonly endDate?: string;
  readonly volume?: number;
  readonly volume24hr?: number;
  readonly liquidity?: number;
  readonly outcomes: readonly string[];
  readonly prices: readonly (number | undefined)[];
  readonly closed: boolean;
}

/**
 * 读出一份市场的展示事实。
 * @param market - 上游记录。
 * @returns 事实;缺 id 时 undefined。
 */
export function factsOfMarket(market: GammaMarketRecord): MarketFacts | undefined {
  const marketId = marketIdOf(market.id);
  if (marketId === undefined) return undefined;
  const outcomes = stringArrayOf(market.outcomes);
  const priceTexts = stringArrayOf(market.outcomePrices);
  const prices = outcomes.map((_, index) => finiteNumberOf(priceTexts[index]));
  const volume = finiteNumberOf(market.volumeNum) ?? finiteNumberOf(market.volume);
  const liquidity = finiteNumberOf(market.liquidityNum) ?? finiteNumberOf(market.liquidity);
  return {
    marketId,
    question: textOf(market.question) ?? `market ${marketId}`,
    ...(textOf(market.slug) === undefined ? {} : { slug: textOf(market.slug) as string }),
    ...(textOf(market.description) === undefined ? {} : { description: textOf(market.description) as string }),
    ...(textOf(market.endDate) === undefined ? {} : { endDate: textOf(market.endDate) as string }),
    ...(volume === undefined ? {} : { volume }),
    ...(finiteNumberOf(market.volume24hr) === undefined ? {} : { volume24hr: finiteNumberOf(market.volume24hr) as number }),
    ...(liquidity === undefined ? {} : { liquidity }),
    outcomes,
    prices,
    closed: market.closed === true,
  };
}

/**
 * 解析 `prices-history` 的响应。
 *
 * 上层用 `classifyError` 区分 429/404;这里只负责「200 的正文里有没有一段能用的
 * 点」。**空 history 是合法页**,不是错误(上市前 / 还没成交的市场就长这样)。
 * @param body - 响应正文(`{history:[{t,p}]}`)。
 * @returns 点数组(升序由调用方再排)。
 * @throws 正文形状不符,或某个点的时间/价格不可读时抛可读错误。
 */
export function parsePriceHistory(body: unknown): PricePoint[] {
  if (typeof body !== 'object' || body === null) {
    throw new TypeError('clob prices-history 的响应不是对象(上游形状变了或被网关拦下)');
  }
  const history = (body as { history?: unknown }).history;
  if (history === undefined) return [];
  if (!Array.isArray(history)) {
    throw new TypeError('clob prices-history 的 history 不是数组');
  }
  const points: PricePoint[] = [];
  for (let index = 0; index < history.length; index += 1) {
    const item = history[index];
    if (typeof item !== 'object' || item === null) {
      throw new TypeError(`clob prices-history 第 ${String(index)} 项不是对象`);
    }
    const record = item as { t?: unknown; p?: unknown };
    const seconds = finiteNumberOf(record.t);
    const price = finiteNumberOf(record.p);
    if (seconds === undefined || price === undefined) {
      throw new TypeError(`clob prices-history 第 ${String(index)} 项的时间或价格不可读`);
    }
    points.push({ time: Math.round(seconds * 1000), price });
  }
  return points;
}
