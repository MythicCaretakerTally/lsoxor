/**
 * 单标的分时（`eastmoney:symbol-trends`）。
 *
 * 上游是 `trends2`：对任意 `secid` 回「时间, 开, 收, 高, 低, 量, 额, 均价」的
 * 一分钟序列，外加 `preClose`。指数分时（`eastmoney:trends`）用的是同一个端点，
 * 但那份载荷是四个指数一条，形状不能复用。
 *
 * 三条边界：
 * 1. **只取当天**（`ndays=1`）。上游没有「只要某个交易日」的参数；取 5 天再挑
 *    最后一天会让 `preClose` 与所选交易日对不上（周末/盘前尤其），基线一错整条
 *    分时就是错的。
 * 2. **`data.trends` 为空是合法空页**：还没开盘、当天没成交都这样，界面写
 *    「今日暂无分时」，不是「源坏了」。
 * 3. **代码不认识是 `not-covered`**：标的不在这个源里，不是上游故障。
 *
 * @module dsh-invest-provider-eastmoney/host/trends
 */

import type { EgressPort } from 'dsh-invest';
import { KLINE_BASE, KLINE_UT } from '../shared/descriptor.ts';
import {
  trendTickerOf,
  type SymbolTrendPayload,
  type TrendMarket,
  type TrendPoint,
} from '../shared/trends.ts';
import { eastmoneySymbolOfAny } from './symbol.ts';
import { rememberUsMarketOf, usMarketCandidates } from './stock-history.ts';
import { FeedError } from './errors.ts';
import { getJson } from './http.ts';
import { numberOf, recordOf, textOf } from './parse.ts';

/** 归一后的标的与它的 `secid` 候选（美股三个市场号，其余一个）。 */
export interface TrendSecids {
  readonly ticker: string;
  readonly market: TrendMarket;
  readonly secids: readonly string[];
}

/**
 * 把代码折成东财的 `secid` 候选。
 *
 * A 股按代码段定沪深（复用详情页那条「不猜市场」的规则）；港股固定 `116.`；
 * 美股要试 `105/106/107`，顺序由 `stock-history.ts` 的探测缓存给。
 * @param raw - 归一前的代码（`600519` / `hk00700` / `AAPL`）。
 * @returns 候选；不是 A/港/美股时为 undefined。
 */
export function trendSecidsOf(raw: string): TrendSecids | undefined {
  const resolved = trendTickerOf(raw);
  if (resolved === undefined) return undefined;
  if (resolved.market === 'cn') {
    const symbol = eastmoneySymbolOfAny(resolved.ticker);
    if (symbol === undefined) return undefined;
    return { ...resolved, secids: [`${symbol.market}.${symbol.code}`] };
  }
  if (resolved.market === 'hk') return { ...resolved, secids: [`116.${resolved.ticker}`] };
  return {
    ...resolved,
    secids: usMarketCandidates(resolved.ticker).map((market) => `${market}.${resolved.ticker}`),
  };
}

/** 分时 URL；字段顺序与 `parseSymbolTrend` 的列序是同一份约定。 */
function symbolTrendUrl(secid: string, baseUrl: string): string {
  const params = new URLSearchParams({
    secid,
    ut: KLINE_UT,
    fields1: 'f1,f2,f3,f4,f5,f6,f7,f8,f9,f10,f11,f12,f13',
    fields2: 'f51,f52,f53,f54,f55,f56,f57,f58',
    ndays: '1',
    iscr: '0',
  });
  return `${baseUrl}/api/qt/stock/trends2/get?${params.toString()}`;
}

/**
 * 解析 `trends2` 的响应。
 *
 * 列序是 `time, open, close, high, low, volume, amount, average`：第 3 列才是
 * 最新价，第 8 列是均价。**不要**用 `amount/volume` 自己算均价 —— 指数的量额是
 * 成分股汇总，个股的分钟额也未必与均价同源（既有实现同样直接用 `f58`）。
 * @param body - 上游响应。
 * @param ticker - 错误消息里的标的。
 * @returns 昨收与升序的点；`trends` 为空数组时点也是空数组。
 */
export function parseSymbolTrend(
  body: unknown,
  ticker: string,
): { previousClose?: number; points: TrendPoint[] } {
  const record = recordOf(body);
  if (record === undefined) throw new FeedError('upstream-error', '东方财富分时响应不是对象。');
  const rc = record['rc'];
  if (rc !== undefined && rc !== 0 && rc !== '0') {
    throw new FeedError('upstream-error', `东方财富分时返回 rc=${String(rc)}（${ticker}）。`);
  }
  const data = recordOf(record['data']);
  if (data === undefined) {
    throw new FeedError('not-covered', `东方财富没有 ${ticker} 的分时（代码不存在或上游拒绝）。`);
  }
  // 昨收缺席只少一条基线与涨跌；一分钟序列本身仍然是真数据，不该整条失败。
  const previousClose = numberOf(data['preClose']);
  const rows = data['trends'];
  if (!Array.isArray(rows)) throw new FeedError('upstream-error', '东方财富分时缺 data.trends 数组。');
  const points: TrendPoint[] = [];
  for (const row of rows) {
    if (typeof row !== 'string') throw new FeedError('upstream-error', '东方财富分时行不是字符串。');
    const cells = row.split(',');
    const time = textOf(cells[0]);
    const price = numberOf(cells[2]);
    const averagePrice = numberOf(cells[7]);
    // 少列/坏值只丢这一个点：一根坏分钟不该让整条分时消失。
    if (time === undefined || price === undefined || averagePrice === undefined) continue;
    if (price <= 0 || averagePrice <= 0) continue;
    const volume = numberOf(cells[5]);
    points.push({ time, price, averagePrice, ...(volume === undefined ? {} : { volume }) });
  }
  return previousClose === undefined || previousClose <= 0
    ? { points }
    : { previousClose, points };
}

/**
 * 探下一个市场号之前要不要停。
 *
 * 限速、网络层失败、5xx 换一个 `secid` 也拿到同一份答案，直接抛给 Router 退避。
 * @param error - 上一次尝试的失败。
 * @returns 是则该停。
 */
function isFatalUpstream(error: unknown): boolean {
  if (!(error instanceof FeedError)) return false;
  if (error.code === 'rate-limited' || error.transport) return true;
  return error.status !== undefined && error.status >= 500;
}

/** 一次单标的分时读取的选项（测试换端点用）。 */
export interface SymbolTrendOptions {
  readonly baseUrl?: string;
}

/**
 * 分时端点 origin。
 *
 * `EASTMONEY_TRENDS_ORIGIN` 是 e2e 替身的接缝（沿用 `TUSHARE_ORIGIN` 的做法）：
 * 东财这台主机按 IP 封，CI 与开发机都可能拿不到，故事需要一个确定的响应。
 * 只影响 `trends2`，指数分时与 K 线仍走各自的常量。
 * @returns origin。
 */
function trendsBase(): string {
  const override = process.env.EASTMONEY_TRENDS_ORIGIN;
  return override === undefined || override === '' ? KLINE_BASE : override;
}

/**
 * 读一只标的当天的分时。
 * @param port - 出站端口。
 * @param raw - 详情页拿到的代码。
 * @param options - 端点覆盖。
 * @returns 载荷；`points` 为空表示今天还没有成交。
 */
export async function fetchSymbolTrend(
  port: EgressPort,
  raw: string,
  options: SymbolTrendOptions = {},
): Promise<SymbolTrendPayload> {
  const target = trendSecidsOf(raw);
  if (target === undefined) {
    throw new FeedError('not-covered', `${raw} 不是 A 股 / 港股 / 美股代码，没有分时。`);
  }
  const baseUrl = options.baseUrl ?? trendsBase();
  let lastError: unknown;
  for (const secid of target.secids) {
    try {
      const body = await getJson(port, symbolTrendUrl(secid, baseUrl), `${target.ticker} 分时`);
      const parsed = parseSymbolTrend(body, target.ticker);
      if (target.market === 'us') rememberUsMarketOf(target.ticker, Number(secid.slice(0, secid.indexOf('.'))));
      return {
        ticker: target.ticker,
        market: target.market,
        ...(parsed.previousClose === undefined ? {} : { previousClose: parsed.previousClose }),
        points: parsed.points,
      };
    } catch (error) {
      if (isFatalUpstream(error)) throw error;
      lastError = error;
    }
  }
  throw lastError instanceof Error
    ? lastError
    : new FeedError('not-covered', `东方财富取不到 ${target.ticker} 的分时。`);
}
