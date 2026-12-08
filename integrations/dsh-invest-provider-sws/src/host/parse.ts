// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 申万行业分类 xls 的纯解析。
 *
 * 上游是 BIFF `.xls`，表头四列：`股票代码` / `计入日期` / `行业代码` / `更新日期`。
 * 日期单元格是 **Excel 序列号**（不是文本），必须换算，不能直接当字符串用。
 *
 * 这里不碰网络：字节 → 行对象。`datasets.ts` 负责取数与错误分类。
 *
 * @module dsh-invest-provider-sws/host/parse
 */

// 默认导入：xlsx 是 CJS，Node 的 ESM 命名空间只探测到 read/utils（没有 SSF）。
import * as XLSX from 'dsh-invest-shared';
import { INDUSTRY_CODE_LENGTH, levelCodes, type IndustryHistoryRow } from '../shared/datasets.ts';

/** 数据面错误码（核心按 `code` 折成客户端错误码）。 */
export class SwsError extends Error {
  readonly code: 'bad-args' | 'rate-limited' | 'upstream-error';

  constructor(code: 'bad-args' | 'rate-limited' | 'upstream-error', message: string) {
    super(message);
    this.name = 'SwsError';
    this.code = code;
  }
}

/**
 * 解析依赖的三列（表头原文）。
 *
 * `更新日期` 只说明这行被改过，不参与载荷，所以不拿它当必需列。
 */
export const SWS_COLUMNS = ['股票代码', '计入日期', '行业代码'] as const;

/** 一张表的行；`header: 1` 让空表也能留下表头。 */
type SheetLine = readonly unknown[];

/**
 * 读第一张工作表。
 * @param bytes - 文件字节。
 * @returns 工作表。
 * @throws SwsError `upstream-error` 当文件不是可解析的 Excel。
 */
function firstSheetOf(bytes: Uint8Array): XLSX.WorkSheet {
  let workbook: XLSX.WorkBook;
  try {
    workbook = XLSX.read(bytes, { type: 'array' });
  } catch (error) {
    throw new SwsError(
      'upstream-error',
      `申万行业分类文件不是可解析的 Excel：${error instanceof Error ? error.message : String(error)}`,
    );
  }
  const name = workbook.SheetNames[0];
  const sheet = name === undefined ? undefined : workbook.Sheets[name];
  if (sheet === undefined) throw new SwsError('upstream-error', '申万行业分类文件没有工作表。');
  return sheet;
}

/** 两位补零。 */
function pad2(value: number): string {
  return String(value).padStart(2, '0');
}

/**
 * 计入日期 → `YYYY-MM-DD`。
 *
 * 官方文件里是 Excel 序列号；这里也认文本形式，纯粹因为导出工具会改单元格类型。
 * @param value - 单元格原值。
 * @returns 日期文本；不认时 undefined。
 */
export function startDateOf(value: unknown): string | undefined {
  if (typeof value === 'number' && Number.isFinite(value)) {
    const parsed = XLSX.SSF.parse_date_code(value);
    if (parsed === undefined || parsed === null || parsed.d < 1 || parsed.m < 1) return undefined;
    return `${String(parsed.y).padStart(4, '0')}-${pad2(parsed.m)}-${pad2(parsed.d)}`;
  }
  if (typeof value !== 'string') return undefined;
  const text = value.trim();
  const compact = /^(\d{4})(\d{2})(\d{2})$/.exec(text);
  if (compact !== null) return `${compact[1]}-${compact[2]}-${compact[3]}`;
  const separated = /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})$/.exec(text);
  if (separated !== null) return `${separated[1]}-${pad2(Number(separated[2]))}-${pad2(Number(separated[3]))}`;
  return undefined;
}

/**
 * 代码单元格 → 定长字符串。
 *
 * `sheet_to_json` 会把纯数字单元格给成 number，前导零已经丢了（`1`），所以按长度补零；
 * 补完仍不是 6 位就说明不是这只股票/这个行业，交给调用方判失败。
 * @param value - 单元格原值。
 * @param length - 期望长度。
 * @returns 代码；不认时 undefined。
 */
function codeOf(value: unknown, length: number): string | undefined {
  const text = typeof value === 'number'
    ? (Number.isInteger(value) ? String(value) : '')
    : (typeof value === 'string' ? value.trim() : '');
  if (!/^\d+$/.test(text) || text.length > length) return undefined;
  return text.padStart(length, '0');
}

/**
 * 拆一份行业分类 xls。
 *
 * 表头按**列名**定位，不按列序 —— 官方在中间插一列不该让整表错位；但必需列少了、
 * 或某行代码/日期不认，就是 `upstream-error`：静默跳过会把「结构变了」说成「没这只股票」。
 *
 * @param bytes - 文件字节。
 * @returns 按上游顺序的行；空表返回空数组（合法）。
 * @throws SwsError `upstream-error` 当文件结构不认识。
 */
export function parseIndustryHistory(bytes: Uint8Array): IndustryHistoryRow[] {
  const sheet = firstSheetOf(bytes);
  const table = XLSX.utils.sheet_to_json<SheetLine>(sheet, {
    header: 1,
    defval: null,
    raw: true,
    blankrows: false,
  });
  if (table.length === 0) return [];

  const header = (table[0] ?? []).map((cell) => String(cell ?? '').trim());
  const positions = SWS_COLUMNS.map((name) => header.indexOf(name));
  const missing = SWS_COLUMNS.filter((_, index) => (positions[index] ?? -1) < 0);
  if (missing.length > 0) {
    throw new SwsError('upstream-error', `申万行业分类文件缺少列：${missing.join(' / ')}。`);
  }
  const [codeAt, startAt, industryAt] = positions as [number, number, number];

  const rows: IndustryHistoryRow[] = [];
  for (const line of table.slice(1)) {
    const code = codeOf(line[codeAt], 6);
    const startDate = startDateOf(line[startAt]);
    const industryCode = codeOf(line[industryAt], INDUSTRY_CODE_LENGTH);
    if (code === undefined || startDate === undefined || industryCode === undefined) {
      throw new SwsError('upstream-error', '申万行业分类文件出现了无法解析的股票代码 / 计入日期 / 行业代码。');
    }
    rows.push({ code, startDate, industryCode, ...levelCodes(industryCode) });
  }
  return rows;
}
