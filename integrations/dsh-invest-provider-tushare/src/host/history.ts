// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 历史 K 线切面：`daily` / `weekly` / `monthly` 三个**原生**上游端点 + `adj_factor` 算复权。
 *
 * ## 为什么不用上游的「复权行情」接口
 *
 * TuShare 的 `pro_bar` 是**客户端函数**（Python SDK 里把 `daily` 与 `adj_factor` 拼起来），
 * HTTP 面上并没有一个 `adj=qfq` 的接口。所以前/后复权只能自己按因子算 ——
 * 这也是官方文档给的公式：
 *
 *   · 后复权 = 未复权价 × 该交易日的 `adj_factor`
 *   · 前复权 = 未复权价 × 该交易日因子 ÷ **最新**因子
 *
 * ## 前复权的基期为什么必须是「最新的因子」而不是「这一页最后一根的因子」
 *
 * 图表的回溯分页是一页页往前翻的（`to = 本页最旧 - 1`）。如果每页各自按本页末根的
 * 因子归一，那么两页之间只要夹过一次除权，价格就会**跳一下**（5% 的分红 = 5% 的断层），
 * 而两页单独看都「很正常」。所以基期必须是全局的：取该股票最新的因子（锚），
 * 所有页用同一个锚。锚按标的缓存 6 小时（它一年只变几次），窗口内的因子不缓存。
 *
 * ## 周/月线是原生端点，不是日线聚合
 *
 * 上游 `weekly` / `monthly` 给的是实际的周内/月内极值，所以直接用它。代价是复权只能
 * 按**期末那一天的因子**整根缩放：如果除权日落在周/月中间，那一根的缩放会略有偏差
 * （上游自己也不提供按日复权的周线）。README 里写明了这条。
 *
 * ## 空页是合法页
 *
 * 上市前 / 长假 / 停牌整段的窗口，上游给空表（`data: null` 或空 `items`）。
 * 这里返回 `{ bars: [] }`，不抛错、不放宽窗口去「反正拿最新 N 根」。
 *
 * @module dsh-invest-provider-tushare/host/history
 */

import type { Bar, EgressPort, HistoryFacet, HistoryQuery } from 'dsh-invest';
import {
  DEFAULT_LIMIT,
  HISTORY_ADJUST,
  HISTORY_API,
  HISTORY_TIMEFRAMES,
  MINUTE_FREQ,
  MINUTE_PAGE_SIZE,
  MINUTE_TIMEFRAMES,
  PAGE_SIZE,
  type ExchangeVenue,
} from '../shared/descriptor.ts';
import { resolveTokenForQuery, type TokenSourceOptions } from './auth.ts';
import { classifyTushareError, missingTokenError, TushareError } from './errors.ts';
import { createTushareClient, type TushareCall, type TushareClient } from './http.ts';
import { numberOf, optionalNumberOf } from './parse.ts';
import { minuteBarsOf, minuteStampOf } from './minutes.ts';
import { parseTushareTicker, tsCodeOf } from './symbol.ts';
import { dayOfYmd, eventTimeOf, ONE_DAY_MS, ymdOf } from './time.ts';

/** 一根还没复权的上游 K 线。 */
interface RawBar {
  /** 上游的 `trade_date`（`YYYYMMDD`）—— 查复权因子的键。 */
  readonly tradeDate: string;
  /**
   * `trade_date` 当天的 `00:00 UTC`。
   *
   * 复权必须按**这一行的 trade_date**取因子，而不是按 `eventTime`：周/月线的
   * `eventTime` 是周期起点，除权日若落在周期中间，按起点取因子会把整根乘成除权前的
   * 口径（收盘价明明是除权后的实际价），跨周就出现断层。
   */
  readonly tradeDay: number;
  readonly eventTime: number;
  readonly open: number;
  readonly high: number;
  readonly low: number;
  readonly close: number;
  readonly volume?: number;
  readonly amount?: number;
}

/** 一组按日期升序的复权因子。 */
interface FactorSeries {
  readonly days: readonly number[];
  readonly factors: readonly number[];
}

/** 复权锚的缓存条目。 */
interface AnchorEntry {
  readonly factor: number;
  readonly at: number;
}

/** 历史切面的可注入面。 */
export interface HistoryOptions extends TokenSourceOptions {
  /** 这个 venue 的交易所声明：`ts_code` 的后缀由它给定，不靠号段猜。 */
  readonly venue: ExchangeVenue;
  /** 源站；测试/镜像可换。 */
  readonly origin?: string;
  /** 上游客户端；测试注入一个带假端口的实例。 */
  readonly client?: TushareClient;
  /** 时钟；测试注入固定值。 */
  readonly now?: () => number;
  /** 诊断出口（复权锚退化成窗口末根时说明一次）。 */
  readonly warn?: (message: string) => void;
  /** 复权锚的缓存时长，缺省 6 小时。 */
  readonly anchorTtlMs?: number;
}

/** 复权锚的缺省缓存时长：因子一年只变几次，6 小时足够新、也足够省调用。 */
const ANCHOR_TTL_MS = 6 * 3_600_000;

/** 找锚时往回看多少天：够覆盖长期停牌，又只回几百行。 */
const ANCHOR_LOOKBACK_MS = 400 * ONE_DAY_MS;

/**
 * 查因子时把窗口往前放宽多少。
 *
 * 因子是分段常数，所以「窗口首根之前最近的那条」才是它的有效值。放宽一天在正常
 * 情况下够用，但**停牌**期间因子照旧会随除权变（一次分红不因为停牌就不调整），
 * 于是停牌一个月再复牌的股票，窗口首根之前最近的那条因子可能在几十天以外。
 * 放宽一年把这种情况盖住，代价只是多回几百行。
 */
const FACTOR_SLACK_MS = ANCHOR_LOOKBACK_MS;

/** 需要的列。日线的 `amount` 是**千元**、`vol` 是**手**；周/月线反过来（见 `rawBarOf`）。 */
const HISTORY_FIELDS = ['ts_code', 'trade_date', 'open', 'high', 'low', 'close', 'vol', 'amount'] as const;

/** 分钟接口的列。 */
const MINUTE_FIELDS = ['ts_code', 'trade_time', 'open', 'close', 'high', 'low', 'vol', 'amount'] as const;

/** 因子端点需要的列。 */
const FACTOR_FIELDS = ['ts_code', 'trade_date', 'adj_factor'] as const;

/**
 * 周期 → 估算一根 bar 的跨度（缺 `from` 时用它倒推窗口）。
 *
 * 用日历跨度而不是交易日数：`limit × 31 天` 比「limit × 21 交易日」更宽，
 * 宁可少拿几根（合法的短页），也不要因为估窄了让每页都显得「到头了」。
 */
function spanOf(timeframe: string): number {
  if (timeframe === '1w') return 7 * ONE_DAY_MS;
  if (timeframe === '1M') return 31 * ONE_DAY_MS;
  return ONE_DAY_MS;
}

/**
 * 单行 → 未复权 K 线。
 *
 * 量的单位按**周期**折一次（日线与周/月线在上游不是同一口径，见下面的注释）：
 * 契约层一律是 `volume` 手、`amount` 元，与腾讯源一致。
 *
 * @param row - 上游的一行。
 * @param timeframe - 契约层周期。
 * @param where - 诊断前缀。
 * @returns K 线；日期非法时抛错。
 */
function rawBarOf(row: Readonly<Record<string, unknown>>, timeframe: string, where: string): RawBar {
  const tradeDate = typeof row['trade_date'] === 'string' ? row['trade_date'].trim() : '';
  const eventTime = eventTimeOf(tradeDate, timeframe);
  if (eventTime === undefined) {
    throw new TushareError('upstream-error', `${where} 的 trade_date 不认识：${JSON.stringify(row['trade_date'])}`);
  }
  const tradeDay = dayOfYmd(tradeDate);
  if (tradeDay === undefined) {
    throw new TushareError('upstream-error', `${where} 的 trade_date 不认识：${JSON.stringify(row['trade_date'])}`);
  }
  const volume = optionalNumberOf(row['vol'], `${where} 的 vol`);
  const amount = optionalNumberOf(row['amount'], `${where} 的 amount`);
  /*
   * 周/月线的 `vol` / `amount` 与日线**不同口径**（上游字段表只写「周成交量」，没写单位）：
   * 实测 `daily` 的 vol 是手、amount 是千元；`weekly` / `monthly` 的 vol 是股、amount 是元。
   * 一周的日线成交量加起来（手）乘 100 正好等于同一周的 weekly vol，一周的日线成交额
   * （千元）乘 1000 正好等于 weekly amount —— 所以这里按周期折口径，契约层的量一律是
   * 「手」与「元」。不折的表现是周/月图的成交量柱高 100 倍、成交额高 1000 倍。
   */
  const daily = timeframe === '1d';
  return {
    tradeDate,
    tradeDay,
    eventTime,
    open: numberOf(row['open'], `${where} 的 open`),
    high: numberOf(row['high'], `${where} 的 high`),
    low: numberOf(row['low'], `${where} 的 low`),
    close: numberOf(row['close'], `${where} 的 close`),
    ...(volume === undefined ? {} : { volume: daily ? volume : volume / 100 }),
    ...(amount === undefined ? {} : { amount: daily ? amount * 1000 : amount }),
  };
}

/**
 * 因子行 → 升序序列。
 * @param rows - `adj_factor` 的行。
 * @returns 天数与因子（同序）。
 */
function factorSeriesOf(rows: ReadonlyArray<Readonly<Record<string, unknown>>>): FactorSeries {
  const pairs: { day: number; factor: number }[] = [];
  for (const row of rows) {
    const day = dayOfYmd(typeof row['trade_date'] === 'string' ? row['trade_date'] : '');
    if (day === undefined) continue;
    const factor = optionalNumberOf(row['adj_factor'], 'adj_factor');
    if (factor === undefined || factor <= 0) continue;
    pairs.push({ day, factor });
  }
  pairs.sort((left, right) => left.day - right.day);
  return { days: pairs.map((pair) => pair.day), factors: pairs.map((pair) => pair.factor) };
}

/**
 * 某一天的因子：取**不晚于**这一天的最近一条。
 *
 * 因子是分段常数（只在除权日变），所以「沿用上一条」就是定义。
 * 早于第一条的日子退回第一条（上市首日之前的行本就不该出现）。
 * @param series - 因子序列。
 * @param day - 交易日的 `00:00 UTC`。
 * @returns 因子；序列为空时 undefined。
 */
function factorAt(series: FactorSeries, day: number): number | undefined {
  if (series.days.length === 0) return undefined;
  let low = 0;
  let high = series.days.length - 1;
  let found = -1;
  while (low <= high) {
    const middle = (low + high) >> 1;
    const middleDay = series.days[middle];
    if (middleDay === undefined) break;
    if (middleDay <= day) {
      found = middle;
      low = middle + 1;
    } else {
      high = middle - 1;
    }
  }
  const index = found === -1 ? 0 : found;
  return series.factors[index];
}

/**
 * 一根 bar 的缩放系数。
 * @param factor - 这一交易日的因子。
 * @param anchor - 前复权的基期因子；`hfq` 时 undefined。
 * @returns 乘在 OHLC 上的系数。
 */
function scaleOf(factor: number, anchor: number | undefined): number {
  return anchor === undefined ? factor : factor / anchor;
}

/** 乘上缩放系数；成交量与成交额不缩放（它们不随除权重算）。 */
function scaledBar(bar: RawBar, scale: number): Bar {
  return {
    // 核心没有导出 `epochMs()`，所以这里本地转一次（先例：tencent 的 lake-types）。
    eventTime: Math.floor(bar.eventTime) as unknown as Bar['eventTime'],
    open: bar.open * scale,
    high: bar.high * scale,
    low: bar.low * scale,
    close: bar.close * scale,
    ...(bar.volume === undefined ? {} : { volume: bar.volume }),
    ...(bar.amount === undefined ? {} : { amount: bar.amount }),
  };
}

/**
 * 历史切面。
 * @param options - 凭据、源站、客户端与时钟。
 * @returns `history` 切面。
 */
export function createTushareHistory(options: HistoryOptions): HistoryFacet {
  const client = options.client ?? createTushareClient(
    options.origin === undefined ? {} : { origin: options.origin },
  );
  const now = options.now ?? (() => Date.now());
  const anchorTtl = options.anchorTtlMs ?? ANCHOR_TTL_MS;
  const warn = options.warn;
  /** 按标的缓存的复权锚（不是 bar 缓存：只存一个标量，且一年只变几次）。 */
  const anchors = new Map<string, AnchorEntry>();

  /**
   * 取复权锚：最近 400 天里最新的那条因子。
   *
   * 刻意**不依赖**「上游按日期倒序」这一未经文档保证的顺序：拿到整段后自己取最大日期。
   */
  const anchorOf = async (port: EgressPort, tsCode: string, token: string): Promise<number | undefined> => {
    const at = now();
    const cached = anchors.get(tsCode);
    if (cached !== undefined && at - cached.at < anchorTtl) return cached.factor;
    const table = await client.call(port, {
      api: 'adj_factor',
      params: {
        ts_code: tsCode,
        start_date: ymdOf(at - ANCHOR_LOOKBACK_MS),
        end_date: ymdOf(at),
      },
      fields: FACTOR_FIELDS,
      token,
    });
    let newestDay = -1;
    let newest: number | undefined;
    for (const row of table.rows) {
      const day = dayOfYmd(typeof row['trade_date'] === 'string' ? row['trade_date'] : '');
      const factor = optionalNumberOf(row['adj_factor'], 'adj_factor');
      if (day === undefined || factor === undefined || factor <= 0) continue;
      if (day > newestDay) {
        newestDay = day;
        newest = factor;
      }
    }
    if (newest !== undefined) anchors.set(tsCode, { factor: newest, at });
    return newest;
  };

  return {
    caps: {
      timeframes: [...HISTORY_TIMEFRAMES, ...MINUTE_TIMEFRAMES],
      pageSize: PAGE_SIZE,
      // 不声明 `none`：核心的旧投影按「有 none 就先取 none」挑默认值，声明了它
      // 图表默认就会画未复权价 —— A 股跨除权会有假缺口。第一档就是默认档。
      adjust: [...HISTORY_ADJUST],
      // 三份 manifest 是沪深北三个交易所，同一批 A 股源，能互相顶替。
      planes: { stock: 'stock:cn' },
    },
    async fetch(q: HistoryQuery, port) {
      const { venue } = options;
      const parsed = parseTushareTicker(q.series.symbol);
      if (parsed === undefined) {
        throw new TushareError(
          'not-covered',
          `${q.series.symbol} 不是 A 股代码（应形如 600519；也认 600519.SH / sh600519）`,
        );
      }
      if (parsed.exchange !== venue.exchange) {
        // 号段说它属于另一个交易所：这是「给错了 venue」，不是「上游没有」——
        // 但数据面上最接近的答案就是 not-covered，消息里点明去哪儿找。
        throw new TushareError(
          'not-covered',
          `${parsed.code} 属于 ${parsed.exchange}，不在 ${venue.venue}；换一个交易所的 TuShare venue 再试`,
        );
      }
      const tsCode = tsCodeOf(parsed.code, venue.exchange);
      const timeframe = q.series.timeframe;
      const freq = MINUTE_FREQ[timeframe];
      if (freq !== undefined) {
        const token = await resolveTokenForQuery(q.credentials, options);
        if (token === undefined) throw missingTokenError();
        const limit = Math.max(1, Math.min(Math.floor(q.limit ?? DEFAULT_LIMIT), MINUTE_PAGE_SIZE));
        const to = Number.isFinite(q.to) ? (q.to as number) : now();
        const from = Number.isFinite(q.from) ? (q.from as number) : to - limit * 60_000;
        if (to < from) throw new TushareError('bad-args', `窗口起点晚于终点：${String(from)} > ${String(to)}`);
        const table = await client.call(port, {
          api: 'stk_mins',
          params: { ts_code: tsCode, freq, start_date: minuteStampOf(from), end_date: minuteStampOf(to) },
          fields: MINUTE_FIELDS,
          token,
        });
        const inside = minuteBarsOf(table.rows, `${tsCode} 的 stk_mins`)
          .filter((bar) => bar.eventTime >= from && bar.eventTime <= to);
        const page = inside.length > limit ? inside.slice(inside.length - limit) : inside;
        return { bars: page };
      }
      const api = HISTORY_API[timeframe];
      if (api === undefined) {
        throw new TushareError('not-covered', `tushare 不提供周期 ${String(timeframe)}`);
      }
      const asked = q.series.adjust ?? 'qfq';
      if (asked !== 'qfq' && asked !== 'hfq') {
        // caps 只声明了两档；再往里走一步也只是把「不支持」说清楚。
        throw new TushareError(
          'not-covered',
          `tushare 只提供 前复权(qfq) 与 后复权(hfq)；${String(asked)} 不在其中`,
        );
      }

      // 按工作区的凭据优先；拿不到就是一条可操作的错误，而不是空图。
      const token = await resolveTokenForQuery(q.credentials, options);
      if (token === undefined) throw missingTokenError();

      const limit = Math.max(1, Math.min(Math.floor(q.limit ?? DEFAULT_LIMIT), PAGE_SIZE));
      const to = Number.isFinite(q.to) ? (q.to as number) : now();
      const span = spanOf(timeframe);
      const from = Number.isFinite(q.from) ? (q.from as number) : to - limit * span;
      if (to < from) throw new TushareError('bad-args', `窗口起点晚于终点：${String(from)} > ${String(to)}`);

      /*
       * 周/月线往前放宽一个周期再问上游：`trade_date` 是期内某个交易日，事件的
       * `eventTime` 却是周期起点，不放宽就会把「跨过 from 的那一根」整根丢掉。
       * 放宽只会多出一根更老的，而上游按「最新 N 行」截断，所以 limit 不用加一。
       */
      const startDate = ymdOf(from - (timeframe === '1d' ? 0 : span));
      const endDate = ymdOf(to);
      const table = await client.call(port, {
        api,
        params: { ts_code: tsCode, start_date: startDate, end_date: endDate },
        fields: HISTORY_FIELDS,
        token,
      });

      const where = `${tsCode} 的 ${api}`;
      const raws: RawBar[] = [];
      for (const row of table.rows) raws.push(rawBarOf(row, timeframe, where));
      // 空页是合法页：上市前 / 长假 / 停牌整段。
      if (raws.length === 0) return { bars: [] };

      // 复权：窗口内的因子 + （前复权时）全局锚。
      const factorTable = await client.call(port, {
        api: 'adj_factor',
        params: {
          ts_code: tsCode,
          start_date: ymdOf(from - FACTOR_SLACK_MS),
          end_date: endDate,
        },
        fields: FACTOR_FIELDS,
        token,
      });
      const series = factorSeriesOf(factorTable.rows);
      if (series.days.length === 0) {
        throw new TushareError('upstream-error', `TuShare ${where} 的复权因子为空，无法计算 ${asked}`);
      }
      let anchor: number | undefined;
      if (asked === 'qfq') {
        const latest = await anchorOf(port, tsCode, token);
        if (latest === undefined) {
          // 400 天内没有因子（长期停牌/已退市）：退回本页末根的因子。代价是
          // 「跨页缩放可能不一致」，所以必须留下一条诊断，而不是静默降级。
          warn?.(`tushare ${tsCode} 取不到最新复权因子，前复权按本页末根归一（跨页可能不连续）`);
          const newest = raws[raws.length - 1];
          anchor = newest === undefined ? undefined : factorAt(series, newest.tradeDay);
        } else {
          anchor = latest;
        }
      }

      // 升序 → 按 eventTime 去重（同刻留最后一条）→ 裁窗口 → 留尾部。
      const byTime = new Map<number, RawBar>();
      for (const bar of raws) byTime.set(bar.eventTime, bar);
      const ordered = [...byTime.values()].sort((left, right) => left.eventTime - right.eventTime);
      const inside = ordered.filter((bar) => bar.eventTime >= from && bar.eventTime <= to);
      const page = inside.length > limit ? inside.slice(inside.length - limit) : inside;
      return {
        bars: page.map((bar) => {
          // 用 trade_date 的因子：周/月线的 eventTime 是周期起点，除权日落在期中时
          // 按起点取会整根错一个除权比例。
          const factor = factorAt(series, bar.tradeDay);
          // 因子表非空时一定取得到；取不到只可能是一条坏行，按 1 处理会让价格
          // 静默错位，所以直接报错。
          if (factor === undefined) {
            throw new TushareError('upstream-error', `TuShare ${where} 在 ${bar.tradeDate} 没有复权因子`);
          }
          return scaledBar(bar, scaleOf(factor, anchor));
        }),
      };
    },
    classifyError: classifyTushareError,
  };
}
