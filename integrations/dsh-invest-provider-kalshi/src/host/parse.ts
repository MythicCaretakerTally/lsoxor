// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 上游 JSON → 本包的形状。
 *
 * 三个解析器分别对应三个端点，坏形状一律返回 `undefined`（调用方折成
 * `upstream-error`）而不是抛随机异常 —— 错误消息里要能说「哪个端点形状变了」。
 *
 * 一个反复出现的坑：Kalshi 的**价格与数量都是字符串**（`"0.9100"`、`"28274.34"`），
 * 名字里带 `_dollars` / `_fp`。`0` 是真实价格（「确定不发生」），不能当缺失。
 *
 * @module dsh-invest-provider-kalshi/host/parse
 */

import type { Bar } from 'dsh-invest';
import { HOUR_MS } from '../shared/descriptor.ts';

/** 非空字符串。 */
function textOf(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  return trimmed === '' ? undefined : trimmed;
}

/**
 * 美元 / 张数字符串 → 有限数。
 * @param value - 上游原值（字符串；少数情况是数字）。
 * @returns 有限数，或 undefined。
 */
export function numberOf(value: unknown): number | undefined {
  if (typeof value === 'number') return Number.isFinite(value) ? value : undefined;
  const text = textOf(value);
  if (text === undefined) return undefined;
  const parsed = Number(text);
  return Number.isFinite(parsed) ? parsed : undefined;
}

/**
 * 解析一个市场记录（列表行与详情共用同一形状）。
 *
 * 只取本包用到的字段；多出来的（`yes_ask_size_fp`、`settlement_timer_seconds`…）
 * 原样留在响应里，不搬进内存。
 */
export interface MarketRecord {
  readonly ticker: string;
  readonly eventTicker?: string;
  readonly title?: string;
  readonly yesSubTitle?: string;
  readonly status?: string;
  readonly result?: string;
  readonly marketType?: string;
  readonly floorStrike?: number;
  readonly capStrike?: number;
  readonly yesBid?: number;
  readonly yesAsk?: number;
  readonly lastPrice?: number;
  readonly previousPrice?: number;
  readonly volume?: number;
  readonly volume24h?: number;
  readonly openInterest?: number;
  readonly openTime?: string;
  readonly closeTime?: string;
  readonly rulesPrimary?: string;
  /** 最小价格变动（上游 `price_ranges[].step` 里最粗的一档）。 */
  readonly mintick?: number;
}

/**
 * 从价格档位表里取最小变动。
 *
 * 上游按区间给 step（低档更细）；取**最粗**的一档当刻度的最小单位，避免价格轴
 * 显示到 4 位小数却没有那一档的交易。
 * @param ranges - `price_ranges` 原值。
 * @returns 正数，或 undefined。
 */
function mintickOf(ranges: unknown): number | undefined {
  if (!Array.isArray(ranges)) return undefined;
  let widest: number | undefined;
  for (const range of ranges) {
    if (typeof range !== 'object' || range === null) continue;
    const step = numberOf((range as Record<string, unknown>).step);
    if (step === undefined || step <= 0) continue;
    widest = widest === undefined ? step : Math.max(widest, step);
  }
  return widest;
}

/**
 * 解析一条市场记录。
 * @param value - 上游对象。
 * @returns 记录；没有可用 ticker 时 undefined。
 */
export function parseMarketRecord(value: unknown): MarketRecord | undefined {
  if (typeof value !== 'object' || value === null) return undefined;
  const raw = value as Record<string, unknown>;
  const ticker = textOf(raw.ticker);
  if (ticker === undefined) return undefined;

  const eventTicker = textOf(raw.event_ticker);
  const title = textOf(raw.title);
  const yesSubTitle = textOf(raw.yes_sub_title);
  const status = textOf(raw.status);
  const result = textOf(raw.result);
  const marketType = textOf(raw.market_type);
  const floorStrike = numberOf(raw.floor_strike);
  const capStrike = numberOf(raw.cap_strike);
  const yesBid = numberOf(raw.yes_bid_dollars);
  const yesAsk = numberOf(raw.yes_ask_dollars);
  const lastPrice = numberOf(raw.last_price_dollars);
  const previousPrice = numberOf(raw.previous_price_dollars);
  const volume = numberOf(raw.volume_fp);
  const volume24h = numberOf(raw.volume_24h_fp);
  const openInterest = numberOf(raw.open_interest_fp);
  const openTime = textOf(raw.open_time);
  const closeTime = textOf(raw.close_time);
  const rulesPrimary = textOf(raw.rules_primary);
  const mintick = mintickOf(raw.price_ranges);

  return {
    ticker: ticker.toUpperCase(),
    ...(eventTicker === undefined ? {} : { eventTicker }),
    ...(title === undefined ? {} : { title }),
    ...(yesSubTitle === undefined ? {} : { yesSubTitle }),
    ...(status === undefined ? {} : { status }),
    ...(result === undefined ? {} : { result }),
    ...(marketType === undefined ? {} : { marketType }),
    ...(floorStrike === undefined ? {} : { floorStrike }),
    ...(capStrike === undefined ? {} : { capStrike }),
    ...(yesBid === undefined ? {} : { yesBid }),
    ...(yesAsk === undefined ? {} : { yesAsk }),
    ...(lastPrice === undefined ? {} : { lastPrice }),
    ...(previousPrice === undefined ? {} : { previousPrice }),
    ...(volume === undefined ? {} : { volume }),
    ...(volume24h === undefined ? {} : { volume24h }),
    ...(openInterest === undefined ? {} : { openInterest }),
    ...(openTime === undefined ? {} : { openTime }),
    ...(closeTime === undefined ? {} : { closeTime }),
    ...(rulesPrimary === undefined ? {} : { rulesPrimary }),
    ...(mintick === undefined ? {} : { mintick }),
  };
}

/** `/markets` 一页。 */
export interface MarketPage {
  /** 上游本页的原始行数（判断「短页 = 到底」用它，不用过滤后的行数）。 */
  readonly rawCount: number;
  readonly markets: readonly MarketRecord[];
  /** 下一页游标；最后一页缺席。 */
  readonly cursor?: string;
}

/**
 * 解析 `/markets` 一页。
 *
 * 单行坏掉（没有 ticker）只跳过那一行：一页里混进一条半成品记录不该让整个
 * 目录消失。整页不是 `{markets: [...]}` 才算形状变了。
 * @param body - 响应体。
 * @returns 一页；形状不认时 undefined。
 */
export function parseMarketPage(body: unknown): MarketPage | undefined {
  if (typeof body !== 'object' || body === null) return undefined;
  const raw = body as Record<string, unknown>;
  if (!Array.isArray(raw.markets)) return undefined;
  const markets: MarketRecord[] = [];
  for (const row of raw.markets) {
    const record = parseMarketRecord(row);
    if (record !== undefined) markets.push(record);
  }
  const cursor = textOf(raw.cursor);
  return {
    rawCount: raw.markets.length,
    markets,
    ...(cursor === undefined ? {} : { cursor }),
  };
}

/**
 * 解析 `/markets/{ticker}` 详情。
 *
 * 上游把记录包在 `{market: {…}}` 里；也接受裸记录（镜像/未来形状），少一层
 * 解析失败比多一层宽容更没价值。
 * @param body - 响应体。
 * @returns 记录；形状不认时 undefined。
 */
export function parseMarketDetail(body: unknown): MarketRecord | undefined {
  if (typeof body !== 'object' || body === null) return undefined;
  const raw = body as Record<string, unknown>;
  return parseMarketRecord(raw.market ?? raw);
}

/** 一根 60 分钟的 K 线（从上游 candlesticks 折出来）。 */
export interface CandleRow {
  /** bar 的**开盘**时刻（epoch ms）= `end_period_ts` − 1 小时。 */
  readonly time: number;
  readonly open: number;
  readonly high: number;
  readonly low: number;
  readonly close: number;
  readonly volume?: number;
  readonly openInterest?: number;
}

/** 解析结果：可用的 K 线与「这一小时没有成交」的跳过的桶数。 */
export interface CandlePage {
  readonly rows: readonly CandleRow[];
  /** 上游给了桶但没有 OHLC（该小时没有成交）的数量；诊断与测试用。 */
  readonly empty: number;
}

/** 读取价格字段；缺席返回 undefined，形状坏则抛。 */
function priceField(price: Record<string, unknown>, key: string): number | undefined {
  const value = price[key];
  // 缺席 = 这一小时没有成交（上游只给 previous_dollars）；有值却不是数字 = 形状坏了。
  if (value === undefined || value === null || value === '') return undefined;
  const parsed = numberOf(value);
  if (parsed === undefined) throw new TypeError(`${key} 不是有限数`);
  return parsed;
}

/**
 * 解析 `candlesticks` 响应。
 *
 * 两种坏形状要分开：
 *  · 整页不是 `{candlesticks: [...]}` / 某根缺 `end_period_ts` / 价格不是数字
 *    → **抛**（上游改了口径，空页会让图表以为「没有交易」）；
 *  · 某根只有 `previous_dollars`（该小时没有成交，2026-11-28 实测：日内的
 *    稀疏市场大量如此）→ **跳过**。造一根 `O=H=L=C` 的假 K 线比留空更糟：
 *    零振幅的蜡烛 Vela 什么都不画，却会污染日线聚合出来的开收盘。
 * @param body - 响应体。
 * @returns 升序 K 线；整页形状不认时 undefined。
 */
export function parseCandlesticks(body: unknown): CandlePage | undefined {
  if (typeof body !== 'object' || body === null) return undefined;
  const raw = body as Record<string, unknown>;
  if (!Array.isArray(raw.candlesticks)) return undefined;

  const rows: CandleRow[] = [];
  let empty = 0;
  for (const item of raw.candlesticks) {
    if (typeof item !== 'object' || item === null) return undefined;
    const candle = item as Record<string, unknown>;
    const endSeconds = numberOf(candle.end_period_ts);
    if (endSeconds === undefined) return undefined;
    const time = (endSeconds * 1000) - HOUR_MS;
    if (!Number.isFinite(time)) return undefined;

    const price = candle.price;
    if (typeof price !== 'object' || price === null) return undefined;
    const fields = price as Record<string, unknown>;
    let quote: { open: number; high: number; low: number; close: number } | undefined;
    try {
      const open = priceField(fields, 'open_dollars');
      const high = priceField(fields, 'high_dollars');
      const low = priceField(fields, 'low_dollars');
      const close = priceField(fields, 'close_dollars');
      if (open !== undefined && high !== undefined && low !== undefined && close !== undefined) {
        quote = { open, high, low, close };
      }
    } catch (error) {
      throw new TypeError(`candlesticks 第 ${String(rows.length + 1)} 根：${error instanceof Error ? error.message : String(error)}`);
    }
    if (quote === undefined) {
      empty += 1;
      continue;
    }
    const volume = numberOf(candle.volume_fp);
    const openInterest = numberOf(candle.open_interest_fp);
    rows.push({
      time: Math.floor(time),
      ...quote,
      ...(volume === undefined ? {} : { volume }),
      ...(openInterest === undefined ? {} : { openInterest }),
    });
  }

  rows.sort((left, right) => left.time - right.time);
  return { rows, empty };
}

/**
 * 一行 K 线 → 核心的 `Bar`。
 * @param row - 解析后的行。
 * @returns `Bar`。
 */
export function barOf(row: CandleRow): Bar {
  return {
    eventTime: row.time as unknown as Bar['eventTime'],
    open: row.open,
    high: row.high,
    low: row.low,
    close: row.close,
    ...(row.volume === undefined ? {} : { volume: row.volume }),
    ...(row.openInterest === undefined ? {} : { openInterest: row.openInterest }),
  };
}

/**
 * 1h K 线 → 00:00 UTC 的日线。
 *
 * 口径按 04-bars：open = 当天第一根的开盘、high/low = 全天极值、close = 最后一根
 * 的收盘、volume = 求和（一根都没有 volume 时保持 undefined，不补 0）、
 * open_interest 取当天最后一个已知值（它是时点量，求和没有意义）。
 * @param hourly - 升序的 1h K 线。
 * @returns 升序日线。
 */
export function dailyOf(hourly: readonly Bar[]): Bar[] {
  const buckets = new Map<number, {
    time: number;
    open: number;
    high: number;
    low: number;
    close: number;
    volume?: number;
    openInterest?: number;
  }>();

  for (const bar of hourly) {
    const day = Math.floor(bar.eventTime / 86_400_000) * 86_400_000;
    const existing = buckets.get(day);
    if (existing === undefined) {
      buckets.set(day, {
        time: day,
        open: bar.open,
        high: bar.high,
        low: bar.low,
        close: bar.close,
        ...(bar.volume === undefined ? {} : { volume: bar.volume }),
        ...(bar.openInterest === undefined ? {} : { openInterest: bar.openInterest }),
      });
      continue;
    }
    existing.high = Math.max(existing.high, bar.high);
    existing.low = Math.min(existing.low, bar.low);
    existing.close = bar.close;
    if (bar.volume !== undefined) existing.volume = (existing.volume ?? 0) + bar.volume;
    if (bar.openInterest !== undefined) existing.openInterest = bar.openInterest;
  }

  return [...buckets.values()]
    .sort((left, right) => left.time - right.time)
    .map((bucket) => ({
      eventTime: bucket.time as unknown as Bar['eventTime'],
      open: bucket.open,
      high: bucket.high,
      low: bucket.low,
      close: bucket.close,
      ...(bucket.volume === undefined ? {} : { volume: bucket.volume }),
      ...(bucket.openInterest === undefined ? {} : { openInterest: bucket.openInterest }),
    }));
}

/**
 * 裁出一页（04-bars §3 的四步）。
 *
 * 升序 → 按 `eventTime` 去重（留**最后**一条）→ 裁闭区间 `[from, to]` →
 * 多于 `limit` 时留**尾部**。取头部会让图表的回溯分页第二页什么都没加。
 * @param bars - 已升序的 K 线（允许有重复时刻）。
 * @param from - 窗口起点（含）。
 * @param to - 窗口终点（含）。
 * @param limit - 单页上限。
 * @returns 一页。
 */
export function pageOfBars(
  bars: readonly Bar[],
  from: number,
  to: number,
  limit: number,
): Bar[] {
  const inside = bars.filter((bar) => bar.eventTime >= from && bar.eventTime <= to);
  if (inside.length === 0) return [];
  const deduped = new Map<number, Bar>();
  for (const bar of inside) deduped.set(bar.eventTime, bar);
  const ordered = [...deduped.values()].sort((left, right) => left.eventTime - right.eventTime);
  const capped = Math.max(1, Math.floor(limit));
  return ordered.length > capped ? ordered.slice(ordered.length - capped) : ordered;
}
