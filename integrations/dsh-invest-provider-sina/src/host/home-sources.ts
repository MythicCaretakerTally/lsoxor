// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 首页的第二源：滚动新闻、A 股资金流三榜、行业板块。
 *
 * 这三类数据的载荷就是首页卡片/榜单的形状，绑定场景时不需要再折一层；口径与
 * 东财不同的地方用可选键表达（资金流给 `netAmount` 而不是 `mainNet`），由消费方
 * 按实际数据决定显示哪一列。
 *
 * @module dsh-invest-provider-sina/host/home-sources
 */

import type { DatasetProvider, DatasetReadContext, EgressPort } from 'dsh-invest';
import { DatasetError, gbkText, parseQuotesPayload, sinaQuotesUrl } from './datasets.ts';
import { SINA_STOCK_VENUE } from '../shared/stock.ts';
import {
  SINA_A_SHARE_INFLOW_DATASET,
  SINA_A_SHARE_LOSERS_DATASET,
  SINA_A_SHARE_OUTFLOW_DATASET,
  SINA_CONCEPT_BOARDS_DATASET,
  SINA_CONCEPT_BOARDS_URL,
  SINA_FUTURES_ASSETS,
  SINA_FUTURES_MOVERS_DATASET,
  SINA_HK_GAINERS_DATASET,
  SINA_HK_LIST_URL,
  SINA_HK_LOSERS_DATASET,
  SINA_NEWS_ROLL_DATASET,
  SINA_NEWS_ROLL_URL,
  SINA_REFERER,
  SINA_SECTOR_BOARDS_DATASET,
  SINA_SECTOR_BOARDS_URL,
  SINA_MONEY_FLOW_URL,
  USER_AGENT,
  type SinaQuotesPayload,
  type SinaFlowPayload,
  type SinaFlowRow,
  type SinaHkMoverRow,
  type SinaHkMoversPayload,
  type SinaNewsItem,
  type SinaNewsPayload,
  type SinaSectorPayload,
  type SinaSectorRow,
} from '../shared/datasets.ts';

/** 新闻列表的轮询下限；与东财要闻同量级。 */
const NEWS_MIN_INTERVAL_MS = 60_000;

/** 资金流是盘中横截面；10s 与东财的横截面数据同一节奏。 */
const FLOW_MIN_INTERVAL_MS = 10_000;

/** 期货快照的 `limit` 上限；榜单只要几十行，写大一点留给诊断。 */
const FUTURES_LIMIT_MAX = 4000;

/** 行业板块按分钟级刷新就够。 */
const SECTOR_MIN_INTERVAL_MS = 60_000;

/** 一次能接受的新闻条数。 */
const NEWS_LIMIT_MIN = 1;
const NEWS_LIMIT_MAX = 50;
const NEWS_DEFAULT_LIMIT = 20;

/** 资金流与板块的条数。 */
const ROW_LIMIT_MIN = 1;
const ROW_LIMIT_MAX = 100;
const ROW_DEFAULT_LIMIT = 50;

/** 出站注入（测试）。 */
export interface HomeSourceOptions {
  readonly fetch?: EgressPort['fetchJson'];
}

/** classifyError 只交核心认识的三分类。 */
function classifyDatasetError(error: unknown): 'not-covered' | 'rate-limited' | 'upstream-error' | undefined {
  if (!(error instanceof DatasetError)) return undefined;
  return error.code === 'bad-args' ? undefined : error.code;
}

function textOf(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const text = value.trim();
  return text === '' ? undefined : text;
}

function numberOf(value: unknown): number | undefined {
  if (typeof value === 'number') return Number.isFinite(value) ? value : undefined;
  if (typeof value !== 'string' || value.trim() === '') return undefined;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : undefined;
}

function limitOf(value: unknown, min: number, max: number, fallback: number, what: string): number {
  if (value === undefined) return fallback;
  if (typeof value !== 'number' || !Number.isInteger(value) || value < min || value > max) {
    throw new DatasetError('bad-args', `${what} 必须是 ${min}–${max} 的整数。`);
  }
  return value;
}

/** epoch 秒 → 北京时间 `YYYY-MM-DD HH:MM:SS`。 */
export function shanghaiStampOf(seconds: number): string | undefined {
  if (!Number.isFinite(seconds) || seconds <= 0) return undefined;
  return new Date(seconds * 1000 + 8 * 3_600_000).toISOString().replace('T', ' ').slice(0, 19);
}

/** 一次出站请求；非 2xx 折成可读失败。 */
async function request(
  ctx: DatasetReadContext,
  options: HomeSourceOptions,
  url: string,
  what: string,
  binary: boolean,
): Promise<Awaited<ReturnType<EgressPort['fetchJson']>>> {
  let response: Awaited<ReturnType<EgressPort['fetchJson']>>;
  try {
    const init = binary
      ? { binary: true as const, headers: { 'user-agent': USER_AGENT, referer: 'https://stock.finance.sina.com.cn/' } }
      : { headers: { 'user-agent': USER_AGENT, referer: SINA_REFERER } };
    response = options.fetch === undefined
      ? await ctx.port.fetchJson(url, init)
      : await options.fetch(url, init);
  } catch (error) {
    throw new DatasetError('upstream-error', `新浪${what}请求失败：${error instanceof Error ? error.message : String(error)}`);
  }
  if (response.status === 429) throw new DatasetError('rate-limited', `新浪${what}被限速（HTTP 429）。`);
  if (response.status < 200 || response.status >= 300) {
    throw new DatasetError('upstream-error', `新浪${what}返回 HTTP ${response.status}。`);
  }
  return response;
}

/** 拉一份 JSON。 */
async function readJson(
  ctx: DatasetReadContext,
  options: HomeSourceOptions,
  url: string,
  what: string,
): Promise<unknown> {
  return (await request(ctx, options, url, what, false)).body;
}

/** 拉一份 GBK 文本。 */
async function readGbk(
  ctx: DatasetReadContext,
  options: HomeSourceOptions,
  url: string,
  what: string,
): Promise<string> {
  const response = await request(ctx, options, url, what, true);
  if (!(response.bytes instanceof Uint8Array) || response.bytes.byteLength === 0) {
    throw new DatasetError('upstream-error', `新浪${what}没有返回字节。`);
  }
  return gbkText(response.bytes);
}

/**
 * 滚动新闻 → 卡片载荷。
 * @param body - 上游 JSON。
 * @returns 新闻列表；结构不对时抛错。
 */
export function parseNewsRoll(body: unknown): SinaNewsPayload {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) {
    throw new DatasetError('upstream-error', '新浪滚动新闻返回的不是对象。');
  }
  const result = (body as { readonly result?: unknown }).result;
  if (typeof result !== 'object' || result === null) {
    throw new DatasetError('upstream-error', '新浪滚动新闻缺少 result。');
  }
  const rows = (result as { readonly data?: unknown }).data;
  if (!Array.isArray(rows)) {
    throw new DatasetError('upstream-error', '新浪滚动新闻缺少 result.data 数组。');
  }
  const items: SinaNewsItem[] = [];
  for (const raw of rows) {
    if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) continue;
    const record = raw as Record<string, unknown>;
    const id = textOf(record['docid']) ?? textOf(record['oid']);
    const title = textOf(record['title']);
    const seconds = numberOf(record['ctime']) ?? numberOf(record['mtime']) ?? numberOf(record['intime']);
    const time = seconds === undefined ? undefined : shanghaiStampOf(seconds);
    if (id === undefined || title === undefined || time === undefined) continue;
    const summary = textOf(record['intro']) ?? textOf(record['summary']) ?? '';
    const url = textOf(record['url']);
    items.push({
      id,
      title,
      time,
      summary,
      ...(url !== undefined && /^https?:\/\//.test(url) ? { url } : {}),
    });
  }
  if (rows.length > 0 && items.length === 0) {
    throw new DatasetError('upstream-error', '新浪滚动新闻没有一条能解析，接口可能已变。');
  }
  return { items };
}

/** A 股代码（沪深主板/创业板/科创板/北交所），排除 ETF、债券与指数。 */
const A_SHARE_TICKER = /^(?:60\d{4}|68\d{4}|00\d{4}|30\d{4}|[48]\d{5}|92\d{4})$/;

/**
 * 资金流列表 → 行。
 * @param body - 上游 JSON 数组。
 * @param requestNum - 请求的条数（用于判断「全部解析失败」）。
 * @returns 行；结构不对时抛错。
 */
export function parseMoneyFlow(body: unknown, requestNum: number): SinaFlowPayload {
  if (typeof body === 'object' && body !== null && !Array.isArray(body) && '__ERROR' in body) {
    throw new DatasetError('upstream-error', `新浪资金流返回错误：${JSON.stringify(body)}`);
  }
  if (!Array.isArray(body)) {
    throw new DatasetError('upstream-error', '新浪资金流返回的不是 JSON 数组。');
  }
  const rows: SinaFlowRow[] = [];
  for (const raw of body) {
    if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) continue;
    const record = raw as Record<string, unknown>;
    const symbol = textOf(record['symbol']) ?? '';
    const ticker = symbol.replace(/^(sh|sz|bj)/u, '');
    if (!A_SHARE_TICKER.test(ticker)) continue;
    const name = textOf(record['name']);
    const price = numberOf(record['trade']);
    // 上游给的是**比例**（0.1 = 10%），载荷统一成百分数。
    const changeRatio = numberOf(record['changeratio']);
    const netAmount = numberOf(record['netamount']);
    const netRatio = numberOf(record['ratioamount']);
    if (name === undefined || price === undefined || price <= 0) continue;
    if (changeRatio === undefined || netAmount === undefined || netRatio === undefined) continue;
    rows.push({
      ticker,
      target: { venue: SINA_STOCK_VENUE, ticker: symbol },
      name,
      price,
      changePct: changeRatio * 100,
      netAmount,
      netPct: netRatio * 100,
    });
  }
  if (requestNum > 0 && rows.length === 0) {
    throw new DatasetError('upstream-error', '新浪资金流没有一行能解析，接口可能已变。');
  }
  return { rows };
}

/**
 * 行业/概念板块汇总 → 行。
 *
 * 上游是 GBK 的 `var S_Finance_bankuai_* = {"new_blhy":"code,name,家数,均价,均涨跌,涨跌幅,成交量,成交额,领涨代码,领涨价,领涨涨跌幅,领涨涨跌额,领涨名",…}`；行业与概念同一套字段。
 * 只取名称/涨跌幅/领涨股/成交额；没有东财的 BK 代码。
 * @param text - GBK 解码后的文本。
 * @param limit - 最多保留几行（按涨跌幅降序）。
 * @returns 行；结构不对时抛错。
 */
export function parseSectorBoards(text: string, limit: number): SinaSectorPayload {
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start < 0 || end <= start) {
    throw new DatasetError('upstream-error', '新浪行业板块没有找到 JSON 对象。');
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(text.slice(start, end + 1));
  } catch {
    throw new DatasetError('upstream-error', '新浪行业板块不是合法 JSON。');
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw new DatasetError('upstream-error', '新浪行业板块不是对象。');
  }
  const rows: SinaSectorRow[] = [];
  for (const [key, value] of Object.entries(parsed as Record<string, unknown>)) {
    if (typeof value !== 'string') continue;
    const fields = value.split(',');
    const code = textOf(fields[0]) ?? key;
    const name = textOf(fields[1]);
    const changePct = numberOf(fields[5]);
    if (name === undefined || changePct === undefined) continue;
    const leader = textOf(fields[12]);
    const amount = numberOf(fields[7]);
    rows.push({
      code,
      name,
      changePct,
      ...(leader === undefined ? {} : { leader }),
      ...(amount === undefined ? {} : { amount }),
    });
  }
  if (rows.length === 0) {
    throw new DatasetError('upstream-error', '新浪行业板块没有一行能解析，接口可能已变。');
  }
  rows.sort((left, right) => right.changePct - left.changePct);
  return { rows: rows.slice(0, limit) };
}

/** 港股全量列表的缺省/最多行数（上游一次最多回 60 行）。 */
const HK_MOVERS_LIMIT_MIN = 1;
const HK_MOVERS_LIMIT_MAX = 60;
const HK_MOVERS_LIMIT_DEFAULT = 50;

/**
 * 全量港股列表 → 涨跌榜行。
 * @param body - 上游 JSON 数组。
 * @param requestNum - 请求条数（用于判断全部解析失败）。
 * @returns 行；结构不对时抛错。
 */
export function parseHkMovers(body: unknown, requestNum: number): SinaHkMoversPayload {
  if (!Array.isArray(body)) {
    throw new DatasetError('upstream-error', '新浪港股列表返回的不是 JSON 数组。');
  }
  const rows: SinaHkMoverRow[] = [];
  for (const raw of body) {
    if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) continue;
    const record = raw as Record<string, unknown>;
    const code = textOf(record['symbol']);
    const name = textOf(record['name']);
    const price = numberOf(record['lasttrade']);
    const changePct = numberOf(record['changepercent']);
    if (code === undefined || !/^\d{5}$/u.test(code)) continue;
    if (name === undefined || price === undefined || price <= 0 || changePct === undefined) continue;
    rows.push({ code, name, price, changePct });
  }
  if (requestNum > 0 && rows.length === 0) {
    throw new DatasetError('upstream-error', '新浪港股列表没有一行能解析，接口可能已变。');
  }
  return { rows };
}

/**
 * 造首页第二源的 dataset。
 * @param options - 出站注入（测试）。
 * @returns 五个只读 dataset。
 */
export function homeSourceDatasets(options: HomeSourceOptions = {}): readonly DatasetProvider[] {
  const news: DatasetProvider = {
    id: SINA_NEWS_ROLL_DATASET,
    title: { zh: '财经滚动新闻', en: 'Finance news roll' },
    description: { zh: '新浪财经股市滚动新闻（要闻卡的第二源）', en: 'Sina Finance market news roll' },
    minIntervalMs: NEWS_MIN_INTERVAL_MS,
    cacheTtlMs: NEWS_MIN_INTERVAL_MS,
    classifyError: classifyDatasetError,
    params: { limit: { type: 'number', description: `${NEWS_LIMIT_MIN}–${NEWS_LIMIT_MAX}，缺省 ${NEWS_DEFAULT_LIMIT}` } },
    async read(ctx) {
      const limit = limitOf(ctx.params['limit'], NEWS_LIMIT_MIN, NEWS_LIMIT_MAX, NEWS_DEFAULT_LIMIT, 'limit');
      const body = await readJson(ctx, options, `${SINA_NEWS_ROLL_URL}${limit}`, '滚动新闻');
      const payload = parseNewsRoll(body);
      return { items: payload.items.slice(0, limit) } satisfies SinaNewsPayload;
    },
  };

  const flowDataset = (
    id: string,
    title: { readonly zh: string; readonly en: string },
    description: { readonly zh: string; readonly en: string },
    sort: 'changeratio' | 'netamount',
    asc: 0 | 1,
  ): DatasetProvider => ({
    id,
    title,
    description,
    minIntervalMs: FLOW_MIN_INTERVAL_MS,
    cacheTtlMs: FLOW_MIN_INTERVAL_MS,
    classifyError: classifyDatasetError,
    params: { limit: { type: 'number', description: `${ROW_LIMIT_MIN}–${ROW_LIMIT_MAX}，缺省 ${ROW_DEFAULT_LIMIT}` } },
    async read(ctx) {
      const limit = limitOf(ctx.params['limit'], ROW_LIMIT_MIN, ROW_LIMIT_MAX, ROW_DEFAULT_LIMIT, 'limit');
      // 多取一倍再按 A 股代码过滤：资金流里混着 ETF 与债券。
      const num = Math.min(ROW_LIMIT_MAX, limit * 2);
      const url = `${SINA_MONEY_FLOW_URL}?page=1&num=${num}&sort=${sort}&asc=${asc}&bankuai=&shichang=`;
      const body = await readJson(ctx, options, url, title.zh);
      return { rows: parseMoneyFlow(body, num).rows.slice(0, limit) } satisfies SinaFlowPayload;
    },
  });

  const boardDataset = (
    id: string,
    title: { readonly zh: string; readonly en: string },
    description: { readonly zh: string; readonly en: string },
    url: string,
  ): DatasetProvider => ({
    id,
    title,
    description,
    minIntervalMs: SECTOR_MIN_INTERVAL_MS,
    cacheTtlMs: SECTOR_MIN_INTERVAL_MS,
    classifyError: classifyDatasetError,
    params: { limit: { type: 'number', description: `${ROW_LIMIT_MIN}–${ROW_LIMIT_MAX}，缺省 ${ROW_DEFAULT_LIMIT}` } },
    async read(ctx) {
      const limit = limitOf(ctx.params['limit'], ROW_LIMIT_MIN, ROW_LIMIT_MAX, ROW_DEFAULT_LIMIT, 'limit');
      const text = await readGbk(ctx, options, url, title.zh);
      return parseSectorBoards(text, limit);
    },
  });
  const sectors = boardDataset(
    SINA_SECTOR_BOARDS_DATASET,
    { zh: '行业板块', en: 'Industry boards' },
    { zh: '新浪行业板块的涨跌幅、领涨股与成交额', en: 'Sina industry board moves, leaders and turnover' },
    SINA_SECTOR_BOARDS_URL,
  );
  const concepts = boardDataset(
    SINA_CONCEPT_BOARDS_DATASET,
    { zh: '概念板块', en: 'Concept boards' },
    { zh: '新浪概念板块的涨跌幅、领涨股与成交额', en: 'Sina concept board moves, leaders and turnover' },
    SINA_CONCEPT_BOARDS_URL,
  );

  const hkMoverDataset = (
    id: string,
    title: { readonly zh: string; readonly en: string },
    description: { readonly zh: string; readonly en: string },
    asc: 0 | 1,
  ): DatasetProvider => ({
    id,
    title,
    description,
    minIntervalMs: FLOW_MIN_INTERVAL_MS,
    cacheTtlMs: FLOW_MIN_INTERVAL_MS,
    classifyError: classifyDatasetError,
    params: { limit: { type: 'number', description: `${HK_MOVERS_LIMIT_MIN}–${HK_MOVERS_LIMIT_MAX}，缺省 ${HK_MOVERS_LIMIT_DEFAULT}` } },
    async read(ctx) {
      const limit = limitOf(ctx.params['limit'], HK_MOVERS_LIMIT_MIN, HK_MOVERS_LIMIT_MAX, HK_MOVERS_LIMIT_DEFAULT, 'limit');
      const url = `${SINA_HK_LIST_URL}?page=1&num=${limit}&sort=changepercent&asc=${asc}&node=qbgg_hk&_s_r_a=page`;
      const body = await readJson(ctx, options, url, title.zh);
      return { rows: parseHkMovers(body, limit).rows.slice(0, limit) } satisfies SinaHkMoversPayload;
    },
  });

  const futures: DatasetProvider = {
    id: SINA_FUTURES_MOVERS_DATASET,
    title: { zh: '期货快照', en: 'Futures snapshot' },
    description: { zh: '国内四家交易所的主力连续合约快照（新浪，期货榜的第二源）', en: 'Main continuous futures contracts across mainland exchanges (Sina)' },
    minIntervalMs: 10_000,
    cacheTtlMs: 10_000,
    classifyError: classifyDatasetError,
    params: { limit: { type: 'number', description: `1–${FUTURES_LIMIT_MAX}，缺省 100` } },
    async read(ctx) {
      const limit = limitOf(ctx.params['limit'], 1, FUTURES_LIMIT_MAX, 100, 'limit');
      const body = await readJson(ctx, options, sinaQuotesUrl(SINA_FUTURES_ASSETS), '期货快照');
      const payload = parseQuotesPayload(body, SINA_FUTURES_ASSETS);
      return { quotes: payload.quotes.slice(0, limit), unavailable: payload.unavailable } satisfies SinaQuotesPayload;
    },
  };

  return [
    news,
    flowDataset(
      SINA_A_SHARE_LOSERS_DATASET,
      { zh: 'A 股跌幅榜', en: 'A-share losers' },
      { zh: '沪深京 A 股跌幅榜（含全单净额）', en: 'Mainland A-share losers with net flow' },
      'changeratio',
      1,
    ),
    flowDataset(
      SINA_A_SHARE_INFLOW_DATASET,
      { zh: 'A 股净流入榜', en: 'A-share net inflow' },
      { zh: '沪深京 A 股净流入榜（全单口径）', en: 'Mainland A-share net inflow (all order sizes)' },
      'netamount',
      0,
    ),
    flowDataset(
      SINA_A_SHARE_OUTFLOW_DATASET,
      { zh: 'A 股净流出榜', en: 'A-share net outflow' },
      { zh: '沪深京 A 股净流出榜（全单口径）', en: 'Mainland A-share net outflow (all order sizes)' },
      'netamount',
      1,
    ),
    sectors,
    concepts,
    hkMoverDataset(
      SINA_HK_GAINERS_DATASET,
      { zh: '港股涨幅榜', en: 'HK gainers' },
      { zh: '全量港股的涨幅榜（新浪）', en: 'Hong Kong gainers across the full market (Sina)' },
      0,
    ),
    hkMoverDataset(
      SINA_HK_LOSERS_DATASET,
      { zh: '港股跌幅榜', en: 'HK losers' },
      { zh: '全量港股的跌幅榜（新浪）', en: 'Hong Kong losers across the full market (Sina)' },
      1,
    ),
    futures,
  ];
}

/** 板块行；结构不对时按空组处理。 */
function sectorRowsOf(data: unknown): readonly Record<string, unknown>[] {
  const rows = (data as { rows?: unknown } | null | undefined)?.rows;
  return Array.isArray(rows) ? rows as Array<Record<string, unknown>> : [];
}

/** 行情页「板块热点」：新浪行业板块只填行业组，概念组标 unavailable。 */
export function marketHotspotsIndustryOf(data: unknown) {
  return { industry: sectorRowsOf(data), concept: [], unavailable: ['concept'] as const };
}

/** 行情页「板块热点」：新浪概念板块只填概念组，行业组标 unavailable。 */
export function marketHotspotsConceptOf(data: unknown) {
  return { industry: [], concept: sectorRowsOf(data), unavailable: ['industry'] as const };
}

/** 行情页「资金流」：新浪全单净额映射到统一的净额/占比字段。 */
export function marketCapitalFlowOf(data: unknown): {
  basis: 'net';
  rows: readonly Record<string, unknown>[];
} {
  const rows = (data as { rows?: unknown } | null | undefined)?.rows;
  if (!Array.isArray(rows)) return { basis: 'net', rows: [] };
  return {
    basis: 'net',
    rows: rows.flatMap((raw) => {
      if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return [];
      const row = raw as Record<string, unknown>;
      const ticker = typeof row['ticker'] === 'string' ? row['ticker'] : undefined;
      const name = typeof row['name'] === 'string' ? row['name'] : undefined;
      const price = typeof row['price'] === 'number' ? row['price'] : undefined;
      const changePct = typeof row['changePct'] === 'number' ? row['changePct'] : undefined;
      const netAmount = typeof row['netAmount'] === 'number' ? row['netAmount'] : undefined;
      if (ticker === undefined || name === undefined || price === undefined
        || changePct === undefined || netAmount === undefined) return [];
      return [{
        ticker,
        name,
        price,
        changePct,
        mainNet: netAmount,
        ...(typeof row['netPct'] === 'number' ? { mainPct: row['netPct'] } : {}),
        netAmount,
        ...(typeof row['netPct'] === 'number' ? { netPct: row['netPct'] } : {}),
      }];
    }),
  };
}
