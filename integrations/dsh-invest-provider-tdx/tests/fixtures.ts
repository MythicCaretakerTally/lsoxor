// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 真实二进制布局的夹具：zip（本地头 + 中心目录）、`.cod` 每条 150 字节、
 * `.md1` 每块 512 字节。
 *
 * 不联网：字节按上游实测布局拼出来，用例可以改任意偏移去验校验。
 */

import { deflateRawSync } from 'node:zlib';
import type { Market } from '../src/shared/datasets.ts';

/** zip 里的一个文件。 */
export interface ZipFile {
  readonly name: string;
  readonly data: Uint8Array;
  /** 0 = store，8 = deflate；缺省 deflate。 */
  readonly method?: 0 | 8;
}

/**
 * 造一个 zip。
 *
 * CRC 一律写 0：被测的解压器不校验 CRC（上游包只需要取数据），
 * 但本地头 / 中心目录的长度与偏移都是真的。
 * @param files - 文件列表。
 * @returns 完整 zip 字节。
 */
export function makeZip(files: readonly ZipFile[]): Uint8Array {
  const locals: Buffer[] = [];
  const centrals: Buffer[] = [];
  let offset = 0;
  for (const file of files) {
    const name = Buffer.from(file.name, 'utf8');
    const method = file.method ?? 8;
    const raw = method === 8 ? deflateRawSync(file.data) : Buffer.from(file.data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0, 6);
    local.writeUInt16LE(method, 8);
    local.writeUInt32LE(0, 10);
    local.writeUInt32LE(0, 14);
    local.writeUInt32LE(raw.length, 18);
    local.writeUInt32LE(file.data.length, 22);
    local.writeUInt16LE(name.length, 26);
    local.writeUInt16LE(0, 28);

    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0, 8);
    central.writeUInt16LE(method, 10);
    central.writeUInt32LE(0, 12);
    central.writeUInt32LE(0, 16);
    central.writeUInt32LE(raw.length, 20);
    central.writeUInt32LE(file.data.length, 24);
    central.writeUInt16LE(name.length, 28);
    central.writeUInt16LE(0, 30);
    central.writeUInt16LE(0, 32);
    central.writeUInt16LE(0, 34);
    central.writeUInt16LE(0, 36);
    central.writeUInt32LE(0, 38);
    central.writeUInt32LE(offset, 42);

    locals.push(local, name, raw);
    centrals.push(central, name);
    offset += local.length + name.length + raw.length;
  }
  const directory = Buffer.concat(centrals);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(files.length, 8);
  eocd.writeUInt16LE(files.length, 10);
  eocd.writeUInt32LE(directory.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);
  return new Uint8Array(Buffer.concat([...locals, directory, eocd]));
}

/** 夹具用到的那几个名称的 GBK 字节。 */
const GBK: Readonly<Record<string, string>> = {
  贵州茅台: 'b9f3d6ddc3a9cca8',
  平安银行: 'c6bdb0b2d2f8d0d0',
  浦发银行: 'c6d6b7a2d2f8d0d0',
  北证50: 'b1b1d6a43530',
};

/** 中文名称 → GBK 字节。夹具只收录用的这几个。 */
export function gbk(text: string): Uint8Array {
  const hex = GBK[text];
  if (hex === undefined) throw new Error(`夹具没有「${text}」的 GBK 编码`);
  return Uint8Array.from(hex.match(/../g) ?? [], (one) => Number.parseInt(one, 16));
}

/** 一条代码表记录。 */
export interface CodeSpec {
  readonly code: string;
  readonly block: number;
  readonly name: Uint8Array;
}

/** 造 `.cod` 字节（150 字节/条）。 */
export function codeTable(entries: readonly CodeSpec[]): Uint8Array {
  const bytes = new Uint8Array(entries.length * 150);
  const view = new DataView(bytes.buffer);
  for (const [index, entry] of entries.entries()) {
    const at = index * 150;
    bytes.set(new TextEncoder().encode(entry.code).subarray(0, 6), at);
    view.setUint16(at + 32, entry.block, true);
    bytes.set(entry.name.subarray(0, 32), at + 40);
  }
  return bytes;
}

/** 一块行情的字段。 */
export interface QuoteSpec {
  readonly prevClose: number;
  readonly open: number;
  readonly high: number;
  readonly low: number;
  readonly close: number;
  readonly volume: number;
  readonly amount: number;
}

/** 造 `.md1` 字节（512 字节/块），偏移与实测一致。 */
export function quoteBlocks(blocks: readonly QuoteSpec[]): Uint8Array {
  const bytes = new Uint8Array(blocks.length * 512);
  const view = new DataView(bytes.buffer);
  for (const [index, block] of blocks.entries()) {
    const at = index * 512;
    view.setFloat64(at + 4, block.prevClose, true);
    view.setFloat64(at + 12, block.open, true);
    view.setFloat64(at + 20, block.high, true);
    view.setFloat64(at + 28, block.low, true);
    view.setFloat64(at + 36, block.close, true);
    view.setBigUint64(at + 56, BigInt(block.volume), true);
    view.setFloat64(at + 72, block.amount, true);
  }
  return bytes;
}

/** 一个市场的规格。 */
export interface MarketSpec {
  readonly market: Market;
  /** 条数。 */
  readonly count: number;
  /** 末尾这么多条 `close = 0`（通达信的自编板块指数）。 */
  readonly dead?: number;
}

/** 市场代码的起始值，保证 6 位、唯一。 */
const CODE_BASE: Readonly<Record<Market, number>> = { sh: 600000, sz: 1, bj: 830001 };

/**
 * 造一个市场的一对文件。
 *
 * 价格固定，成交额随行号递增（排序断言要看得出「按成交额降序」）。
 * @param spec - 市场与条数。
 * @returns `.cod` 与 `.md1` 字节。
 */
export function marketDay(spec: MarketSpec): { readonly cod: Uint8Array; readonly md1: Uint8Array } {
  const dead = spec.dead ?? 0;
  const entries: CodeSpec[] = [];
  const blocks: QuoteSpec[] = [];
  for (let index = 0; index < spec.count; index += 1) {
    entries.push({
      code: String(CODE_BASE[spec.market] + index).padStart(6, '0'),
      block: index,
      name: new TextEncoder().encode('TEST'),
    });
    const isDead = index >= spec.count - dead;
    blocks.push({
      prevClose: 10,
      open: isDead ? 0 : 10.1,
      high: isDead ? 0 : 10.2,
      low: isDead ? 0 : 9.9,
      close: isDead ? 0 : 10.3,
      volume: 100 + index,
      amount: 1_000_000 + index,
    });
  }
  return { cod: codeTable(entries), md1: quoteBlocks(blocks) };
}

/** 包内文件名的时间戳。 */
function stamp(date: string): string {
  return date.replaceAll('-', '').slice(2);
}

/** 解压后的包内容：`市场 → 两个文件` 摊平成文件名映射。 */
export function packageFiles(date: string, specs: readonly MarketSpec[]): Map<string, Uint8Array> {
  const files = new Map<string, Uint8Array>();
  for (const spec of specs) {
    const day = marketDay(spec);
    files.set(`${spec.market}${stamp(date)}.cod`, day.cod);
    files.set(`${spec.market}${stamp(date)}.md1`, day.md1);
  }
  return files;
}

/** 直接把包内容压成 zip（`read` 路径的入参）。 */
export function packageZip(date: string, specs: readonly MarketSpec[]): Uint8Array {
  return makeZip([...packageFiles(date, specs)].map(([name, data]) => ({ name, data })));
}
