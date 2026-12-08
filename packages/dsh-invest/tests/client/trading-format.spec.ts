// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 交易页共用的数值格式化与 tone 判定。
 *
 * 金额与百分比都**固定**小数位:同一个数字在列表、详情、Executor Session 页必须长得一样,
 * 而 `Intl` 的默认写法会把 `$200.00` 写成 `$200`、把零写成 `-$0.00`。
 * tone 的判据是符号而不是真值 —— 0 必须落在 flat(中性色),不能被当成 up。
 * @module tests/client/trading-format
 */

import { describe, expect, test } from 'vitest';
import { durationOf, formatDate, formatDateTime, formatMoney, formatPct, formatSignedMoney, pnlTone, sessionTone, sourceLabel } from '../../src/client/trading-format.ts';

describe('formatMoney', () => {
  test('金额带千分位、固定两位小数,默认货币符号是 $', () => {
    expect(formatMoney(10248.06)).toBe('$10,248.06');
    // 整数也要补两位:设计稿的 `$200.00` 与 `$81,900.00` 都是这种写法。
    expect(formatMoney(200)).toBe('$200.00');
  });

  test('缺失或非有限数显示破折号,不编造 0', () => {
    expect(formatMoney(undefined)).toBe('—');
    expect(formatMoney(Number.NaN)).toBe('—');
    expect(formatMoney(Number.POSITIVE_INFINITY)).toBe('—');
  });

  test('零不带负号', () => {
    expect(formatMoney(0)).toBe('$0.00');
    // `-0` 在 JavaScript 里 `< 0` 为假,但直接交给 Intl 会得到 `-$0.00`。
    expect(formatMoney(-0)).toBe('$0.00');
  });

  test('负号在货币符号之前', () => {
    expect(formatMoney(-248.06)).toBe('-$248.06');
  });

  test('货币参数是显示符号(而不是 ISO 代码)', () => {
    expect(formatMoney(1000, '¥')).toBe('¥1,000.00');
    expect(formatMoney(-1000, 'USDT ')).toBe('-USDT 1,000.00');
  });
});

describe('formatSignedMoney', () => {
  test('正数带 +,负数与零沿用金额写法', () => {
    expect(formatSignedMoney(248.06)).toBe('+$248.06');
    expect(formatSignedMoney(12)).toBe('+$12.00');
    expect(formatSignedMoney(-14.2)).toBe('-$14.20');
    expect(formatSignedMoney(0)).toBe('$0.00');
  });

  test('非有限数仍然只显示破折号(不能出现 +—)', () => {
    expect(formatSignedMoney(Number.NaN)).toBe('—');
  });
});

describe('formatPct', () => {
  test('正数带 +、固定两位小数,零不带符号', () => {
    expect(formatPct(2.48)).toBe('+2.48%');
    expect(formatPct(14.2)).toBe('+14.20%');
    expect(formatPct(0)).toBe('0.00%');
    expect(formatPct(-0.14)).toBe('-0.14%');
  });

  test('digits 控制小数位', () => {
    expect(formatPct(2.4, 1)).toBe('+2.4%');
    expect(formatPct(2.4, 0)).toBe('+2%');
  });

  test('缺失或非有限数显示破折号', () => {
    expect(formatPct(undefined)).toBe('—');
    expect(formatPct(Number.NaN)).toBe('—');
  });
});

describe('pnlTone', () => {
  test('按符号分档,0 是 flat', () => {
    expect(pnlTone(0)).toBe('flat');
    expect(pnlTone(1)).toBe('up');
    expect(pnlTone(-1)).toBe('down');
    // 非有限数不能冒充 up:NaN 比较全假,落到 flat。
    expect(pnlTone(Number.NaN)).toBe('flat');
  });

  test('flat 同时覆盖 0 与 -0,零不是「涨」', () => {
    expect(pnlTone(-0)).toBe('flat');
    expect(formatMoney(0)).toBe('$0.00');
  });
});

describe('durationOf', () => {
  test('按设计给人类可读时长,缺失不编 0', () => {
    expect(durationOf(undefined)).toBe('—');
    expect(durationOf(Number.NaN)).toBe('—');
    expect(durationOf(-1)).toBe('—');
    expect(durationOf(0)).toBe('0s');
    expect(durationOf(4_000)).toBe('4s');
    expect(durationOf(723_000)).toBe('12m 03s');
    expect(durationOf(15_120_000)).toBe('4h 12m');
  });

  test('跨天时多一档 day,而不是画成 76h', () => {
    // 3d 04h 12m → 只画到小时(分钟精度在这一档已经不重要)。
    expect(durationOf((3 * 24 + 4) * 3_600_000 + 12 * 60_000)).toBe('3d 04h');
    expect(durationOf(24 * 3_600_000)).toBe('1d 00h');
  });
});

describe('formatDate / formatDateTime', () => {
  const at = Date.UTC(2026, 9, 19, 8, 2, 5);

  test('不带 locale 时保留 ISO 口径(UTC)', () => {
    expect(formatDate(at)).toBe('2026-10-19');
    expect(formatDateTime(at)).toBe('2026-10-19 08:02');
  });

  test('en / zh 各自可复核(不是只有 ja-JP)', () => {
    expect(formatDate(at, 'en')).toBe('10/19/2026');
    expect(formatDate(at, 'zh')).toBe('2026/10/19');
    expect(formatDateTime(at, 'en')).toBe('10/19/2026, 08:02');
    expect(formatDateTime(at, 'zh')).toBe('2026/10/19 08:02');
  });

  test('0 / 非有限数 = 没记录,画破折号而不是 1970 年', () => {
    expect(formatDate(0)).toBe('—');
    expect(formatDate(Number.NaN, 'en')).toBe('—');
    expect(formatDateTime(0, 'zh')).toBe('—');
  });
});

describe('sessionTone', () => {
  test('四个 Executor Session 状态各自对应一个 tone', () => {
    expect(sessionTone('running')).toBe('ok');
    expect(sessionTone('stopped')).toBe('idle');
    expect(sessionTone('created')).toBe('idle');
    expect(sessionTone('failed')).toBe('error');
  });
});

describe('sourceLabel', () => {
  test('优先用 /sources 的 label,大小写都容错', () => {
    const labels = { binance: 'Binance Spot', 'binance-testnet': 'Binance 测试网' };
    expect(sourceLabel('binance', labels)).toBe('Binance Spot');
    expect(sourceLabel('BINANCE-TESTNET', labels)).toBe('Binance 测试网');
  });

  test('没有 label 时回退 id,不猜品牌名', () => {
    expect(sourceLabel('custom')).toBe('custom');
    expect(sourceLabel('NASDAQ', {})).toBe('NASDAQ');
    // 空白 label 不当成名字:它比 id 更不可读。
    expect(sourceLabel('nasdaq', { nasdaq: '   ' })).toBe('nasdaq');
  });

  test('表外新 provider 只要 /sources 给了 label 就能显示', () => {
    expect(sourceLabel('nasdaq', { nasdaq: 'Nasdaq' })).toBe('Nasdaq');
  });
});
