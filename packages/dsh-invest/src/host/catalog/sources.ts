// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 把 venue manifest 的 catalog / lake 切面注册成 CatalogSource。
 *
 * provider 只提供 `list(market, port)` 或湖名录；这里负责身份、ticker 解码、
 * 状态归一与 source id。核心不解析任何交易所字段。
 *
 * @module dsh-invest/host/catalog/sources
 */

import type { MarketKey } from '../../shared/invest/identity.ts';
import type { AssetClass } from '../../shared/market/ids.ts';
import { assetClassOfManifest } from '../../shared/invest/asset-class.ts';
import type {
  CatalogErrorCode,
  CatalogField,
  CatalogRow,
  CatalogSource,
  CatalogSlotDecl,
  CatalogInstrumentStatus,
} from '../../shared/invest/catalog.ts';
import { splitCatalogSymbol } from '../../shared/invest/catalog.ts';
import type { LakeMap, SymbolRow, VenueManifest } from '../../shared/invest/manifest.ts';
import type { VenueSymbol } from '../feed/index.ts';
import { deriveCatalogSlots } from './slots.ts';

/** 一次 venue 注册。 */
export interface CatalogVenueRegistration {
  readonly manifest: VenueManifest;
  readonly marketKeys: readonly MarketKey[];
}

/** 湖名录读取面；与 HostFeed 的 lakeIndex 同形。 */
export interface CatalogLakeIndex {
  (key: { readonly venue: string; readonly marketType: string }): Promise<
    readonly {
      readonly symbol: string;
      readonly marketType: string;
      readonly status?: string;
      readonly name?: string;
      readonly tickSize?: number;
    }[] | undefined
  >;
}

/** 注册表。 */
export interface CatalogSourceRegistry {
  register(registration: CatalogVenueRegistration): () => void;
  slots(): readonly CatalogSlotDecl[];
  slot(id: string): CatalogSlotDecl | undefined;
  slotFor(venue: string, market?: string): CatalogSlotDecl | undefined;
  sources(slot: string): readonly CatalogSource[];
  all(): readonly CatalogSource[];
  dispose(): void;
}

/** 构造参数。 */
export interface CatalogSourceRegistryOptions {
  readonly lakeIndex?: CatalogLakeIndex;
  readonly warn?: (message: string) => void;
}

/** 分块，避免把整表一次性交给 Store。 */
async function* chunked(rows: readonly CatalogRow[], size = 512): AsyncIterable<readonly CatalogRow[]> {
  for (let at = 0; at < rows.length; at += size) {
    yield rows.slice(at, at + size);
  }
}

/** 上游状态词 → 领域状态。 */
export function catalogStatusOf(raw: string | undefined): CatalogInstrumentStatus {
  const value = raw?.trim().toUpperCase() ?? '';
  if (value === 'TRADING' || value === 'ACTIVE' || value === 'OPEN') return 'trading';
  if (value === 'HALTED' || value === 'SUSPENDED' || value === 'BREAK') return 'halted';
  if (value === 'DELISTED' || value === 'CLOSED' || value === 'INACTIVE') return 'delisted';
  return 'unknown';
}

/** 解码湖里的 symbol；坏编码原样返回。 */
function decodeLakeTicker(symbol: string): string {
  try {
    return decodeURIComponent(symbol);
  } catch {
    return symbol;
  }
}

/**
 * 一行 `SymbolRow` → `CatalogRow`。
 * @param symbol - provider 给的行。
 * @param market - 规范 marketKey。
 * @param manifest - 来源 manifest。
 * @param assetClass - 这个市场的品种类别；缺省按 manifest 推导。
 * @returns 标准化行。
 */
export function catalogRowOf(
  symbol: SymbolRow,
  market: string,
  manifest: VenueManifest,
  assetClass: AssetClass = assetClassOfManifest(manifest),
): CatalogRow {
  const ticker = symbol.ticker.trim();
  const parts = splitCatalogSymbol(ticker, symbol.description, symbol.type ?? assetClass);
  return {
    ticker,
    market,
    ...(symbol.description === undefined ? {} : { name: symbol.description }),
    ...(symbol.description === undefined ? {} : { description: symbol.description }),
    // provider 给了就用；没给才按 ticker 推（推法是东财/币安各自的老规则）。
    base: symbol.base?.trim() || parts.base,
    quote: symbol.quote?.trim() || parts.quote,
    assetClass,
    ...(symbol.type === undefined ? {} : { type: symbol.type }),
    ...(symbol.status === undefined ? {} : { status: catalogStatusOf(symbol.status) }),
    ...(symbol.mintick === undefined ? {} : { mintick: symbol.mintick }),
    ...(symbol.price === undefined ? {} : { price: symbol.price }),
    ...(symbol.marketCap === undefined ? {} : { marketCap: symbol.marketCap }),
    ...(symbol.floatMarketCap === undefined ? {} : { floatMarketCap: symbol.floatMarketCap }),
    ...(symbol.turnover === undefined ? {} : { turnover: symbol.turnover }),
    ...(symbol.volume === undefined ? {} : { volume: symbol.volume }),
    ...(symbol.changePct === undefined ? {} : { changePct: symbol.changePct }),
    ...(symbol.eventId === undefined ? {} : { eventId: symbol.eventId }),
    ...(symbol.eventTitle === undefined ? {} : { eventTitle: symbol.eventTitle }),
    ...(symbol.outcomeIndex === undefined ? {} : { outcomeIndex: symbol.outcomeIndex }),
  };
}

/** 一个 manifest 的湖映射。 */
function lakeMapOf(manifest: VenueManifest, market: MarketKey): LakeMap | undefined {
  const lake = manifest.facets.lake;
  if (lake === undefined) return undefined;
  return lake.maps?.[market] ?? lake.map;
}

/** 目录错误码全集；provider 抛出的 `code` 只有落在这里才被采信。 */
const SPECIFIC_ERROR_CODES: readonly CatalogErrorCode[] = [
  'rate-limited', 'not-covered', 'unconfigured', 'unauthorized', 'forbidden', 'bad-args',
];
/** WAF / 挑战页：403 是反爬，不是凭据没权限。 */
const CHALLENGE_PAGE = /<html|cloudflare|just a moment|access denied|cf-chl/i;

function statusOf(error: unknown): number | undefined {
  const value = (error as { status?: unknown })?.status
    ?? (error as { statusCode?: unknown })?.statusCode
    ?? (error as { http_status?: unknown })?.http_status
    ?? (error as { httpStatus?: unknown })?.httpStatus;
  return typeof value === 'number' ? value : undefined;
}

/**
 * 缺省错误分类。
 *
 * provider 自己声明 `classifyError` 时优先用它；没声明时按错误上的 `code` 与 HTTP
 * 状态兜底。401/403/402/404 与「缺少 token / 无权限」这类文案都折成不会自己好的
 * 码，协调器据此暂停自动刷新。
 * @param error - 上游/适配器抛出的异常。
 * @returns 目录错误码；判断不了时 undefined（按 upstream-error 处理）。
 */
export function classifyCatalogError(error: unknown): CatalogErrorCode | undefined {
  const code = (error as { code?: unknown })?.code;
  /*
   * 只采信具体码。`upstream-error` / `malformed` 太泛：Infoway / FMP 会把 401
   * 也标成 upstream-error，先信它就会把「Key 无效」当成网络故障无限重试。
   */
  if (typeof code === 'string' && (SPECIFIC_ERROR_CODES as readonly string[]).includes(code)) {
    return code as CatalogErrorCode;
  }
  const message = error instanceof Error ? error.message : String(error ?? '');
  // WAF 的 403 带 HTML；先排除，免得把反爬当成「凭据没权限」永久停掉。
  if (message !== '' && CHALLENGE_PAGE.test(message)) return undefined;
  const status = statusOf(error);
  if (status === 401) return 'unauthorized';
  if (status === 403) return 'forbidden';
  if (status === 402 || status === 404) return 'not-covered';
  if (status === 429) return 'rate-limited';
  if (message === '') return undefined;
  if (/(requires|need(s)?|缺少|未配置|missing)/i.test(message)
    && /(token|api.?key|密钥|凭据|credential)/i.test(message)) return 'unconfigured';
  if (/(认证失败|unauthor|authentication|invalid\s+.*(token|key)|signature|token.*(无效|过期))/i.test(message)) {
    return 'unauthorized';
  }
  if (/(权限|forbidden|permission|not authorized|not entitled|积分|订阅|付费|upgrade|plan|subscription)/i.test(message)) {
    return 'forbidden';
  }
  // 有些 provider 只把状态码写进文案（`Alpaca assets 读取失败（HTTP 401）`）。
  if (/\b401\b/.test(message)) return 'unauthorized';
  if (/\b403\b/.test(message)) return 'forbidden';
  return undefined;
}

/** provider 目录源。 */
function providerSource(
  manifest: VenueManifest,
  slot: CatalogSlotDecl,
  provides: readonly CatalogField[],
): CatalogSource {
  const facet = manifest.facets.catalog;
  if (facet === undefined) throw new Error('providerSource 需要 catalog 切面');
  return {
    id: `provider:${slot.venue}:${slot.market}`,
    slot: slot.id,
    provides,
    cost: facet.caps.static === true ? 'local' : 'network',
    priority: manifest.order ?? 1000,
    classifyError: (error) => facet.classifyError?.(error) ?? classifyCatalogError(error),
    async read(ctx) {
      const rows = (await facet.list(slot.market as MarketKey, ctx.port))
        .map((row) => catalogRowOf(row, slot.market, manifest, slot.assetClass));
      return { asOf: ctx.now, rows: chunked(rows) };
    },
  };
}

/** 湖名录源。 */
function lakeSource(
  manifest: VenueManifest,
  slot: CatalogSlotDecl,
  lakeIndex: CatalogLakeIndex,
  map: LakeMap,
  assetClass: CatalogRow['assetClass'],
): CatalogSource {
  return {
    id: `lake:${slot.venue}:${slot.market}`,
    slot: slot.id,
    provides: ['ticker', 'assetClass', 'status', 'mintick'],
    cost: 'local',
    priority: (manifest.order ?? 1000) + 10,
    classifyError: classifyCatalogError,
    async read(ctx) {
      const rows = await lakeIndex({ venue: map.venue, marketType: map.marketType });
      if (rows === undefined || rows.length === 0) throw new Error('湖名录为空');
      const mapped: CatalogRow[] = rows.map((row) => {
        const decoded = decodeLakeTicker(row.symbol);
        // 湖存的是驱动自己的上游写法；目录必须用行情面的规范 ticker，否则和
        // provider 的行对不上（overlay 按 ticker 匹配）。
        const canonical = map.canonical?.(decoded).trim();
        const ticker = canonical === undefined || canonical === '' ? decoded : canonical;
        const parts = splitCatalogSymbol(ticker, row.name, assetClass);
        return {
          ticker,
          market: slot.market,
          ...(row.name === undefined ? {} : { name: row.name }),
          base: parts.base,
          quote: parts.quote,
          assetClass,
          status: catalogStatusOf(row.status),
          ...(row.tickSize === undefined ? {} : { mintick: row.tickSize }),
        };
      });
      return { asOf: ctx.now, rows: chunked(mapped) };
    },
  };
}

/**
 * 造一个 source 注册表。
 * @param options - 湖名录读取面与诊断。
 * @returns 注册表。
 */
export function createCatalogSourceRegistry(
  options: CatalogSourceRegistryOptions = {},
): CatalogSourceRegistry {
  const warn = options.warn ?? (() => { /* 静默 */ });
  const slots = new Map<string, CatalogSlotDecl>();
  const bySlot = new Map<string, CatalogSource[]>();
  const registrations = new Map<string, { sources: Set<string>; slots: Set<string> }>();

  const removeVenue = (venue: string): void => {
    const record = registrations.get(venue);
    if (record === undefined) return;
    for (const slot of record.slots) {
      slots.delete(slot);
      bySlot.delete(slot);
    }
    registrations.delete(venue);
  };

  return {
    register(registration) {
      const { manifest } = registration;
      removeVenue(manifest.id);
      const catalog = manifest.facets.catalog;
      if (catalog === undefined) return () => { /* 没有目录切面 */ };

      const provides: readonly CatalogField[] = catalog.caps.provides
        ?? (catalog.caps.names === true
          ? ['ticker', 'assetClass', 'name', 'description']
          : ['ticker', 'assetClass']);
      const derived = deriveCatalogSlots(manifest, registration.marketKeys, {
        hasLake: manifest.facets.lake !== undefined,
        staticSources: catalog.caps.static === true,
      });
      if (derived.length === 0) {
        warn(`[catalog] ${manifest.id} 没有可注册的目录 slot`);
        return () => { /* 空注册 */ };
      }
      const record = { sources: new Set<string>(), slots: new Set<string>() };
      for (const slot of derived) {
        slots.set(slot.id, slot);
        record.slots.add(slot.id);
        const sources: CatalogSource[] = [providerSource(manifest, slot, provides)];
        const map = lakeMapOf(manifest, slot.market as MarketKey);
        if (map !== undefined && options.lakeIndex !== undefined) {
          sources.push(lakeSource(manifest, slot, options.lakeIndex, map, slot.assetClass ?? assetClassOfManifest(manifest)));
        }
        bySlot.set(slot.id, sources);
        for (const source of sources) record.sources.add(source.id);
      }
      registrations.set(manifest.id, record);
      return () => {
        if (registrations.get(manifest.id) !== record) return;
        removeVenue(manifest.id);
      };
    },

    slots: () => [...slots.values()],
    slot: (id) => slots.get(id),
    slotFor(venue, market) {
      const matches = [...slots.values()].filter((slot) =>
        slot.venue === venue && (market === undefined || slot.market === market));
      return matches.length === 1 ? matches[0] : undefined;
    },
    sources: (slot) => bySlot.get(slot) ?? [],
    all: () => [...bySlot.values()].flat(),
    dispose() {
      slots.clear();
      bySlot.clear();
      registrations.clear();
    },
  };
}

/** 核心内部用的 venue symbol 映射（`/data/:venue/symbols` 走它）。 */
export function venueSymbolsOf(rows: readonly CatalogRow[]): VenueSymbol[] {
  return rows.map((row) => ({
    ticker: row.ticker,
    market: row.market,
    ...(row.name === undefined ? {} : { description: row.name }),
    ...(row.type === undefined ? {} : { type: row.type }),
    ...(row.status === undefined ? {} : { status: row.status }),
    ...(row.mintick === undefined ? {} : { mintick: row.mintick }),
    ...(row.price === undefined ? {} : { price: row.price }),
    ...(row.marketCap === undefined ? {} : { marketCap: row.marketCap }),
    ...(row.floatMarketCap === undefined ? {} : { floatMarketCap: row.floatMarketCap }),
    ...(row.turnover === undefined ? {} : { turnover: row.turnover }),
    ...(row.volume === undefined ? {} : { volume: row.volume }),
    ...(row.changePct === undefined ? {} : { changePct: row.changePct }),
    ...(row.base === undefined || row.base === '' ? {} : { base: row.base }),
    ...(row.quote === undefined || row.quote === '' ? {} : { quote: row.quote }),
  }));
}
