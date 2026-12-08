// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 上交所的两个 `dataset` 面：ETF 份额（万份）与上证 e 互动问答。
 *
 * 两者都是全市场横截面，没有标的与周期轴。份额按交易日取整张表；e 互动取
 * 全市场最新问答 —— 单公司维度要先在官网公司列表里查 uid（倍增 + 二分），
 * 这一版不做，所以**不声明** `code` 参数。
 *
 * 三条上游事实：
 *  · 份额端点要求 Referer，且 `pageHelp.data` 才是行数组；服务端会把
 *    `pageHelp.pageSize=10000` 压到 2000，所以行数对不上自报总数就是上游异常，
 *    不是「少了几只」。
 *  · 非交易日的份额查询回空表 —— 折成 `not-covered`，不是空 dataset。
 *  · e 互动的回复时间是相对写法（`昨天 18:22`），按北京时间换算；认不出就报错，
 *    不把 null 塞给调用方。
 *
 * @module dsh-invest-provider-sse/host/datasets
 */

import type { DatasetProvider, DatasetReadContext } from 'dsh-invest';
import {
  E_INTERACTION_DATASET,
  ETF_SHARES_DATASET,
  INTERACTION_BASE,
  INTERACTION_LIMIT_DEFAULT,
  INTERACTION_LIMIT_MAX,
  INTERACTION_LIMIT_MIN,
  INTERACTION_MIN_INTERVAL_MS,
  INTERACTION_REFERER,
  MARGIN_BASE,
  MARGIN_LIMIT_DEFAULT,
  MARGIN_LIMIT_MAX,
  MARGIN_LIMIT_MIN,
  MARGIN_LOOKBACK_DAYS,
  MARGIN_MIN_INTERVAL_MS,
  MARGIN_PAGE_SIZE,
  MARGIN_REFERER,
  MARGIN_TRADING_DATASET,
  DRAGON_TIGER_DATASET,
  LHB_BASE,
  LHB_LIMIT_DEFAULT,
  LHB_LIMIT_MAX,
  LHB_LIMIT_MIN,
  LHB_LOOKBACK_DAYS,
  LHB_MIN_INTERVAL_MS,
  LHB_REFERER,
  type DragonTigerPayload,
  type DragonTigerRow,
  type DragonTigerSeat,
  type MarginTradingPayload,
  type MarginTradingRow,
  SHARES_BASE,
  SHARES_MIN_INTERVAL_MS,
  SHARES_REFERER,
  SHARES_SQL_ID,
  type EInteractionPayload,
  type EInteractionRow,
  type EtfShareRow,
  type EtfSharesPayload,
} from '../shared/datasets.ts';
import { A_SHARE_HOLIDAYS } from './facets.ts';

/** 数据面能折给核心的错误码。 */
type DatasetErrorCode = 'bad-args' | 'not-covered' | 'rate-limited' | 'upstream-error';

const DAY_MS = 86_400_000;

/** 带 `code` 的错误；核心按它折成数据面码（`bad-args` 折成 `bad-request`）。 */
function failed(code: DatasetErrorCode, message: string): Error {
  return Object.assign(new Error(message), { code });
}

/** 对象但不是数组。 */
function recordOf(value: unknown): Record<string, unknown> | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : undefined;
}

/** 上海时区的今天。宿主的进程时区不可信，必须显式换算。 */
export function shanghaiToday(nowMs: number): string {
  return new Date(nowMs + 8 * 60 * 60 * 1000).toISOString().slice(0, 10);
}

/** `YYYY-MM-DD` 加减天数。 */
function shiftDay(date: string, days: number): string {
  return new Date(Date.parse(`${date}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10);
}

/** 合法且真实存在的 `YYYY-MM-DD`。 */
function isDay(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const at = Date.parse(`${value}T00:00:00Z`);
  return !Number.isNaN(at) && new Date(at).toISOString().slice(0, 10) === value;
}

/** 最近一个交易日：今天或往回跳周末与休市日。 */
export function latestTradingDay(nowMs: number): string {
  const holidays = new Set<string>(A_SHARE_HOLIDAYS);
  let day = shanghaiToday(nowMs);
  for (;;) {
    const weekday = new Date(`${day}T00:00:00Z`).getUTCDay();
    if (weekday !== 0 && weekday !== 6 && !holidays.has(day)) return day;
    day = shiftDay(day, -1);
  }
}

/** 份额查询 URL。 */
export function sharesUrl(date: string, base: string = SHARES_BASE): string {
  const params = new URLSearchParams({
    sqlId: SHARES_SQL_ID,
    STAT_DATE: date,
    isPagination: 'true',
    'pageHelp.pageSize': '10000',
    'pageHelp.pageNo': '1',
    'pageHelp.beginPage': '1',
    'pageHelp.cacheSize': '1',
    'pageHelp.endPage': '1',
  });
  return `${base}/commonQuery.do?${params.toString()}`;
}

/** 份额行里的金额/份额：字符串也要认；空串与占位符必须拒绝。 */
function numberOf(value: unknown, where: string): number {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  throw failed('upstream-error', `上交所 ETF 份额的 ${where} 不是数字：${String(value)}`);
}

/**
 * 解析份额响应。
 *
 * 行数必须等于 `pageHelp.total`：服务端把每页压到 2000，total 更大时这一页
 * 已经不全，静默返回半张表会被当成「沪深 ETF 少了」。
 * @param payload - `commonQuery.do` 的响应。
 * @param date - 请求的交易日。
 * @returns 份额载荷。
 */
export function parseEtfShares(payload: unknown, date: string): EtfSharesPayload {
  const record = recordOf(payload);
  const pageHelp = recordOf(record?.['pageHelp']);
  const rawRows = pageHelp?.['data'];
  const total = pageHelp?.['total'];
  if (!Array.isArray(rawRows) || typeof total !== 'number' || !Number.isFinite(total)) {
    throw failed('upstream-error', '上交所 ETF 份额缺 pageHelp.data 或 pageHelp.total。');
  }
  if (rawRows.length !== total) {
    throw failed('upstream-error', `上交所 ETF 份额只回 ${rawRows.length} 行，自报 ${total} 行。`);
  }
  if (rawRows.length === 0) {
    throw failed('not-covered', `${date} 没有上交所 ETF 份额（非交易日或尚未发布）。`);
  }

  const rows: EtfShareRow[] = [];
  for (const raw of rawRows) {
    const row = recordOf(raw);
    if (row === undefined) throw failed('upstream-error', '上交所 ETF 份额的行不是对象。');
    if (row['STAT_DATE'] !== date) {
      throw failed('upstream-error', `请求 ${date} 的 ETF 份额，却拿到 ${String(row['STAT_DATE'])} 的行。`);
    }
    const code = row['SEC_CODE'];
    const name = row['SEC_NAME'];
    const etfType = row['ETF_TYPE'];
    if (typeof code !== 'string' || code === ''
      || typeof name !== 'string' || name === ''
      || typeof etfType !== 'string' || etfType === '') {
      throw failed('upstream-error', `上交所 ETF 份额的行缺字段：${JSON.stringify(row)}`);
    }
    rows.push({ code, name, etfType, shares10k: numberOf(row['TOT_VOL'], 'TOT_VOL') });
  }
  return { date, total, rows };
}

/** e 互动 URL；`pageSize` 跟着 `limit` 走，上游实测 1–50 都认。 */
export function interactionUrl(limit: number, base: string = INTERACTION_BASE): string {
  const params = new URLSearchParams({
    type: '11',
    pageSize: String(limit),
    lastid: '-1',
    show: '1',
    page: '1',
  });
  return `${base}/ajax/feeds.do?${params.toString()}`;
}

/** 常见 HTML 实体。上游正文目前没有实体，但标题与正文都可能带 `&amp;`。 */
function decodeEntities(text: string): string {
  return text
    .replaceAll('&nbsp;', ' ')
    .replaceAll('&lt;', '<')
    .replaceAll('&gt;', '>')
    .replaceAll('&quot;', '"')
    .replaceAll('&#39;', "'")
    .replaceAll('&amp;', '&');
}

/** 去掉标签、解码实体、压掉多余空白。 */
function textOf(html: string): string {
  return decodeEntities(html.replace(/<[^>]*>/g, ' ')).replace(/\s+/g, ' ').trim();
}

/** `m_feed_txt` 的内部 HTML；没有就是页面结构变了。 */
function feedHtml(block: string, what: string): string {
  const match = /<div class="m_feed_txt"[^>]*>([\s\S]*?)<\/div>/.exec(block);
  if (match === null) throw failed('upstream-error', `上证 e 互动${what}缺 m_feed_txt。`);
  return match[1] as string;
}

/** 提问者：问题块的 face 链接上有 `title`。 */
function askerOf(block: string): string | undefined {
  for (const tag of block.matchAll(/<a\b[^>]*>/g)) {
    if (!/\brel="face"/.test(tag[0])) continue;
    const title = /\btitle="([^"]*)"/.exec(tag[0]);
    const name = title === null ? '' : textOf(title[1] as string);
    if (name !== '') return name;
  }
  return undefined;
}

/** `m_feed_from` 里的时间。 */
function feedTime(block: string, nowMs: number, what: string): string {
  const match = /<div class="m_feed_from"[^>]*>\s*<span>([\s\S]*?)<\/span>/.exec(block);
  if (match === null) throw failed('upstream-error', `上证 e 互动${what}缺时间。`);
  return normalizeFeedTime(textOf(match[1] as string), nowMs, what);
}

/** 合法且存在的一天；不合法时抛 `upstream-error`。 */
function checkedDay(year: number, month: number, day: number, raw: string, what: string): string {
  const at = Date.UTC(year, month - 1, day);
  const date = new Date(at);
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) {
    throw failed('upstream-error', `上证 e 互动${what}的日期不存在：${raw}`);
  }
  return date.toISOString().slice(0, 10);
}

/** 时分校验后补零。 */
function clockOf(hour: string, minute: string, raw: string, what: string): string {
  const h = Number(hour);
  const m = Number(minute);
  if (!Number.isInteger(h) || h < 0 || h > 23 || !Number.isInteger(m) || m < 0 || m > 59) {
    throw failed('upstream-error', `上证 e 互动${what}的时间不合法：${raw}`);
  }
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

/**
 * 上游时间 → 北京时间 `YYYY-MM-DD HH:MM`。
 *
 * 两种绝对写法都认（`2026-10-21 17:47` 与 `2026年11月27日 13:36`），
 * 相对写法只认 `今天` / `昨天` —— 认不出就报错，不猜。
 * @param raw - 上游文本。
 * @param nowMs - 读取时刻（相对写法的基准）。
 * @param what - 问题 / 回复（诊断用）。
 * @returns 规范化时间。
 */
export function normalizeFeedTime(raw: string, nowMs: number, what: string): string {
  let match = /^(\d{4})-(\d{1,2})-(\d{1,2})\s+(\d{1,2}):(\d{2})$/.exec(raw);
  if (match === null) match = /^(\d{4})年(\d{1,2})月(\d{1,2})日\s+(\d{1,2}):(\d{2})$/.exec(raw);
  if (match !== null) {
    const day = checkedDay(Number(match[1]), Number(match[2]), Number(match[3]), raw, what);
    return `${day} ${clockOf(match[4] as string, match[5] as string, raw, what)}`;
  }
  const relative = /^(今天|昨天)\s+(\d{1,2}):(\d{2})$/.exec(raw);
  if (relative !== null) {
    const day = shiftDay(shanghaiToday(nowMs), relative[1] === '昨天' ? -1 : 0);
    return `${day} ${clockOf(relative[2] as string, relative[3] as string, raw, what)}`;
  }
  throw failed('upstream-error', `上证 e 互动${what}的时间认不出：${raw}`);
}

/** 一条问答。 */
function parseInteractionItem(id: string, chunk: string, nowMs: number): EInteractionRow {
  const answerAt = chunk.indexOf('class="m_feed_detail m_qa"');
  const questionBlock = answerAt === -1 ? chunk : chunk.slice(0, answerAt);
  const answerBlock = answerAt === -1 ? '' : chunk.slice(answerAt);
  if (!questionBlock.includes('class="m_feed_detail m_qa_detail"')) {
    throw failed('upstream-error', `上证 e 互动 ${id} 不是问答结构。`);
  }

  const questionHtml = feedHtml(questionBlock, '问题');
  const company = /<a\b[^>]*>([\s\S]*?)\((\d{6})\)<\/a>/.exec(questionHtml);
  if (company === null) throw failed('upstream-error', `上证 e 互动 ${id} 的问题里没有公司代码。`);
  const name = textOf(company[1] as string).replace(/^[:：]\s*/, '');
  const code = company[2] as string;
  if (name === '') throw failed('upstream-error', `上证 e 互动 ${id} 的问题里没有公司名。`);
  const question = textOf(questionHtml.replace(company[0], ''));
  if (question === '') throw failed('upstream-error', `上证 e 互动 ${id} 的问题正文是空的。`);

  const asker = askerOf(questionBlock);
  const row: EInteractionRow = {
    id,
    code,
    name,
    ...(asker === undefined ? {} : { asker }),
    question,
    questionTime: feedTime(questionBlock, nowMs, '问题'),
  };

  if (answerBlock === '') return row;
  const answer = textOf(feedHtml(answerBlock, '回复'));
  if (answer === '') throw failed('upstream-error', `上证 e 互动 ${id} 的回复正文是空的。`);
  return { ...row, answer, answerTime: feedTime(answerBlock, nowMs, '回复') };
}

/**
 * 解析一页问答。
 *
 * 没有 `m_feed_item` 时，页面上的「暂无 / 暂时没有」才表示真的没有问答；
 * 两者都没有说明页面结构变了。
 * @param html - `feeds.do` 的响应文本。
 * @param nowMs - 读取时刻（相对时间的基准）。
 * @returns 问答载荷。
 */
export function parseInteractionPage(html: string, nowMs: number): EInteractionPayload {
  const items = [...html.matchAll(/<div class="m_feed_item" id="item-(\d+)">/g)];
  if (items.length === 0) {
    if (/暂无|暂时没有/.test(html)) return { rows: [] };
    throw failed('upstream-error', '上证 e 互动页面既没有问答，也没有「暂无」提示。');
  }
  const rows: EInteractionRow[] = [];
  for (const [index, item] of items.entries()) {
    const start = item.index;
    const end = items[index + 1]?.index ?? html.length;
    rows.push(parseInteractionItem(item[1] as string, html.slice(start, end), nowMs));
  }
  return { rows };
}

/** 参数里的 `date`；缺省交给调用方。 */
function dateParamOf(value: unknown): string | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== 'string' || !isDay(value)) {
    throw failed('bad-args', 'date 必须是 YYYY-MM-DD。');
  }
  return value;
}

/** 参数里的 `limit`。 */
function limitOf(value: unknown): number {
  if (value === undefined) return INTERACTION_LIMIT_DEFAULT;
  if (typeof value !== 'number' || !Number.isInteger(value)
    || value < INTERACTION_LIMIT_MIN || value > INTERACTION_LIMIT_MAX) {
    throw failed('bad-args', `limit 必须是 ${INTERACTION_LIMIT_MIN}–${INTERACTION_LIMIT_MAX} 的整数。`);
  }
  return value;
}

/** 错误码 → 核心的数据面码。 */
function classifyDatasetError(error: unknown): 'rate-limited' | 'not-covered' | 'upstream-error' | undefined {
  const code = (error as { code?: unknown } | null | undefined)?.code;
  if (code === 'rate-limited' || code === 'not-covered' || code === 'upstream-error') return code;
  return undefined;
}

/** 龙虎榜的 `limit`。 */
function lhbLimitOf(value: unknown): number {
  if (value === undefined) return LHB_LIMIT_DEFAULT;
  if (typeof value !== 'number' || !Number.isInteger(value)
    || value < LHB_LIMIT_MIN || value > LHB_LIMIT_MAX) {
    throw failed('bad-args', `limit 必须是 ${LHB_LIMIT_MIN}–${LHB_LIMIT_MAX} 的整数。`);
  }
  return value;
}

/** 某交易日的「每日交易信息」URL（JSONP，`jsonCallBack=cb`）。 */
export function dragonTigerUrl(date: string): string {
  const params = new URLSearchParams({
    jsonCallBack: 'cb',
    isPagination: 'false',
    dateTx: date,
  });
  return `${LHB_BASE}/infodisplay/showTradePublicFile.do?${params.toString()}`;
}

/** 小节标题：`一、有价格涨跌幅限制的…:`。 */
const LHB_SECTION = /^([一二三四五六七八九十]+)、(.+)$/u;
/** 板块：` 1、A股`。 */
const LHB_BOARD = /^\s*\d+、\s*(\S+)\s*$/u;
/** 一只证券的营业部分块头：`证券代码: 600212 … 证券简称: 绿能慧充`。 */
const LHB_STOCK = /证券代码:\s*(\d{6})[\s\S]*?证券简称:\s*(\S+)/u;
/** 席位行：`(1) 开源证券…营业部     8351868.00`。 */
const LHB_SEAT = /^\s*\(\d+\)\s+(.+?)\s{2,}([\d,]+\.\d{2})\s*$/u;
/** 表格数据行首两列：`(1)` 与 6 位代码。 */
const LHB_ROW = /^\(\d+\)$/u;

/** 内部可变行；席位是逐块补进来的。 */
interface MutableDragonTigerRow {
  code: string;
  name: string;
  reason: string;
  board?: string;
  metricLabel?: string;
  metricValue?: number;
  volume?: number;
  amountWan?: number;
  period?: string;
  buySeats?: DragonTigerSeat[];
  sellSeats?: DragonTigerSeat[];
}

/**
 * 解析「每日交易信息」。
 *
 * 上游没有 JSON 结构：它是按行排的纯文本 —— 小节标题 → 板块 → 表头 → 数据行 →
 * 每只证券的营业部块。所以按行做状态机，**不按出现次序猜**：
 *  · 小节标题变了就重置板块/表头/席位上下文；
 *  · 营业部块用 `证券代码:` 挂回**当前小节里最近一行**同代码的证券（同一只票可以在
 *    多个小节里各上一次榜，席位也跟着各自的小节）；
 *  · `买入/卖出营业部名称` 是席位区的分界。
 * @param body - JSONP 解析后的对象。
 * @param date - 请求的交易日。
 * @returns 载荷；非交易日（`isTradeDate=false`）时 undefined。
 * @throws 结构不符时 `upstream-error`。
 */
export function parseDragonTiger(body: unknown, date: string): DragonTigerPayload | undefined {
  const record = recordOf(body);
  if (record === undefined) throw failed('upstream-error', '上交所龙虎榜响应不是对象。');
  const contents = record['fileContents'];
  if (record['isTradeDate'] === false || contents === null || contents === undefined) return undefined;
  if (!Array.isArray(contents) || !contents.every((line) => typeof line === 'string')) {
    throw failed('upstream-error', '上交所龙虎榜的 fileContents 不是字符串列表，结构可能已变。');
  }
  const dateTx = record['dateTx'];
  if (typeof dateTx === 'string' && dateTx !== date) {
    throw failed('upstream-error', `上交所龙虎榜请求 ${date}，却返回了 ${dateTx}。`);
  }

  const rows: MutableDragonTigerRow[] = [];
  const byCode = new Map<string, MutableDragonTigerRow[]>();
  let reason = '';
  let board: string | undefined;
  let metricLabel: string | undefined;
  let mode: 'buy' | 'sell' | undefined;
  let current: MutableDragonTigerRow | undefined;

  for (const raw of contents) {
    const line = raw.replaceAll('\u001a', '').trimEnd();
    const trimmed = line.trim();
    if (trimmed === '') continue;

    const section = LHB_SECTION.exec(trimmed);
    if (section !== null) {
      reason = section[2]!.replace(/[:：]\s*$/u, '').trim();
      board = undefined;
      metricLabel = undefined;
      mode = undefined;
      current = undefined;
      byCode.clear();
      continue;
    }

    const boardHit = LHB_BOARD.exec(line);
    if (boardHit !== null) {
      board = boardHit[1]!.replace(/[:：]\s*$/u, '');
      mode = undefined;
      current = undefined;
      continue;
    }

    // 营业部分块头也含「证券代码 / 证券简称」两个词，必须先认它再认表头，
    // 否则每个分块头都会被当成表头、席位永远挂不上。
    const stock = LHB_STOCK.exec(trimmed);
    if (stock !== null) {
      const candidates = byCode.get(stock[1]!);
      current = candidates?.[candidates.length - 1];
      mode = undefined;
      continue;
    }

    if (trimmed.includes('证券代码') && trimmed.includes('证券简称')) {
      const tokens = trimmed.split(/\s{2,}/u);
      metricLabel = tokens.find((one) => one.endsWith('%'));
      continue;
    }
    if (trimmed.includes('买入营业部名称')) {
      mode = 'buy';
      continue;
    }
    if (trimmed.includes('卖出营业部名称')) {
      mode = 'sell';
      continue;
    }

    const parts = trimmed.split(/\s{2,}/u);
    if (parts.length >= 4 && LHB_ROW.test(parts[0] ?? '') && /^\d{6}$/u.test(parts[1] ?? '')) {
      const code = parts[1]!;
      const name = parts[2] ?? '';
      if (name === '') throw failed('upstream-error', `上交所龙虎榜 ${code} 缺证券简称。`);
      const rest = parts.slice(3);
      const metricValue = rest.find((one) => /^-?\d+(?:\.\d+)?%$/u.test(one));
      const volume = rest.find((one) => /^[\d,]+$/u.test(one));
      const amountWan = rest.find((one) => /^[\d,]+\.\d{2}$/u.test(one));
      const period = rest.find((one) => /^\d{2}\.\d{2}-\d{2}\.\d{2}$/u.test(one));
      const row: MutableDragonTigerRow = {
        code,
        name,
        reason,
        ...(board === undefined ? {} : { board }),
        ...(metricLabel === undefined ? {} : { metricLabel }),
        ...(metricValue === undefined ? {} : { metricValue: Number(metricValue.slice(0, -1)) }),
        ...(volume === undefined ? {} : { volume: Number(volume.replaceAll(',', '')) }),
        ...(amountWan === undefined ? {} : { amountWan: Number(amountWan.replaceAll(',', '')) }),
        ...(period === undefined ? {} : { period }),
      };
      rows.push(row);
      const list = byCode.get(code);
      if (list === undefined) byCode.set(code, [row]);
      else list.push(row);
      current = row;
      mode = undefined;
      continue;
    }

    if (mode !== undefined && current !== undefined) {
      const seat = LHB_SEAT.exec(line);
      if (seat !== null) {
        const target = mode === 'buy' ? (current.buySeats ??= []) : (current.sellSeats ??= []);
        target.push({ name: seat[1]!.trim(), amount: Number(seat[2]!.replaceAll(',', '')) });
      }
    }
  }

  return { date, rows };
}

/** 读一天的龙虎榜并做状态码分类。 */
async function readDragonTiger(
  ctx: DatasetReadContext,
  date: string,
): Promise<DragonTigerPayload | undefined> {
  const response = await ctx.port.fetchJson(dragonTigerUrl(date), {
    headers: { Referer: LHB_REFERER },
  });
  if (response.status === 429) {
    throw failed('rate-limited', '上交所每日交易信息接口被限流（HTTP 429）。');
  }
  if (response.status < 200 || response.status >= 300) {
    throw failed('upstream-error', `上交所每日交易信息接口返回 HTTP ${response.status}。`);
  }
  if (typeof response.body !== 'string') {
    throw failed('upstream-error', '上交所每日交易信息返回的不是 JSONP 文本。');
  }
  // JSONP：`cb({...})`；上游也可能直接回 JSON。
  const text = response.body.trim();
  const start = text.indexOf('(');
  const end = text.lastIndexOf(')');
  const payload = start >= 0 && end > start ? text.slice(start + 1, end) : text;
  let parsed: unknown;
  try {
    parsed = JSON.parse(payload);
  } catch {
    throw failed('upstream-error', '上交所每日交易信息不是可解析的 JSON。');
  }
  return parseDragonTiger(parsed, date);
}

/** 两融的 `limit`：与 e 互动的上下界不同，单独解。 */
function marginLimitOf(value: unknown): number {
  if (value === undefined) return MARGIN_LIMIT_DEFAULT;
  if (typeof value !== 'number' || !Number.isInteger(value)
    || value < MARGIN_LIMIT_MIN || value > MARGIN_LIMIT_MAX) {
    throw failed('bad-args', `limit 必须是 ${MARGIN_LIMIT_MIN}–${MARGIN_LIMIT_MAX} 的整数。`);
  }
  return value;
}

/** 某交易日某一页的两融明细 URL。 */
export function marginUrl(date: string, page: number): string {
  const params = new URLSearchParams({
    isPagination: 'true',
    tabType: 'mxtype',
    detailsDate: date.replaceAll('-', ''),
    'pageHelp.pageSize': String(MARGIN_PAGE_SIZE),
    'pageHelp.pageNo': String(page),
    // 服务端按 beginPage/endPage 回页；写死 1 会让第 2 页重复返回第 1 页。
    'pageHelp.beginPage': String(page),
    'pageHelp.cacheSize': '1',
    'pageHelp.endPage': String(page),
  });
  return `${MARGIN_BASE}/marketdata/tradedata/queryMargin.do?${params.toString()}`;
}

/** 数值字段：null / 空串是缺失，不是 0。 */
function marginNum(value: unknown, what: string): number | undefined {
  if (value === null || value === undefined || value === '') return undefined;
  const parsed = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(parsed)) {
    throw failed('upstream-error', `上交所两融的 ${what} 不是数字：${String(value)}`);
  }
  return parsed;
}

/**
 * 解析一页两融明细。
 *
 * `pageHelp.data` 才是行数组；每行的 `opDate` 必须等于请求日 —— 上游对非交易日回
 * `total = 0`，对错了日期回的是另一天的表，两种都不能混。
 * @param body - 响应体。
 * @param date - 请求的交易日。
 * @param page - 页码（诊断用）。
 * @returns 总行数与这一页的行。
 */
export function parseMarginPage(
  body: unknown,
  date: string,
  page: number,
): { readonly total: number; readonly rows: readonly MarginTradingRow[] } {
  const pageHelp = recordOf(recordOf(body)?.['pageHelp']);
  const data = pageHelp?.['data'];
  const total = pageHelp?.['total'];
  if (!Array.isArray(data) || typeof total !== 'number' || !Number.isInteger(total) || total < 0) {
    throw failed('upstream-error', `上交所两融第 ${page} 页的 pageHelp 不完整。`);
  }
  const wanted = date.replaceAll('-', '');
  const rows: MarginTradingRow[] = [];
  for (const raw of data) {
    const row = recordOf(raw);
    if (row === undefined) throw failed('upstream-error', `上交所两融第 ${page} 页的行不是对象。`);
    const opDate = typeof row['opDate'] === 'string' ? row['opDate'] : '';
    if (opDate !== wanted) {
      throw failed('upstream-error', `上交所两融请求 ${date}，却返回了 ${opDate || '空日期'} 的行。`);
    }
    const code = typeof row['stockCode'] === 'string' ? row['stockCode'].trim() : '';
    const name = typeof row['securityAbbr'] === 'string' ? row['securityAbbr'].trim() : '';
    if (!/^\d{6}$/u.test(code) || name === '') {
      throw failed('upstream-error', `上交所两融第 ${page} 页的行缺 6 位代码或名称。`);
    }
    const balance = marginNum(row['rzye'], `${code} 的融资余额`);
    if (balance === undefined) {
      throw failed('upstream-error', `上交所两融 ${code} 缺融资余额。`);
    }
    const buy = marginNum(row['rzmre'], `${code} 的融资买入额`);
    const repay = marginNum(row['rzche'], `${code} 的融资偿还额`);
    const shortVolume = marginNum(row['rqyl'], `${code} 的融券余量`);
    const shortSell = marginNum(row['rqmcl'], `${code} 的融券卖出量`);
    const shortRepay = marginNum(row['rqchl'], `${code} 的融券偿还量`);
    const shortBalance = marginNum(row['rqylje'], `${code} 的融券余额`);
    rows.push({
      code,
      name,
      marginBalance: balance,
      ...(buy === undefined ? {} : { marginBuy: buy }),
      ...(repay === undefined ? {} : { marginRepay: repay }),
      ...(shortVolume === undefined ? {} : { shortVolume }),
      ...(shortSell === undefined ? {} : { shortSellVolume: shortSell }),
      ...(shortRepay === undefined ? {} : { shortRepayVolume: shortRepay }),
      shortBalance: shortBalance ?? null,
    });
  }
  return { total, rows };
}

/**
 * 读一个交易日的整张表（服务端把单页压到 2000，要翻页）。
 * @param ctx - 读取上下文。
 * @param date - 交易日。
 * @returns 全市场行；这一天没有数据时 undefined。
 */
async function readMarginTable(
  ctx: DatasetReadContext,
  date: string,
): Promise<{ readonly total: number; readonly rows: readonly MarginTradingRow[] } | undefined> {
  const first = await readMarginPage(ctx, date, 1);
  if (first.total === 0) return undefined;
  const rows = [...first.rows];
  const pages = Math.ceil(first.total / MARGIN_PAGE_SIZE);
  for (let page = 2; page <= pages; page += 1) {
    const next = await readMarginPage(ctx, date, page);
    if (next.total !== first.total) {
      throw failed('upstream-error', `上交所两融翻页时总数从 ${first.total} 变成 ${next.total}。`);
    }
    rows.push(...next.rows);
  }
  if (rows.length !== first.total) {
    throw failed('upstream-error', `上交所两融取到 ${rows.length} 行，自报 ${first.total} 行。`);
  }
  return { total: first.total, rows };
}

/** 读一页并做状态码分类。 */
async function readMarginPage(
  ctx: DatasetReadContext,
  date: string,
  page: number,
): Promise<{ readonly total: number; readonly rows: readonly MarginTradingRow[] }> {
  const response = await ctx.port.fetchJson(marginUrl(date, page), {
    headers: { Referer: MARGIN_REFERER },
  });
  if (response.status === 429) {
    throw failed('rate-limited', '上交所两融接口被限流（HTTP 429）。');
  }
  if (response.status < 200 || response.status >= 300) {
    throw failed('upstream-error', `上交所两融接口返回 HTTP ${response.status}。`);
  }
  return parseMarginPage(response.body, date, page);
}

/**
 * 造两个 dataset 面。
 * @param options - 时钟可注入（测试）。
 * @returns dataset 列表。
 */
export function sseDatasets(options: { readonly now?: () => number } = {}): readonly DatasetProvider[] {
  const now = options.now ?? (() => Date.now());

  const etfShares: DatasetProvider = {
    id: ETF_SHARES_DATASET,
    title: { zh: '上交所 ETF 份额', en: 'SSE ETF shares' },
    description: {
      zh: '某交易日全部沪市 ETF 的份额（万份），一行一只',
      en: 'Shares outstanding (10k units) for every SSE ETF on one trading day',
    },
    minIntervalMs: SHARES_MIN_INTERVAL_MS,
    cacheTtlMs: SHARES_MIN_INTERVAL_MS,
    params: {
      date: { type: 'string', description: '交易日 YYYY-MM-DD，缺省最近交易日' },
    },
    classifyError: classifyDatasetError,
    async read(ctx: DatasetReadContext): Promise<EtfSharesPayload> {
      const date = dateParamOf(ctx.params['date']) ?? latestTradingDay(now());
      const response = await ctx.port.fetchJson(sharesUrl(date), {
        headers: { Referer: SHARES_REFERER },
      });
      if (response.status === 429) {
        throw failed('rate-limited', '上交所 ETF 份额接口被限流（HTTP 429）。');
      }
      if (response.status < 200 || response.status >= 300) {
        throw failed('upstream-error', `上交所 ETF 份额接口返回 HTTP ${response.status}。`);
      }
      return parseEtfShares(response.body, date);
    },
  };

  const interaction: DatasetProvider = {
    id: E_INTERACTION_DATASET,
    title: { zh: '上证 e 互动问答', en: 'SSE e-interaction Q&A' },
    description: {
      zh: '上证 e 互动全市场最新问答（只做全市场；单公司这一版不支持）',
      en: 'Latest market-wide Q&A from SSE e-interaction (market-wide only in this version)',
    },
    minIntervalMs: INTERACTION_MIN_INTERVAL_MS,
    cacheTtlMs: INTERACTION_MIN_INTERVAL_MS,
    params: {
      limit: {
        type: 'integer',
        minimum: INTERACTION_LIMIT_MIN,
        maximum: INTERACTION_LIMIT_MAX,
        description: `条数，缺省 ${INTERACTION_LIMIT_DEFAULT}`,
      },
    },
    classifyError: classifyDatasetError,
    async read(ctx: DatasetReadContext): Promise<EInteractionPayload> {
      const limit = limitOf(ctx.params['limit']);
      const response = await ctx.port.fetchJson(interactionUrl(limit), {
        headers: { Referer: INTERACTION_REFERER },
      });
      if (response.status === 429) {
        throw failed('rate-limited', '上证 e 互动接口被限流（HTTP 429）。');
      }
      if (response.status < 200 || response.status >= 300) {
        throw failed('upstream-error', `上证 e 互动接口返回 HTTP ${response.status}。`);
      }
      if (typeof response.body !== 'string') {
        throw failed('upstream-error', '上证 e 互动返回的不是 HTML 文本。');
      }
      return parseInteractionPage(response.body, now());
    },
  };

  const margin: DatasetProvider = {
    id: MARGIN_TRADING_DATASET,
    title: { zh: '上交所融资融券', en: 'SSE margin trading' },
    description: {
      zh: '上交所融资融券明细（按交易日）：融资余额 / 买入 / 偿还，融券余量 / 卖出 / 偿还；全市场按融资余额降序取前 N',
      en: 'SSE margin trading by date: financing balance/buy/repay and short volume/sell/repay; market view sorted by financing balance',
    },
    minIntervalMs: MARGIN_MIN_INTERVAL_MS,
    cacheTtlMs: MARGIN_MIN_INTERVAL_MS,
    params: {
      date: { type: 'string', description: '交易日 YYYY-MM-DD，缺省从北京时间今天往回找 5 天' },
      ticker: { type: 'string', description: '只看这一只（6 位代码）' },
      limit: {
        type: 'integer',
        minimum: MARGIN_LIMIT_MIN,
        maximum: MARGIN_LIMIT_MAX,
        description: `行数，缺省 ${MARGIN_LIMIT_DEFAULT}（按融资余额降序）`,
      },
    },
    classifyError: classifyDatasetError,
    async read(ctx: DatasetReadContext): Promise<MarginTradingPayload> {
      const rawTicker = ctx.params['ticker'];
      const ticker = typeof rawTicker === 'string' ? rawTicker.trim() : '';
      if (ticker !== '' && !/^\d{6}$/u.test(ticker)) {
        throw failed('bad-args', 'ticker 必须是 6 位代码。');
      }
      const limit = marginLimitOf(ctx.params['limit']);
      const asked = dateParamOf(ctx.params['date']);
      const candidates = asked === undefined
        ? Array.from({ length: MARGIN_LOOKBACK_DAYS + 1 }, (_, back) => shiftDay(shanghaiToday(now()), -back))
        : [asked];
      for (const date of candidates) {
        const all = await readMarginTable(ctx, date);
        if (all === undefined) continue;
        const matched = ticker === '' ? all.rows : all.rows.filter((one) => one.code === ticker);
        const sorted = ticker === ''
          ? [...matched].sort((left, right) => right.marginBalance - left.marginBalance)
          : matched;
        return { date, total: all.total, rows: sorted.slice(0, limit) };
      }
      throw failed('not-covered', asked === undefined
        ? `从北京时间今天往回 ${MARGIN_LOOKBACK_DAYS} 天都没有上交所两融明细（连休，或尚未发布）。`
        : `上交所 ${asked} 没有两融明细：非交易日，或尚未发布。`);
    },
  };

  const dragonTiger: DatasetProvider = {
    id: DRAGON_TIGER_DATASET,
    title: { zh: '上交所每日交易信息', en: 'SSE daily trading disclosures' },
    description: {
      zh: '上交所「每日交易信息」（沪市龙虎榜）：按上榜原因分小节，含指标值 / 成交量 / 成交金额（万元）与买卖前五营业部',
      en: "SSE's daily trading disclosures (Shanghai billboard): per reason, with the metric, volume, turnover and the top-5 buy/sell seats",
    },
    minIntervalMs: LHB_MIN_INTERVAL_MS,
    cacheTtlMs: LHB_MIN_INTERVAL_MS,
    params: {
      date: { type: 'string', description: '交易日 YYYY-MM-DD，缺省从北京时间今天往回找 5 天' },
      ticker: { type: 'string', description: '只看这一只（6 位代码）' },
      limit: {
        type: 'integer',
        minimum: LHB_LIMIT_MIN,
        maximum: LHB_LIMIT_MAX,
        description: `行数，缺省 ${LHB_LIMIT_DEFAULT}`,
      },
    },
    classifyError: classifyDatasetError,
    async read(ctx: DatasetReadContext): Promise<DragonTigerPayload> {
      const rawTicker = ctx.params['ticker'];
      const ticker = typeof rawTicker === 'string' ? rawTicker.trim() : '';
      if (ticker !== '' && !/^\d{6}$/u.test(ticker)) {
        throw failed('bad-args', 'ticker 必须是 6 位代码。');
      }
      const limit = lhbLimitOf(ctx.params['limit']);
      const asked = dateParamOf(ctx.params['date']);
      const candidates = asked === undefined
        ? Array.from({ length: LHB_LOOKBACK_DAYS + 1 }, (_, back) => shiftDay(shanghaiToday(now()), -back))
        : [asked];
      for (const date of candidates) {
        const payload = await readDragonTiger(ctx, date);
        if (payload === undefined) continue;
        const rows = ticker === '' ? payload.rows : payload.rows.filter((one) => one.code === ticker);
        return { date: payload.date, rows: rows.slice(0, limit) };
      }
      throw failed('not-covered', asked === undefined
        ? `从北京时间今天往回 ${LHB_LOOKBACK_DAYS} 天都没有上交所每日交易信息（连休，或尚未发布）。`
        : `上交所 ${asked} 没有每日交易信息：非交易日，或尚未发布。`);
    },
  };

  return [etfShares, interaction, margin, dragonTiger];
}

/**
 * 把「每日交易信息」映射成行情页龙虎榜场景的载荷。
 *
 * 场景要 `ticker`，交易所文本给的是 `code`；交易所没有净买额，只有成交金额（万元），
 * 所以 `amount` 换成元、`netBuy` 留空 —— 缺的那列界面留空，不写 0。
 * @param data - `sse:dragon-tiger` 的载荷。
 * @returns 场景载荷。
 */
export function toLhbScene(data: unknown): { date?: string; rows: Array<Record<string, unknown>> } {
  const record = recordOf(data);
  const rows = Array.isArray(record?.['rows']) ? record['rows'] : [];
  const out: Array<Record<string, unknown>> = [];
  for (const raw of rows) {
    const row = recordOf(raw);
    if (row === undefined) continue;
    const ticker = typeof row['code'] === 'string' ? row['code'] : '';
    const name = typeof row['name'] === 'string' ? row['name'] : '';
    if (!/^\d{6}$/u.test(ticker) || name === '') continue;
    const amountWan = typeof row['amountWan'] === 'number' && Number.isFinite(row['amountWan'])
      ? row['amountWan']
      : undefined;
    const reason = typeof row['reason'] === 'string' ? row['reason'] : undefined;
    out.push({
      ticker,
      name,
      ...(reason === undefined ? {} : { reason }),
      ...(amountWan === undefined ? {} : { amount: Math.round(amountWan * 10_000) }),
    });
  }
  const date = typeof record?.['date'] === 'string' ? record['date'] : undefined;
  return { ...(date === undefined ? {} : { date }), rows: out };
}

/**
 * 把上交所两融明细映射成行情页「两融」场景的载荷。
 *
 * 交易所的行用 `code`，场景要 `ticker`；融券余额可能为 null（上交所不披露金额），
 * 映射后**省略**这个键 —— 场景契约里 null 不算有限数，界面也该显示 `—` 而不是 0。
 * @param data - `sse:margin-trading` 的载荷。
 * @returns 场景载荷。
 */
export function toMarginScene(data: unknown): { date?: string; rows: Array<Record<string, unknown>> } {
  const record = recordOf(data);
  const rows = Array.isArray(record?.['rows']) ? record['rows'] : [];
  const out: Array<Record<string, unknown>> = [];
  for (const raw of rows) {
    const row = recordOf(raw);
    if (row === undefined) continue;
    const ticker = typeof row['code'] === 'string' ? row['code'] : '';
    const name = typeof row['name'] === 'string' ? row['name'] : '';
    const balance = typeof row['marginBalance'] === 'number' && Number.isFinite(row['marginBalance'])
      ? row['marginBalance']
      : undefined;
    if (!/^\d{6}$/u.test(ticker) || name === '' || balance === undefined) continue;
    const buy = typeof row['marginBuy'] === 'number' && Number.isFinite(row['marginBuy'])
      ? row['marginBuy']
      : undefined;
    const short = typeof row['shortBalance'] === 'number' && Number.isFinite(row['shortBalance'])
      ? row['shortBalance']
      : undefined;
    out.push({
      ticker,
      name,
      marginBalance: balance,
      ...(buy === undefined ? {} : { marginBuy: buy }),
      ...(short === undefined ? {} : { shortBalance: short }),
    });
  }
  const date = typeof record?.['date'] === 'string' ? record['date'] : undefined;
  return { ...(date === undefined ? {} : { date }), rows: out };
}
