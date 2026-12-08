// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 数据源清单（`/sources`）在浏览器里的唯一一份。
 *
 * 首页、行情、自选、设置各页都要同一份清单；以前每处各读一次、各存一份。
 * 这里收成一份：进程内一次求值，投影进 `localStorage` 供刷新后首帧使用，
 * 60 秒内（宿主 `max-age` 同值）共用同一次请求与解析结果。宿主侧同一份 JSON
 * 带 ETag 与 60 秒缓存。
 *
 * 同一份原始行有两个消费面：窄投影 {@link loadSources}（搜索/自选/定时）与
 * 完整投影 {@link loadSourceInfos}（图表/详情要 `venue` 周期与能力）。两者共用
 * 传输层缓存，调用方不再各写一遍解析。
 *
 * 详情页只需要**一个** venue 的事实，走 {@link loadSourceInfo}
 *（`/sources/:id`）：冷启动直链不该为一条源拉整表；清单已在内存时它直接命中，
 * 不发第二条请求。
 *
 * 缓存按 fetch 实现分桶：宿主注入的传输层与全局 `fetch` 各有一份，测试互不串味。
 *
 * @module dsh-invest/client/sources-store
 */

import { withSessionHeader } from './session.ts';
import type { DefaultInstrument, PluginIcon, PluginLink, PluginSourceInfo, ProviderVenueInfo } from '../shared/sources.ts';
import { normalizeVenueClock, type ProviderVenueCapabilities } from '../shared/venue-clock.ts';
import { MARKET_FAMILIES, marketKeyOf, type ContractSpec, type MarketFamily, type MarketIdentity } from '../shared/invest/identity.ts';
import type { VenueCaps } from '../shared/invest/projection.ts';
import type { LocalizedText } from '../shared/locale.ts';

/** 一条数据源投影（只保留界面用到的字段）。 */
export interface InvestSourceInfo {
  readonly id: string;
  readonly label: { readonly zh: string; readonly en: string };
  /** 一句话说明；展示名认不出市场时（如 `通达信盘后包`）搜索面板靠它兜底。 */
  readonly description?: { readonly zh: string; readonly en: string };
  readonly assetClass?: string;
  readonly marketType?: string;
  readonly order?: number;
  readonly aliases?: readonly string[];
  readonly venue?: {
    readonly capabilities: { readonly enumerate: boolean };
    /** manifest 声明的规范市场键；手动输入靠它剥市场段。 */
    readonly markets?: readonly string[];
    /** 市场的展示名（「日股 / 港股」这类）；搜索面板按它认区域，不靠源名猜。 */
    readonly marketNames?: readonly { readonly zh: string; readonly en: string }[];
  };
}

/** 一次读取的结果。 */
export interface SourcesLoad {
  readonly sources: readonly InvestSourceInfo[];
  /** 这次请求失败，列表来自缓存。 */
  readonly fromCache: boolean;
}

/** 原始行的一次读取结果；完整投影见 {@link projectSourceRows}。 */
export interface SourceRowsLoad {
  readonly rows: readonly unknown[];
  readonly at: number;
  /** 这次没有发请求，行来自 60 秒窗口内或失败前的缓存。 */
  readonly fromCache: boolean;
}

/** 读取 `/sources` 的传输层（`FetchLike` 的结构切面）。 */
export type SourcesFetch = (
  input: string,
  init?: { headers?: Record<string, string>; signal?: AbortSignal },
) => Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>;

/** 读取失败；消息保留宿主返回的说明，设置面直接抛给调用方。 */
export class SourcesReadError extends Error {}

/** 单条读取时宿主没有这个源（404）；与「读失败」分开，前者不该回退旧快照。 */
export class SourceNotFoundError extends SourcesReadError {}

/** 存储键；投影形状变了就换版本。 */
export const SOURCES_STORAGE_KEY = 'dsh-invest:sources:v1';

const SOURCES_TTL_MS = 24 * 60 * 60 * 1000;
/** 与宿主 `/sources` 的 `cache-control: max-age=60` 对齐。 */
const SOURCES_FRESH_MS = 60_000;
const SOURCES_TIMEOUT_MS = 10_000;

let cached: { readonly sources: readonly InvestSourceInfo[]; readonly at: number } | undefined;
/** 完整投影的按行缓存：`rows` 是快照数组本身，60 秒窗口内引用不变。 */
let projected: { readonly rows: readonly unknown[]; readonly infos: readonly PluginSourceInfo[] } | undefined;

/** 一个传输层自己的原始行缓存与单飞。 */
interface TransportState {
  snapshot?: { readonly rows: readonly unknown[]; readonly at: number };
  inflight?: Promise<SourceRowsLoad>;
  /** 单条读取的快照：键是小写 id。列表快照新鲜时不会走这里。 */
  byId?: Map<string, { readonly rows: readonly unknown[]; readonly at: number }>;
  inflightById?: Map<string, Promise<readonly unknown[]>>;
}

let transports = new WeakMap<object, TransportState>();

/** 没有注入传输层时的兜底；按调用时的全局 `fetch` 走。 */
const GLOBAL_FETCH: SourcesFetch = (input, init) => globalThis.fetch(input, init);

/** 取存储；访问 `globalThis.localStorage` 本身可能抛。 */
function storageOrNull(): Storage | null {
  try {
    const found = globalThis.localStorage;
    return typeof found?.getItem === 'function' ? found : null;
  } catch {
    return null;
  }
}

/**
 * 把一条 `/sources` 行（或存下来的一份）投影成界面形状。
 * @param value - 原始行。
 * @returns 形状不认时 undefined。
 */
export function projectSourceInfo(value: unknown): InvestSourceInfo | undefined {
  if (typeof value !== 'object' || value === null) return undefined;
  const row = value as Record<string, unknown>;
  const id = typeof row['id'] === 'string' ? row['id'].trim() : '';
  if (id === '') return undefined;
  const label = typeof row['label'] === 'object' && row['label'] !== null
    ? row['label'] as Record<string, unknown>
    : undefined;
  const zh = typeof label?.['zh'] === 'string' && label['zh'] !== '' ? label['zh'] : id;
  const en = typeof label?.['en'] === 'string' && label['en'] !== '' ? label['en'] : id;
  const description = typeof row['description'] === 'object' && row['description'] !== null
    ? row['description'] as Record<string, unknown>
    : undefined;
  const descriptionZh = typeof description?.['zh'] === 'string' ? description['zh'].trim() : '';
  const descriptionEn = typeof description?.['en'] === 'string' ? description['en'].trim() : '';
  const aliases = Array.isArray(row['aliases'])
    ? row['aliases'].filter((one): one is string => typeof one === 'string' && one.trim() !== '')
    : [];
  const venue = typeof row['venue'] === 'object' && row['venue'] !== null
    ? row['venue'] as Record<string, unknown>
    : undefined;
  const capabilities = typeof venue?.['capabilities'] === 'object' && venue['capabilities'] !== null
    ? venue['capabilities'] as Record<string, unknown>
    : undefined;
  /*
   * 窄投影只需要键（输入框按它剥市场段）；结构声明由 `venueInfoOf` 收。
   * 键从声明现算，认不出的声明逐条丢。
   */
  const markets = marketKeysOf(venue?.['markets']);
  const marketNames = marketNamesOf(venue?.['markets']);
  return {
    id,
    label: { zh, en },
    ...(descriptionZh === '' && descriptionEn === ''
      ? {}
      : { description: { zh: descriptionZh === '' ? descriptionEn : descriptionZh, en: descriptionEn === '' ? descriptionZh : descriptionEn } }),
    ...(typeof row['assetClass'] === 'string' ? { assetClass: row['assetClass'] } : {}),
    ...(typeof row['marketType'] === 'string' ? { marketType: row['marketType'] } : {}),
    ...(typeof row['order'] === 'number' && Number.isFinite(row['order']) ? { order: row['order'] } : {}),
    ...(aliases.length === 0 ? {} : { aliases }),
    ...(venue === undefined ? {} : {
      venue: {
        capabilities: { enumerate: capabilities?.['enumerate'] === true },
        ...(markets.length === 0 ? {} : { markets }),
        ...(marketNames.length === 0 ? {} : { marketNames }),
      },
    }),
  };
}

/** 原始行 → 界面投影，丢掉认不出的行。 */
function projectRows(rows: readonly unknown[]): readonly InvestSourceInfo[] {
  return rows.flatMap((row): InvestSourceInfo[] => {
    const source = projectSourceInfo(row);
    return source === undefined ? [] : [source];
  });
}

/** 读一条 `venue` 的能力声明；三个布尔都认才收。 */
function capabilitiesOf(value: unknown): ProviderVenueCapabilities | undefined {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return undefined;
  const record = value as Record<string, unknown>;
  const enumerate = record['enumerate'];
  const stream = record['stream'];
  const symbolInfo = record['symbolInfo'];
  if (typeof enumerate !== 'boolean' || typeof stream !== 'boolean' || typeof symbolInfo !== 'boolean') {
    return undefined;
  }
  return { enumerate, stream, symbolInfo };
}

/** `VenueCaps` 的七个切面键。 */
const CAP_KEYS = ['catalog', 'history', 'snapshot', 'stream', 'lake', 'execution', 'detail'] as const;

/**
 * 读一份 `caps` 投影。
 *
 * 它是**纯 JSON**：函数（`stream.connKey`）已经被序列化丢掉，所以客户端只做
 * 「七个键里哪些是普通对象」的形状校验，内部字段原样交给消费者。坏项逐条丢，
 * 一个坏切面不该连累整条 venue —— 消费者拿不到 caps 时会回退到布尔能力。
 * @param value - 响应里的 `source.venue.caps`。
 * @returns 能力投影；一个可认的切面都没有时 undefined。
 */
function capsOf(value: unknown): VenueCaps | undefined {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return undefined;
  const record = value as Record<string, unknown>;
  const caps: Record<string, unknown> = {};
  for (const key of CAP_KEYS) {
    const facet = record[key];
    if (typeof facet === 'object' && facet !== null && !Array.isArray(facet)) {
      caps[key] = { ...(facet as Record<string, unknown>) };
    }
  }
  return Object.keys(caps).length === 0 ? undefined : caps as VenueCaps;
}

/**
 * 读一条 `venue` 投影。
 *
 * 只认能画图的最小形状:id 非空、timeframes 是至少一项的字符串数组。缺
 * `maxLimit` 时用 0(宿主读侧只会用它做提示);`markets` / `defaultMarket` 是
 * 多市场 venue 的 family 来源,原样收下(推导见 `chart/venue-market.ts`)。
 * 形状不认就**整条丢掉** —— 一个坏 venue 不该让整份清单连带失败。
 * @param value - 响应里的 `source.venue`。
 * @returns 投影;形状不认时 undefined。
 */
function venueInfoOf(value: unknown): ProviderVenueInfo | undefined {
  if (typeof value !== 'object' || value === null) return undefined;
  const record = value as Record<string, unknown>;
  const id = typeof record['id'] === 'string' ? record['id'].trim() : '';
  if (id === '' || !Array.isArray(record['timeframes'])) return undefined;
  const timeframes = record['timeframes']
    .filter((one): one is string => typeof one === 'string' && one.trim() !== '');
  if (timeframes.length === 0) return undefined;
  const maxLimit = typeof record['maxLimit'] === 'number' && Number.isFinite(record['maxLimit'])
    ? record['maxLimit']
    : 0;
  const clock = normalizeVenueClock(record['clock']);
  const symbolIcon = typeof record['symbolIcon'] === 'string' && record['symbolIcon'].trim() !== ''
    ? record['symbolIcon'].trim()
    : undefined;
  const capabilities = capabilitiesOf(record['capabilities']);
  const caps = capsOf(record['caps']);
  const displayName = localizedOf(record['displayName']);
  const requiresApiKey = record['requiresApiKey'] === true ? true : undefined;
  /*
   * 多市场 venue 的市场声明。坏条目逐条丢,但**不**因为一条坏声明就丢整份 venue:
   * 缺省的 `defaultMarket` 仍能匹配到其它声明,丢整份会让这个源彻底不能画图。
   */
  const markets = marketIdentitiesOf(record['markets']);
  const defaultMarket = typeof record['defaultMarket'] === 'string' && record['defaultMarket'].trim() !== ''
    ? record['defaultMarket'].trim()
    : undefined;
  const ticks = ticksOf(record['ticks']);
  return {
    id,
    timeframes,
    maxLimit,
    ...(displayName === undefined ? {} : { displayName }),
    ...(requiresApiKey === undefined ? {} : { requiresApiKey }),
    ...(markets.length === 0 ? {} : { markets }),
    ...(defaultMarket === undefined ? {} : { defaultMarket }),
    ...(ticks === undefined ? {} : { ticks }),
    ...(clock === undefined ? {} : { clock }),
    ...(symbolIcon === undefined ? {} : { symbolIcon }),
    ...(capabilities === undefined ? {} : { capabilities }),
    ...(caps === undefined ? {} : { caps }),
  };
}

/** 合约条款；形状不认时 undefined（由调用方决定丢整条市场声明）。 */
function contractOf(value: unknown): ContractSpec | undefined {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return undefined;
  const record = value as Record<string, unknown>;
  const margin = record['margin'];
  const settle = typeof record['settle'] === 'string' ? record['settle'].trim() : '';
  if ((margin !== 'linear' && margin !== 'inverse') || settle === '') return undefined;
  const expiry = typeof record['expiry'] === 'number' && Number.isFinite(record['expiry']) ? record['expiry'] : undefined;
  const strike = typeof record['strike'] === 'number' && Number.isFinite(record['strike']) ? record['strike'] : undefined;
  const right = record['right'] === 'call' || record['right'] === 'put' ? record['right'] : undefined;
  return {
    margin,
    settle,
    ...(expiry === undefined ? {} : { expiry }),
    ...(strike === undefined ? {} : { strike }),
    ...(right === undefined ? {} : { right }),
  };
}

/**
 * 一条市场声明；形状不认时 undefined。
 *
 * 合约段坏了整条丢掉：否则「永续少了 contract」会被下游当成不带条款的市场。
 */
function marketIdentityOf(value: unknown): MarketIdentity | undefined {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return undefined;
  const record = value as Record<string, unknown>;
  const family = record['family'];
  if (typeof family !== 'string' || !(MARKET_FAMILIES as readonly string[]).includes(family)) return undefined;
  const hasContract = 'contract' in record;
  const contract = hasContract ? contractOf(record['contract']) : undefined;
  if (hasContract && contract === undefined) return undefined;
  return { family: family as MarketFamily, ...(contract === undefined ? {} : { contract }) };
}

/** 声明数组 → 结构身份；坏条目逐条丢。 */
function marketIdentitiesOf(value: unknown): readonly MarketIdentity[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((one): MarketIdentity[] => {
    const identity = marketIdentityOf(one);
    return identity === undefined ? [] : [identity];
  });
}

/** 声明数组 → 市场展示名（双语都在才算一条）。 */
function marketNamesOf(value: unknown): { readonly zh: string; readonly en: string }[] {
  if (!Array.isArray(value)) return [];
  const names: { readonly zh: string; readonly en: string }[] = [];
  for (const one of value) {
    if (typeof one !== 'object' || one === null) continue;
    const display = (one as Record<string, unknown>)['display'];
    if (typeof display !== 'object' || display === null) continue;
    const zh = (display as Record<string, unknown>)['zh'];
    const en = (display as Record<string, unknown>)['en'];
    if (typeof zh !== 'string' || typeof en !== 'string' || zh.trim() === '' || en.trim() === '') continue;
    names.push({ zh, en });
  }
  return names;
}

/** 声明数组 → 规范市场键；坏条目逐条丢。 */
function marketKeysOf(value: unknown): string[] {
  const keys: string[] = [];
  for (const identity of marketIdentitiesOf(value)) {
    const key = marketKeyOf(identity.family, identity.contract);
    if (key !== undefined) keys.push(key);
  }
  return [...new Set(keys)];
}

/** 每市场最小变动；键必须是非空字符串，值必须是两个正数。 */
function ticksOf(value: unknown): Readonly<Record<string, { readonly price: number; readonly amount: number }>> | undefined {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return undefined;
  const out: Record<string, { readonly price: number; readonly amount: number }> = {};
  for (const [market, raw] of Object.entries(value as Record<string, unknown>)) {
    if (market.trim() === '' || typeof raw !== 'object' || raw === null) continue;
    const tick = raw as Record<string, unknown>;
    const price = typeof tick['price'] === 'number' && Number.isFinite(tick['price']) && tick['price'] > 0 ? tick['price'] : undefined;
    const amount = typeof tick['amount'] === 'number' && Number.isFinite(tick['amount']) && tick['amount'] > 0 ? tick['amount'] : undefined;
    if (price === undefined || amount === undefined) continue;
    out[market] = { price, amount };
  }
  return Object.keys(out).length === 0 ? undefined : out;
}

/** 读一段双语文案；两语都非空才收。 */
function localizedOf(value: unknown): LocalizedText | undefined {
  if (typeof value !== 'object' || value === null) return undefined;
  const record = value as Record<string, unknown>;
  const zh = record['zh'];
  const en = record['en'];
  return typeof zh === 'string' && typeof en === 'string' && zh.trim() !== '' && en.trim() !== ''
    ? { zh, en }
    : undefined;
}

/** 读一个图标；不认的形状丢掉（图标是展示面，不该拖垮整条源）。 */
function iconOf(value: unknown): PluginIcon | undefined {
  if (typeof value !== 'object' || value === null) return undefined;
  const record = value as Record<string, unknown>;
  if (record['kind'] === 'builtin' && typeof record['id'] === 'string' && record['id'].trim() !== '') {
    return { kind: 'builtin', id: record['id'] };
  }
  if (record['kind'] === 'svg' && typeof record['viewBox'] === 'string' && typeof record['body'] === 'string') {
    return { kind: 'svg', viewBox: record['viewBox'], body: record['body'] };
  }
  return undefined;
}

/** 读外链列表；坏项逐条丢弃。 */
function linksOf(value: unknown): readonly PluginLink[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const links: PluginLink[] = [];
  for (const one of value) {
    if (typeof one !== 'object' || one === null) continue;
    const record = one as Record<string, unknown>;
    const rel = record['rel'];
    const url = record['url'];
    if (rel !== 'homepage' && rel !== 'docs' && rel !== 'api-key' && rel !== 'support' && rel !== 'status') continue;
    if (typeof url !== 'string' || url.trim() === '') continue;
    const mode = record['mode'] === 'live' || record['mode'] === 'testnet' ? record['mode'] : undefined;
    const label = localizedOf(record['label']);
    links.push({ rel, url, ...(mode === undefined ? {} : { mode }), ...(label === undefined ? {} : { label }) });
  }
  return links.length === 0 ? undefined : links;
}

/** `/sources` 的默认标的行 → 结构字段；坏条目丢掉。 */
function defaultInstrumentOf(value: unknown): DefaultInstrument | undefined {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return undefined;
  const row = value as Record<string, unknown>;
  const ticker = typeof row['ticker'] === 'string' ? row['ticker'].trim() : '';
  if (ticker === '') return undefined;
  const market = typeof row['market'] === 'string' ? row['market'].trim() : '';
  return { ticker, ...(market === '' ? {} : { market }) };
}

/**
 * 原始行 → 完整 `PluginSourceInfo`；坏条目丢掉。
 *
 * 窄投影（{@link projectSourceInfo}）只留搜索/自选要的字段；图表与详情要
 * `venue` 的周期/能力，所以同一份行还有这一份完整投影。两份都在这一层，
 * 调用方不再各写一遍解析。
 * @param rows - `/sources` 的原始行。
 * @returns 完整投影。
 */
function projectSourceRows(rows: readonly unknown[]): readonly PluginSourceInfo[] {
  return rows
    .filter((value): value is Record<string, unknown> => typeof value === 'object' && value !== null)
    .map((value): PluginSourceInfo => {
      const venue = venueInfoOf(value['venue']);
      const id = typeof value['id'] === 'string' ? value['id'] : '';
      const label = localizedOf(value['label']);
      const description = localizedOf(value['description']);
      const icon = iconOf(value['icon']);
      const links = linksOf(value['links']);
      const defaultInstrument = defaultInstrumentOf(value['defaultInstrument']);
      const aliases = Array.isArray(value['aliases'])
        ? value['aliases'].filter((one): one is string => typeof one === 'string' && one.trim() !== '')
        : [];
      return {
        id,
        label: label ?? { zh: id, en: id },
        ...(description === undefined ? {} : { description }),
        ...(icon === undefined ? {} : { icon }),
        ...(links === undefined ? {} : { links }),
        ...(defaultInstrument === undefined ? {} : { defaultInstrument }),
        ...(aliases.length === 0 ? {} : { aliases }),
        ...(value['builtin'] === true ? { builtin: true } : {}),
        ...(value['dynamicScreen'] === true ? { dynamicScreen: true } : {}),
        ...(typeof value['assetClass'] === 'string' ? { assetClass: value['assetClass'] as PluginSourceInfo['assetClass'] } : {}),
        ...(typeof value['marketType'] === 'string' ? { marketType: value['marketType'] as PluginSourceInfo['marketType'] } : {}),
        ...(typeof value['plugin'] === 'string' ? { plugin: value['plugin'] } : {}),
        ...(typeof value['order'] === 'number' ? { order: value['order'] } : {}),
        ...(venue === undefined ? {} : { venue }),
      };
    })
    .filter((source) => source.id !== '');
}

/** 读上次存下的清单。 */
function storedSources(now = Date.now()): readonly InvestSourceInfo[] | undefined {
  const storage = storageOrNull();
  if (storage === null) return undefined;
  try {
    const raw = storage.getItem(SOURCES_STORAGE_KEY);
    if (raw === null || raw === '') return undefined;
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== 'object' || parsed === null) return undefined;
    const record = parsed as { at?: unknown; sources?: unknown };
    if (typeof record.at !== 'number' || !Number.isFinite(record.at)) return undefined;
    if (now - record.at > SOURCES_TTL_MS) return undefined;
    if (!Array.isArray(record.sources)) return undefined;
    const sources = projectRows(record.sources);
    // 整份都坏掉与「一个源都没注册」不是同一种状态。
    return record.sources.length > 0 && sources.length === 0 ? undefined : sources;
  } catch {
    return undefined;
  }
}

/** 存下这次读到的清单；写失败（配额/隐私模式）不影响当前页面。 */
function writeStoredSources(sources: readonly InvestSourceInfo[], now = Date.now()): void {
  const storage = storageOrNull();
  if (storage === null) return;
  try {
    storage.setItem(SOURCES_STORAGE_KEY, JSON.stringify({ at: now, sources }));
  } catch {
    /* 下个页面重读即可 */
  }
}

/** 新数据到了：更新内存与存储。 */
function publish(rows: readonly unknown[], at: number): void {
  const sources = projectRows(rows);
  cached = { sources, at };
  writeStoredSources(sources, at);
}

/**
 * 首帧可用的清单：先用内存里那份，其次 `localStorage` 里 24 小时内的。
 * @returns 没有缓存时 undefined。
 */
export function peekSources(): readonly InvestSourceInfo[] | undefined {
  if (cached !== undefined) return cached.sources;
  const stored = storedSources();
  if (stored !== undefined) cached = { sources: stored, at: Date.now() };
  return cached?.sources;
}

/** 从响应体里取一句人话（与设置面的信封一致）。 */
function sourcesMessageOf(body: Record<string, unknown> | null): string | undefined {
  if (body === null) return undefined;
  if (typeof body['message'] === 'string') return body['message'];
  const error = body['error'];
  if (typeof error === 'object' && error !== null) {
    const message = (error as { message?: unknown }).message;
    if (typeof message === 'string') return message;
  }
  return undefined;
}

/** 真正发一次请求并读出 `sources` 数组。 */
async function readRows(fetchImpl: SourcesFetch): Promise<readonly unknown[]> {
  const response = await fetchImpl('/dsh-invest/sources', {
    headers: withSessionHeader({ accept: 'application/json' }),
    signal: AbortSignal.timeout(SOURCES_TIMEOUT_MS),
  });
  let body: unknown;
  try {
    body = await response.json();
  } catch {
    body = undefined;
  }
  const record = typeof body === 'object' && body !== null && !Array.isArray(body)
    ? body as Record<string, unknown>
    : null;
  if (!response.ok) {
    throw new SourcesReadError(sourcesMessageOf(record) ?? `读取数据源失败(HTTP ${response.status})`);
  }
  const rows = record?.['sources'];
  if (!Array.isArray(rows)) throw new SourcesReadError('数据源响应形状不符:缺 sources 数组。');
  return rows;
}

/**
 * 发一次单条请求（`GET /dsh-invest/sources/:id`）。
 *
 * 信封与清单同形（`{ sources }`），所以测试替身把这一条当成过滤后的清单也能
 * 被消费；404 单独成类，让调用方知道「这个源真的没有了」而不是读失败。
 * @param id - 源 id。
 * @param fetchImpl - 传输层。
 * @returns 原始行（零或一条）。
 */
async function readSourceRows(id: string, fetchImpl: SourcesFetch): Promise<readonly unknown[]> {
  const response = await fetchImpl(`/dsh-invest/sources/${encodeURIComponent(id)}`, {
    headers: withSessionHeader({ accept: 'application/json' }),
    signal: AbortSignal.timeout(SOURCES_TIMEOUT_MS),
  });
  let body: unknown;
  try {
    body = await response.json();
  } catch {
    body = undefined;
  }
  const record = typeof body === 'object' && body !== null && !Array.isArray(body)
    ? body as Record<string, unknown>
    : null;
  if (response.status === 404) {
    throw new SourceNotFoundError(sourcesMessageOf(record) ?? `没有这个数据源:${id}`);
  }
  if (!response.ok) {
    throw new SourcesReadError(sourcesMessageOf(record) ?? `读取数据源失败(HTTP ${response.status})`);
  }
  const rows = record?.['sources'];
  if (!Array.isArray(rows)) throw new SourcesReadError('数据源响应形状不符:缺 sources 数组。');
  return rows;
}

/** `/bootstrap` 带回的完整清单：直接命中，不再为首帧另打 `/sources`。 */
let seededInfos: readonly PluginSourceInfo[] | undefined;

/**
 * 用 `/bootstrap` 的 sources 预热本 store。
 *
 * 只影响读取面（`loadSourceInfos` / `loadSourceInfo`）；注册 revision 变化后
 * 由下一次真实读替换。
 * @param infos - 完整源投影。
 */
export function seedSourceInfos(infos: readonly PluginSourceInfo[]): void {
  seededInfos = infos;
}

/** 传输层对应的缓存桶；同一个 fetch 实现共用一份。 */
function stateOf(fetchImpl: SourcesFetch | undefined): TransportState {
  const key = (fetchImpl ?? globalThis.fetch ?? GLOBAL_FETCH) as object;
  let state = transports.get(key);
  if (state === undefined) {
    state = {};
    transports.set(key, state);
  }
  return state;
}

/**
 * 读一次原始行：60 秒窗口内直接用缓存；并发调用共用同一次请求。
 *
 * 失败时若有旧快照就返回旧的（`fromCache`），没有才抛 {@link SourcesReadError}
 * —— 设置面要看到失败原因，展示面自己回落到 `peekSources()`。
 * @param fetchImpl - 注入的传输层；省略走全局 `fetch`。
 * @returns 原始行；不会返回 undefined。
 */
export async function loadSourceRows(fetchImpl?: SourcesFetch): Promise<SourceRowsLoad> {
  const state = stateOf(fetchImpl);
  if (state.snapshot !== undefined && Date.now() - state.snapshot.at < SOURCES_FRESH_MS) {
    // 与 HTTP 的 max-age=60 同义：窗口内的快照就是当前结果，不是「退回旧数据」。
    return { ...state.snapshot, fromCache: false };
  }
  if (state.inflight !== undefined) return state.inflight;
  const pending = (async (): Promise<SourceRowsLoad> => {
    try {
      const rows = await readRows(fetchImpl ?? GLOBAL_FETCH);
      const snapshot = { rows, at: Date.now() };
      state.snapshot = snapshot;
      publish(rows, snapshot.at);
      return { ...snapshot, fromCache: false };
    } catch (error) {
      if (state.snapshot !== undefined) return { ...state.snapshot, fromCache: true };
      throw error;
    } finally {
      state.inflight = undefined;
    }
  })();
  state.inflight = pending;
  return pending;
}

/**
 * 读一次 `/sources`：走共享的 {@link loadSourceRows}，失败退回缓存。
 * @returns 失败且无缓存时 undefined。
 */
export async function loadSources(): Promise<SourcesLoad | undefined> {
  let loaded: SourceRowsLoad;
  try {
    loaded = await loadSourceRows();
  } catch {
    const fallback = peekSources();
    return fallback === undefined ? undefined : { sources: fallback, fromCache: true };
  }
  if (cached !== undefined) return { sources: cached.sources, fromCache: loaded.fromCache };
  const sources = projectRows(loaded.rows);
  cached = { sources, at: loaded.at };
  return { sources, fromCache: loaded.fromCache };
}

/**
 * 原始行 → 完整投影；同一份行快照只解析一次。
 *
 * 图表页登记完清单后，详情页的 `loadSourceInfo` 会拿着同一个 `rows` 数组来查
 * 一条源——不该把 150 条重新校验一遍。
 * @param rows - `/sources` 的原始行。
 * @returns 完整投影。
 */
function infosOfRows(rows: readonly unknown[]): readonly PluginSourceInfo[] {
  if (projected?.rows === rows) return projected.infos;
  const infos = projectSourceRows(rows);
  projected = { rows, infos };
  return infos;
}

/**
 * 读一次完整清单（含 `venue` 的周期/能力投影）。
 *
 * 与 {@link loadSources} 共用同一次请求与 60 秒快照；这一层只多一次投影，
 * 结果按快照数组的身份缓存。图表/详情/设置面都走这里，不再各自解析一遍。
 * @param fetchImpl - 注入的传输层；省略走全局 `fetch`。
 * @returns 完整投影；请求失败且无快照时抛 {@link SourcesReadError}。
 */
export async function loadSourceInfos(fetchImpl?: SourcesFetch): Promise<readonly PluginSourceInfo[]> {
  if (seededInfos !== undefined) return seededInfos;
  const loaded = await loadSourceRows(fetchImpl);
  return infosOfRows(loaded.rows);
}

/** 一条源是否就是调用方要的 id：源 id、venue id 与旧别名都认。 */
function matchesSourceId(source: PluginSourceInfo, key: string): boolean {
  return source.id.toLowerCase() === key
    || (source.venue?.id ?? '').toLowerCase() === key
    || (source.aliases ?? []).some((alias) => alias.toLowerCase() === key);
}

/**
 * 读**一个**源（`GET /dsh-invest/sources/:id`）。
 *
 * 详情模板判定与详情 K 线只需要一个 venue 的事实；冷启动直链时不该为它拉
 * 整份清单。三条复用规则：
 *  1. 清单快照在 60 秒窗口内 → 直接在里面找，不发请求；
 *  2. 清单正在读 → 等它，命中就共用（图表页会同时要清单与 venue 事实）；
 *  3. 否则发单条请求，按 id 单飞并缓存 60 秒。
 *
 * 读失败回旧快照（清单或单条），404 不回退 —— 源被删掉时旧数据只会骗人。
 * 这个面**不抛**：展示面拿不到元数据时应保持「不知道」，而不是把详情压成错误。
 * @param id - 源/venue id（大小写不敏感；旧别名也认）。
 * @param fetchImpl - 注入的传输层；省略走全局 `fetch`。
 * @returns 投影；没有这个源或读不到时 undefined。
 */
export async function loadSourceInfo(
  id: string,
  fetchImpl?: SourcesFetch,
): Promise<PluginSourceInfo | undefined> {
  const wanted = id.trim();
  if (wanted === '') return undefined;
  const key = wanted.toLowerCase();
  const state = stateOf(fetchImpl);
  const find = (rows: readonly unknown[]): PluginSourceInfo | undefined =>
    infosOfRows(rows).find((one) => matchesSourceId(one, key));
  if (seededInfos !== undefined) return seededInfos.find((one) => matchesSourceId(one, key));

  const snapshot = state.snapshot;
  if (snapshot !== undefined && Date.now() - snapshot.at < SOURCES_FRESH_MS) {
    return find(snapshot.rows);
  }
  const cached = state.byId?.get(key);
  if (cached !== undefined && Date.now() - cached.at < SOURCES_FRESH_MS) {
    return find(cached.rows);
  }
  const stale = (): PluginSourceInfo | undefined => (cached !== undefined
    ? find(cached.rows)
    : snapshot !== undefined ? find(snapshot.rows) : undefined);
  if (state.inflight !== undefined) {
    try {
      const loaded = await state.inflight;
      const found = find(loaded.rows);
      if (found !== undefined) return found;
    } catch {
      /* 清单失败不是单条的失败：下面还有自己的请求 */
    }
  }
  const shared = state.inflightById?.get(key);
  if (shared !== undefined) {
    try {
      return find(await shared);
    } catch {
      return stale();
    }
  }

  const flight = (async (): Promise<readonly unknown[]> => {
    const rows = await readSourceRows(wanted, fetchImpl ?? GLOBAL_FETCH);
    state.byId ??= new Map();
    state.byId.set(key, { rows, at: Date.now() });
    return rows;
  })();
  state.inflightById ??= new Map();
  state.inflightById.set(key, flight);
  try {
    return find(await flight);
  } catch (error) {
    if (error instanceof SourceNotFoundError) return undefined;
    return stale();
  } finally {
    if (state.inflightById?.get(key) === flight) state.inflightById.delete(key);
  }
}

/**
 * 数据源目录的读取面。
 *
 * 它属于核心（`Shell.sources` / `dsh-invest/client` 的导出），不再挂在
 * `settings` 上：设置面读的是本工作区的偏好与凭据，数据源目录是注册表的
 * 只读投影，两者的失败语义与调用时机都不同。
 */
export interface SourcesClient {
  /** 完整清单（含 `venue` 的周期/能力投影）；失败抛 {@link SourcesReadError}。 */
  list(): Promise<readonly PluginSourceInfo[]>;
  /** 单个源；没有/读不到时 undefined（展示面 fail open）。 */
  get(id: string): Promise<PluginSourceInfo | undefined>;
}

/**
 * 造一份绑定到指定传输层的读取面。
 *
 * 壳把它放在 `Shell.sources`，于是测试注入的 fetch 与生产完全同一条路径；
 * 子插件可以直接用公开导出的 {@link loadSourceInfos} / {@link loadSourceInfo}
 * （走全局 fetch）。
 * @param fetchImpl - 注入的传输层；省略走全局 `fetch`。
 * @returns 只读面。
 */
export function createSourcesClient(fetchImpl?: SourcesFetch): SourcesClient {
  return {
    list: () => loadSourceInfos(fetchImpl),
    get: (id) => loadSourceInfo(id, fetchImpl),
  };
}

/**
 * 清空内存、各传输层的缓存与存储（测试用）。
 */
export function resetSourcesStore(): void {
  cached = undefined;
  projected = undefined;
  seededInfos = undefined;
  transports = new WeakMap();
  try {
    storageOrNull()?.removeItem(SOURCES_STORAGE_KEY);
  } catch {
    /* 没有存储时无事可做 */
  }
}
