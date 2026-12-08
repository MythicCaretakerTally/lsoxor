/**
 * 数值格式化:同一笔钱在汇总卡、卡片与持仓表里必须长得一样。
 */

import { describe, expect, it } from 'vitest';
import {
  MISSING,
  formatClock,
  formatDateTime,
  formatMoney,
  formatMultiple,
  formatPct,
  formatPrice,
  formatQty,
  formatShare,
  formatSignedMoney,
  formatWeight,
  pnlTone,
  sameLocalDay,
} from '../../src/client/format.ts';

describe('金额', () => {
  it('两位小数、千分位,负号在货币符号前', () => {
    expect(formatMoney(1234.5)).toBe('$1,234.50');
    expect(formatMoney(-1234.5)).toBe('-$1,234.50');
    expect(formatMoney(0)).toBe('$0.00');
    // -0 不是亏损,不该画出 -$0.00。
    expect(formatMoney(-0)).toBe('$0.00');
    expect(formatMoney(undefined)).toBe(MISSING);
    expect(formatMoney(Number.NaN)).toBe(MISSING);
  });

  it('带符号金额只给正数加 +', () => {
    expect(formatSignedMoney(12.3)).toBe('+$12.30');
    expect(formatSignedMoney(0)).toBe('$0.00');
    expect(formatSignedMoney(-12.3)).toBe('-$12.30');
  });

  it('价格最多 8 位小数,小额币价不被四舍五入成 0.00', () => {
    expect(formatPrice(0.00001234)).toBe('0.00001234');
    expect(formatPrice(65_000)).toBe('65,000.00');
    expect(formatPrice(undefined)).toBe(MISSING);
  });

  it('数量最多 8 位小数、去掉尾零', () => {
    expect(formatQty(12)).toBe('12');
    expect(formatQty(1.5)).toBe('1.5');
    expect(formatQty(0.00000001)).toBe('0.00000001');
    expect(formatQty(-2)).toBe('-2');
    expect(formatQty(undefined)).toBe(MISSING);
  });

  it('百分比与权重', () => {
    expect(formatPct(2.48)).toBe('+2.48%');
    expect(formatPct(-0.14)).toBe('-0.14%');
    expect(formatPct(0)).toBe('0.00%');
    expect(formatPct(undefined)).toBe(MISSING);
    expect(formatWeight(0.619047619)).toBe('+61.90%');
    expect(formatWeight(-0.2666)).toBe('-26.66%');
    expect(formatWeight(undefined)).toBe(MISSING);
  });

  it('构成/权重不带正号;空头的负号保留', () => {
    expect(formatShare(0.619047619)).toBe('62%');
    expect(formatShare(-0.2666)).toBe('-27%');
    expect(formatShare(0.042, 1)).toBe('4.2%');
    expect(formatShare(undefined)).toBe(MISSING);
    expect(formatMultiple(0.8857)).toBe('0.89×');
    expect(formatMultiple(undefined)).toBe(MISSING);
  });
});

describe('时间与配色', () => {
  it('时钟按本地时区,缺失不画 1970', () => {
    expect(formatClock(0)).toBe(MISSING);
    expect(formatClock(Number.NaN)).toBe(MISSING);
    const at = Date.UTC(2026, 10, 15, 9, 5, 7);
    // 期望值用同一个 Intl 口径算,不绑定跑测试的机器在哪个时区。
    const expected = new Intl.DateTimeFormat('en-US', {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false,
    }).format(at);
    expect(formatClock(at)).toBe(expected);
    expect(formatClock(at, 'zh-CN')).toBe(new Intl.DateTimeFormat('zh-CN', {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false,
    }).format(at));
  });

  it('跨天的时间带月日,不把昨天的帧说成今天', () => {
    expect(formatDateTime(0)).toBe(MISSING);
    expect(formatDateTime(Number.NaN)).toBe(MISSING);
    const at = Date.UTC(2026, 11, 1, 13, 47);
    // 期望值用同一个 Intl 口径算,不绑定跑测试的机器在哪个时区。
    const parts = new Intl.DateTimeFormat('en-US', {
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).formatToParts(at);
    const pick = (type: string): string => parts.find((part) => part.type === type)?.value ?? '';
    expect(formatDateTime(at)).toBe(`${pick('month')}-${pick('day')} ${pick('hour')}:${pick('minute')}`);
  });

  it('sameLocalDay 只认同一个本地日期', () => {
    const noon = new Date(2026, 11, 1, 12, 0, 0).getTime();
    expect(sameLocalDay(noon, noon + 60 * 60_000)).toBe(true);
    expect(sameLocalDay(noon - 13 * 60 * 60_000, noon)).toBe(false);
  });

  it('0 是 flat,NaN 不冒充 up', () => {
    expect(pnlTone(1)).toBe('up');
    expect(pnlTone(-1)).toBe('down');
    expect(pnlTone(0)).toBe('flat');
    expect(pnlTone(Number.NaN)).toBe('flat');
  });
});
