import { describe, expect, it } from 'vitest';
import {
  checkMarketFloor,
  parseCodeTable,
  parseQuoteBlocks,
  rowsOf,
  type CodeEntry,
} from '../src/host/parse.ts';
import {
  codeTable,
  gbk,
  marketDay,
  quoteBlocks,
  type CodeSpec,
  type QuoteSpec,
} from './fixtures.ts';

/** 跑一次并取错误码；没抛错返回 undefined。 */
function codeOf(run: () => void): string | undefined {
  try {
    run();
    return undefined;
  } catch (error) {
    return (error as { code?: string }).code;
  }
}

/** 造一条记录。 */
function spec(code: string, block = 0, name = new TextEncoder().encode('TEST')): CodeSpec {
  return { code, block, name };
}

/** 造一块行情。 */
function block(overrides: Partial<QuoteSpec> = {}): QuoteSpec {
  return { prevClose: 10, open: 10.1, high: 10.2, low: 9.9, close: 10.3, volume: 100, amount: 1_000_000, ...overrides };
}

describe('代码表', () => {
  it('读出代码、块序号与 GBK 名称（\\0 截断）', () => {
    const name = new Uint8Array([...gbk('贵州茅台'), 0, 0x41, 0x42]);
    const entries = parseCodeTable(codeTable([spec('600519', 26009, name)]), 'sh');
    expect(entries).toEqual([{ code: '600519', block: 26009, name: '贵州茅台' }]);
  });

  it('长度不是 150 的整数倍是 upstream-error', () => {
    const bytes = codeTable([spec('600519')]).subarray(0, 149);
    expect(codeOf(() => parseCodeTable(bytes, 'sh'))).toBe('upstream-error');
    expect(() => parseCodeTable(bytes, 'sh')).toThrow(/150/);
  });

  it('非 6 位数字的代码是 upstream-error', () => {
    const bytes = codeTable([spec('60051')]);
    expect(codeOf(() => parseCodeTable(bytes, 'sz'))).toBe('upstream-error');
  });

  it('重复代码是 upstream-error', () => {
    const bytes = codeTable([spec('600519'), spec('600519', 1)]);
    expect(() => parseCodeTable(bytes, 'sh')).toThrow(/重复/);
  });

  it('空文件是 upstream-error', () => {
    expect(codeOf(() => parseCodeTable(new Uint8Array(0), 'sh'))).toBe('upstream-error');
  });
});

describe('行情块', () => {
  it('按实测偏移读出昨收 / 开高低收 / 成交量 / 成交额', () => {
    const blocks = parseQuoteBlocks(quoteBlocks([block({
      prevClose: 1485,
      open: 1489.88,
      high: 1518.51,
      low: 1472.8,
      close: 1513,
      volume: 5_000_000_000,
      amount: 8_658_151_399,
    })]), 'sh');
    expect(blocks).toEqual([{
      prevClose: 1485,
      open: 1489.88,
      high: 1518.51,
      low: 1472.8,
      close: 1513,
      volume: 5_000_000_000,
      amount: 8_658_151_399,
    }]);
  });

  it('长度不是 512 的整数倍是 upstream-error', () => {
    const bytes = quoteBlocks([block()]).subarray(0, 511);
    expect(codeOf(() => parseQuoteBlocks(bytes, 'sh'))).toBe('upstream-error');
    expect(() => parseQuoteBlocks(bytes, 'sh')).toThrow(/512/);
  });

  it('价格出现 NaN / inf 是 upstream-error', () => {
    for (const bad of [Number.NaN, Number.POSITIVE_INFINITY]) {
      const bytes = quoteBlocks([block()]);
      new DataView(bytes.buffer).setFloat64(36, bad, true);
      expect(codeOf(() => parseQuoteBlocks(bytes, 'sz'))).toBe('upstream-error');
    }
  });
});

describe('市场下限', () => {
  it('边界：沪 10000 / 深 3000 / 京 50', () => {
    expect(() => checkMarketFloor('sh', 10_000)).not.toThrow();
    expect(codeOf(() => checkMarketFloor('sh', 9_999))).toBe('upstream-error');
    expect(() => checkMarketFloor('sz', 3_000)).not.toThrow();
    expect(codeOf(() => checkMarketFloor('sz', 2_999))).toBe('upstream-error');
    expect(() => checkMarketFloor('bj', 50)).not.toThrow();
    expect(codeOf(() => checkMarketFloor('bj', 49))).toBe('upstream-error');
  });
});

describe('拼行', () => {
  it('跳过 close <= 0，并按块序号取行情', () => {
    const day = marketDay({ market: 'bj', count: 52, dead: 2 });
    const codes = parseCodeTable(day.cod, 'bj');
    const week = parseQuoteBlocks(day.md1, 'bj');
    const rows = rowsOf('bj', codes, week);
    expect(rows).toHaveLength(50);
    expect(rows.map((one) => one.code)).toEqual(codes.slice(0, 50).map((one) => one.code));
    expect(rows[0]).toMatchObject({ market: 'bj', close: 10.3, volume: 100, amount: 1_000_000, changePct: 3 });
  });

  it('prevClose 为 0 时没有 changePct', () => {
    const day = marketDay({ market: 'bj', count: 50 });
    new DataView(day.md1.buffer).setFloat64(4, 0, true);
    const rows = rowsOf('bj', parseCodeTable(day.cod, 'bj'), parseQuoteBlocks(day.md1, 'bj'));
    expect(rows[0]).not.toHaveProperty('changePct');
    expect(rows[1]?.changePct).toBe(3);
  });

  it('条数不等是 upstream-error', () => {
    const codes = parseCodeTable(codeTable(Array.from({ length: 50 }, (_, index) => spec(`6000${String(index).padStart(2, '0')}`))), 'sh');
    const day = marketDay({ market: 'sh', count: 49 });
    expect(codeOf(() => rowsOf('sh', codes, parseQuoteBlocks(day.md1, 'sh')))).toBe('upstream-error');
  });

  it('块序号越界是 upstream-error', () => {
    const day = marketDay({ market: 'bj', count: 50 });
    new DataView(day.cod.buffer).setUint16(32, 99, true);
    const codes = parseCodeTable(day.cod, 'bj');
    expect(codeOf(() => rowsOf('bj', codes, parseQuoteBlocks(day.md1, 'bj')))).toBe('upstream-error');
    expect(() => rowsOf('bj', codes, parseQuoteBlocks(day.md1, 'bj'))).toThrow(/越界/);
  });

  it('有价行数低于下限是 upstream-error', () => {
    const day = marketDay({ market: 'bj', count: 49 });
    const codes: readonly CodeEntry[] = parseCodeTable(day.cod, 'bj');
    const week = parseQuoteBlocks(day.md1, 'bj');
    expect(codeOf(() => rowsOf('bj', codes, week))).toBe('upstream-error');
    expect(() => rowsOf('bj', codes, week)).toThrow(/下限 50/);
  });
});
