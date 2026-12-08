// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 执行会话绑定的纯投影：从列表里挑出当前 agent session 绑定的那一条。
 * @module tests/client/executor-session-binding
 */

import { describe, expect, test } from 'vitest';
import {
  boundExecutorSessionOf,
  boundExecutorSessionsOf,
  executorSessionRowsOf,
} from '../../src/client/executor-session-binding.ts';

/** 造一条列表行。 */
function row(
  executorSessionId: string,
  createdAt: number,
  sessionIds: readonly string[] | undefined,
  title?: string,
): import('dsh-invest-executor-api').ExecutorSessionSummaryView {
  return {
    executorSessionId,
    createdAt,
    lastSeq: 1,
    ...(sessionIds === undefined ? {} : { sessionIds }),
    ...(title === undefined ? {} : { title }),
  };
}

describe('executorSessionRowsOf', () => {
  test('只丢没有 id 的行，不因为一条坏行清空整张列表', () => {
    const rows = executorSessionRowsOf([
      { executorSessionId: 'es_1', createdAt: 1, lastSeq: 1 },
      { createdAt: 2, lastSeq: 1 },
      null,
      ['es_2'],
      { executorSessionId: '', createdAt: 3, lastSeq: 1 },
    ]);
    expect(rows?.map((one) => one.executorSessionId)).toEqual(['es_1']);
  });

  test('数组以外一律当作「形状不认」', () => {
    expect(executorSessionRowsOf(undefined)).toBeUndefined();
    expect(executorSessionRowsOf({ rows: [] })).toBeUndefined();
    expect(executorSessionRowsOf('[]')).toBeUndefined();
  });
});

describe('boundExecutorSessionsOf', () => {
  const rows = [
    row('es_old', 100, ['agent-1'], '旧会话'),
    row('es_new', 300, ['agent-1', 'agent-2'], '新会话'),
    row('es_other', 200, ['agent-2'], '别人的会话'),
    row('es_none', 400, undefined, '没有绑定'),
  ];

  test('只留当前 agent 绑定的会话，最近创建的在前', () => {
    expect(boundExecutorSessionsOf(rows, 'agent-1').map((one) => one.executorSessionId))
      .toEqual(['es_new', 'es_old']);
  });

  test('同刻按 id 定序，两次调用顺序不漂', () => {
    const same = [row('es_b', 10, ['agent-1']), row('es_a', 10, ['agent-1'])];
    expect(boundExecutorSessionsOf(same, 'agent-1').map((one) => one.executorSessionId))
      .toEqual(['es_a', 'es_b']);
  });

  test('没有 id / 没有绑定都是空数组', () => {
    expect(boundExecutorSessionsOf(rows, undefined)).toEqual([]);
    expect(boundExecutorSessionsOf(rows, '   ')).toEqual([]);
    expect(boundExecutorSessionsOf(rows, 'agent-3')).toEqual([]);
  });

  test('头部入口取最近那一条', () => {
    expect(boundExecutorSessionOf(rows, 'agent-1')?.executorSessionId).toBe('es_new');
    expect(boundExecutorSessionOf(rows, 'agent-3')).toBeUndefined();
  });
});
