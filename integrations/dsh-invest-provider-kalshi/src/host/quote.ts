// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 批量报价：每只标的一次 `/markets/{ticker}`。
 *
 * 上游**没有**批量端点（那正是本包自己拼一批的原因），所以并发上限是这一层
 * 唯一的成本闸：{@link QUOTE_CONCURRENCY} 只并发跑固定数量的请求，`caps.batch`
 * 刻意不声明 —— 上游没有「单次最多 N 只」这回事，写一个数就是撒谎。
 *
 * 价格口径（预测市场里这三者不是一回事）：
 *  · `price` = 买一 / 卖一的**中间价**（两侧都有报价时）。它才像「当前概率」；
 *    最近成交价可能停在几个小时前。
 *  · 只有一侧或两侧都没价时退 `last_price`，再退 `previous_price`；
 *    三者都拿不到就放 `missing`，不编一个 0。
 *  · `prevClose` 只在 `previous_price > 0` 时给：上游的 `0.0000` 是「还没成交过」，
 *    当成昨收会让核心算出 +∞% 的涨跌。
 *
 * @module dsh-invest-provider-kalshi/host/quote
 */

import type { EgressPort, QuoteBatch, QuoteFacet, QuoteRow, QuoteTarget } from 'dsh-invest';
import { BASE, MARKET_KEY, QUOTE_CONCURRENCY, QUOTE_FIELDS, USER_AGENT } from '../shared/descriptor.ts';
import { errorOfResponse, KalshiError } from './errors.ts';
import { parseMarketDetail, type MarketRecord } from './parse.ts';
import { parseTicker } from './ticker.ts';
import { marketUrl } from './urls.ts';

/** 报价切面的构造参数。 */
export interface QuoteOptions {
  /** 上游 origin（测试/镜像可换）。 */
  readonly base?: string;
  /** 时钟；测试注入固定值（报价没有可用的上游时间戳，用取数时刻）。 */
  readonly now?: () => number;
  /** 并发上限（缺省 {@link QUOTE_CONCURRENCY}）。 */
  readonly concurrency?: number;
}

/** 出站头。 */
const HEADERS = { 'user-agent': USER_AGENT };

/**
 * 受限并发地跑一组异步任务（顺序与输入一致）。
 *
 * 不用 `Promise.all` 一次打满：上游是公共端点，几十个标的同时发容易被 429。
 * @param items - 待处理项。
 * @param limit - 并发上限。
 * @param run - 每一项的处理函数。
 * @returns 与输入同序的结果。
 */
async function mapLimited<T, R>(
  items: readonly T[],
  limit: number,
  run: (item: T) => Promise<R>,
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let next = 0;
  const workers = Array.from({ length: Math.min(Math.max(1, limit), items.length) }, async () => {
    for (;;) {
      const index = next;
      next += 1;
      const item = items[index];
      if (item === undefined) return;
      results[index] = await run(item);
    }
  });
  await Promise.all(workers);
  return results;
}

/**
 * 读一个市场的快照。
 *
 * 404 是「上游没有这个标的」→ `undefined`（调用方放 `missing`，不是整批失败）。
 * 429 / 5xx / 形状坏则抛：那是这一批的共同条件，把 10 条里的一条 429 悄悄咽掉
 * 会让自选里只缺一行而没有可重试的说明。
 * @param port - 宿主出站面。
 * @param ticker - 规范 ticker。
 * @param base - 上游 origin。
 * @returns 市场记录；404 时 undefined。
 */
async function readMarket(
  port: EgressPort,
  ticker: string,
  base: string,
): Promise<MarketRecord | undefined> {
  const response = await port.fetchJson(marketUrl(ticker, base), { headers: HEADERS });
  if (response.status === 404) return undefined;
  if (response.status !== 200) {
    throw errorOfResponse(response.status, `kalshi /markets/${ticker}`, response.body);
  }
  const market = parseMarketDetail(response.body);
  if (market === undefined) {
    throw new KalshiError('upstream-error', `kalshi /markets/${ticker} 的形状不认识（缺 market 记录）`);
  }
  return market;
}

/**
 * 一个市场当前的「概率」。
 * @param market - 市场记录。
 * @returns 0–1 的数，或 undefined（连最近成交价都没有）。
 */
export function priceOf(market: MarketRecord): number | undefined {
  const bid = market.yesBid;
  const ask = market.yesAsk;
  if (bid !== undefined && ask !== undefined && bid > 0 && ask > 0 && ask >= bid) {
    return (bid + ask) / 2;
  }
  if (market.lastPrice !== undefined && market.lastPrice > 0) return market.lastPrice;
  if (market.previousPrice !== undefined && market.previousPrice > 0) return market.previousPrice;
  return undefined;
}

/**
 * 非基础列：`cells` 里只放上游真给了的数。
 * @param market - 市场记录。
 * @returns 稀疏映射（空对象省略）。
 */
function cellsOf(market: MarketRecord): Readonly<Record<string, number>> | undefined {
  const cells: Record<string, number> = {};
  if (market.yesBid !== undefined) cells.bid = market.yesBid;
  if (market.yesAsk !== undefined) cells.ask = market.yesAsk;
  if (market.lastPrice !== undefined) cells.last = market.lastPrice;
  if (market.volume !== undefined) cells['trade-volume'] = market.volume;
  if (market.openInterest !== undefined) cells['open-interest'] = market.openInterest;
  return Object.keys(cells).length === 0 ? undefined : cells;
}

/**
 * 造报价切面。
 * @param options - origin、时钟与并发。
 * @returns `quote` 切面。
 */
export function createKalshiQuote(options: QuoteOptions = {}): QuoteFacet {
  const base = options.base ?? BASE;
  const now = options.now ?? (() => Date.now());
  const concurrency = Math.max(1, Math.floor(options.concurrency ?? QUOTE_CONCURRENCY));

  return {
    caps: { markets: [MARKET_KEY], fields: [...QUOTE_FIELDS] },
    async quote(targets, port): Promise<QuoteBatch> {
      const asOf = now();
      // 目标自带 ticker；写不对的不发请求，但仍然按输入顺序进 missing。
      const resolved = targets.map((target) => ({ target, ticker: parseTicker(target.ticker) }));
      // 同一 ticker 出现多次时只打一次上游（大小写/前后空白不同的写法都会折到一处）。
      const tickers = [...new Set(
        resolved.flatMap((one) => (one.ticker === undefined ? [] : [one.ticker])),
      )];
      const fetched = await mapLimited(tickers, concurrency, (ticker) => readMarket(port, ticker, base));
      const byTicker = new Map<string, MarketRecord | undefined>();
      for (let index = 0; index < tickers.length; index += 1) {
        byTicker.set(tickers[index]!, fetched[index]);
      }

      const rows: QuoteRow[] = [];
      const missing: QuoteTarget[] = [];
      for (const { target, ticker } of resolved) {
        const market = ticker === undefined ? undefined : byTicker.get(ticker);
        const price = market === undefined ? undefined : priceOf(market);
        if (market === undefined || price === undefined) {
          missing.push(target);
          continue;
        }
        const cells = cellsOf(market);
        rows.push({
          ...target,
          price,
          ...(market.previousPrice === undefined || market.previousPrice <= 0
            ? {}
            : { prevClose: market.previousPrice }),
          ...(cells === undefined ? {} : { cells }),
          timestamp: asOf,
        });
      }

      return { rows, asOf, ...(missing.length === 0 ? {} : { missing }) };
    },
  };
}
