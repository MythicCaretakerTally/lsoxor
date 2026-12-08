// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
import { describe, expect, it } from 'vitest';
import { classifyTushareError, errorOfApiCode, errorOfStatus, TushareError } from '../src/host/errors.ts';
import { numberOf, optionalNumberOf, tableOf } from '../src/host/parse.ts';
import { createTushareClient } from '../src/host/http.ts';
import { portOf, apiErrorEnvelope, okEnvelope } from './helpers.ts';

describe('tushare 解析', () => {
  it('数字接受有限数与数字字符串，0 是合法值', () => {
    expect(numberOf(10.5, 'close')).toBe(10.5);
    expect(numberOf('10.5', 'close')).toBe(10.5);
    expect(numberOf(0, 'vol')).toBe(0);
    expect(numberOf('0', 'vol')).toBe(0);
  });

  it('空串 / null / 缺列 / NaN 都抛错，不补 0', () => {
    for (const bad of ['', '  ', null, undefined, '-', 'abc', Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(() => numberOf(bad, 'close')).toThrow(TushareError);
    }
  });

  it('选填数字：缺失是 undefined，有值就必须是有限数', () => {
    expect(optionalNumberOf(undefined, 'vol')).toBeUndefined();
    expect(optionalNumberOf(null, 'vol')).toBeUndefined();
    expect(optionalNumberOf('', 'vol')).toBeUndefined();
    expect(optionalNumberOf('7', 'vol')).toBe(7);
    expect(() => optionalNumberOf('x', 'vol')).toThrow(TushareError);
  });

  it('data 为 null 是空表，不是错误', () => {
    expect(tableOf(null, 'daily')).toEqual({ fields: [], rows: [] });
    expect(tableOf(undefined, 'daily')).toEqual({ fields: [], rows: [] });
  });

  it('行宽与列名不一致就抛错（否则整行左移，静默全错）', () => {
    expect(() => tableOf({ fields: ['a', 'b'], items: [[1]] }, 'daily')).toThrow(TushareError);
    expect(() => tableOf({ fields: ['a'], items: [[1, 2]] }, 'daily')).toThrow(TushareError);
  });

  it('行折成对象，键就是列名', () => {
    expect(tableOf({ fields: ['ts_code', 'close'], items: [['000001.SZ', 10]] }, 'daily'))
      .toEqual({ fields: ['ts_code', 'close'], rows: [{ ts_code: '000001.SZ', close: 10 }] });
  });
});

describe('tushare 错误码', () => {
  it('业务码 2002 → 权限说明里带这张表自己的积分门槛', () => {
    const error = errorOfApiCode(2002, '没有权限', 'daily');
    expect(error.code).toBe('upstream-error');
    expect(error.message).toContain('120 积分');

    const higher = errorOfApiCode(2002, '没有权限', 'limit_list_d');
    expect(higher.message).toContain('5000 积分');
  });

  it('实测的权限措辞（40203 + 没有接口访问权限）→ 权限说明，不是限流', () => {
    const error = errorOfApiCode(40203, '抱歉，您没有接口(daily)访问权限，权限的具体详情访问：https://tushare.pro/document/1?doc_id=108。', 'daily');
    expect(error.code).toBe('upstream-error');
    expect(error.message).toContain('权限不足');
    expect(error.message).toContain('120 积分');
    // 不拼出「。。」
    expect(error.message).not.toContain('。。');
  });

  it('「每分钟」措辞 → rate-limited（不靠猜码）', () => {
    expect(errorOfApiCode(40203, '您每分钟最多访问该接口50次', 'daily').code).toBe('rate-limited');
    expect(errorOfApiCode(12345, '访问太频繁，请稍后重试', 'daily').code).toBe('rate-limited');
  });

  it('其余业务码原样带进 upstream-error', () => {
    const error = errorOfApiCode(40001, '参数 ts_code 不正确', 'daily');
    expect(error.code).toBe('upstream-error');
    expect(error.message).toContain('40001');
    expect(error.message).toContain('参数 ts_code 不正确');
  });

  it('HTTP 状态映射：429 → rate-limited，其余 upstream-error', () => {
    expect(errorOfStatus(429, 'daily').code).toBe('rate-limited');
    expect(errorOfStatus(500, 'daily').code).toBe('upstream-error');
    expect(errorOfStatus(403, 'daily').code).toBe('upstream-error');
  });

  it('classifyError 只给闭集里的值；bad-args 折成 not-covered', () => {
    expect(classifyTushareError(new TushareError('rate-limited', ''))).toBe('rate-limited');
    expect(classifyTushareError(new TushareError('not-covered', ''))).toBe('not-covered');
    expect(classifyTushareError(new TushareError('upstream-error', ''))).toBe('upstream-error');
    expect(classifyTushareError(new TushareError('bad-args', ''))).toBe('not-covered');
    expect(classifyTushareError(new Error('boom'))).toBeUndefined();
  });
});

describe('tushare 客户端', () => {
  it('串行：前一次没回来，后一次不发', async () => {
    const order: number[] = [];
    let release: () => void = () => { /* 在 handler 里被换成实际的 resolve */ };
    const port = portOf(async (call) => {
      order.push(call.api === 'daily' ? 1 : 2);
      if (call.api === 'daily') {
        await new Promise<void>((resolve) => { release = resolve; });
      }
      return okEnvelope(['ts_code'], [['000001.SZ']]);
    });
    const client = createTushareClient({});
    const first = client.call(port, { api: 'daily', token: 't' });
    const second = client.call(port, { api: 'weekly', token: 't' });
    // 第二次还没发出去（第一次卡在 await 里）。
    await Promise.resolve();
    expect(order).toEqual([1]);
    release();
    await Promise.all([first, second]);
    expect(order).toEqual([1, 2]);
  });

  it('一次失败不会堵住后面（队列尾总是 settled）', async () => {
    let count = 0;
    const port = portOf(() => {
      count += 1;
      return count === 1 ? apiErrorEnvelope(40001, '第一发失败') : okEnvelope(['ts_code'], [['000001.SZ']]);
    });
    const client = createTushareClient({});
    await expect(client.call(port, { api: 'daily', token: 't' })).rejects.toBeInstanceOf(TushareError);
    await expect(client.call(port, { api: 'weekly', token: 't' })).resolves.toEqual({
      fields: ['ts_code'],
      rows: [{ ts_code: '000001.SZ' }],
    });
  });

  it('没有 token 就不发请求', async () => {
    const port = portOf(() => okEnvelope(['ts_code'], []));
    const client = createTushareClient({});
    await expect(client.call(port, { api: 'daily' })).rejects.toBeInstanceOf(TushareError);
    expect(port.calls).toHaveLength(0);
  });
});
