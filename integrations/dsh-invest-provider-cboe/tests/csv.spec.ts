import { describe, expect, it } from 'vitest';
import { orderRows, parseCboeCsv, parseCboeDate } from '../src/host/csv.ts';

/** 真实 VIX 文件的一角（2026-11-28 抓取，含 2020-03-16 那根）。 */
const OHLC = [
  'DATE,OPEN,HIGH,LOW,CLOSE',
  '03/13/2020,55.130000,63.610000,53.340000,57.830000',
  '03/16/2020,57.830000,83.560000,57.830000,82.690000',
  '03/17/2020,82.690000,84.710000,72.480000,75.910000',
].join('\n');

/** 真实 VVIX 文件的形状：只有一列收盘价。 */
const CLOSE_ONLY = [
  'DATE,VVIX',
  '03/05/2006,70.540000',
  '03/06/2006,71.730000',
].join('\n');

describe('parseCboeDate', () => {
  it('按分量构造 00:00 UTC，不经过本地时区', () => {
    expect(parseCboeDate('03/16/2020')).toBe(Date.UTC(2020, 2, 16));
    expect(new Date(parseCboeDate('03/16/2020')!).toISOString()).toBe('2020-03-16T00:00:00.000Z');
  });

  it('拒绝滚动的日期与其它写法', () => {
    expect(parseCboeDate('02/30/2020')).toBeUndefined();
    expect(parseCboeDate('2020-03-16')).toBeUndefined();
    expect(parseCboeDate('3/16/2020')).toBeUndefined();
    expect(parseCboeDate('')).toBeUndefined();
    expect(parseCboeDate(undefined)).toBeUndefined();
  });
});

describe('parseCboeCsv', () => {
  it('解析 OHLC 表头，价格原样保留', () => {
    const rows = parseCboeCsv(OHLC)!;
    expect(rows).toHaveLength(3);
    expect(rows[1]).toEqual({
      time: Date.UTC(2020, 2, 16),
      open: 57.83,
      high: 83.56,
      low: 57.83,
      close: 82.69,
    });
  });

  it('解析只有收盘价的两列表头：四个价格都等于收盘价', () => {
    const rows = parseCboeCsv(CLOSE_ONLY)!;
    expect(rows).toHaveLength(2);
    expect(rows[1]).toEqual({
      time: Date.UTC(2006, 2, 6),
      open: 71.73,
      high: 71.73,
      low: 71.73,
      close: 71.73,
    });
  });

  it('容忍 BOM 与 CRLF', () => {
    const body = `\uFEFF${OHLC.replaceAll('\n', '\r\n')}\r\n`;
    expect(parseCboeCsv(body)).toHaveLength(3);
  });

  it('只有表头 = 合法空序列', () => {
    expect(parseCboeCsv('DATE,OPEN,HIGH,LOW,CLOSE\n')).toEqual([]);
  });

  it('坏表头 / 非字符串 / 空响应都不是空序列', () => {
    expect(parseCboeCsv('')).toBeUndefined();
    expect(parseCboeCsv('Date,Open,High,Low\n03/16/2020,1,2,0,1')).toBeUndefined();
    expect(parseCboeCsv('DATE,OPEN,HIGH,LOW,CLOSE,EXTRA\n03/16/2020,1,2,0,1,9')).toBeUndefined();
    expect(parseCboeCsv({ error: 'not csv' })).toBeUndefined();
    expect(parseCboeCsv('<html>403</html>')).toBeUndefined();
  });

  it('跳过坏行；一行都认不出时算形状不对', () => {
    const good = parseCboeCsv([
      'DATE,OPEN,HIGH,LOW,CLOSE',
      '02/30/2020,1,2,0,1',
      '03/16/2020,1,2,0,1',
      '03/17/2020,ND,2,0,1',
    ].join('\n'));
    expect(good).toHaveLength(1);
    expect(good![0]!.time).toBe(Date.UTC(2020, 2, 16));

    expect(parseCboeCsv([
      'DATE,OPEN,HIGH,LOW,CLOSE',
      '02/30/2020,1,2,0,1',
      '03/17/2020,ND,2,0,1',
    ].join('\n'))).toBeUndefined();
  });
});

describe('orderRows', () => {
  it('升序、同一交易日保留最后一条', () => {
    const rows = orderRows([
      { time: 20, open: 1, high: 1, low: 1, close: 1 },
      { time: 10, open: 2, high: 2, low: 2, close: 2 },
      { time: 20, open: 3, high: 3, low: 3, close: 3 },
    ]);
    expect(rows.map((row) => row.time)).toEqual([10, 20]);
    expect(rows[1]!.close).toBe(3);
  });
});
