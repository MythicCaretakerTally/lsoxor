// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 腾讯响应的列序、时间戳与数字字符串。
 *
 * 这一层是纯函数:上游 JSON 是 fixture,不碰网络。最贵的错误是**把列序当 OHLC**
 * (第 2 列是 close)与**按本机时区解析北京时间**;两者都能让图看起来正常但数字全错。
 * @module tests/parse
 */

import { describe, expect, it } from 'vitest';
import { numberOf, parseDaily, parseMinute, parseTencent } from '../src/host/parse.ts';

/** 一根日线:腾讯的顺序是 [date, open, close, high, low, volume],全字符串。 */
function day(date: string, open = '10.00', close = '11.00', high = '12.00', low = '9.00', volume = '100'): string[] {
  return [date, open, close, high, low, volume];
}

/** 包一层腾讯的响应信封。 */
function envelope(symbol: string, node: unknown, code = 0): unknown {
  return { code, msg: code === 0 ? '' : 'boom', data: { [symbol]: node } };
}

describe('numberOf', () => {
  it('接受有限数与非空数字字符串', () => {
    expect(numberOf(1.5, 'x')).toBe(1.5);
    expect(numberOf('1.50', 'x')).toBe(1.5);
    expect(numberOf('0', 'x')).toBe(0);
    expect(numberOf('-1', 'x')).toBe(-1);
  });

  it.each([[''], ['   '], ['-'], [null], [true], [Number.NaN], [Number.POSITIVE_INFINITY], [{}]])(
    '拒绝 %s',
    (value) => {
      expect(() => numberOf(value, '第 0 行的 close')).toThrow(/第 0 行的 close/);
    },
  );
});

describe('parseDaily', () => {
  it('按 [date, open, close, high, low, volume] 读,时间戳是 UTC 日界', () => {
    const bars = parseDaily(envelope('sh600519', {
      qfqday: [day('2026-10-19', '1322.50', '1324.97', '1348.60', '1321.00', '39729'),
        day('2026-10-20', '1321.01', '1331.88', '1335.00', '1316.14', '34136')],
    }), 'sh600519', 'day');

    expect(bars).toEqual([
      {
        time: Date.parse('2026-10-19T00:00:00Z'),
        open: 1322.5,
        close: 1324.97,
        high: 1348.6,
        low: 1321,
        volume: 39729,
        quoteVolume: 39729 * 100 * 1324.97,
      },
      {
        time: Date.parse('2026-10-20T00:00:00Z'),
        open: 1321.01,
        close: 1331.88,
        high: 1335,
        low: 1316.14,
        volume: 34136,
        quoteVolume: 34136 * 100 * 1331.88,
      },
    ]);
  });

  it('科创板的成交量上游就是股，成交额不再乘 100', () => {
    const bars = parseDaily(envelope('sh688001', {
      qfqday: [day('2026-10-19', '30.00', '30.50', '31.00', '29.80', '1234567')],
    }), 'sh688001', 'day');

    expect(bars[0]?.volume).toBe(1234567);
    expect(bars[0]?.quoteVolume).toBe(1234567 * 30.5);
  });

  it('科创板的份额（588）仍是手，成交额照乘 100', () => {
    const bars = parseDaily(envelope('sh588000', {
      qfqday: [day('2026-10-19', '1.00', '1.02', '1.03', '0.99', '5000')],
    }), 'sh588000', 'day');

    expect(bars[0]?.quoteVolume).toBe(5000 * 100 * 1.02);
  });

  it('相邻两根满足「前收 = 后开」', () => {
    const bars = parseDaily(envelope('sh600519', {
      qfqday: [day('2026-10-19', '1322.50', '1324.97'), day('2026-10-20', '1324.97', '1331.88')],
    }), 'sh600519', 'day');
    expect(bars[1]?.open).toBe(bars[0]?.close);
  });

  it('周/月线读 qfqweek / qfqmonth', () => {
    const week = parseDaily(envelope('sh600519', { qfqweek: [day('2026-10-16')] }), 'sh600519', 'week');
    const month = parseDaily(envelope('sh600519', { qfqmonth: [day('2026-09-30')] }), 'sh600519', 'month');
    expect(week[0]?.time).toBe(Date.parse('2026-10-16T00:00:00Z'));
    expect(month[0]?.time).toBe(Date.parse('2026-09-30T00:00:00Z'));
  });

  it('复权 key 按请求选:同时有 qfqday 与 hfqday 时 hfq 不能读到 qfq 的价', () => {
    const payload = envelope('sh600519', {
      qfqday: [day('2026-10-20', '1.00', '1.10', '1.20', '0.90', '100')],
      hfqday: [day('2026-10-20', '1000.00', '1100.00', '1200.00', '900.00', '100')],
    });
    expect(parseTencent(payload, 'qfq')[0]!.close).toBe(1.1);
    expect(parseTencent(payload, 'hfq')[0]!.close).toBe(1100);
  });

  it('请求 hfq 但上游只给了裸 day(从未除权的标的)→ 退回 day,不报错', () => {
    const payload = envelope('sh000001', { day: [day('2026-10-20')] });
    expect(parseTencent(payload, 'hfq')).toHaveLength(1);
  });

  it('没有 qfq 前缀时退回 day / week / month(指数就是这样)', () => {
    const bars = parseDaily(envelope('sh000001', { day: [day('2026-10-20', '3718.44', '3735.37')] }), 'sh000001', 'day');
    expect(bars[0]?.close).toBe(3735.37);
    // qfqday 存在但不是数组:仍然退回 day。
    const mixed = parseDaily(envelope('sh600519', { qfqday: 'nope', day: [day('2026-10-20')] }), 'sh600519', 'day');
    expect(mixed[0]?.time).toBe(Date.parse('2026-10-20T00:00:00Z'));
  });

  it('乱序、重复:按时间升序且同一时间留最后一条', () => {
    const bars = parseDaily(envelope('sh600519', {
      qfqday: [day('2026-10-20', '1', '2'), day('2026-10-18', '1', '3'), day('2026-10-20', '1', '4')],
    }), 'sh600519', 'day');
    expect(bars.map((bar) => bar.time)).toEqual([
      Date.parse('2026-10-18T00:00:00Z'),
      Date.parse('2026-10-20T00:00:00Z'),
    ]);
    expect(bars[1]?.close).toBe(4);
  });

  it('非 0 code 带 msg 报错', () => {
    expect(() => parseDaily(envelope('sh600519', {}, 1), 'sh600519', 'day'))
      .toThrow(/code=1.*boom/);
    expect(() => parseDaily({ code: 1, data: { sh600519: {} } }, 'sh600519', 'day'))
      .toThrow(/code=1/);
  });

  it('缺 data / 缺 symbol 报可读错误', () => {
    expect(() => parseDaily([], 'sh600519', 'day')).toThrow(/不是对象/);
    expect(() => parseDaily({ code: 0 }, 'sh600519', 'day')).toThrow(/腾讯没有数据/);
    expect(() => parseDaily(envelope('sh600519', null), 'sh600519', 'day')).toThrow(/没有 sh600519 的数据/);
    // 上游明确不认识这个代码:`qt[symbol]` 是空数组。
    expect(() => parseDaily(
      envelope('sh600519', { qfqday: [], qt: { sh600519: [] } }),
      'sh600519',
      'day',
    )).toThrow(/代码可能不存在/);
  });

  it('代码存在但区间没有交易日 → 空数组,不是错误', () => {
    /*
     * Vela 的回溯分页会一直往上市日之前请求;那一页返回 `qfqday: []` 是正常终止,
     * 变成异常会把已画出的整批 K 线一起丢掉(2026-11-14:688836 的日线只剩 1 根)。
     */
    expect(parseDaily(
      envelope('sh688836', { day: [], qt: { sh688836: ['1', '宇树科技-W', '688836'] } }),
      'sh688836',
      'day',
    )).toEqual([]);
    expect(parseDaily(
      envelope('sh600519', { qfqday: [], qt: { sh600519: ['1', '贵州茅台', '600519'] } }),
      'sh600519',
      'day',
    )).toEqual([]);
  });

  it('缺列 / 非数 / 坏日期都抛错,不补 0', () => {
    expect(() => parseDaily(envelope('sh600519', { qfqday: [['2026-10-20', '1', '2']] }), 'sh600519', 'day'))
      .toThrow(/第 0 行/);
    expect(() => parseDaily(envelope('sh600519', { qfqday: ['not-an-array'] }), 'sh600519', 'day'))
      .toThrow(/第 0 行不是数组/);
    expect(() => parseDaily(envelope('sh600519', { qfqday: [['2026-10-20', '1', '2', '3', '4', '-']] }), 'sh600519', 'day'))
      .toThrow(/volume/);
    expect(() => parseDaily(envelope('sh600519', { qfqday: [['not-a-date', '1', '2', '3', '4', '5']] }), 'sh600519', 'day'))
      .toThrow(/日期/);
    expect(() => parseDaily(envelope('sh600519', { qfqday: [['2026-13-45', '1', '2', '3', '4', '5']] }), 'sh600519', 'day'))
      .toThrow(/日期/);
  });
});

describe('parseMinute', () => {
  it('按北京时间解析,列序是 [open, close, high, low, volume]', () => {
    const bars = parseMinute(envelope('sh600519', {
      m5: [
        ['202610201455', '1331.99', '1331.48', '1332.98', '1328.01', '1877.00', {}, '1.50'],
        ['202610201500', '1330.00', '1331.88', '1331.99', '1328.01', '2274.00', {}, '1.82'],
      ],
    }), 'sh600519', 'm5');

    expect(bars.map((bar) => bar.time)).toEqual([
      Date.parse('2026-10-20T14:55:00+08:00'),
      Date.parse('2026-10-20T15:00:00+08:00'),
    ]);
    expect(bars[1]).toEqual({
      time: Date.parse('2026-10-20T15:00:00+08:00'),
      open: 1330,
      close: 1331.88,
      high: 1331.99,
      low: 1328.01,
      volume: 2274,
    });
  });

  it('乱序去重', () => {
    const bars = parseMinute(envelope('sh600519', {
      m1: [
        ['202610201500', '1', '2', '3', '0.5', '10'],
        ['202610201459', '1', '1.5', '2', '0.5', '8'],
        ['202610201500', '1', '2.5', '3', '0.5', '11'],
      ],
    }), 'sh600519', 'm1');
    expect(bars.map((bar) => bar.close)).toEqual([1.5, 2.5]);
  });

  it('缺分钟数组报错;空数组按 qt 区分未知代码与空区间', () => {
    expect(() => parseMinute(envelope('sh600519', {}), 'sh600519', 'm5')).toThrow(/没有 sh600519/);
    expect(() => parseMinute(
      envelope('sh600519', { m5: [], qt: { sh600519: [] } }),
      'sh600519',
      'm5',
    )).toThrow(/代码可能不存在/);
    expect(parseMinute(
      envelope('sh600519', { m5: [], qt: { sh600519: ['1', '贵州茅台', '600519'] } }),
      'sh600519',
      'm5',
    )).toEqual([]);
  });

  it('坏时间戳 / 坏数字报错', () => {
    expect(() => parseMinute(envelope('sh600519', { m5: [['2026', '1', '2', '3', '4', '5']] }), 'sh600519', 'm5'))
      .toThrow(/第 0 行/);
    expect(() => parseMinute(envelope('sh600519', { m5: [['202610201500', '', '2', '3', '4', '5']] }), 'sh600519', 'm5'))
      .toThrow(/open/);
    expect(() => parseMinute(envelope('sh600519', { m5: [[123, '1', '2', '3', '4', '5']] }), 'sh600519', 'm5'))
      .toThrow(/时间/);
    expect(() => parseMinute(envelope('sh600519', { m5: [['202613451500', '1', '2', '3', '4', '5']] }), 'sh600519', 'm5'))
      .toThrow(/时间/);
    expect(() => parseMinute(envelope('sh600519', { m5: [['202610201500', '1', '2']] }), 'sh600519', 'm5'))
      .toThrow(/不足 6 列/);
  });
});
