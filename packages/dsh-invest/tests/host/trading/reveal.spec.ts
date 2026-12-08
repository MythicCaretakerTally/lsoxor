// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 创建执行会话之后「该自动打开哪一页」的判据。
 *
 * 两个创建入口返回的形状不同（JSONL 视图 / 旧动作结果），而回测没有整页。这个
 * helper 是唯一把这些差异收在一处的地方，错了的表现是「创建成功但窗口翻开一个
 * 读不到的页面」—— 比不打开更糟。
 * @module tests/host/trading/reveal
 */

import { describe, expect, test } from 'vitest';
import { executorSessionViewOf } from '../../../src/host/trading/reveal.ts';
import { EXECUTOR_SESSION_PAGE } from '../../../src/shared/pages.ts';

describe('executorSessionViewOf', () => {
  test('executor.create 的 JSONL 视图 → 执行会话整页', () => {
    expect(executorSessionViewOf({
      executorSessionId: 'es_1',
      title: 'BTC 网格',
      status: 'running',
    })).toEqual({
      kind: EXECUTOR_SESSION_PAGE,
      params: { executorSessionId: 'es_1' },
      title: 'BTC 网格',
    });
  });

  test('session.create 的旧形状用 id / name;paper 也要打开', () => {
    expect(executorSessionViewOf({
      id: 'es_2',
      slug: 'es_2',
      name: '突破策略',
      execution: { kind: 'paper', accounts: [] },
    })).toEqual({
      kind: EXECUTOR_SESSION_PAGE,
      params: { executorSessionId: 'es_2' },
      title: '突破策略',
    });
  });

  test('回测没有整页,不把窗口翻走', () => {
    expect(executorSessionViewOf({
      id: 'bt_1', name: '回测', execution: { kind: 'backtest', initialCash: 1000 },
    })).toBeUndefined();
  });

  test('没有 id / 结果不是对象时无视图', () => {
    expect(executorSessionViewOf({ title: 'x' })).toBeUndefined();
    expect(executorSessionViewOf(null)).toBeUndefined();
    expect(executorSessionViewOf([])).toBeUndefined();
    expect(executorSessionViewOf('es_1')).toBeUndefined();
  });

  test('动作没成功(ok:false)时不翻窗口', () => {
    expect(executorSessionViewOf({ ok: false, executorSessionId: 'es_4' })).toBeUndefined();
  });

  test('标题缺省时只带 id(页面栈自己回退)', () => {
    expect(executorSessionViewOf({ executorSessionId: 'es_3' })).toEqual({
      kind: EXECUTOR_SESSION_PAGE,
      params: { executorSessionId: 'es_3' },
    });
  });
});
