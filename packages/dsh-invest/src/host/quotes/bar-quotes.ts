// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 自选的**真实行情来源**:走宿主已经存在的数据面(Router 门面 + 工作区设置)。
 *
 * 这里把「自选要的行情」翻译成宿主行情缓存认识的一次
 * 读取:
 *
 *  · venue / ticker 来自请求行自带的两个字段(自选条目上就存着)。
 *    只有裸 ticker 的目标不合法:取数端点是标的自己的属性,读取期拿某个全局值去补
 *    只会猜错 —— 用户改了别处的设置,`BTCUSDT` 就指向另一个交易所。
 *  · 最新价 = 最近一根**日内**收盘价(日线收盘是「昨天的价」,标成最新价就是
 *    在骗人);前收 = **上一交易日**日线收盘价,所以涨跌幅是相对昨收的当日涨跌
 *    (不是 24 小时滑动窗口)。开高低与量优先用今天正在形成的那根日线;日线还停在
 *    上一交易日时(腾讯 A 股盘中),改从当日分钟线取,和分时/最新价同一天。
 *  · 日线必须取一个**显式窗口** `[今天-30 天, 今天+1 天]` + `limit:40`:
 *    Router 门面背后的 `HostFeed` 缺省窗口以 `floor(now/DAY)` 为 `to`、以 `limit` 往前推,而
 *    Binance 的 `limit` 是从 `startTime`(含)往后数 —— 窗口太窄(或 limit 太小)
 *    会只拿到 D-2/D-1,前收变成 D-2 收盘、开高低变成 D-1,整行晚一天。30 天是为了
 *    非 24/7 市场:周末、节后、盘前,最后一根日线不是今天,但仍是最近一次收盘。
 *  · 分时按场馆声明的最细日内周期取(1 分钟 → 5 分钟 → … → 小时线),读不到才退回日线。
 *  · `asOf` 是**最后一根 bar 的开盘时间**,不是取数时间;`stale` 按它到现在的
 *    距离算。行情健康时必须显示「实时」,而不是常年「过期」。
 *  · 两次读取都走 `HostFeed` 的 LRU/单飞/代理/限速,所以自选不会成为绕过服务面
 *    的第二条出站路径。
 *  · 单只票失败**不拖垮整批**:能取到的照常返回;全部失败才抛错,让 `getQuotes`
 *    折成 `quote-failed` 并显示可重试原因。
 *
 * @module dsh-invest/host/quotes/bar-quotes
 */

import { homedir } from 'node:os';
import { describeError } from '../../shared/errors.ts';
import { timeframeMsOf } from '../../shared/timeframe.ts';
import type { FeedBar, HostFeed } from '../feed/index.ts';
import { openWindows, sessionAt } from '../feed/session.ts';
import { instrumentRefKey } from '../../shared/invest/identity.ts';
import { timeframeOfVela, velaTimeframe } from '../../shared/invest/timeframe.ts';
import { pointsOfBars, vwapOf } from '../../shared/invest/intraday.ts';
import type { VenueClock } from '../../shared/venue-clock.ts';
import type { CatalogHit, CatalogLookup } from '../../shared/invest/catalog.ts';
import type {
  SparkInterval,
  WatchlistQuote,
  WatchlistQuoteQuery,
  WatchlistQuoteSource,
  WatchlistScope,
} from '../../shared/watchlist.ts';

/** 这个来源的 id。 */
export const FEED_QUOTE_SOURCE_ID = 'dsh-invest:feed';

/**
 * 「实时」窗口:最后一根 bar 比现在老过它,报价就不再是「刚刚」。
 *
 * 这里**只回答实时/不实时**,不回答「延迟还是过期」:界面把 5–30 分钟叫「延迟」、
 * 更老叫「过期」(见 watchlist 插件的 `quoteStatusOf`)。所以 `quote.stale` 的
 * 含义是「超出实时窗口」,不是「已经过期」—— 两者用同一个 5 分钟起点,界面才能
 * 与服务端给出同一个答案的第一段。
 */
export const QUOTE_LIVE_WINDOW_MS = 5 * 60_000;

/**
 * 分时取多少根分钟线。
 *
 * A 股一天 240 分钟(4 小时),但首尾两根都落在整分上(09:30 / 11:30 / 13:00 /
 * 15:00),实际会到 242 根;留一点余量,横轴才数得满「开盘到收盘」。
 */
const SPARK_MINUTE_BARS = 250;

/** 分钟线读不到时退到小时线,形状够用即可。 */
const SPARK_HOURLY_BARS = 48;

/**
 * 场馆声明的周期里，哪些是自选走势可用的日内周期。
 *
 * 没有 `venues` 的旧宿主/替身保持旧的 `1` → `60` 尝试顺序；场馆明确声明了
 * 周期时默认 5m，再退回 1m 和更粗档。
 * @param venueTimeframes - 场馆声明的 Vela 周期；缺席时 undefined。
 * @returns Vela 日内周期候选（5m 优先）。
 */
function sparkCandidatesOf(venueTimeframes: readonly string[] | undefined): readonly string[] {
  if (venueTimeframes === undefined) return ['1', '60'];
  const declared = new Set(venueTimeframes.flatMap((timeframe) => {
    const vela = velaTimeframe(timeframe);
    return vela === undefined ? [] : [vela];
  }));
  return SPARK_CANDIDATES.filter((timeframe) => declared.has(timeframe));
}

/**
 * 一根日内周期的请求上限：覆盖整场为基准，1m 保持旧下限 250，其余至少 48。
 * @param timeframe - Vela 日内周期。
 * @param session - 本场窗口；连续市场为 undefined。
 * @returns 请求的 limit。
 */
function sparkLimitOf(
  timeframe: string,
  session: { readonly start: number; readonly end: number } | undefined,
): number {
  const floor = timeframe === '1' ? SPARK_MINUTE_BARS : SPARK_HOURLY_BARS;
  if (session === undefined) {
    if (timeframe === '5') return Math.ceil(DAY / timeframeMsOf(timeframe)!) + 2;
    return floor;
  }
  const barMs = timeframeMsOf(timeframe);
  if (barMs === undefined || barMs <= 0) return floor;
  return Math.max(floor, Math.ceil((session.end - session.start) / barMs) + 2);
}

/** Vela 日内周期 → 契约周期；只认候选表里的五档。 */
function sparkIntervalOf(timeframe: string | undefined): SparkInterval | undefined {
  if (timeframe === undefined) return undefined;
  const canonical = timeframeOfVela(timeframe);
  return canonical === '1m' || canonical === '5m' || canonical === '15m'
    || canonical === '30m' || canonical === '1h'
    ? canonical
    : undefined;
}

/** 比 1m 粗的周期给新鲜度阈值补的余量：按 bar 时长超过 1 分钟的部分算。 */
function sparkFreshnessSlackOf(interval: SparkInterval | undefined): number {
  switch (interval) {
    case '5m': return 4 * 60_000;
    case '15m': return 14 * 60_000;
    case '30m': return 29 * 60_000;
    case '1h': return 59 * 60_000;
    default: return 0;
  }
}

/**
 * 一个时间戳落在哪个**沪深交易日**。
 *
 * 沪深只有一个时区(UTC+8),按它切日界,不随宿主机器时区漂。
 * @param time - epoch ms。
 * @returns 日序号。
 */
function tradingDayOf(time: number): number {
  return Math.floor((time + 8 * 3_600_000) / 86_400_000);
}

/**
 * bar 时间 → 日期。
 *
 * 日线 bar 按约定标在**交易日的 UTC 零点**(腾讯/东财/FMP 都是这样),所以 UTC
 * 日期就是它标的交易日;分钟 bar 落在场内,用它在 venue 当地的日期。
 * @param time - epoch ms。
 * @returns `YYYY-MM-DD`。
 */
function utcDateOf(time: number): string {
  return new Date(time).toISOString().slice(0, 10);
}

/**
 * 分钟 bar 属于哪个交易日。
 *
 * 已经有「最近一场」时先用它(绝大多数 bar 都落在里面,省掉一次窗口展开);
 * 落不进去(盘前/跨日/没有时钟)再按 bar 自己的时间求,最后退到 UTC 日期。
 * @param clock - 标的时钟。
 * @param session - 已经算出来的最近一场(可缺席)。
 * @param time - bar 的开盘时间。
 * @returns `YYYY-MM-DD`。
 */
function minuteSessionDateOf(
  clock: VenueClock | undefined,
  session: { readonly start: number; readonly end: number; readonly date: string } | undefined,
  time: number,
): string {
  if (session !== undefined && time >= session.start && time <= session.end) return session.date;
  return sessionAt(clock, time)?.date ?? utcDateOf(time);
}

/**
 * 分时线的横轴:本场的绝对交易窗口。
 *
 * 只返回窗口,每个点的位置由客户端按 `sparkTimes` 里的真实时间落进去 ——
 * 午休、收盘集合竞价、上游缺分钟都不会被「数点数」摊平。跨交易日或整段在
 * 盘外时返回 undefined,那种线按点数铺满。
 * @param clock - 标的时钟。
 * @param session - 当天(或最近一场)的交易时段,`sessionAt` 的结果。
 * @param bars - 当天的分钟线(升序)。
 * @returns 横轴;算不出来时 undefined。
 */
export function sparkAxisOf(
  clock: VenueClock | undefined,
  session: { readonly start: number; readonly end: number } | undefined,
  bars: readonly FeedBar[],
): { readonly windows: ReadonlyArray<readonly [number, number]> } | undefined {
  if (clock === undefined || session === undefined || bars.length < 2) return undefined;
  const windows = openWindows(clock, { from: session.start, to: session.end }, 'regular');
  if (windows.length === 0) return undefined;
  const first = bars[0]!.time;
  const last = bars[bars.length - 1]!.time;
  if (first < windows[0]![0] || last > windows[windows.length - 1]![1]) return undefined;
  for (let index = 1; index < bars.length; index += 1) {
    if (bars[index]!.time < bars[index - 1]!.time) return undefined;
  }
  return { windows };
}

/**
 * 分钟线快照可以旧多久。
 *
 * 自选是**按行**读的:同一轮刷新里不同消费者会各要一次(主表、分组汇总、详情卡),
 * 这里声明 5 秒,共享层就让它们复用同一次上游 —— 与 store 的 `refreshSec` 同量级,
 * 不会让界面看到更旧的价格。
 */
const MINUTE_TTL_MS = 5_000;

/**
 * 日线快照可以旧多久。
 *
 * 前收/开高低量来自**已收盘**的日线,一分钟内不会变;60 秒的代价是「今天那根的
 * 实时更新最多晚一分钟」,而收益是四分之三的日线读被复用掉。
 */
const DAILY_TTL_MS = 60_000;

/** 自选走势按由细到粗的日内周期依次读取。 */
const SPARK_CANDIDATES: readonly string[] = ['5', '1', '15', '30', '60'];

/** 前收 / 开高低 / 成交量都来自日线。 */
const DAILY = 'D';

/** 一天的毫秒数:日线窗口按 UTC 日界对齐。 */
const DAY = 86_400_000;

/**
 * 日线窗口往前看多少天。
 *
 * 2 天只够 24/7 的 crypto。A 股周一/节后第一天/每天盘前,两天窗口里只有一根日线,
 * `previousDaily` 必然缺席 —— 整行自选会变成「日线窗口不完整」而不是「上一收盘」。
 * 30 天能跨过春节等长假;窗口里至少有两根交易日线。
 */
const DAILY_LOOKBACK_DAYS = 30;

/**
 * 日线请求的 `limit`。
 *
 * ⚠️ 它**不是**「要几根」:Binance 的 `limit` 从 `startTime` 往后数。30 天窗口
 * 需要 40 根才能保证数到今天(31 个自然日 + 余量);只给 2 根会停在 D-2/D-1 ——
 * 这正是旧实现整行晚一天的根因。
 */
const DAILY_LIMIT = 40;

/** 构造参数。 */
export interface FeedQuoteSourceOptions {
  /** 同一个工作区的 Router 门面（HostFeed 形状，但读路径已经过 Router）。 */
  readonly feed: (hints: { cwd: string }) => Promise<HostFeed>;
  /**
   * 目录库的同步查询面。
   *
   * provider 的 `symbolInfo.description` 常是 `spot:BTC/USDT` 这种带交易类型的
   * 写法,而目录里存的是发布方给的规范名(股票的中文名也在这里)。先查目录、再退
   * provider,报价里的 `name` 才有可读的名字。目录服务在更晚处才构造,所以这里
   * 接收的是一个 getter 形状而不是实例。
   */
  readonly catalog?: { get(key: CatalogLookup): CatalogHit | undefined };
  /**
   * 标的时钟(`clockOf` 优先,其次 venue 级)。
   *
   * 分时线要「从开盘画到收盘」,只有交易所自己的时区与时段能回答。缺省或返回
   * undefined 时不带横轴,界面按点数铺满 —— 24/7 市场本来就没有盘中留白。
   */
  readonly clockOf?: (venue: string, ticker: string) => VenueClock | undefined;
  /** 时钟(测试)。 */
  readonly now?: () => number;
  /** 诊断出口。 */
  readonly warn?: (message: string) => void;
}

/** 解析出来的 venue/ticker。 */
export interface ParsedInstrument {
  readonly venue: string;
  readonly ticker: string;
  /**
   * 条目在加入自选时记下的规范市场键。
   *
   * 多市场 venue(Binance 的现货与 USDⓈ-M 永续)可能共用同一个 ticker;把存下来的
   * 市场键传给取数层,才不会在读取期重新猜一个。
   */
  readonly market?: string;
}


/** 作用域 → 工作区线索(全局自选用 `~/.dsh/invest/settings.json`)。 */
function hintsFor(scope: WatchlistScope): { cwd: string } {
  return { cwd: scope.kind === 'global' ? homedir() : scope.workspace };
}

/** 行情名的查询上限:超过就先显示 ticker(目录读取在后台继续)。 */
const NAME_LOOKUP_TIMEOUT_MS = 1_500;

/**
 * 场所明确说不支持的周期。
 *
 * 每次询价都会重读分钟线(读不到再退小时线),对不支持的场所就是每 5 秒两次必败
 * 的上游调用 —— 它们不会自己变好。记一段时间,期间不再问。
 */
const unsupportedTimeframes = new Map<string, number>();
const UNSUPPORTED_TTL_MS = 10 * 60_000;

/** 一次可选读取的结果:调用方决定失败是致命还是降级。 */
type BarRead =
  | { readonly ok: true; readonly bars: readonly FeedBar[] }
  | { readonly ok: false; readonly message: string };

/** 读一段 bar;失败折成结果而不是异常(错误消息留给调用方判断该不该抛)。 */
async function readBars(
  feed: HostFeed,
  parsed: ParsedInstrument,
  timeframe: string,
  limit: number,
  label: string,
  warn: (message: string) => void,
  window?: { readonly from: number; readonly to: number },
  ttlMs?: number,
): Promise<BarRead> {
  const unsupportedKey = `${parsed.venue}\u0000${timeframe}`;
  const unsupportedUntil = unsupportedTimeframes.get(unsupportedKey);
  if (unsupportedUntil !== undefined) {
    if (Date.now() < unsupportedUntil) {
      return { ok: false, message: `${parsed.venue} 不支持周期 ${timeframe}` };
    }
    unsupportedTimeframes.delete(unsupportedKey);
  }
  try {
    const result = await feed.bars({
      venue: parsed.venue,
      ticker: parsed.ticker,
      ...(parsed.market === undefined ? {} : { market: parsed.market }),
      timeframe,
      limit,
      ...(ttlMs === undefined ? {} : { ttlMs }),
      ...(window ?? {}),
    });
    return { ok: true, bars: result.bars };
  } catch (error) {
    const message = describeError(error);
    const code = typeof error === 'object' && error !== null && 'code' in error
      ? String((error as { readonly code?: unknown }).code)
      : '';
    if (code === 'not-covered') unsupportedTimeframes.set(unsupportedKey, Date.now() + UNSUPPORTED_TTL_MS);
    warn(`[dsh-invest] 自选 ${parsed.venue}:${parsed.ticker} 的${label}读取失败:${message}`);
    return { ok: false, message };
  }
}

/**
 * 标的显示名:优先用源的目录/湖里的 description,取不到退回 ticker。
 *
 * `symbolInfo` 在宿主自己的目录缓存里查(内存 1 小时 / 磁盘 24 小时),不额外打
 * 上游;没有这个能力或查不到时不能挡住报价 —— 名字只是显示层。
 * @param feed - 宿主行情缓存。
 * @param parsed - venue/ticker。
 * @returns 可读名称,或 undefined。
 */
/** 最近报过目录未命中的标的(~每 5 秒一次的上游调用只记一次)；超出上限丢最早的。 */
const nameMissReported = new Set<string>();
const NAME_MISS_MAX = 512;

async function displayNameOf(
  feed: HostFeed,
  parsed: ParsedInstrument,
  catalog?: { get(key: CatalogLookup): CatalogHit | undefined },
  warn?: (message: string) => void,
): Promise<string | undefined> {
  const hit = catalog?.get({
    venue: parsed.venue,
    ticker: parsed.ticker,
    ...(parsed.market === undefined ? {} : { market: parsed.market }),
  });
  const catalogName = hit?.row.name?.trim();
  if (catalogName !== undefined && catalogName !== '' && catalogName !== parsed.ticker) return catalogName;
  /*
   * 名字缺失只能靠日志定位:catalog 有数据、SQL 也命中,但运行期拿不到时,没有
   * 这条就只剩「某些行没名字」这一个现象。每个标的只报一次。
   */
  const missKey = `${parsed.venue}:${parsed.ticker}`;
  if (warn !== undefined && !nameMissReported.has(missKey)) {
    if (nameMissReported.size >= NAME_MISS_MAX) {
      const oldest = nameMissReported.values().next().value;
      if (oldest !== undefined) nameMissReported.delete(oldest);
    }
    nameMissReported.add(missKey);
    warn(`[diag.name] ${missKey} 目录未命中(catalog=${catalog === undefined ? '未接线' : hit === undefined ? 'miss' : JSON.stringify(catalogName ?? '')})`);
  }
  if (feed.symbolInfo === undefined) return undefined;
  const lookup = (async (): Promise<string | undefined> => {
    try {
      const info = await feed.symbolInfo!(parsed.venue, parsed.ticker);
      const description = info.description?.trim();
      if (description === undefined || description === '' || description === parsed.ticker) return undefined;
      return description;
    } catch {
      return undefined;
    }
  })();
  /*
   * 名字是显示层的锦上添花,不能拖住整个报价:冷启动时取目录可能是几十次上游
   * 往返(腾讯 A 股 28 页)。超时就先显示 ticker —— 那次读取仍在后台跑完并落缓存,
   * 下一轮刷新自然就有名字了。
   */
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<undefined>((resolve) => {
    timer = setTimeout(() => resolve(undefined), NAME_LOOKUP_TIMEOUT_MS);
    timer.unref?.();
  });
  try {
    return await Promise.race([lookup, timeout]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

/**
 * 读一只票的真实行情。
 *
 * 日线是**必需**的:没有上一根日线就没有前收,涨跌幅也就无从谈起 —— 那种情况下
 * 编一个 0 比失败更糟。分钟线是**可选**的:读不到就退回日线收盘,但报价要标 stale,
 * 因为那个价格不是「现在」的。
 * @param feed - 宿主行情缓存。
 * @param parsed - venue/ticker。
 * @param key - 请求行的对齐键(回包带上,调用方按它对齐)。
 * @param fetchedAt - 取数时刻。
 * @param warn - 诊断出口。
 * @param clock - 标的交易时段;没有就不带分时横轴。
 * @returns 行情。
 */
/** 一组分钟线的当日开高低量。日线还没更新时用它,和分时共用同一批 bar。 */
function barFactsOf(bars: readonly FeedBar[]): {
  readonly open: number;
  readonly high: number;
  readonly low: number;
  readonly volume?: number;
  readonly quoteVolume?: number;
} {
  const first = bars[0]!;
  let high = Number.NEGATIVE_INFINITY;
  let low = Number.POSITIVE_INFINITY;
  let volume = 0;
  let quoteVolume = 0;
  let hasVolume = false;
  let hasQuoteVolume = false;
  for (const bar of bars) {
    if (bar.high > high) high = bar.high;
    if (bar.low < low) low = bar.low;
    if (bar.volume !== undefined && Number.isFinite(bar.volume)) {
      volume += bar.volume;
      hasVolume = true;
    }
    if (bar.quoteVolume !== undefined && Number.isFinite(bar.quoteVolume)) {
      quoteVolume += bar.quoteVolume;
      hasQuoteVolume = true;
    }
  }
  return {
    open: first.open,
    high,
    low,
    ...(hasVolume ? { volume } : {}),
    ...(hasQuoteVolume ? { quoteVolume } : {}),
  };
}

/** 分钟线的交易日是否已经越过最后一根日线,且是盘中的完整交易时段。 */
function useMinuteFactsOf(
  clock: VenueClock | undefined,
  session: { readonly start: number; readonly end: number } | undefined,
  sparkBars: readonly FeedBar[],
  priceDate: string,
  dailyDate: string,
): boolean {
  return clock !== undefined
    && session !== undefined
    && sparkBars.length > 0
    && priceDate !== dailyDate;
}

async function quoteOf(
  feed: HostFeed,
  parsed: ParsedInstrument,
  key: string,
  fetchedAt: number,
  warn: (message: string) => void,
  catalog?: { get(key: CatalogLookup): CatalogHit | undefined },
  clock?: VenueClock,
): Promise<WatchlistQuote> {
  /*
   * 今天的日界。窗口必须**显式**给:`HostFeed` 的缺省 `from` 是 `to - limit*DAY`,
   * 而 `to` 又被取整到今天开盘;窗口太窄时 `previousDaily` 会缺席。
   * 30 天 + `DAILY_LIMIT` 见文件头的常量注释。
   */
  const today = Math.floor(fetchedAt / DAY) * DAY;
  /*
   * 分钟线要显式给「本场」窗口:缺省窗口是 `to - limit` 分钟,A 股收盘后只剩
   * 250 分钟,上午整段被截掉,走势会从 10:50 才开始。有时钟就按当天的交易时段
   * 取;没有时钟(24/7)保持缺省窗口。港美的整场比 250 分钟长,limit 跟着放宽。
   */
  const session = clock === undefined ? undefined : sessionAt(clock, fetchedAt);
  const sparkWindow = session === undefined ? undefined : { from: session.start, to: session.end };
  /*
   * 场馆声明了哪些日内周期。没有声明（旧宿主/替身）时保持 `1` -> `60` 的旧顺序；
   * 场馆声明里没有日内周期时，走势退回日线收盘。
   */
  const venueTimeframes = feed.venues?.find((one) => one.id === parsed.venue)?.timeframes;
  const sparkCandidates = sparkCandidatesOf(venueTimeframes);
  const readSpark = (timeframe: string): Promise<BarRead> => readBars(
    feed,
    parsed,
    timeframe,
    sparkLimitOf(timeframe, session),
    '日内线',
    warn,
    sparkWindow,
    MINUTE_TTL_MS,
  );
  const firstSpark = sparkCandidates[0];
  const [sparkFirstRead, dailyRead, displayName] = await Promise.all([
    firstSpark === undefined
      ? Promise.resolve<BarRead>({ ok: false, message: `${parsed.venue} 不声明日内周期` })
      : readSpark(firstSpark),
    readBars(feed, parsed, DAILY, DAILY_LIMIT, '日线', warn, {
      from: today - DAILY_LOOKBACK_DAYS * DAY,
      to: today + DAY,
    }, DAILY_TTL_MS),
    displayNameOf(feed, parsed, catalog, warn),
  ]);
  if (!dailyRead.ok) throw new Error(dailyRead.message);
  const dailyBars = dailyRead.bars;
  const lastDaily = dailyBars.at(-1);
  if (lastDaily === undefined) {
    throw new Error(`${parsed.venue}:${parsed.ticker} 没有日线数据`);
  }
  const previousDaily = dailyBars.at(-2);
  let intradayBars: readonly FeedBar[] = [];
  let sparkTimeframe: string | undefined;
  let intradayReadFailed = false;
  if (firstSpark !== undefined) {
    if (!sparkFirstRead.ok) {
      intradayReadFailed = true;
    } else if (sparkFirstRead.bars.length > 0) {
      intradayBars = sparkFirstRead.bars;
      sparkTimeframe = firstSpark;
    }
  }
  for (const timeframe of sparkCandidates.slice(1)) {
    if (intradayBars.length > 0) break;
    const read = await readSpark(timeframe);
    if (!read.ok) {
      intradayReadFailed = true;
    } else if (read.bars.length > 0) {
      intradayBars = read.bars;
      sparkTimeframe = timeframe;
    }
  }
  /*
   * 腾讯 mkline 返回的是「最近 N 根」,收盘后/盘前会把上一交易日的尾盘一起带进来,
   * 分时图会接出一段跨天的形状。沪深只保留最后一个交易日;加密 24 小时交易不裁。
   */
  if (clock?.timezone === 'Asia/Shanghai' && intradayBars.length > 0) {
    const lastDay = tradingDayOf(intradayBars.at(-1)?.time ?? fetchedAt);
    intradayBars = intradayBars.filter((bar) => tradingDayOf(bar.time) === lastDay);
  }
  /*
   * 场馆没有分钟/小时线时，走势退到已取的日线收盘（最近一窗），并标出
   * `sparkInterval: '1d'`。场馆声明了分钟线却读失败时不退回日线：那会把一次
   * 可重试的故障画成一条看起来正常的日线走势。
   */
  const dailySpark = venueTimeframes !== undefined
    && intradayBars.length === 0
    && !intradayReadFailed
    && dailyBars.length >= 2;
  const sparkSource = dailySpark ? dailyBars : intradayBars;
  const spark = sparkSource.map((bar) => bar.close);
  /*
   * 小时线退路只画 spark，不参与最新价与当日事实：与旧行为一致，分钟线读不到
   * 时价格仍来自日线收盘。1m/5m/15m/30m 的最后一根才是当前报价。
   */
  const quoteBar = sparkTimeframe === '60' ? undefined : intradayBars.at(-1);
  /*
   * 时间/横轴:有交易时段且日内 bar 落在窗口内时,界面按真实时间落点;退到小时线
   * 或日线时没有可靠的本场窗口,按点数铺满。
   */
  const sparkAxis = sparkSource.length === 0 || dailySpark
    ? undefined
    : sparkAxisOf(clock, session, intradayBars);
  // 时间只在有交易时段时下传:没有窗口,客户端也无从定位。
  const sparkTimes = dailySpark
    ? sparkSource.map((bar) => bar.time)
    : sparkAxis === undefined ? undefined : intradayBars.map((bar) => bar.time);
  const sparkInterval: SparkInterval | undefined = spark.length === 0
    ? undefined
    : dailySpark
      ? '1d'
      : sparkIntervalOf(sparkTimeframe);
  const freshnessSlack = sparkFreshnessSlackOf(sparkInterval);
  /*
   * 自选列的均价线：只在这一列真的来自 **1 分钟** bar 时给（其他退路不给）。
   * VWAP 的定义与分时视图/详情页 tab 同一份 `vwapOf`。
   */
  const sparkAverage = (() => {
    if (sparkTimeframe !== '1' || spark.length === 0) return undefined;
    const averages = vwapOf(pointsOfBars(intradayBars as never));
    if (averages.length !== spark.length) return undefined;
    const out: number[] = [];
    let last: number | undefined;
    for (const value of averages) {
      if (value !== undefined) last = value;
      if (last === undefined) return undefined;
      out.push(last);
    }
    return out;
  })();

  /*
   * 日内成交量与 spark 同长;没有量的分钟给 0。K 线 hover 要画量柱,
   * 而自选行的 spark 只带收盘;量走同一批日内 bar,不另起一条读取。
   */
  const sparkVolume = intradayBars.length === 0
    ? undefined
    : intradayBars.map((bar) => (
      typeof bar.volume === 'number' && Number.isFinite(bar.volume) ? bar.volume : 0
    ));

  const price = quoteBar?.close ?? lastDaily.close;
  /*
   * 前收是**价格所属交易日**的前一交易日收盘。
   *
   * 日线序列在盘中带上今天那根正在形成的 bar 时(加密、东财等),前收是倒数第二
   * 根;最后一根就是上一交易日时(腾讯 A 股盘中只给到昨天),它本身就是前收。
   * 一律取倒数第二根会把今天和昨天的涨幅加在一起 —— A 股自选的涨幅就是这么错的。
   */
  const quoteBars = quoteBar === undefined ? [] : intradayBars;
  const priceDate = quoteBar === undefined
    ? utcDateOf(lastDaily.time)
    : minuteSessionDateOf(clock, session, quoteBar.time);
  const dailyDate = utcDateOf(lastDaily.time);
  const sessionBars = useMinuteFactsOf(clock, session, quoteBars, priceDate, dailyDate)
    ? quoteBars.filter((bar) => minuteSessionDateOf(clock, session, bar.time) === priceDate)
    : [];
  const useMinuteFacts = sessionBars.length > 0;
  const dayFacts = useMinuteFacts
    ? barFactsOf(sessionBars)
    : {
      open: lastDaily.open,
      high: lastDaily.high,
      low: lastDaily.low,
      ...(lastDaily.volume === undefined ? {} : { volume: lastDaily.volume }),
      ...(lastDaily.quoteVolume === undefined ? {} : { quoteVolume: lastDaily.quoteVolume }),
    };
  const prevDaily = priceDate === dailyDate ? previousDaily : lastDaily;
  /*
   * 价格落在最后一根日线那一天、却没有上一根:日线窗口不完整,没有前收可算
   * (编一个 0 比失败更糟)。最后一根本身就是上一交易日时不需要它。
   */
  if (prevDaily === undefined) {
    throw new Error(`${parsed.venue}:${parsed.ticker} 日线窗口不完整(缺少上一交易日)`);
  }
  const prevClose = prevDaily.close;
  const chg = price - prevClose;
  const pct = prevClose === 0 ? 0 : (chg / prevClose) * 100;
  const asOf = quoteBar?.time ?? lastDaily.time;
  const volume = dayFacts.volume;
  const quoteVolume = dayFacts.quoteVolume;

  return {
    key,
    venue: parsed.venue,
    ticker: parsed.ticker,
    code: parsed.ticker,
    // 上游只回 ticker 的源(腾讯 A 股等)靠这里补名字;目录里没有名字时保持旧行为。
    name: displayName ?? parsed.ticker,
    market: parsed.venue.toUpperCase(),
    price,
    prevClose,
    pct,
    chg,
    open: dayFacts.open,
    high: dayFacts.high,
    low: dayFacts.low,
    ...(volume === undefined ? {} : { volume }),
    // 优先用交易所的计价货币成交额(Binance quoteVolume);没有才用 volume×price 近似。
    ...(quoteVolume !== undefined
      ? { amount: quoteVolume }
      : volume === undefined ? {} : { amount: volume * price }),
    ...(spark.length === 0 ? {} : { spark }),
    ...(spark.length === 0 || sparkInterval === undefined ? {} : { sparkInterval }),
    ...(sparkAverage === undefined ? {} : { sparkAverage }),
    ...(sparkVolume === undefined || sparkVolume.every((one) => one === 0) ? {} : { sparkVolume }),
    ...(sparkTimes === undefined || sparkTimes.length === 0 ? {} : { sparkTimes }),
    ...(sparkAxis === undefined ? {} : { sparkAxis }),
    providerId: FEED_QUOTE_SOURCE_ID,
    asOf,
    fetchedAt,
    /*
     * 退回日线收盘,或最后一根分钟线老过实时窗口,价格就不是「现在」的。
     * 不拿日线的日期判断:A 股盘中(Tencent)日线只到上一交易日,分钟线却是实时
     * 的 —— 按日线判会把整屏 A 股都标成过期。
     */
    stale: quoteBar === undefined || fetchedAt - asOf > QUOTE_LIVE_WINDOW_MS + freshnessSlack,
  };
}

/**
 * 造一个走宿主真实数据面的自选行情来源。
 * @param options - 工作区运行时与时钟。
 * @returns quote source。
 */
export function createFeedQuoteSource(options: FeedQuoteSourceOptions): WatchlistQuoteSource {
  const now = options.now ?? (() => Date.now());
  const warn = options.warn ?? (() => { /* 没有诊断出口时静默 */ });

  return {
    id: FEED_QUOTE_SOURCE_ID,
    async quote(query: WatchlistQuoteQuery): Promise<readonly WatchlistQuote[]> {
      if (query.targets.length === 0) return [];
      /*
       * 结构化目标必须已经拆好:venue/ticker 为空说明调用方没按契约传,直接报错,
       * 而不是回退到字符串解析(那正是要被替换掉的老路径)。
       */
      const invalid = query.targets.find((target) => target.venue.trim() === '' || target.ticker.trim() === '');
      if (invalid !== undefined) {
        throw new Error('报价目标缺少 venue 或 ticker');
      }
      const hints = hintsFor(query.scope);
      const feed = await options.feed(hints);
      const fetchedAt = now();
      /*
       * targets 已经是结构化的:venue/market/ticker 由自选文档给出,这里不再
       * 从字符串里解析,只会把三个字段拼成回包的对齐键。
       */
      const settled = await Promise.allSettled(query.targets.map(async (target) => {
        const key = instrumentRefKey(target);
        return quoteOf(feed, {
          venue: target.venue,
          ticker: target.ticker,
          ...(target.market === undefined ? {} : { market: target.market }),
        }, key, fetchedAt, warn, options.catalog, options.clockOf?.(target.venue, target.ticker));
      }));
      const quotes: WatchlistQuote[] = [];
      const errors: string[] = [];
      for (const result of settled) {
        if (result.status === 'fulfilled') quotes.push(result.value);
        else errors.push(describeError(result.reason));
      }
      if (quotes.length === 0 && errors.length > 0) {
        throw new Error(errors[0]);
      }
      return quotes;
    },
  };
}
