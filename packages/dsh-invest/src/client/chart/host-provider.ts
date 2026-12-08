// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 客户端 `DataProvider` 适配器:把宿主的 `/dsh-invest/data/:venue/*` 接成
 * Vela 的数据源。
 *
 * 它只做一件事:拼 URL、把宿主出的 JSON 映射成 Vela 的形状、把失败码折成一句可读
 * 的 reject。数据源本身(代理、限速、缓存、上游目录)全部在宿主侧。
 *
 * 六个可选成员都在这里实现,取舍各不同:
 *
 *  - `subscribe`:走宿主的 WS 推送通道(`client/chart/market-stream.ts`)。**连不上时
 *    自己回退轮询** `getBars({limit:2})` —— 宿主没有 `registerUpgrade`、WS 被中间层
 *    拦掉时,图仍然会动,只是慢 3 秒;连上后自动停轮询。
 *  - `getSymbolInfo`:宿主的 `/data/:venue/symbol`,字段来自**同一份**目录缓存
 *    (最小价格变动在解析目录时就抓好了),不额外打上游。
 *  - `getBarsProgressive`:按页从新到旧拉,每页 `onBatch` 一次 —— 冷标的先画出最新
 *    一屏,再往里补历史。
 *  - `getCalendar`:内置源全是 24×7,整段都算开市;接股票/期货源时这里换成交易所日历。
 *  - `resolveSymbolIcon`:纯客户端的 Ledger CDN(与 Vela 内置 provider 同一家)。
 *  - `configure`:空操作 —— 凭据/代理/限速都在宿主,客户端没有可配的东西。
 *
 * 对 `@luxalgo/vela` 的依赖是**纯类型**的(`import type`),所以这个文件既能被
 * 计划 04 的控制器 value-import,也能在 jsdom 测试里单独跑,而不会把图表库拉进
 * 这条测试路径。
 *
 * `time` 的单位是 epoch **毫秒**,与宿主出站一致 —— 适配器不再换算。Vela 的
 * `OHLCV.time` 本来就是毫秒,而宿主路由已经统一在毫秒上;在两端之间再做一次
 * 秒/毫秒转换只会多出一个「到底谁该乘 1000」的问题。
 *
 * @module dsh-invest/client/chart/host-provider
 */

import type {
  BarRange,
  DataProvider,
  OHLCV,
  ProviderInfo,
  SymbolDescriptor,
  SymbolInfo,
} from '@luxalgo/vela';
import type { ProviderVenueInfo } from '../../shared/sources.ts';
import type { ChartInstrument } from '../../shared/document.ts';
import { MARK_TONES, markOfInstrument } from '../../shared/invest/mark.ts';
import { readPreviousCloseOf } from './previous-close.ts';
import {
  normalizeVenueCapabilities,
  normalizeVenueClock,
  velaSessionOf,
  type ProviderVenueCapabilities,
  type VenueClock,
} from '../../shared/venue-clock.ts';
import { splitTickerMarket } from '../../shared/invest/identity.ts';
import { timeframeOfVela } from '../../shared/invest/timeframe.ts';
import type { Timeframe } from '../../shared/invest/timeframe.ts';
import { timeframeMs } from '../../shared/timeframe.ts';
import { shouldPollNow } from '../panel-visibility.ts';
import { withSessionHeader } from '../session.ts';
import { sharedMarketStream, type MarketStream } from './market-stream.ts';
import { clientChartProviderOf } from './provider-registry.ts';
import { marketIdentityIn, marketKeysOf, venueMarketOf } from './venue-market.ts';

/** fetch 响应的最小切面。 */
export interface FetchResponseLike {
  readonly ok: boolean;
  readonly status: number;
  json(): Promise<unknown>;
}

/** fetch 请求的最小切面。 */
export interface FetchInitLike {
  method?: string;
  headers?: Record<string, string>;
  body?: string;
}

/** fetch 的最小面(测试注入替身)。 */
export type FetchLike = (input: string, init?: FetchInitLike) => Promise<FetchResponseLike>;

/** 带 `lastAsOf()` 的 provider。状态行的「宿主缓存 · asOf」读它。 */
export interface HostProvider extends DataProvider {
  /** 元数据恒在(基类里是可选的):本适配器总是知道自己的名字与能力。 */
  info(): ProviderInfo;
  /** 最近一次**成功**响应的 `asOf`;还没成功过时 `undefined`。 */
  lastAsOf(): number | undefined;
  /**
   * 登记一个标的结构化事实（市场/类型），键是 Vela 交给 provider 的 ticker。
   *
   * Vela 的 `getSymbolInfo(ticker)` 只给字符串；控制器在建图/换标的时已经拿到
   * 结构化身份（文档的 `instrument` 或搜索候选），在这里登记一次，查名与取数就
   * 不必再从串里拆市场段。
   */
  noteSymbolFacts(ticker: string, facts: {
    readonly ticker: string;
    readonly market?: string;
    readonly type?: string;
    readonly name?: string;
  }): void;
  /**
   * 登记一个标的结构化身份，键是完整的 Vela 串 `venue:ticker`。
   *
   * 状态栏/对象树的图标由 Vela 调 `resolveSymbolIcon(symbol)`；那条路拿到的是完整串，
   * 与 `noteSymbolFacts` 的 ticker 键不同。这里让图标也能读结构化的类别/区域。
   */
  noteInstrument?(symbol: string, instrument: ChartInstrument): void;
  /**
   * 已登记的 Vela 串 → 结构化身份；只读登记表，不从串里解析。
   *
   * 目录行在 {@link readSymbols} 里登记过一次，Vela 自己的选择器、图例和
   * 状态栏随后拿到的都是同一个串。
   * @param symbol - 完整 Vela 串 `venue:ticker`。
   * @returns 结构化身份；没登记过时 undefined。
   */
  instrumentOfSymbol?(symbol: string): ChartInstrument | undefined;
  /**
   * Vela ticker → 这次读取的结构化身份。历史缓存包装层用同一份解析建键，
   * 不再按全局市场词表另猜一次。
   */
  resolveIdentity(ticker: string): { readonly ticker: string; readonly market?: string };
  /** Vela 的状态栏/对象树回传完整串，其余面回传 descriptor；两种都要接。 */
  resolveSymbolIcon?(symbol: SymbolDescriptor | string): string | undefined;
  /**
   * 读一份目录(分页扫完,上限见 `SYMBOLS_MAX_ROWS`)。
   *
   * **故意不叫 `listSymbols`**:Vela 在 `registerProvider` 时看到这个名字就会在
   * 挂载阶段把整份目录拉下来建索引。目录只在贡献面真的要看时(预测市场的 outcome
   * 列表)才需要,所以这里按需求读取、按需缓存。
   */
  readSymbols(): Promise<SymbolDescriptor[]>;
}

/** 路由前缀(与 host 半同一个;该文件不 import host 代码)。 */
const ROUTE_PREFIX = '/dsh-invest';
/** 一页取多少行(与宿主 `/data/:venue/symbols` 的上限一致)。 */
const SYMBOLS_PAGE_LIMIT = 2_000;
/** 一份目录最多读多少行:全量目录十几万行,贡献面用不到那么多。 */
const SYMBOLS_MAX_ROWS = 10_000;
/** 没给 `limit` 时的默认根数;与服务端的默认值一致。 */
const DEFAULT_LIMIT = 300;
/**
 * 宿主路由的**传输层**上限(host/feed 的 `MAX_LIMIT`)。这里重写一份而不是 import:
 * 客户端半不 import 宿主代码(见文件头),而这个数一旦漂移,表现是深处的历史整段
 * 拉不出来 —— 所以两处都写死并由用例盯着。
 *
 * 必须夹:Vela 的向后补历史按 `CHUNK_BARS + 1` 根一块请求(0.10.8 的 `CHUNK_BARS`
 * 是 10_000,即 10001 根;`src/core/engine/EngineOrchestrator.ts:86`、`:1045`),原样
 * 发出去会被路由按 `bad-args` 拒掉(400),用户看到的就是「往左拖什么都不来」。夹到
 * 上限之后每次拿到的是**紧邻 `to` 之前**的那一页,历史照样一块一块往回长。
 */
const MAX_TRANSPORT_LIMIT = 5000;
/** `getBarsProgressive` 一页的根数:多数源的单页上限就在这个量级(宿主会再夹)。 */
const PROGRESSIVE_PAGE_BARS = 1_000;
/**
 * 「先画后补」第一帧要多少根。
 *
 * 它只读本地湖，几毫秒；给到一屏以上的量才值得画。湖里没有就返回空，不会因此
 * 多打一次上游。
 */
const PARTIAL_FIRST_BARS = 300;
/** 推送连不上时的轮询间隔;与 Vela 自己对无 `subscribe` 的 provider 用的节奏一致。 */
const FALLBACK_POLL_MS = 3_000;
/** 刚订阅时的连接宽限：WS 还在握手就先别打 REST，避免一次注定被停掉的轮询。 */
const FALLBACK_POLL_GRACE_MS = 800;

/**
 * 插件 venue 的元数据(由 `/sources` 的 venue 投影填)。
 *
 * 核心不再自带任何交易所(微内核),所以这张表是产物层面**唯一**的周期/能力/
 * 时钟/图标来源;表是模块级的,因为 `createHostProvider` 可能在 sources 到达之前
 * 就被页面造好了 —— `info()` 读的是**当下**的表,不是构造那一刻的快照。
 */
const HOST_VENUES_META = new Map<string, ProviderVenueInfo>();

/**
 * 已选好语言的展示名。
 *
 * `/sources` 给的是双语文案，而 Vela 的 `displayName` 是一个字符串。语言在
 * **登记时**决定（页面知道当前 locale），之后 `info()` 不再猜 `navigator`。
 */
const HOST_VENUE_DISPLAY = new Map<string, string>();

/**
 * venue 元数据登记后的通知。
 *
 * 图表按钮的 `when` 依赖这份元数据（预测市场、可下单），而 `/sources` 往往比
 * 第一帧晚到；没有这条通知，按钮只能等下一次换标的才重新求值。
 */
const HOST_VENUE_LISTENERS = new Set<() => void>();

/**
 * 订阅 venue 元数据登记。
 * @param listener - 每次 `registerHostVenue` 之后调用。
 * @returns 取消订阅。
 */
export function subscribeHostVenues(listener: () => void): () => void {
  HOST_VENUE_LISTENERS.add(listener);
  return () => { HOST_VENUE_LISTENERS.delete(listener); };
}

/**
 * 按最长 id 前缀找元数据。
 *
 * 派生源是同一个上游的多个身份(`binance_spot_*`),频道、周期、图标都与 base
 * 相同。只认 `_` 边界,避免 `coinbasex` 误吃 `coinbase`。
 * @param venueId - 派生源 id(小写)。
 * @returns 前缀命中的元数据,或 undefined。
 */
function longestPrefixOf(venueId: string): ProviderVenueInfo | undefined {
  let best: { readonly id: string; readonly meta: ProviderVenueInfo } | undefined;
  for (const [id, meta] of HOST_VENUES_META) {
    if (!venueId.startsWith(`${id}_`)) continue;
    if (best === undefined || id.length > best.id.length) best = { id, meta };
  }
  return best?.meta;
}

/**
 * 当前登记过的 venue id（`/sources` 的 `venue` 投影，按登记顺序）。
 *
 * 给「只认识 provider 名字」的调用方用（下单面板的最近价回退）：宿主的可用源
 * 不在客户端常量表里，只能读这张由 `/sources` 填的表。
 * @returns venue id 快照。
 */
export function hostVenueIds(): readonly string[] {
  return [...HOST_VENUES_META.keys()];
}

/**
 * 登记一个插件 venue 的整份 wire 元数据。
 *
 * 覆盖写:设置页重新读 `/sources` 时同 id 应该拿到新周期/新图标,而不是让第一份
 * 永远赢。宿主侧注册表的同 id 拒绝已经保证了「谁先注册」这件事只发生一次。
 * @param info - `/sources` 里的 `venue` 投影。
 */
export function registerHostVenue(info: ProviderVenueInfo, locale: 'zh' | 'en' = 'zh'): void {
  const id = info.id.trim().toLowerCase();
  if (id === '') return;
  HOST_VENUES_META.set(id, { ...info, timeframes: [...info.timeframes] });
  const label = info.displayName?.[locale] ?? info.displayName?.zh ?? info.displayName?.en;
  if (label !== undefined && label.trim() !== '') HOST_VENUE_DISPLAY.set(id, label.trim());
  else HOST_VENUE_DISPLAY.delete(id);
  for (const listener of [...HOST_VENUE_LISTENERS]) {
    try {
      listener();
    } catch {
      // 一条监听者的失败不该让后面的登记方拿不到自己的数据。
    }
  }
}

/**
 * 取一个 venue 已选好的展示名:精确 id → 最长 `_` 前缀 → 裸 id。
 * @param venueId - provider id。
 * @returns 展示名。
 */
function displayNameOf(venueId: string): string {
  const id = venueId.trim().toLowerCase();
  const exact = HOST_VENUE_DISPLAY.get(id);
  if (exact !== undefined) return exact;
  let best: { readonly id: string; readonly label: string } | undefined;
  for (const [prefix, label] of HOST_VENUE_DISPLAY) {
    if (!id.startsWith(`${prefix}_`)) continue;
    if (best === undefined || prefix.length > best.id.length) best = { id: prefix, label };
  }
  return best?.label ?? venueId;
}

/**
 * venue 声明的周期表(Vela 写法);没登记过(或旧宿主没有这份投影)时 undefined。
 *
 * 详情页的周期条按它过滤:通用档位里总有几个源没有(腾讯 A 股没有 4h),
 * 显示出来只会换来一次 not-covered。
 * @param venueId - provider id。
 * @returns 周期表或 undefined。
 */
export function hostVenueTimeframes(venueId: string): readonly string[] | undefined {
  return metaOf(venueId)?.timeframes;
}

/**
 * 已登记的 venue 元数据（精确 id → 最长 `_` 前缀）。
 *
 * 详情/详情 K 线先读它：图表页已经把整份清单登记过时，这条路径不再发请求。
 * @param venueId - provider id。
 * @returns 元数据或 undefined。
 */
export function hostVenueInfo(venueId: string): ProviderVenueInfo | undefined {
  return metaOf(venueId);
}

/**
 * 取一个 venue 的 capabilities:精确 id → 最长 `_` 前缀 → 今天的全 true。
 * @param venueId - provider id。
 * @returns 能力声明。
 */
function capabilitiesOf(venueId: string): ProviderVenueCapabilities {
  return metaOf(venueId)?.capabilities ?? { enumerate: true, stream: true, symbolInfo: true };
}

/**
 * 取一个 venue 的元数据:精确 id → 最长 `_` 前缀。
 * @param venueId - provider id。
 * @returns 元数据或 undefined(交易所 Key 派生源在测试/旧宿主下会走这里)。
 */
function metaOf(venueId: string): ProviderVenueInfo | undefined {
  const id = venueId.trim().toLowerCase();
  return HOST_VENUES_META.get(id) ?? longestPrefixOf(id);
}

/**
 * 这个 venue 的标的是不是预测市场（事件合约）。
 *
 * 读 manifest 的市场声明而不是 `SymbolInfo.type`：新建一张图要在**第一次取数之前**
 * 决定默认画法，而 `type` 要等 `/symbol` 回来才有时。
 * @param venueId - provider id。
 * @returns 声明里含 `prediction` 市场时为 true。
 */
export function hostVenueIsPrediction(venueId: string): boolean {
  return metaOf(venueId)?.markets?.some((market) => market.family === 'prediction') === true;
}

/**
 * 这个 venue 能不能下单。
 *
 * 只认 manifest 的能力投影：`caps.execution` 缺席就是没有执行切面。旧宿主没有
 * `caps` 时返回 true —— 「没有声明」不等于「不支持」，按旧行为放行。
 * @param venueId - provider id。
 * @returns 有执行切面（或能力未知）时为 true。
 */
export function hostVenueSupportsExecution(venueId: string): boolean {
  const caps = metaOf(venueId)?.caps;
  return caps === undefined || caps.execution !== undefined;
}

/**
 * venue 的周期表 → Vela 的 `SymbolInfo.timeframes`。
 *
 * Vela 只用它把「这个源不供的周期」在顶栏置灰，并据 `finest` 判断更细的档位；
 * 所以 `list` 必须精确（缺一个会灰错，多一个会放过一次 not-covered）。
 * @param venueId - provider id。
 * @returns `{ finest, list }`；没有元数据时 undefined。
 */
function timeframesOfVenue(venueId: string): { finest: string; list: string[] } | undefined {
  const declared = metaOf(venueId)?.timeframes;
  if (declared === undefined || declared.length === 0) return undefined;
  const list = [...new Set(declared)].sort((left, right) => timeframeMs(left) - timeframeMs(right));
  const finest = list[0];
  return finest === undefined ? undefined : { finest, list };
}

/** 从一组周期里挑一个离请求最近的支持档位。 */
function nearestTimeframe(requested: string, supported: readonly string[]): string | undefined {
  const target = timeframeMs(requested);
  let best: string | undefined;
  let distance = Number.POSITIVE_INFINITY;
  for (const candidate of supported) {
    const next = Math.abs(timeframeMs(candidate) - target);
    if (next >= distance) continue;
    best = candidate;
    distance = next;
  }
  return best;
}

/**
 * 造一个 Vela 的 `DataUnavailableError`（不 import 图表库）。
 *
 * Vela 的 `isDataUnavailableError` 只认 `name` + 字段，不认类的身份（provider 可能
 * 自带另一份 Vela）；被它识别后，工作区会切到 `default` 并说明原因，而不是把一次
 * 永久不支持当成空数据一直轮询。
 * @param details - reason、symbol、timeframe 与建议的 default/finest。
 * @returns 带 Vela 错误名的 Error。
 */
function dataUnavailable(details: {
  reason: string;
  symbol?: string;
  timeframe?: string;
  finest?: string;
  default?: string;
}): Error {
  return Object.assign(new Error(`不支持的周期:${details.timeframe ?? ''}`), {
    name: 'DataUnavailableError',
    ...details,
  });
}

/** 把任意值收成普通对象;不是对象时 null。 */
function asRecord(value: unknown): Record<string, unknown> | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
  return value as Record<string, unknown>;
}

/** 读一个有限数;非数时抛一句指出第几根/哪个字段的话。 */
function numberOf(value: unknown, where: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new Error(`宿主行情响应形状不符:${where} 不是有限数。`);
  }
  return value;
}

/** 把宿主的一根 bar 映射成 Vela 的 `OHLCV`。 */
function barOf(value: unknown, index: number): OHLCV {
  const row = asRecord(value);
  if (row === null) {
    throw new Error(`宿主行情响应形状不符:第 ${index} 根不是对象。`);
  }
  const bar: OHLCV & { quoteVolume?: number } = {
    time: numberOf(row['time'] ?? row['eventTime'], `第 ${index} 根的 time`),
    open: numberOf(row['open'], `第 ${index} 根的 open`),
    high: numberOf(row['high'], `第 ${index} 根的 high`),
    low: numberOf(row['low'], `第 ${index} 根的 low`),
    close: numberOf(row['close'], `第 ${index} 根的 close`),
  };
  const volume = row['volume'];
  // volume 是可选的(Vela 的 OHLCV 同):缺席就保持缺席,不要补 0。
  if (typeof volume === 'number' && Number.isFinite(volume)) bar.volume = volume;
  // 分时的 VWAP 需要成交额；Vela 的 OHLCV 没有这个字段，附加为自定义属性。
  const quoteVolume = row['quoteVolume'];
  if (typeof quoteVolume === 'number' && Number.isFinite(quoteVolume)) bar.quoteVolume = quoteVolume;
  return bar;
}

/**
 * 宿主目录的资产类别 → 标的搜索的页签词表。
 *
 * 宿主的 `type` 是各 provider 自己的资产类别（`equity` / `perp` / `fx`），而两个
 * 标的搜索（核心自有弹窗与 Vela 内置 picker）都按 Vela 的页签词表过滤。别名不进
 * 这一层归一，就会在其中一个 picker 里消失。
 * @param value - 宿主目录行的 `type`。
 * @returns 页签词表里的值；空/不认识时原样返回。
 */
function symbolTabTypeOf(value: unknown): string | undefined {
  if (typeof value !== 'string' || value.trim() === '') return undefined;
  const key = value.trim().toLowerCase();
  if (key === 'equity' || key === 'gp') return 'stock';
  if (key === 'perp' || key === 'swap') return 'crypto';
  if (key === 'fx') return 'forex';
  if (key === 'future') return 'futures';
  return value;
}

/**
 * 把宿主的一个标的映射成 Vela 的 `SymbolDescriptor`。
 *
 * `prefix` 刻意不填:对加密交易所来说 provider 名就是身份,Vela 会用它拼
 * `PREFIX:TICKER`。填一个假的
 * listing prefix 会让同一条序列出现两种写法。
 * @param value - 宿主响应里的一条。
 * @param index - 第几条(报错用)。
 * @returns Vela 的标的描述。
 */
function symbolOf(value: unknown, index: number): SymbolDescriptor {
  const row = asRecord(value);
  if (row === null) {
    throw new Error(`宿主标的列表形状不符:第 ${index} 项不是对象。`);
  }
  const ticker = row['ticker'];
  if (typeof ticker !== 'string' || ticker.trim() === '') {
    throw new Error(`宿主标的列表形状不符:第 ${index} 项缺 ticker。`);
  }
  const descriptor: DescribedSymbol = { ticker };
  const description = row['description'];
  if (typeof description === 'string' && description !== '') descriptor.description = description;
  const type = symbolTabTypeOf(row['type']);
  if (type !== undefined) descriptor.type = type;
  const base = row['base'];
  if (typeof base === 'string' && base.trim() !== '') (descriptor as { base?: string }).base = base.trim();
  const quote = row['quote'];
  if (typeof quote === 'string' && quote.trim() !== '') (descriptor as { quote?: string }).quote = quote.trim();
  const price = row['price'];
  if (typeof price === 'number' && Number.isFinite(price)) (descriptor as { price?: number }).price = price;
  const eventId = row['eventId'];
  if (typeof eventId === 'string' && eventId !== '') (descriptor as { eventId?: string }).eventId = eventId;
  const eventTitle = row['eventTitle'];
  if (typeof eventTitle === 'string' && eventTitle !== '') (descriptor as { eventTitle?: string }).eventTitle = eventTitle;
  const outcomeIndex = row['outcomeIndex'];
  if (typeof outcomeIndex === 'number' && Number.isInteger(outcomeIndex)) (descriptor as { outcomeIndex?: number }).outcomeIndex = outcomeIndex;
  return descriptor;
}

/**
 * provider 的注册名 = venue id 本身。
 *
 * 前端不取数、所有源都走宿主,所以一个源只有一个名字,不需要额外后缀。
 * @param venueId - venue id。
 * @returns 注册名(裸 id)。
 */
export function providerNameOf(venueId: string): string {
  return venueId;
}

/**
 * 从描述/ticker 推基础资产。
 *
 * 与 Vela 内置 provider 的 `baseOf` 同一条规则:先看描述的第一段(去掉 `Perpetual`),
 * 否则从 ticker 剥掉计价后缀。图标 CDN 与 `syminfo.basecurrency` 都读它。
 * @param symbol - 一个标的描述。
 * @returns 基础资产;推不出来时退回整个 ticker。
 */
export type DescribedSymbol = SymbolDescriptor & {
  /** 目录给的 base/quote；没有时才从 description/ticker 推。 */
  readonly base?: string;
  readonly quote?: string;
};

function baseAssetOf(symbol: Pick<DescribedSymbol, 'ticker' | 'description' | 'base'>): string {
  const structured = symbol.base?.trim();
  if (structured !== undefined && structured !== '') return structured;
  const fromDescription = symbol.description?.split('/')[0]?.trim();
  if (fromDescription !== undefined && fromDescription !== '') {
    return fromDescription.replace(/\s+Perpetual$/i, '');
  }
  const ticker = symbol.ticker
    // 市场键（`inverse-btc:`）与结算段（`:BTC`）都不是基础资产的一部分。
    .replace(/^[A-Za-z0-9_.-]+:/, '')
    .replace(/:.*$/, '');
  return ticker.replace(/[-_/]?(USDT|USDC|USD1|USDS|BUSD|USD|EUR|PERP)$/i, '') || symbol.ticker;
}

/** 从描述推计价资产(第二段);没有时空串。 */
function quoteAssetOf(symbol: Pick<DescribedSymbol, 'description' | 'quote'>): string {
  const structured = symbol.quote?.trim();
  if (structured !== undefined && structured !== '') return structured;
  const parts = symbol.description?.split('/') ?? [];
  return (parts[1] ?? '').trim().replace(/\s+Perpetual$/i, '');
}

/**
 * 把时钟写进 `syminfo.*`。
 *
 * `session_extended` 在非 24x7 时**总是给**：Vela 在缺省时把整日
 * `00:00–24:00` 当扩展时段，会在图上把整圈都涂成盘前/盘后。
 * @param info - 正在组装的 `SymbolInfo`。
 * @param clock - 已规整的时钟；缺省 = 连续市场。
 */
function applyClock(info: SymbolInfo, clock: VenueClock | undefined): void {
  const spec = velaSessionOf(clock);
  info['timezone'] = clock?.timezone ?? 'Etc/UTC';
  info['session'] = spec.session;
  if (spec.sessionExtended !== undefined) info['session_extended'] = spec.sessionExtended;
}

/**
 * 把「这个标的能画成什么」写进 `SymbolInfo`。
 *
 * 成交量是否可用由上游/目录自己的元数据回答，不按市场家族猜；预测市场可能有成交量
 * （Kalshi / 42 都有），也可能没有。周期表来自 `/sources` 的 venue 投影，Vela 据此
 * 把源供不了的档位置灰，而不是让用户切过去换一次 `not-covered`。
 * @param info - 正在组装的 `SymbolInfo`。
 * @param venueId - provider id。
 */
function applyDisplayFacts(info: SymbolInfo, venueId: string): void {
  const timeframes = timeframesOfVenue(venueId);
  if (timeframes !== undefined) info['timeframes'] = timeframes;
}

/**
 * 没有 `/symbol` 响应时，用 venue 级时钟组一份最小元数据。
 *
 * 场景：源没有目录（长桥）或 `capabilities.symbolInfo === false`。只要有时钟，
 * 时段/时区就该生效；什么都没有时返回 undefined，让引擎自己兜底。
 */
function minimalSymbolInfo(venueId: string, ticker: string, clock: VenueClock | undefined): SymbolInfo | undefined {
  const normalized = normalizeVenueClock(clock);
  if (normalized === undefined) return undefined;
  const prefix = providerNameOf(venueId);
  const info: SymbolInfo = {
    ticker,
    tickerid: `${prefix}:${ticker}`,
    prefix,
    basecurrency: baseAssetOf({ ticker }),
  };
  applyClock(info, normalized);
  applyDisplayFacts(info, venueId);
  return info;
}

/**
 * 把宿主的一条标的元数据映射成 Vela 的 `SymbolInfo`。
 *
 * 只填**知道**的键:引擎对缺席的键自己兜底,而填一个猜出来的价格精度会让价格轴
 * 显示成错的位数(低价币尤其明显)。
 * @param venueId - venue id(拼 `PREFIX:TICKER`)。
 * @param ticker - 调用方给的 ticker。
 * @param value - 宿主 `/symbol` 的响应体。
 * @param fallbackClock - 响应没带 clock 时用 venue 级时钟兜底。
 * @returns `syminfo.*` 的形状。
 */
function symbolInfoOf(
  venueId: string,
  ticker: string,
  value: unknown,
  fallbackClock?: VenueClock,
): SymbolInfo {
  const row = asRecord(value);
  if (row === null) throw new Error('宿主标的元数据形状不符:不是对象。');
  const found = row['ticker'];
  if (typeof found !== 'string' || found.trim() === '') {
    throw new Error('宿主标的元数据形状不符:缺 ticker。');
  }
  // 标的的写法以**调用方给的**为准(与 Vela 自己的 provider 一致);宿主那条只用来
  // 校验存在性与取描述。
  const descriptor: DescribedSymbol = { ticker };
  const description = row['description'];
  if (typeof description === 'string' && description !== '') descriptor.description = description;
  const type = symbolTabTypeOf(row['type']);
  if (type !== undefined) descriptor.type = type;
  const structuredBase = row['base'];
  if (typeof structuredBase === 'string' && structuredBase.trim() !== '') (descriptor as { base?: string }).base = structuredBase.trim();
  const structuredQuote = row['quote'];
  if (typeof structuredQuote === 'string' && structuredQuote.trim() !== '') (descriptor as { quote?: string }).quote = structuredQuote.trim();
  const mintick = row['mintick'];

  const prefix = providerNameOf(venueId);
  const info: SymbolInfo = {
    ticker,
    // 与图表标题/持久化写法同一份:provider 名即前缀(不是交易所自己的品牌)。
    tickerid: `${prefix}:${ticker}`,
    prefix,
    basecurrency: baseAssetOf(descriptor),
  };
  applyClock(info, normalizeVenueClock(row['clock']) ?? normalizeVenueClock(fallbackClock));
  if (descriptor.description !== undefined) info['description'] = descriptor.description;
  if (descriptor.type !== undefined) info['type'] = descriptor.type;
  const quote = quoteAssetOf(descriptor);
  if (quote !== '') info['currency'] = quote;
  if (typeof mintick === 'number' && Number.isFinite(mintick) && mintick > 0) {
    info['mintick'] = mintick;
    info['pricescale'] = Math.round(1 / mintick);
  }
  applyDisplayFacts(info, venueId);
  return info;
}

/**
 * 按 venue 声明的模板渲染标的图标。
 *
 * 模板过 wire（`/sources`），所以它是字符串而不是函数：`{ticker}` / `{base}`
 * 两个占位符，未知占位符原样保留。没有模板 → undefined（首字母兜底，不制造 404）。
 */
function renderSymbolIcon(template: string, symbol: DescribedSymbol): string | undefined {
  const ticker = symbol.ticker.trim();
  if (ticker === '') return undefined;
  const base = baseAssetOf(symbol).trim();
  const url = template
    .replace(/\{ticker\}/g, encodeURIComponent(ticker))
    .replace(/\{base\}/g, encodeURIComponent(base));
  return url.trim() === '' ? undefined : url;
}

/** 结构化标的 → 类别标记的 SVG data URI（Vela 的头像只接受图片 URL）。 */
function markIconUrl(instrument: ChartInstrument): string {
  const mark = markOfInstrument(instrument);
  const tone = MARK_TONES[mark.key] ?? MARK_TONES.other;
  const fontSize = mark.label.length >= 3 ? 14 : mark.label.length === 2 ? 18 : 22;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="44" height="44" viewBox="0 0 44 44">`
    + `<circle cx="22" cy="22" r="22" fill="${tone}"/>`
    + `<text x="22" y="22" fill="#fff" font-family="-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif" font-size="${fontSize}" font-weight="700" text-anchor="middle" dominant-baseline="central">${mark.label}</text>`
    + `</svg>`;
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

/** 把若干页 K 线合成一份升序、按 time 去重的数组(后到的页覆盖同 time 的旧值)。 */
function mergePages(pages: readonly (readonly OHLCV[])[]): OHLCV[] {
  const byTime = new Map<number, OHLCV>();
  for (const page of pages) for (const bar of page) byTime.set(bar.time, bar);
  return [...byTime.values()].sort((left, right) => left.time - right.time);
}

/** 读响应体;不是 JSON 对象时 null(由调用方按状态码决定怎么说)。 */
async function bodyOf(response: FetchResponseLike): Promise<Record<string, unknown> | null> {
  try {
    return asRecord(await response.json());
  } catch {
    return null;
  }
}

/** 把失败信封折成 `code: message`;缺字段时用状态码补齐。 */
function errorText(body: Record<string, unknown> | null, status: number): string {
  const code = typeof body?.['code'] === 'string' ? body['code'] : 'upstream-error';
  const message = typeof body?.['message'] === 'string' ? body['message'] : `HTTP ${status}`;
  return `${code}: ${message}`;
}

/**
 * 造一个指向宿主行情路由的 provider。
 * @param venueId - venue id(`coinbase` / `hyperliquid` / 插件源,以及派生/自定义源)。
 * @param fetchImpl - 注入的 fetch;缺省用全局 `fetch`。
 * @param options - 注入的推送连接(测试用);缺省用页面级单例。
 * @returns 可注册进 Vela 的 provider。
 */
/**
 * 页面里只有一条 Hub 连接。
 *
 * 与「每个 venue 一条」的旧写法相比，这里省掉的不只是 socket：每条连接都有自己的
 * 重连退避与订阅集重放，多开一条就多一套会在断线时同时重试的定时器。venue 的区分
 * 已经由订阅帧里的 `venue` 字段承担。
 */
function hubStreamFor(_venueId: string): MarketStream {
  return sharedMarketStream();
}

export function createHostProvider(
  venueId: string,
  fetchImpl?: FetchLike,
  options: { readonly stream?: MarketStream; readonly router?: boolean } = {},
): HostProvider {
  const doFetch: FetchLike = fetchImpl ?? ((input, init) => globalThis.fetch(input, init));
  const stream = options.stream;
  let last: number | undefined;
  /** 目录在这个适配器实例上只读一次(失败不记,下次重试)。 */
  let catalog: SymbolDescriptor[] | undefined;
  let catalogInFlight: Promise<SymbolDescriptor[]> | undefined;
  /** 逐标的能力缓存：`capabilitiesFor` 是同步的，只能读 `getSymbolInfo` 时存下的值。 */
  const symbolCapabilities = new Map<string, ProviderVenueCapabilities>();
  /** 控制器登记的结构化事实；键是 Vela 交给 provider 的 ticker（可能带市场段）。 */
  const symbolFacts = new Map<string, { ticker: string; market?: string; type?: string; name?: string }>();
  /** 目录行给出的市场键与类型；取数时随请求带回，让候选匹配不必只看 ticker。 */
  const symbolMeta = new Map<string, { readonly market?: string; readonly type?: string }>();
  /** 完整 Vela 串 → 结构化标的；只给状态栏/对象树图标用。 */
  const symbolInstruments = new Map<string, ChartInstrument>();

  /**
   * Vela 交给 provider 的 ticker → 这次读取的结构化身份。
   *
   * 市场轴先取文档登记的事实（控制器换标的时写进来的那份），其次目录行，最后才
   * 按 venue 声明的市场键拆前缀。请求发裸 ticker + `market`/`type`，不再把市场
   * 塞进 `VENUE:MARKET:TICKER` 让宿主重新拆一遍。
   */
  const resolveIdentity = (ticker: string): { ticker: string; market?: string } => {
    const facts = symbolFacts.get(ticker);
    const meta = symbolMeta.get(ticker);
    const venueMeta = metaOf(venueId);
    const split = facts === undefined
      ? splitTickerMarket(ticker, venueMeta === undefined ? undefined : marketKeysOf(venueMeta))
      : { ticker: facts.ticker, market: facts.market };
    const market = split.market ?? meta?.market;
    return {
      ticker: split.ticker,
      ...(market === undefined ? {} : { market }),
    };
  };
  const identityOf = (ticker: string): { ticker: string; market?: string; type?: string } => {
    const facts = symbolFacts.get(ticker);
    const meta = symbolMeta.get(ticker);
    const resolved = resolveIdentity(ticker);
    const type = facts?.type ?? meta?.type;
    return {
      ...resolved,
      ...(type === undefined ? {} : { type }),
    };
  };

  /**
   * 读一段 K 线。
   *
   * 写成局部函数而不是对象方法:`getBarsProgressive` 与 `subscribe` 的回退轮询都要
   * 用它,而对象方法里的 `this` 一被解构调用就会丢。
   */
  const getBars = async (
    ticker: string,
    timeframe: string,
    range: BarRange,
    readOptions?: { readonly partial?: boolean },
  ): Promise<OHLCV[]> => {
    const requested = range.limit ?? DEFAULT_LIMIT;
    const limit = Math.min(MAX_TRANSPORT_LIMIT, Math.max(1, Math.floor(requested)));
    /*
     * 源声明了周期表却收到表外的周期：这是一次**永久**拒绝，不是空数据。抛 Vela 的
     * `DataUnavailableError`（带最近的可用档位），工作区会切过去并说明；否则图表
     * 只会安静地停在空白上，用户以为「这只票没数据」。
     */
    const supported = timeframesOfVenue(venueId);
    if (supported !== undefined && !supported.list.includes(timeframe)) {
      const nearest = nearestTimeframe(timeframe, supported.list);
      throw dataUnavailable({
        reason: 'timeframe',
        symbol: `${venueId}:${ticker}`,
        timeframe,
        finest: supported.finest,
        ...(nearest === undefined ? {} : { default: nearest }),
      });
    }
    /*
     * 常规/扩展时段都走 Router（合并视图 + session 轴）；只有 Router 表达不了的
     * 周期才退回旧 `/data`。
     */
    const resolution = timeframeOfVela(timeframe as Timeframe);
    const routerPath = options.router === true && resolution !== undefined;
    // `partial` 只有 Router 认：先画后补是 `/router/history` 的参数。
    const partial = readOptions?.partial === true && routerPath;
    const common = new URLSearchParams();
    if (range.from !== undefined && range.from > 0) common.set('from', String(range.from));
    if (range.to !== undefined && range.to > 0) common.set('to', String(range.to));
    common.set('limit', String(limit));
    if (partial) common.set('partial', '1');

    /*
     * 标的身份按结构化字段传：venue + 裸 ticker + 市场键 + 资产类型。宿主不再
     * 从 `VENUE:TICKER` 里拆市场，也不必在多市场 venue 上猜默认市场。
     */
    const identity = identityOf(ticker);
    const url = routerPath
      ? (() => {
        const params = new URLSearchParams({
          venue: venueId,
          ticker: identity.ticker,
          timeframe: resolution,
          ...(range.session === 'regular' || range.session === 'extended' ? { session: range.session } : {}),
        });
        if (identity.market !== undefined) params.set('market', identity.market);
        if (identity.type !== undefined) params.set('type', identity.type);
        return `${ROUTE_PREFIX}/router/history?${params.toString()}&${common.toString()}`;
      })()
      : (() => {
        const legacy = new URLSearchParams({ ticker: identity.ticker, timeframe, limit: String(limit) });
        if (range.from !== undefined && range.from > 0) legacy.set('from', String(range.from));
        if (range.to !== undefined && range.to > 0) legacy.set('to', String(range.to));
        if (range.session === 'regular' || range.session === 'extended') legacy.set('session', range.session);
        if (identity.market !== undefined) legacy.set('market', identity.market);
        if (identity.type !== undefined) legacy.set('type', identity.type);
        return `${ROUTE_PREFIX}/data/${encodeURIComponent(venueId)}/bars?${legacy.toString()}`;
      })();

    // provider 是模块级单例,会话 id 只能在这里(请求时)读;写成构造参数会让
    // 页面切换会话后旧 id 一直用下去。
    const response = await doFetch(url, { method: 'GET', headers: withSessionHeader() });
    const body = await bodyOf(response);
    if (!response.ok) {
      throw new Error(errorText(body, response.status));
    }
    if (body === null) {
      throw new Error('宿主行情响应不是 JSON 对象。');
    }
    if (routerPath && body['ok'] !== true) {
      throw new Error(errorText(body, response.status));
    }
    const payload = routerPath ? body['data'] : body;
    if (payload === null || typeof payload !== 'object') {
      throw new Error('宿主行情响应不是 JSON 对象。');
    }
    const bars = (payload as Record<string, unknown>)['bars'];
    if (!Array.isArray(bars)) {
      throw new Error('宿主行情响应形状不符:缺 bars 数组。');
    }
    const asOf = body['asOf'];
    if (typeof asOf !== 'number' || !Number.isFinite(asOf)) {
      throw new Error('宿主行情响应形状不符:asOf 不是有限数。');
    }
    // 先映射再记录 asOf:一根坏 bar 会让整次读取失败,失败的响应不该推进
    // 「宿主缓存 · asOf」—— 否则状态行会把一次坏响应说成新鲜数据。
    const mapped = bars.map((bar, index) => barOf(bar, index));
    // 分时的昨收：所有 1m bar 带同一个自定义字段，chart type 的 barTransform 用它居中。
    if (resolution === '1m') {
      const previousClose = await readPreviousCloseOf(venueId, identity.ticker, metaOf(venueId)?.clock, {
        ...(identity.market === undefined ? {} : { market: identity.market }),
        ...(identity.type === undefined ? {} : { type: identity.type }),
      });
      if (previousClose !== undefined) {
        for (const bar of mapped) (bar as OHLCV & { prevClose?: number }).prevClose = previousClose;
      }
    }
    last = asOf;
    return mapped;
  };

  const readSymbols = async (): Promise<SymbolDescriptor[]> => {
    if (catalog !== undefined) return catalog;
    if (catalogInFlight !== undefined) return catalogInFlight;
    const routerPath = options.router === true;
    const flight = (async (): Promise<SymbolDescriptor[]> => {
      const mapped: SymbolDescriptor[] = [];
      let offset = 0;
      for (;;) {
        const url = routerPath
          ? `${ROUTE_PREFIX}/router/catalog?venue=${encodeURIComponent(venueId)}&limit=${SYMBOLS_PAGE_LIMIT}&offset=${offset}`
          : `${ROUTE_PREFIX}/data/${encodeURIComponent(venueId)}/symbols?limit=${SYMBOLS_PAGE_LIMIT}&offset=${offset}`;
        const response = await doFetch(url, { method: 'GET', headers: withSessionHeader() });
        const body = await bodyOf(response);
        if (!response.ok) throw new Error(errorText(body, response.status));
        if (body === null) throw new Error('宿主标的列表不是 JSON 对象。');
        if (routerPath && body['ok'] !== true) throw new Error(errorText(body, response.status));
        const payload = routerPath ? body['data'] : body;
        if (payload === null || typeof payload !== 'object') {
          throw new Error('宿主标的列表不是 JSON 对象。');
        }
        const rows = (payload as Record<string, unknown>)[routerPath ? 'rows' : 'symbols'];
        if (!Array.isArray(rows)) throw new Error('宿主标的列表形状不符:缺标的数组。');
        for (const row of rows) {
          const descriptor = symbolOf(row, mapped.length);
          const raw = asRecord(row);
          const ticker = raw?.['ticker'];
          if (raw !== null && typeof ticker === 'string') {
            const market = typeof raw['market'] === 'string' && raw['market'] !== '' ? raw['market'] : undefined;
            const type = typeof raw['type'] === 'string' && raw['type'] !== '' ? raw['type'] : undefined;
            if (market !== undefined || type !== undefined) symbolMeta.set(ticker, { market, type });
            const name = typeof raw['name'] === 'string' && raw['name'].trim() !== ''
              ? raw['name'].trim()
              : typeof raw['description'] === 'string' && raw['description'].trim() !== ''
                ? raw['description'].trim()
                : undefined;
            symbolInstruments.set(`${venueId}:${ticker}`, {
              venue: venueId,
              ticker,
              ...(market === undefined ? {} : { market }),
              ...(type === undefined ? {} : { type }),
              ...(name === undefined ? {} : { name }),
            });
          }
          mapped.push(descriptor);
        }
        const nextOffset = (payload as Record<string, unknown>)['nextOffset'];
        if (typeof nextOffset !== 'number' || !Number.isFinite(nextOffset)
          || nextOffset <= offset || nextOffset >= SYMBOLS_MAX_ROWS) break;
        offset = nextOffset;
      }
      catalog = mapped;
      return mapped;
    })();
    catalogInFlight = flight;
    try {
      return await flight;
    } finally {
      if (catalogInFlight === flight) catalogInFlight = undefined;
    }
  };

  return {
    getBars,

    /**
     * 逐页从新到旧拉,每页给一次**累计**快照。
     *
     * Vela 的契约要求每次 `onBatch` 都是"到目前为止的完整答案"(升序、不跳变),
     * 所以这里自己按 time 去重合并,而不是把每页直接抛出去。`opts.signal` 一断就
     * 用已确认的部分落定 —— 切走之后还继续拉会占满浏览器的同源连接池。
     */
    async getBarsProgressive(ticker, timeframe, range, onBatch, opts): Promise<OHLCV[]> {
      const want = Math.max(1, Math.floor(range.limit ?? DEFAULT_LIMIT));
      const pages: OHLCV[][] = [];
      const painted = (): OHLCV[] => mergePages(pages);
      const session = range.session === 'regular' || range.session === 'extended'
        ? { session: range.session }
        : {};
      let cursor = range.to;

      /*
       * **先画后补**：先问一次盘上现成的（可能带洞），拿到就立刻画出来。
       *
       * 这一枪只读湖、不补缺口、不碰上游 —— 湖空时它是空数组，所以不会为「让
       * 首屏早一点」多打一次上游。随后的整页读会把同一段补成连续数据并重画。
       */
      if (options.router === true && timeframeOfVela(timeframe as Timeframe) !== undefined) {
        try {
          const peek = await getBars(ticker, timeframe, {
            ...(cursor === undefined ? {} : { to: cursor }),
            limit: Math.min(PARTIAL_FIRST_BARS, want),
            ...session,
          }, { partial: true });
          if (peek.length > 0 && opts?.signal?.aborted !== true) {
            pages.push(peek);
            onBatch(painted());
          }
        } catch {
          // 先画失败不该挡住完整读：下面那一页照旧。
        }
      }

      let firstPage = true;
      while (painted().length < want || firstPage) {
        if (opts?.signal?.aborted === true) break;
        const remaining = Math.max(1, want - painted().length);
        /*
         * 第一页按**整页**取，而不是 `want - 已画`：刚才的先画快照是这一页的子集，
         * 只有覆盖同一个窗口，返回的连续数据才能把洞盖掉。
         */
        const pageLimit = firstPage
          ? Math.min(PROGRESSIVE_PAGE_BARS, want)
          : Math.min(PROGRESSIVE_PAGE_BARS, remaining);
        const page = await getBars(ticker, timeframe, {
          ...(cursor === undefined ? {} : { to: cursor }),
          limit: pageLimit,
          ...session,
        });
        firstPage = false;
        if (page.length === 0) break;
        pages.push(page);
        onBatch(painted());
        const oldest = page[0]!.time;
        // 已经越过请求的下界,或者这一页没有更老(上游不再往回给):停。
        if (range.from !== undefined && oldest <= range.from) break;
        if (cursor !== undefined && oldest >= cursor) break;
        cursor = oldest - 1;
      }
      return painted();
    },


    readSymbols,

    noteSymbolFacts(ticker, facts) {
      symbolFacts.set(ticker, { ...facts });
      if (facts.market !== undefined || facts.type !== undefined) {
        symbolMeta.set(ticker, {
          ...(facts.market === undefined ? {} : { market: facts.market }),
          ...(facts.type === undefined ? {} : { type: facts.type }),
        });
      }
    },

    noteInstrument(symbol, instrument) {
      symbolInstruments.set(symbol, instrument);
    },

    instrumentOfSymbol(symbol: string): ChartInstrument | undefined {
      const direct = symbolInstruments.get(symbol);
      if (direct !== undefined) return direct;
      const prefix = `${venueId}:`;
      if (!symbol.startsWith(prefix)) return undefined;
      const ticker = symbol.slice(prefix.length);
      const facts = symbolFacts.get(ticker);
      const meta = symbolMeta.get(ticker);
      if (facts === undefined && meta === undefined) return undefined;
      const market = facts?.market ?? meta?.market;
      const type = facts?.type ?? meta?.type;
      const instrument: ChartInstrument = {
        venue: venueId,
        ticker: facts?.ticker ?? ticker,
        ...(market === undefined ? {} : { market }),
        ...(type === undefined ? {} : { type }),
        ...(facts?.name === undefined ? {} : { name: facts.name }),
      };
      symbolInstruments.set(symbol, instrument);
      return instrument;
    },

    resolveIdentity,

    async getSymbolInfo(ticker: string): Promise<SymbolInfo | undefined> {
      const meta = metaOf(venueId);
      const fallbackClock = meta?.clock;
      /*
       * Vela 只交回「provider 之后那一段」：文档标的的市场段留在这里（`stock:000002`）。
       * 按本 venue 声明的市场键拆一次，之后一路显式传 —— `/symbol?market=` 要的
       * 就是这个轴，宿主不该再把它当成 ticker 的一部分去目录里比对。
       * 缓存仍按调用方的写法记，因为 `capabilitiesFor` 稍后也用同一份写法来查。
       */
      const facts = symbolFacts.get(ticker);
      const split = facts === undefined
        ? splitTickerMarket(ticker, meta === undefined ? undefined : marketKeysOf(meta))
        : { ticker: facts.ticker, market: facts.market };
      const bare = split.ticker;
      /*
       * 控制器登记过的名字(自选/搜索结果写入时记下的目录名)优先于宿主描述:
       * 同一只票在不同源的目录名口径不一,用户加入时看到的那个才该一路跟着走。
       */
      const named = (info: SymbolInfo | undefined): SymbolInfo | undefined => {
        const name = facts?.name?.trim() ?? '';
        return info === undefined || name === '' ? info : { ...info, description: name };
      };
      // 宿主说「没有逐标的元数据」：不请求；有时钟就用它合成一份最小的。
      if (meta?.capabilities?.symbolInfo === false) {
        return named(minimalSymbolInfo(venueId, bare, fallbackClock));
      }
      const query = new URLSearchParams({ ticker: bare });
      if (split.market !== undefined) query.set('market', split.market);
      const url = `${ROUTE_PREFIX}/data/${encodeURIComponent(venueId)}/symbol?${query.toString()}`;
      const response = await doFetch(url, { method: 'GET', headers: withSessionHeader() });
      if (response.status === 404) {
        // 源不认识它 / 没有目录：有时钟仍然让时段生效，否则交给引擎兜底。
        return named(minimalSymbolInfo(venueId, bare, fallbackClock));
      }
      const body = await bodyOf(response);
      if (!response.ok) throw new Error(errorText(body, response.status));
      const perSymbol = normalizeVenueCapabilities(body?.['capabilities']);
      if (perSymbol !== undefined) symbolCapabilities.set(ticker, perSymbol);
      const raw = asRecord(body);
      if (raw !== null) {
        const answerMarket = typeof raw['market'] === 'string' && raw['market'] !== '' ? raw['market'] : undefined;
        // 目录行没写市场时，用这次请求带出去的那个（宿主已按它筛过）。
        const market = split.market ?? answerMarket;
        const type = facts?.type
          ?? (typeof raw['type'] === 'string' && raw['type'] !== '' ? raw['type'] : undefined);
        if (market !== undefined || type !== undefined) symbolMeta.set(ticker, { market, type });
      }
      return named(symbolInfoOf(venueId, bare, body, fallbackClock));
    },

    resolveSymbolIcon(symbol: SymbolDescriptor | string): string | undefined {
      const key = typeof symbol === 'string' ? symbol : `${symbol.prefix ?? venueId}:${symbol.ticker}`;
      const instrument = symbolInstruments.get(key);
      const template = metaOf(venueId)?.symbolIcon;
      // 远程真 logo 优先；没有模板的股票才用结构化类别标记，不能让加密币也退成字母。
      if (template !== undefined) {
        const remote = typeof symbol === 'string'
          ? instrument === undefined
            ? undefined
            : renderSymbolIcon(template, { ticker: instrument.ticker })
          : renderSymbolIcon(template, symbol);
        if (remote !== undefined) return remote;
      }
      if (instrument !== undefined) return markIconUrl(instrument);
      return undefined;
    },

    /**
     * 实时推送:宿主 WS 优先,连不上就自己轮询。
     *
     * 回退是**状态**而不是一次性判断 —— 宿主没有 `registerUpgrade`、WS 被拦、断线
     * 重连期间都会走轮询;连上的那一刻停掉。两条路给的都是同一根形成中的 K 线,
     * Vela 的 `applyBar` 对相同时间戳是幂等的,所以短暂重叠不会画出花来。
     */
    subscribe(ticker, timeframe, onBar, opts) {
      const meta = metaOf(venueId);
      /*
       * Vela 的周期写法（`1` / `60` / `D`）在订阅口要翻成契约写法（`1m` / `1h` / `1d`）：
       * 宿主 Hub 的 `SeriesKey.timeframe` 只认后者，直接把 `60` 发过去会被拒，
       * 图表随即退回轮询。
       */
      const resolution = timeframeOfVela(timeframe as Timeframe);
      const live = resolution === undefined
        ? undefined
        : stream ?? (meta?.capabilities?.stream === true ? hubStreamFor(venueId) : undefined);
      const session = opts?.session === 'regular' || opts?.session === 'extended' ? opts.session : undefined;
      let pollTimer: ReturnType<typeof setInterval> | undefined;
      let pollGrace: ReturnType<typeof setTimeout> | undefined;
      let stopped = false;
      const poll = async (): Promise<void> => {
        if (stopped) return;
        // 页面隐藏时不发这一拍:图表回退轮询是 3 秒一次的 REST。
        if (!shouldPollNow()) return;
        try {
          const bars = await getBars(ticker, timeframe, {
            limit: 2,
            ...(session === undefined ? {} : { session }),
          });
          if (stopped) return;
          for (const bar of bars) onBar(bar);
        } catch {
          // 轮询失败保持沉默:下一拍再试(与 Vela 自己的 poll 一致)。
        }
      };
      const startPolling = (): void => {
        if (stopped || pollTimer !== undefined) return;
        if (pollGrace !== undefined) {
          clearTimeout(pollGrace);
          pollGrace = undefined;
        }
        void poll();
        pollTimer = setInterval(() => { void poll(); }, FALLBACK_POLL_MS);
      };
      const stopPolling = (): void => {
        if (pollGrace !== undefined) {
          clearTimeout(pollGrace);
          pollGrace = undefined;
        }
        if (pollTimer === undefined) return;
        clearInterval(pollTimer);
        pollTimer = undefined;
      };
      /**
       * 连接状态还没确定时先等一个宽限。
       *
       * mux 的 WS 建连要几十到几百毫秒；立刻 `startPolling` 会发一条
       * `limit:2` 的 REST，随后 WS 连上又把它停掉——用户看到的就是「打开图
       * 先多一个请求」。
       */
      const schedulePolling = (): void => {
        if (stopped || pollTimer !== undefined || pollGrace !== undefined) return;
        pollGrace = setTimeout(() => {
          pollGrace = undefined;
          startPolling();
        }, FALLBACK_POLL_GRACE_MS);
      };
      // 没有 stream 切面（或周期不在契约表里）：只轮询，不再回退旧的 /market。
      if (live === undefined || resolution === undefined) {
        startPolling();
        return () => { stopped = true; stopPolling(); };
      }
      // 连接状态会立刻回调一次:初始就是断开的话,宽限后才开始轮询。
      const offStatus = live.onStatus((connected) => {
        if (connected) stopPolling();
        else schedulePolling();
      });
      /*
       * family 先看 ticker 自带的市场键（迁移后的 `inverse-btc:BTC/USD:BTC`），
       * 没有时退回 venue 的默认市场。合并后的 venue 同时声明 spot 与 linear/inverse，
       * 按 `marketType` 取会把两者读成同一个市场。
       */
      const view = identityOf(ticker);
      const identity = marketIdentityIn(meta, view.market)
        ?? (meta === undefined ? undefined : venueMarketOf(meta));
      const off = live.subscribe({
        venue: venueId,
        /* identityOf 已经拆出裸 ticker；市场轴走 family/contract。 */
        ticker: view.ticker,
        timeframe: resolution,
        ...(session === undefined ? {} : { session }),
        ...(identity === undefined ? {} : { family: identity.family }),
        ...(identity?.contract === undefined ? {} : { contract: identity.contract }),
      }, (bar) => {
        if (!stopped) onBar(bar);
      }, () => {
        // 宿主明确拒绝这条订阅(源不可用):先回退轮询,等下次重连再试推送。
        startPolling();
      });
      return () => {
        stopped = true;
        off();
        offStatus();
        stopPolling();
      };
    },

    /**
     * 开市窗口。
     *
     * 时钟完全在宿主侧（`clockOf(ticker) ?? clock`）；这里只把区间与 session 传过去。
     * 连续市场宿主会回整段；Vela 只在 `SymbolInfo.session !== '24x7'` 时调用它。
     */
    async getCalendar(ticker, range) {
      const params = new URLSearchParams({
        ticker,
        from: String(range.from),
        to: String(range.to),
        session: range.session === 'extended' ? 'extended' : 'regular',
      });
      const url = `${ROUTE_PREFIX}/data/${encodeURIComponent(venueId)}/calendar?${params.toString()}`;
      const response = await doFetch(url, { method: 'GET', headers: withSessionHeader() });
      const body = await bodyOf(response);
      if (!response.ok) throw new Error(errorText(body, response.status));
      if (body === null) throw new Error('宿主开市日历不是 JSON 对象。');
      const windows = body['windows'];
      if (!Array.isArray(windows)) {
        throw new Error('宿主开市日历形状不符:缺 windows 数组。');
      }
      return windows.map((entry, index) => {
        if (!Array.isArray(entry) || entry.length !== 2) {
          throw new Error(`宿主开市日历形状不符:第 ${index} 项不是 [start, end]。`);
        }
        return [
          numberOf(entry[0], `windows[${index}][0]`),
          numberOf(entry[1], `windows[${index}][1]`),
        ] as const;
      });
    },

    /** 凭据/代理/限速都在宿主侧:客户端没有可配的东西。 */
    /**
     * 逐标的能力。
     *
     * Vela 的接口是同步的，而宿主只能通过 `/symbol` 异步回答；所以这里读
     * `getSymbolInfo` 时缓存下来的那一份，缺省回退 venue 级声明。
     */
    capabilitiesFor(ticker: string) {
      return symbolCapabilities.get(ticker) ?? capabilitiesOf(venueId);
    },

    /**
     * 凭据/代理/限速都在宿主侧，客户端没有可配置的东西。
     *
     * `requiresApiKey` 只用于提示；Vela 若因此调用 configure，这里仍是空操作，
     * 值由宿主设置/凭据面持有。
     */
    configure(_config: unknown): void {},

    info() {
      /*
       * 交易所 Key 派生的源(`<venue>_spot_<连接>` / `<venue>_perp_<连接>`)与
       * base venue 共用同一套元数据。`metaOf` 已按**最长 id 前缀**回退 ——
       * 这条规则不认识任何具体交易所,插件注册什么 id 就覆盖什么前缀。
       */
      const meta = metaOf(venueId);
      const exact = meta?.timeframes ?? clientChartProviderOf(venueId)?.timeframes;
      return {
        name: venueId,
        displayName: displayNameOf(venueId),
        ...(meta?.requiresApiKey === true ? { requiresApiKey: true } : {}),
        supportedTimeframes: exact ?? [],
        /*
         * **没有元数据时保持今天的全 true**:交易所 Key 派生源不在 `/sources` 里,
         * 默认 false 会把它们的标的搜索关掉。只有宿主显式说 false 时才短路。
         */
        capabilities: capabilitiesOf(venueId),
      };
    },

    lastAsOf() {
      return last;
    },
  };
}
