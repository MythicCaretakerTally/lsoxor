import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { minuteBarsOf, minuteStampOf } from '../src/host/minutes.ts';

const readFixture = (name: string): any =>
  JSON.parse(readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8'));

describe('minuteBarsOf', () => {
  const rows = readFixture('stk-mins-600000.json').data.items as unknown[][];
  const fields = readFixture('stk-mins-600000.json').data.fields as string[];
  const table = rows.map((row) => Object.fromEntries(fields.map((field, index) => [field, row[index]])));

  it('按字段名取值，升序，vol 是股、amount 是元', () => {
    const bars = minuteBarsOf(table, '600000.SH 的 stk_mins');
    expect(bars).toHaveLength(5);
    expect(bars[0]!.eventTime).toBe(Date.UTC(2023, 7, 25, 1, 30));
    expect(bars[0]!.volume).toBe(103700);
    expect(bars[0]!.amount).toBe(724863);
    for (let index = 1; index < bars.length; index += 1) {
      expect(bars[index]!.eventTime).toBeGreaterThan(bars[index - 1]!.eventTime);
    }
  });

  it('倒序输入也会被排好（上游是倒序给的）', () => {
    const bars = minuteBarsOf([...table].reverse(), 'x');
    expect(bars[0]!.eventTime).toBeLessThan(bars[4]!.eventTime);
  });

  it('坏行抛错，不补 0', () => {
    expect(() => minuteBarsOf([{ ts_code: 'x', trade_time: '2023-08-25 09:30:00', open: 1 }], 'x'))
      .toThrow(/high/);
  });
});

describe('minuteStampOf', () => {
  it('折成上游的 YYYY-MM-DD HH:mm:ss（Asia/Shanghai）', () => {
    expect(minuteStampOf(Date.UTC(2023, 7, 25, 1, 30))).toBe('2023-08-25 09:30:00');
  });
});
