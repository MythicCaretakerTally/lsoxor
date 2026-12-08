// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 中债「历史数据」页的纯解析：HTML 表格 → 曲线行。
 *
 * 上游响应是整页 HTML（UTF-8、无鉴权），数据在 `<div id="gjqxData">` 的那张表里：
 * 表头一行，数据行按日期**降序**，每个日期三条曲线。这里不碰网络；
 * `datasets.ts` 负责取数、参数校验与错误分类。
 *
 * @module dsh-invest-provider-chinabond/host/parse
 */

import {
  CURVE_NAMES,
  TABLE_HEADER,
  type CurveId,
} from '../shared/datasets.ts';

/** 数据面错误码（核心按 `code` 折成客户端错误码）。 */
export class ChinabondError extends Error {
  readonly code: 'bad-args' | 'not-covered' | 'rate-limited' | 'upstream-error';

  constructor(code: 'bad-args' | 'not-covered' | 'rate-limited' | 'upstream-error', message: string) {
    super(message);
    this.name = 'ChinabondError';
    this.code = code;
  }
}

/** 解析出来的一行（还没做区间与重复校验）。 */
export interface ParsedCurveRow {
  readonly curve: CurveId;
  readonly date: string;
  readonly m3: number | null;
  readonly m6: number | null;
  readonly y1: number | null;
  readonly y3: number | null;
  readonly y5: number | null;
  readonly y7: number | null;
  readonly y10: number | null;
  readonly y30: number | null;
}

/** 表格数据的容器。页面结构换了就没有它 —— 那是上游变了，不是「没有数据」。 */
const SECTION = /<div[^>]*id=["']gjqxData["'][^>]*>/i;
const TABLE = /<table\b[^>]*>([\s\S]*?)<\/table>/i;
const ROW = /<tr\b[^>]*>([\s\S]*?)<\/tr>/gi;
const CELL = /<td\b[^>]*>([\s\S]*?)<\/td>/gi;

/** 单元格里的实体只认这几种（实测页面只用了注释与普通文本）。 */
const ENTITIES: Readonly<Record<string, string>> = {
  nbsp: ' ',
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
};

/** 一个 HTML 片段的纯文本：去注释、去标签、解实体、折叠空白。 */
export function textOf(html: string): string {
  return html
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<[^>]+>/g, '')
    .replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (entity, body: string) => {
      if (body.startsWith('#x') || body.startsWith('#X')) {
        return String.fromCodePoint(Number.parseInt(body.slice(2), 16));
      }
      if (body.startsWith('#')) return String.fromCodePoint(Number.parseInt(body.slice(1), 10));
      return ENTITIES[body.toLowerCase()] ?? entity;
    })
    .replace(/\u00a0/g, ' ')
    .trim();
}

/** 一行的单元格文本。 */
function cellsOf(row: string): string[] {
  return [...row.matchAll(CELL)].map((match) => textOf(match[1] ?? ''));
}

/** 数值格：空是缺失（`null`），有内容就必须是个数。 */
export function numberOf(cell: string | undefined): number | null {
  if (cell === undefined || cell === '') return null;
  const value = Number(cell);
  if (!Number.isFinite(value)) {
    throw new ChinabondError('upstream-error', `中债收益率曲线出现了不是数字的取值「${cell}」。`);
  }
  return value;
}

/** 日期格必须是 `YYYY-MM-DD`。 */
function dayOf(cell: string | undefined): string {
  if (cell === undefined || !/^\d{4}-\d{2}-\d{2}$/.test(cell)) {
    throw new ChinabondError('upstream-error', `中债收益率曲线出现了不认识的日期「${cell ?? ''}」。`);
  }
  return cell;
}

/** 曲线名必须在已知的三条里：别的名字出现说明上游改了表，不能猜。 */
function curveOf(cell: string | undefined): CurveId {
  const name = cell ?? '';
  // 用 own 判据：`constructor` 这类原型键不能当成已知曲线。
  if (!Object.hasOwn(CURVE_NAMES, name)) {
    throw new ChinabondError('upstream-error', `中债收益率曲线出现了不认识的曲线名「${name}」。`);
  }
  return CURVE_NAMES[name] as CurveId;
}

/**
 * 拆历史数据页。
 *
 * @param html - 上游响应正文。
 * @returns 按上游顺序（日期降序）的曲线行；只有表头时是空数组。
 * @throws ChinabondError `upstream-error` 当页面结构、表头、列数或取值形状变了。
 */
export function parseHistoryTable(html: string): ParsedCurveRow[] {
  const section = SECTION.exec(html);
  if (section === null) {
    throw new ChinabondError('upstream-error', '中债历史数据页里找不到曲线表格（页面结构变了）。');
  }
  const table = TABLE.exec(html.slice(section.index + section[0].length));
  const body = table?.[1];
  if (body === undefined) {
    throw new ChinabondError('upstream-error', '中债历史数据页里的曲线表格不见了。');
  }

  const rows = [...body.matchAll(ROW)].map((match) => cellsOf(match[1] ?? ''));
  const header = rows.shift();
  if (header === undefined) {
    throw new ChinabondError('upstream-error', '中债历史数据页里的曲线表格是空的。');
  }
  if (header.length !== TABLE_HEADER.length || header.some((cell, index) => cell !== TABLE_HEADER[index])) {
    throw new ChinabondError('upstream-error', '中债收益率曲线的表头变了，不能按原列序解析。');
  }

  const out: ParsedCurveRow[] = [];
  const seen = new Set<string>();
  for (const cells of rows) {
    if (cells.length === 0) continue;
    if (cells.length !== TABLE_HEADER.length) {
      throw new ChinabondError('upstream-error', `中债收益率曲线出现了 ${cells.length} 列的表格行（应为 ${TABLE_HEADER.length}）。`);
    }
    const curve = curveOf(cells[0]);
    const date = dayOf(cells[1]);
    const key = `${date}\u0000${curve}`;
    if (seen.has(key)) {
      throw new ChinabondError('upstream-error', `中债收益率曲线里 ${date} 的 ${curve} 出现了两次。`);
    }
    seen.add(key);
    out.push({
      curve,
      date,
      m3: numberOf(cells[2]),
      m6: numberOf(cells[3]),
      y1: numberOf(cells[4]),
      y3: numberOf(cells[5]),
      y5: numberOf(cells[6]),
      y7: numberOf(cells[7]),
      y10: numberOf(cells[8]),
      y30: numberOf(cells[9]),
    });
  }
  return out;
}
