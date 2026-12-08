// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
import { describe, expect, it } from 'vitest';
import { equityOf, isTradingDay, tsOf } from '../src/shared/venue.ts';
import { decodeDay, encodeDay } from '../src/host/days.ts';
import { barOf as barOfPackage, compactDay, packageRows } from '../src/host/package.ts';
import { packageFiles, packageZip } from './fixtures.ts';
import { readPackage } from '../src/host/package.ts';
import type { EgressPort } from 'dsh-invest';

const DATE = '2026-12-04';

function portOf(bytes: Uint8Array): EgressPort {
  return {
    async fetchJson() { return { status: 200, body: null, bytes }; },
  } as unknown as EgressPort;
}

describe('equityOf', () => {
  it('只认股票代码段，ETF/指数/债券不进来', () => {
    expect(equityOf('600519')?.market).toBe('sh');
    expect(equityOf('000001')?.market).toBe('sz');
    expect(equityOf('300750')?.market).toBe('sz');
    expect(equityOf('830001')?.market).toBe('bj');
    expect(equityOf('920001')?.market).toBe('bj');
    expect(equityOf('510300')).toBeUndefined();
    expect(equityOf('399001')).toBeUndefined();
    expect(equityOf('110038')).toBeUndefined();
    expect(equityOf('BTCUSDT')).toBeUndefined();
  });

  it('交易日判断跳过周末与公告休市', () => {
    expect(isTradingDay('2026-12-04')).toBe(true);
    expect(isTradingDay('2026-12-05')).toBe(false);
    expect(isTradingDay('2026-10-01')).toBe(false);
    expect(tsOf('2026-12-04')).toBe(Date.UTC(2026, 11, 4));
  });
});

describe('逐日紧凑行情', () => {
  it('包 → 股票行 → 紧凑数组，能按代码查回', async () => {
    const files = packageFiles(DATE, [
      { market: 'sh', count: 10_000 },
      { market: 'sz', count: 3_000 },
      { market: 'bj', count: 50 },
    ]);
    const rows = packageRows(files, DATE);
    expect(rows).toHaveLength(13_050);
    const day = compactDay(rows, DATE);
    expect(day.codes).toHaveLength(7_050);
    const bar = barOfPackage(day, '600000');
    expect(bar?.open).toBeCloseTo(10.1, 5);
    expect(bar?.close).toBeCloseTo(10.3, 5);
    expect(bar?.volume).toBe(100);
    expect(barOfPackage(day, '000001')?.high).toBeCloseTo(10.2, 5);
    expect(barOfPackage(day, "999999")).toBeUndefined();
  });

  it('同一个 000001 在沪深不会串台：只收深市平安银行', () => {
    const base = { name: 'TEST', prevClose: 1, open: 1, high: 1, low: 1, volume: 1, amount: 1 };
    const day = compactDay([
      { ...base, code: '000001', market: 'sh', close: 3888.88 },
      { ...base, code: '000001', market: 'sz', close: 10.5 },
    ], DATE);
    expect(day.codes).toHaveLength(1);
    expect(barOfPackage(day, '000001')?.close).toBeCloseTo(10.5, 5);
  });

  it('二进制往返；坏文件按没缓存处理', () => {
    const rows = packageRows(packageFiles(DATE, [{ market: 'sh', count: 10_000 }]), DATE, ['sh']);
    const day = compactDay(rows, DATE);
    const bytes = encodeDay(day);
    expect(decodeDay(bytes, DATE)?.codes).toEqual(day.codes);
    expect(decodeDay(bytes, '2026-12-03')).toBeUndefined();
    expect(decodeDay(bytes.subarray(0, 10), DATE)).toBeUndefined();
  });

  it('readPackage 解 zip 后能解析', async () => {
    const zip = packageZip(DATE, [{ market: 'sh', count: 10_000 }]);
    const files = await readPackage(portOf(zip), DATE);
    expect(packageRows(files, DATE, ['sh'])).toHaveLength(10_000);
  });
});
