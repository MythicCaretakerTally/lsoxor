/**
 * 缺口台账：`<venue>/<marketType>/missing_data_checks.csv`。
 *
 * 这是「该有但确认没有」的**人工断言**，也是覆盖解析器 `verified-empty` 的唯一来源。
 * 文件即权威：人可以手改、可以加注释行，所以读只取能解析的行，写只替换同键的行 ——
 * 其它行（包括读不懂的）原样写回，绝不因为一次 upsert 把用户手写的内容吃掉。
 *
 * 键是 `(seriesPath, kind, timeframe, from, to)`：同一段时间对同一个序列只该有一条断言，
 * 再写一次是改原因/改证据，不是追加第二条。`seriesPath` 缺省时按湖的目录口径补——
 * 「这条序列」在文件里必须能独立读懂，不依赖列的顺序去猜。
 *
 * 磁盘上的时间是 ISO-8601（人读得懂、可与交易所公告对照），读出即 epoch 毫秒。
 *
 * @module dsh-invest/host/lake/checks
 */

import { join } from 'node:path';
import { csvOf, isCsvHeader, readCsvLines, splitCsvLine, writeCsvLines } from './csv.ts';
import { marketDir } from './paths.ts';
import { DATA_KINDS, lakeTimeframeOf, type DataKind, type Timeframe } from './types.ts';

/** `Date` 能表示的最大时间（`new Date(ts).toISOString()` 越界会抛，写入口据此回 400）。 */
export const MAX_EPOCH_MS = 8.64e15;

/** 磁盘列（顺序即文件里的列顺序）。 */
export const CHECK_COLUMNS = [
  'venue',
  'marketType',
  'symbol',
  'kind',
  'timeframe',
  'from',
  'to',
  'reasonType',
  'reason',
  'verified',
  'evidenceUrl',
  'seriesPath',
] as const;

/** 一个市场（台账按市场一份文件）。 */
export interface MarketRef {
  readonly venue: string;
  readonly marketType: string;
}

/** 一行缺口断言（`from`/`to` 是 epoch 毫秒，两端闭）。 */
export interface CheckRow {
  readonly venue: string;
  readonly marketType: string;
  readonly symbol: string;
  readonly kind: DataKind;
  readonly timeframe: Timeframe;
  readonly from: number;
  readonly to: number;
  readonly reasonType?: string;
  readonly reason?: string;
  readonly verified: boolean;
  readonly evidenceUrl?: string;
  readonly seriesPath?: string;
}

/** 台账文件路径。 */
export function checksPath(root: string, market: MarketRef): string {
  return join(marketDir(root, market.venue, market.marketType), 'missing_data_checks.csv');
}

/** 一行对应的序列路径；没写 `seriesPath` 时按湖的目录口径补。 */
export function seriesPathOf(
  row: Pick<CheckRow, 'venue' | 'marketType' | 'symbol' | 'kind' | 'timeframe'> & { readonly seriesPath?: string },
): string {
  const given = row.seriesPath?.replace(/\/+$/, '');
  if (given !== undefined && given !== '') return given;
  return [row.venue, row.marketType, row.symbol, row.kind, row.timeframe].join('/');
}

/** upsert 的替换键。 */
export function checkKeyOf(row: CheckRow): string {
  return [seriesPathOf(row), row.kind, row.timeframe, row.from, row.to].join('|');
}

/**
 * 校验一行缺口断言；不合法返回中文原因。
 *
 * 时间是 epoch 毫秒，两个边界都要挡住：`|ts| > 8.64e15` 时 `toISOString()` 直接抛
 * （写入口会变成 500，而不是「你给的时间不合法」的 400）。
 */
export function validateCheckRow(row: CheckRow): string | undefined {
  if (row.venue === '' || row.marketType === '' || row.symbol === '') return 'venue/marketType/symbol 不能为空';
  if (!(DATA_KINDS as readonly string[]).includes(row.kind)) return `未知 kind "${row.kind}"`;
  if (lakeTimeframeOf(row.timeframe) === undefined) return `未知 timeframe "${row.timeframe}"`;
  for (const [name, value] of [['from', row.from], ['to', row.to]] as const) {
    if (!Number.isFinite(value) || !Number.isInteger(value)) return `${name} 必须是整数毫秒`;
    if (Math.abs(value) > MAX_EPOCH_MS) return `${name} 超出可表示的时间范围`;
  }
  if (row.from > row.to) return 'from 必须早于或等于 to';
  for (const [name, value] of [
    ['reasonType', row.reasonType],
    ['reason', row.reason],
    ['evidenceUrl', row.evidenceUrl],
    ['seriesPath', row.seriesPath],
  ] as const) {
    if (value !== undefined && /[\r\n]/.test(value)) return `${name} 不能含换行`;
  }
  return undefined;
}

/** 一行的磁盘字段。 */
function fieldsOf(row: CheckRow): string[] {
  return [
    row.venue,
    row.marketType,
    row.symbol,
    row.kind,
    row.timeframe,
    new Date(row.from).toISOString(),
    new Date(row.to).toISOString(),
    row.reasonType ?? '',
    row.reason ?? '',
    row.verified ? 'true' : 'false',
    row.evidenceUrl ?? '',
    seriesPathOf(row),
  ];
}

/** 解析一行（不含表头）；列数、白名单、时间区间任一不合规都返回 `undefined`。 */
export function parseCheckRow(line: string): CheckRow | undefined {
  const fields = splitCsvLine(line);
  if (fields === undefined || fields.length !== CHECK_COLUMNS.length) return undefined;
  const [venue, marketType, symbol, kind, timeframe, from, to, reasonType, reason, verified, evidenceUrl, seriesPath] =
    fields as [string, string, string, string, string, string, string, string, string, string, string, string];
  if (venue === '' || marketType === '' || symbol === '') return undefined;
  if (!(DATA_KINDS as readonly string[]).includes(kind)) return undefined;
  const canonicalTimeframe = lakeTimeframeOf(timeframe);
  if (canonicalTimeframe === undefined) return undefined;
  const fromTs = Date.parse(from);
  const toTs = Date.parse(to);
  if (!Number.isFinite(fromTs) || !Number.isFinite(toTs) || fromTs > toTs) return undefined;
  if (Math.abs(fromTs) > MAX_EPOCH_MS || Math.abs(toTs) > MAX_EPOCH_MS) return undefined;
  const flag = verifiedOf(verified);
  if (flag === undefined) return undefined;
  return {
    venue,
    marketType,
    symbol,
    kind: kind as DataKind,
    timeframe: canonicalTimeframe,
    from: fromTs,
    to: toTs,
    ...(reasonType === '' ? {} : { reasonType }),
    ...(reason === '' ? {} : { reason }),
    verified: flag,
    ...(evidenceUrl === '' ? {} : { evidenceUrl }),
    ...(seriesPath === '' ? {} : { seriesPath }),
  };
}

/** `true`/`false`/`1`/`0`（大小写不敏感）；空串按未核对算。 */
function verifiedOf(value: string): boolean | undefined {
  const text = value.trim().toLowerCase();
  if (text === '' || text === 'false' || text === '0') return false;
  if (text === 'true' || text === '1') return true;
  return undefined;
}

/** 解析整份文本，只返回能解析的行。 */
export function parseChecksCsv(text: string): CheckRow[] {
  const rows: CheckRow[] = [];
  const lines = text.split(/\r?\n/);
  for (const line of lines) {
    if (line.trim() === '' || isCsvHeader(line, CHECK_COLUMNS)) continue;
    const row = parseCheckRow(line);
    if (row !== undefined) rows.push(row);
  }
  return rows;
}

/** 读一个市场的台账；文件不存在返回空数组。 */
export async function readChecks(root: string, market: MarketRef): Promise<CheckRow[]> {
  const lines = await readCsvLines(checksPath(root, market));
  if (lines === undefined) return [];
  const rows: CheckRow[] = [];
  for (const line of lines) {
    if (line.trim() === '' || isCsvHeader(line, CHECK_COLUMNS)) continue;
    const row = parseCheckRow(line);
    if (row !== undefined) rows.push(row);
  }
  return rows;
}

/**
 * 写一行（同键替换，其它行原样保留）。
 *
 * 同一键出现多次时只保留第一条并替换它：重复的键是同一段断言的两份副本，保留旧副本
 * 会让「刚核对过的原因」在下次读时被旧值盖回去。
 */
export async function upsertCheck(root: string, row: CheckRow): Promise<void> {
  const invalid = validateCheckRow(row);
  if (invalid !== undefined) throw new TypeError(`lake: ${invalid}`);
  const path = checksPath(root, row);
  const lines = (await readCsvLines(path)) ?? [];
  const key = checkKeyOf(row);
  const out: string[] = [];
  let replaced = false;
  for (const line of lines) {
    if (isCsvHeader(line, CHECK_COLUMNS)) continue;
    // 其它行**原样**写回（连排版、空行一起）：用户手改的候选行不该被一次 upsert 重排。
    const existing = parseCheckRow(line);
    if (existing !== undefined && checkKeyOf(existing) === key) {
      if (!replaced) out.push(csvOf(fieldsOf(row)));
      replaced = true;
      continue;
    }
    out.push(line);
  }
  if (!replaced) out.push(csvOf(fieldsOf(row)));
  await writeCsvLines(path, [CHECK_COLUMNS.join(','), ...out]);
}
