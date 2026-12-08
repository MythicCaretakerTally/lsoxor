// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * KRX 的表格与 JSON → 目录行 / 日线。
 *
 * 名录是 KIND 下载的 EUC-KR 表格(HTML 外壳 + `<table>`):不带 `xlsx` 依赖,按单元格
 * 文本取列。日线是公共数据门户的标准 `response.body.items.item` 形状。
 *
 * @module dsh-invest-provider-krx/host/parse
 */

import type { Bar } from 'dsh-invest';
import { STOCK_MARKETS } from '../shared/descriptor.ts';

const DAY = 86_400_000;

const HTML_ENTITIES = { nbsp: ' ', amp: '&', lt: '<', gt: '>' } as const;

/** 名录里的一行。 */
export interface ListedRow {
  readonly ticker: string;
  readonly name: string;
  readonly market: string;
}

/**
 * 去掉 HTML 标签与多余空白。
 * @param html - 一段单元格内容。
 * @returns 纯文本。
 */
function textOfHtml(html: string): string {
  return html
    .replace(/<[^>]*>/gu, ' ')
    .replace(/&(nbsp|amp|lt|gt);/gu, (_match, name) => HTML_ENTITIES[name as keyof typeof HTML_ENTITIES])
    .replace(/\s+/gu, ' ')
    .trim();
}

/**
 * 解析 KIND 的「상장법인목록」表格。
 * @param html - 下载文件解码后的文本。
 * @returns 三个股票市场的行。
 */
export function listedRowsOf(html: string): ListedRow[] {
  const markets = new Set<string>(STOCK_MARKETS);
  const rows = [...html.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/giu)];
  let header: string[] | undefined;
  const out: ListedRow[] = [];
  const seen = new Set<string>();
  for (const row of rows) {
    const cells = [...row[1]!.matchAll(/<t[dh]\b[^>]*>([\s\S]*?)<\/t[dh]>/giu)]
      .map((cell) => textOfHtml(cell[1]!));
    if (cells.length === 0) continue;
    if (header === undefined) {
      if (cells[0] === '회사명') header = cells;
      continue;
    }
    const nameAt = header.indexOf('회사명');
    const marketAt = header.indexOf('시장구분');
    const codeAt = header.indexOf('종목코드');
    if (nameAt < 0 || marketAt < 0 || codeAt < 0) continue;
    const name = cells[nameAt];
    const market = cells[marketAt];
    const ticker = cells[codeAt];
    if (name === undefined || market === undefined || ticker === undefined) continue;
    if (!markets.has(market) || !/^[0-9A-Z]{6}$/u.test(ticker) || seen.has(ticker)) continue;
    seen.add(ticker);
    out.push({ ticker, name, market });
  }
  return out;
}

/**
 * 读一个数值(`clpr` 这类字段是字符串,可能带逗号或为空)。
 * @param value - 原始值。
 * @returns 有限数,或 undefined。
 */
function numberOf(value: unknown): number | undefined {
  if (typeof value === 'number') return Number.isFinite(value) ? value : undefined;
  if (typeof value !== 'string') return undefined;
  const text = value.trim().replaceAll(',', '');
  if (text === '' || text === '-') return undefined;
  const parsed = Number.parseFloat(text);
  return Number.isFinite(parsed) ? parsed : undefined;
}

/**
 * `YYYYMMDD` → 交易日 `00:00 UTC`。
 * @param value - 上游的基准日。
 * @returns epoch ms,或 undefined。
 */
function dayMsOf(value: unknown): number | undefined {
  if (typeof value !== 'string' || !/^\d{8}$/u.test(value)) return undefined;
  const year = Number(value.slice(0, 4));
  const month = Number(value.slice(4, 6));
  const day = Number(value.slice(6, 8));
  const ms = Date.UTC(year, month - 1, day);
  const back = new Date(ms);
  if (back.getUTCFullYear() !== year || back.getUTCMonth() !== month - 1 || back.getUTCDate() !== day) {
    return undefined;
  }
  return Math.floor(ms / DAY) * DAY;
}

/** 公共数据门户的一次响应。 */
export interface PricePage {
  readonly bars: readonly Bar[];
  /** 上游说一共有多少行。 */
  readonly total: number;
  /** 业务状态码(正常是 `00`)。 */
  readonly code: string;
  readonly message: string;
}

/**
 * 解析「주식시세정보」的一页。
 * @param body - 上游 JSON。
 * @returns 这一页的日线、总行数与状态。
 */
export function pricePageOf(body: unknown): PricePage {
  if (typeof body !== 'object' || body === null) return { bars: [], total: 0, code: '', message: '' };
  const response = (body as Record<string, unknown>)['response'];
  if (typeof response !== 'object' || response === null) return { bars: [], total: 0, code: '', message: '' };
  const record = response as Record<string, unknown>;
  const header = (record['header'] ?? {}) as Record<string, unknown>;
  const code = typeof header['resultCode'] === 'string' ? header['resultCode'] : '';
  const message = typeof header['resultMsg'] === 'string' ? header['resultMsg'] : '';
  const payload = (record['body'] ?? {}) as Record<string, unknown>;
  const total = numberOf(payload['totalCount']) ?? 0;
  const items = (payload['items'] ?? {}) as Record<string, unknown>;
  const raw = items['item'];
  const rows = Array.isArray(raw) ? raw : raw === undefined || raw === null ? [] : [raw];

  const byTime = new Map<number, Bar>();
  for (const entry of rows) {
    if (typeof entry !== 'object' || entry === null) continue;
    const row = entry as Record<string, unknown>;
    const time = dayMsOf(row['basDt']);
    const open = numberOf(row['mkp']);
    const high = numberOf(row['hipr']);
    const low = numberOf(row['lopr']);
    const close = numberOf(row['clpr']);
    if (time === undefined || open === undefined || high === undefined
      || low === undefined || close === undefined) continue;
    const volume = numberOf(row['trqu']);
    byTime.set(time, {
      eventTime: time as unknown as Bar['eventTime'],
      open,
      high,
      low,
      close,
      ...(volume === undefined ? {} : { volume }),
    });
  }
  return {
    bars: [...byTime.values()].sort((left, right) => left.eventTime - right.eventTime),
    total,
    code,
    message,
  };
}
