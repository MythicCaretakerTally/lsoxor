/**
 * 场内 ETF 目录:东财的 `clist` 列表接口。
 *
 * K 线端点按 `secid` 取数,不告诉你「有哪些标的」;列表接口按板块过滤、分页返回
 * `code / name / market`。本包用它补上 `Venue.symbols`,让图表的「搜索全部标的」
 * 里能出现 ETF。
 *
 * 两条纪律:
 *
 *  · **顺序按上游给的分页推进**,不按「有效行数」——一行形状不对时按有效行数
 *    推进会漏页,而漏页的表现是「某一段 ETF 永远搜不到」。
 *  · **总条数不可信时不硬撑**:`total` 缺席时最多读到 `maxPages * pageSize`,
 *    然后停,而不是拿一个猜出来的上限去死循环。
 *
 * @module dsh-invest-provider-eastmoney/host/catalog
 */

import type { VenueSymbol } from 'dsh-invest';
import { CATALOG_BASE, CATALOG_HOSTS, CATALOG_UT, venueDeclOf, type EastmoneyVenueId } from '../shared/descriptor.ts';
import { eastmoneySymbolOf, marketOfField, type EastmoneyMarket } from './symbol.ts';

/**
 * 目录单页请求条数。
 *
 * 上游 `clist` 的 `pz` 没有 100 的硬上限（同一个接口上，社区实现按 200 取到过 496 个
 * 板块）；但**被夹回时不报错**：行数少给，`total` 还可能跟着报成页大小。所以这里只是
 * 「想要的」页大小，真实步长由 {@link fetchCatalog} 按上一页回来的行数自适应。
 */
export const CATALOG_PAGE_SIZE = 1000;

/** 翻页次数上限：`total` 恒缺席或恒谎报时防止死循环。 */
export const CATALOG_MAX_PAGES = 100;

/** 目录里的一只 ETF。 */
export interface EastmoneyInstrument {
  /** 裸 6 位代码。 */
  readonly code: string;
  /** 市场号(1 = 沪市,0 = 深市)。 */
  readonly market: EastmoneyMarket;
  /** 展示名(上游缺省时退回代码)。 */
  readonly name: string;
  /** 最新价（元）。 */
  readonly price?: number;
  /** 总市值（元）。 */
  readonly marketCap?: number;
  /** 流通市值（元）。 */
  readonly floatMarketCap?: number;
  /** 成交额（元）。 */
  readonly turnover?: number;
  /** 成交量（手）。 */
  readonly volume?: number;
  /** 涨跌幅（百分数）。 */
  readonly changePct?: number;
}

/** 一页目录的解析结果。 */
export interface CatalogPage {
  readonly instruments: readonly EastmoneyInstrument[];
  /** 上游给的总条数;没给就是 undefined。 */
  readonly total?: number;
  /** 这一页的原始行数(分页游标按它推进)。 */
  readonly rows: number;
}

/** 对象但不是数组。 */
function recordOf(value: unknown): Record<string, unknown> | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : undefined;
}

/** 非 0 的 `rc` 是上游自己报的错。 */
function checkCode(payload: Record<string, unknown>): void {
  const rc = payload['rc'];
  if (rc === undefined || rc === 0 || rc === '0') return;
  throw new Error(`东方财富列表返回 rc=${String(rc)}`);
}

/**
 * `diff` 有两种形状:数组,或按序号作键的对象。
 *
 * 上游按「要不要 `np=1`」决定给哪一种 —— 只认数组会让另一半请求静默成空目录。
 * @param value - `data.diff` 的原始值。
 * @returns 行数组。
 */
function rowsOf(value: unknown): unknown[] {
  if (Array.isArray(value)) return value;
  const record = recordOf(value);
  return record === undefined ? [] : Object.values(record);
}

/**
 * 解析一页列表。
 * @param payload - `clist` 的响应。
 * @returns 有效标的、总数与原始行数。
 */
export function parseCatalogPage(venue: string, payload: unknown): CatalogPage {
  const record = recordOf(payload);
  if (record === undefined) throw new Error('东方财富列表响应不是对象。');
  checkCode(record);
  const data = recordOf(record['data']);
  if (data === undefined) throw new Error('东方财富列表没有 data。');
  const rawRows = rowsOf(data['diff']);

  const total = typeof data['total'] === 'number' && Number.isFinite(data['total'])
    ? data['total']
    : undefined;

  const instruments: EastmoneyInstrument[] = [];
  for (const raw of rawRows) {
    const item = recordOf(raw);
    if (item === undefined) continue;
    const code = item['f12'];
    if (typeof code !== 'string' || !/^\d{6}$/.test(code)) continue;
    const market = marketOfField(item['f13']);
    if (market === undefined) continue;
    /*
     * 与 `accepts` 共用同一只筛子:列表是用户看到 ticker 的唯一入口,而取数时
     * `accepts` 只认场内基金代码段。两处漂移的表现是「搜得到、点开 not-covered」——
     * 搜索里出现一只这个源根本取不到的标的,比它不出现更坏。
     */
    if (eastmoneySymbolOf(venue, code) === undefined) continue;
    const rawName = item['f14'];
    const name = typeof rawName === 'string' && rawName.trim() !== '' ? rawName.trim() : code;
    const price = numberOf(item['f2']);
    const marketCap = numberOf(item['f20']);
    const floatMarketCap = numberOf(item['f21']);
    const turnover = numberOf(item['f6']);
    const volume = numberOf(item['f5']);
    const changePct = numberOf(item['f3']);
    instruments.push({
      code,
      market,
      name,
      ...(price === undefined ? {} : { price }),
      ...(marketCap === undefined ? {} : { marketCap }),
      ...(floatMarketCap === undefined ? {} : { floatMarketCap }),
      ...(turnover === undefined ? {} : { turnover }),
      ...(volume === undefined ? {} : { volume }),
      ...(changePct === undefined ? {} : { changePct }),
    });
  }
  return { instruments, rows: rawRows.length, ...(total === undefined ? {} : { total }) };
}

/** `clist` 的数值字段可能是数字或字符串；非有限数按缺省处理。 */
function numberOf(value: unknown): number | undefined {
  const number = typeof value === 'number' ? value : typeof value === 'string' ? Number.parseFloat(value) : NaN;
  return Number.isFinite(number) ? number : undefined;
}

/**
 * 一页目录的 URL。
 * @param page - 页码(从 1 开始)。
 * @param pageSize - 一页条数。
 * @param base - 端点 origin(测试可换)。
 * @returns 完整 URL。
 */
export function catalogUrl(page: number, pageSize = CATALOG_PAGE_SIZE, base = CATALOG_BASE, fs?: string): string {
  const size = Math.min(CATALOG_PAGE_SIZE, Math.max(1, Math.floor(pageSize)));
  const params = new URLSearchParams({
    pn: String(Math.max(1, Math.floor(page))),
    pz: String(size),
    po: '1',
    np: '1',
    ut: CATALOG_UT,
    fltt: '2',
    invt: '2',
    fid: 'f12',
    fs: fs ?? '',
    // 代码/市场/名称 + 行情标量（价格、总市值、流通市值、成交额、成交量、涨跌幅）。
    // 这些字段全部可空：ETF 与部分市场未必给，排序时逐档降级。
    fields: 'f12,f13,f14,f2,f20,f21,f6,f5,f3',
  });
  return `${base}/api/qt/clist/get?${params.toString()}`;
}

/**
 * 逐页读完整个 ETF 目录。
 *
 * 串行而不是并发:这是公开列表接口,一次打开图表搜索就并发十几枪更容易被限速;
 * 宿主还会把结果缓存一小时。
 * @param http - 核心的出站面。
 * @param options - 分页/端点覆盖(测试用)。
 * @returns 去重后的目录(顺序与上游一致)。
 */
export async function fetchCatalog(
  venue: string,
  http: (url: string) => Promise<{ status: number; body: unknown }>,
  options: {
    readonly pageSize?: number;
    readonly maxPages?: number;
    readonly base?: string;
    readonly hosts?: readonly string[];
  } = {},
): Promise<EastmoneyInstrument[]> {
  let pageSize = Math.max(1, Math.min(CATALOG_PAGE_SIZE, Math.floor(options.pageSize ?? CATALOG_PAGE_SIZE)));
  const maxPages = Math.max(1, Math.floor(options.maxPages ?? CATALOG_MAX_PAGES));
  /*
   * 主机回退。`base` 只用于测试/代理镜像:给了它就**只**用那一台,避免用例
   * 在无网络时才暴露「悄悄换了主机」。
   */
  const hosts = options.hosts ?? (options.base === undefined ? CATALOG_HOSTS : [options.base]);
  // 记住上次成功的那台:一次失败之后,后面每一页都从它开始,不必逐页重试主站。
  let active = 0;
  const seen = new Set<string>();
  const out: EastmoneyInstrument[] = [];

  for (let page = 1; page <= maxPages; page += 1) {
    let body: unknown;
    let failure: Error | undefined;
    let ok = false;
    for (let index = active; index < hosts.length; index += 1) {
      try {
        const response = await http(catalogUrl(page, pageSize, hosts[index], venueDeclOf(venue)?.fs));
        if (response.status < 200 || response.status >= 300) {
          failure = new Error(`东方财富列表返回 HTTP ${response.status}。`);
          continue;
        }
        body = response.body;
        active = index;
        ok = true;
        break;
      } catch (error) {
        // 连接失败(fetch reject)与坏状态码同样处理:换下一台。
        failure = error instanceof Error ? error : new Error(String(error));
      }
    }
    if (!ok) {
      throw new Error(`东方财富目录取不到(已试 ${hosts.length} 台主机):${failure?.message ?? '未知错误'}`);
    }

    const parsed = parseCatalogPage(venue, body);
    const before = out.length;
    for (const instrument of parsed.instruments) {
      const key = `${instrument.market}.${instrument.code}`;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(instrument);
    }
    /*
     * 三个信号，任何一个成立就停：空页、这一页一条新的都没有（页被忽略，或越界页
     * 回了最后一页）、`total` 可信（比这一页大）且已经收够。
     *
     * **不能只用短页判完**：`pz` 被夹小时每一页都比请求的短，短页不代表到底。
     */
    if (parsed.rows === 0) break;
    if (out.length === before) break;
    /*
     * `total` 只在比这一页大时才当真 —— 被夹小 `pz` 时它会跟着报成页大小
     * （既有实现记录过同一个接口的行为：496 个板块按 `pz=200` 取，`total` 也报 200）。
     */
    const total = parsed.total !== undefined && parsed.total > parsed.rows ? parsed.total : undefined;
    if (total !== undefined && out.length >= total) break;
    /*
     * 这一页比请求的短：上游把 `pz` 夹小了。后续页按**真实行数**推进，否则下一页的
     * offset 可能按请求值算，中间那几千只会被静默跳过；也就能靠「这一页没新增」收敛。
     */
    if (parsed.rows < pageSize) pageSize = parsed.rows;
  }
  return out;
}

/**
 * 把目录的一条折成核心的标的描述。
 *
 * `type` 必须是 `etf`:Vela 的标的搜索按它分页签(`ETFs` 只认这个值)。
 * 最小价格变动不给 —— 场内基金的价格小数位由上游决定,猜一个会让价格轴跳刻度。
 * @param instrument - 目录行。
 * @returns `VenueSymbol`。
 */
export function venueSymbolOf(instrument: EastmoneyInstrument, venue: EastmoneyVenueId): VenueSymbol {
  return {
    ticker: instrument.code,
    description: instrument.name,
    type: venueDeclOf(venue)?.marketType === 'stock' ? 'stock' : 'etf',
    ...(instrument.price === undefined ? {} : { price: instrument.price }),
    ...(instrument.marketCap === undefined ? {} : { marketCap: instrument.marketCap }),
    ...(instrument.floatMarketCap === undefined ? {} : { floatMarketCap: instrument.floatMarketCap }),
    ...(instrument.turnover === undefined ? {} : { turnover: instrument.turnover }),
    ...(instrument.volume === undefined ? {} : { volume: instrument.volume }),
    ...(instrument.changePct === undefined ? {} : { changePct: instrument.changePct }),
  };
}
