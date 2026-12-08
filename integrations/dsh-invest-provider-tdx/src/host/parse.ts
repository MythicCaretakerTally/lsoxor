// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 通达信盘后包两个文件的纯解析：`<market><YYMMDD>.cod`（代码表）与
 * `<market><YYMMDD>.md1`（行情块）。
 *
 * 只做字节到行对象的转换与结构校验，不碰网络；取数与错误分类在 `datasets.ts`。
 * 布局是实测出来的（2026-12-04 的包对拍过腾讯行情快照），见 `shared/datasets.ts`。
 *
 * @module dsh-invest-provider-tdx/host/parse
 */

import {
  COD_ENTRY_BYTES,
  MARKET_MIN_ROWS,
  MD1_BLOCK_BYTES,
  type DailyRow,
  type Market,
} from '../shared/datasets.ts';

/** 数据面错误码（核心按 `code` 折成客户端错误码）。 */
export class TdxError extends Error {
  readonly code: 'bad-args' | 'not-covered' | 'rate-limited' | 'upstream-error';

  constructor(code: 'bad-args' | 'not-covered' | 'rate-limited' | 'upstream-error', message: string) {
    super(message);
    this.name = 'TdxError';
    this.code = code;
  }
}

/** GBK 解码。Node 的 `TextDecoder` 只有在 full-icu 构建里认 `gbk`。 */
export function decodeGbk(bytes: Uint8Array): string {
  return new TextDecoder('gbk').decode(bytes);
}

/** 代码表的一条：代码 + 对应的行情块序号 + 名称。 */
export interface CodeEntry {
  readonly code: string;
  readonly block: number;
  readonly name: string;
}

/** 一块 512 字节的行情。 */
export interface QuoteBlock {
  readonly prevClose: number;
  readonly open: number;
  readonly high: number;
  readonly low: number;
  readonly close: number;
  /** 成交量（股）。 */
  readonly volume: number;
  /** 成交额（元）。 */
  readonly amount: number;
}

/** 视图：字节的 DataView（尊重 subarray 的偏移）。 */
function viewOf(bytes: Uint8Array): DataView {
  return new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
}

/** 6 位数字代码。 */
const CODE = /^\d{6}$/;

/**
 * 拆代码表。
 *
 * 每条 150 字节：`[0:6]` 代码 ASCII、`[32:34]` uint16 LE 块序号、
 * `[40:72]` GBK 名称（`\0` 截断）。
 *
 * @param bytes - 文件字节。
 * @param market - 市场（诊断用）。
 * @returns 代码表；顺序即上游顺序。
 * @throws TdxError `upstream-error` 当长度、代码或名称布局不成立。
 */
export function parseCodeTable(bytes: Uint8Array, market: Market): CodeEntry[] {
  if (bytes.byteLength === 0 || bytes.byteLength % COD_ENTRY_BYTES !== 0) {
    throw new TdxError(
      'upstream-error',
      `${market} 代码表长度 ${bytes.byteLength} 不是 ${COD_ENTRY_BYTES} 的整数倍。`,
    );
  }
  const view = viewOf(bytes);
  const rows: CodeEntry[] = [];
  const seen = new Set<string>();
  for (let at = 0; at + COD_ENTRY_BYTES <= bytes.byteLength; at += COD_ENTRY_BYTES) {
    const code = decodeGbk(bytes.subarray(at, at + 6));
    if (!CODE.test(code)) {
      throw new TdxError('upstream-error', `${market} 代码表里出现了非 6 位数字的代码「${code}」。`);
    }
    if (seen.has(code)) {
      throw new TdxError('upstream-error', `${market} 代码表里的代码「${code}」重复了。`);
    }
    seen.add(code);
    let end = at + 40;
    while (end < at + 72 && bytes[end] !== 0) end += 1;
    rows.push({
      code,
      block: view.getUint16(at + 32, true),
      name: decodeGbk(bytes.subarray(at + 40, end)).trim(),
    });
  }
  return rows;
}

/**
 * 拆行情块。
 *
 * 每块 512 字节：`[4:12]` 昨收、`[12:20]` 开、`[20:28]` 高、`[28:36]` 低、
 * `[36:44]` 收、`[56:64]` uint64 LE 成交量（股）、`[72:80]` 成交额（元），
 * 均为 float64 LE（成交量除外）。
 *
 * @param bytes - 文件字节。
 * @param market - 市场（诊断用）。
 * @returns 行情块；下标即代码表里的块序号。
 * @throws TdxError `upstream-error` 当长度不是 512 的整数倍或出现 NaN/inf。
 */
export function parseQuoteBlocks(bytes: Uint8Array, market: Market): QuoteBlock[] {
  if (bytes.byteLength === 0 || bytes.byteLength % MD1_BLOCK_BYTES !== 0) {
    throw new TdxError(
      'upstream-error',
      `${market} 行情文件长度 ${bytes.byteLength} 不是 ${MD1_BLOCK_BYTES} 的整数倍。`,
    );
  }
  const view = viewOf(bytes);
  const blocks: QuoteBlock[] = [];
  for (let at = 0, index = 0; at + MD1_BLOCK_BYTES <= bytes.byteLength; at += MD1_BLOCK_BYTES, index += 1) {
    const block: QuoteBlock = {
      prevClose: view.getFloat64(at + 4, true),
      open: view.getFloat64(at + 12, true),
      high: view.getFloat64(at + 20, true),
      low: view.getFloat64(at + 28, true),
      close: view.getFloat64(at + 36, true),
      volume: Number(view.getBigUint64(at + 56, true)),
      amount: view.getFloat64(at + 72, true),
    };
    for (const [key, value] of Object.entries(block)) {
      if (!Number.isFinite(value)) {
        throw new TdxError('upstream-error', `${market} 行情第 ${index} 块的 ${key} 不是有限数（${value}）。`);
      }
    }
    blocks.push(block);
  }
  return blocks;
}

/**
 * 市场下限：低于它就是包残缺，不是「这一天真的只有这么多票」。
 * @param market - 市场。
 * @param count - 有价行数。
 * @throws TdxError `upstream-error`。
 */
export function checkMarketFloor(market: Market, count: number): void {
  const floor = MARKET_MIN_ROWS[market];
  if (count < floor) {
    throw new TdxError('upstream-error', `${market} 只有 ${count} 行有价行情，低于下限 ${floor} —— 包残缺。`);
  }
}

/**
 * 代码表 × 行情块 → 日行情行。
 *
 * `close <= 0` 的行跳过：通达信把自编板块指数也放进代码表，那些块当天没有价格。
 * 跳过之后仍要过市场下限。
 *
 * @param market - 市场。
 * @param codes - 代码表。
 * @param blocks - 行情块。
 * @returns 有价行（保持上游顺序）。
 * @throws TdxError `upstream-error` 条数不等、块序号越界或低于下限。
 */
export function rowsOf(market: Market, codes: readonly CodeEntry[], blocks: readonly QuoteBlock[]): DailyRow[] {
  if (codes.length !== blocks.length) {
    throw new TdxError(
      'upstream-error',
      `${market} 代码表 ${codes.length} 条与行情 ${blocks.length} 块对不上。`,
    );
  }
  const rows: DailyRow[] = [];
  for (const entry of codes) {
    const block = blocks[entry.block];
    if (block === undefined) {
      throw new TdxError(
        'upstream-error',
        `${market} 代码 ${entry.code} 的块序号 ${entry.block} 越界（共 ${blocks.length} 块）。`,
      );
    }
    if (block.close <= 0) continue;
    const changePct = block.prevClose === 0
      ? undefined
      : Math.round((block.close / block.prevClose - 1) * 1_000_000) / 10_000;
    rows.push({
      code: entry.code,
      name: entry.name,
      market,
      prevClose: block.prevClose,
      open: block.open,
      high: block.high,
      low: block.low,
      close: block.close,
      volume: block.volume,
      amount: block.amount,
      ...(changePct === undefined ? {} : { changePct }),
    });
  }
  checkMarketFloor(market, rows.length);
  return rows;
}
