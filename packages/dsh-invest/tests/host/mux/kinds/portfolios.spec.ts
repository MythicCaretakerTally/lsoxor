/**
 * 组合 kind：只收 workspace，身份含工作区；变更驱动，不含刷新节奏。
 * @module tests/host/mux/kinds/portfolios
 */

import { describe, expect, test } from 'vitest';
import {
  createPortfoliosDeltaProjector,
  createPortfoliosPlanner,
  normalizePortfoliosKey,
  PORTFOLIOS_KIND_INFO,
} from '../../../../src/host/mux/kinds/portfolios.ts';
import type { MuxOpenRequest, MuxSink } from '../../../../src/host/mux/server.ts';
import { createPortfolioSubscription } from '../../../../src/host/trading/portfolio-stream.ts';

function recorder(): { sink: MuxSink; frames: unknown[]; statuses: string[]; errors: string[] } {
  const frames: unknown[] = [];
  const statuses: string[] = [];
  const errors: string[] = [];
  return {
    frames,
    statuses,
    errors,
    sink: {
      push(payload) {
        frames.push(payload);
        return true;
      },
      status(state) { statuses.push(state); },
      error(code) { errors.push(code); },
    },
  };
}

function request(key: unknown, sink: MuxSink, sessionId = 's1'): MuxOpenRequest {
  return { kind: 'portfolios', key, sessionId, sink, signal: new AbortController().signal };
}

describe('key 归一', () => {
  test('只保留工作区', () => {
    expect(normalizePortfoliosKey({})).toEqual({});
    expect(normalizePortfoliosKey({ workspace: ' /work/demo ' })).toEqual({ workspace: '/work/demo' });
  });

  test('未知字段与非法值抛 bad-args', () => {
    expect(() => normalizePortfoliosKey([])).toThrow(/key 必须是对象/);
    expect(() => normalizePortfoliosKey({ refreshSec: 5 })).toThrow(/未知字段/);
    expect(normalizePortfoliosKey({ delta: true })).toEqual({ delta: true });
    expect(() => normalizePortfoliosKey({ delta: false })).toThrow(/delta/);
    expect(() => normalizePortfoliosKey({ workspace: '' })).toThrow(/workspace/);
  });
});

describe('增量投影', () => {
  const portfolio = (patch: Record<string, unknown> = {}) => ({
    id: 'acct:paper',
    scope: { kind: 'account', accountId: 'paper' },
    label: 'Paper',
    asOf: 1,
    positions: [
      { instrumentId: 'BTC/USDT', qty: 1, avgPrice: 100, markPrice: 100, notional: 100, unrealizedPnl: 0, weight: 1 },
    ],
    exposure: { net: 100, gross: 100 },
    realizedPnl: 0,
    unrealizedPnl: 0,
    ...patch,
  });

  test('首帧完整；切片变化只带该切片；删除切片走 remove', () => {
    const project = createPortfoliosDeltaProjector();
    const first = project({ portfolios: [portfolio()], failures: [] }) as Record<string, unknown>;
    expect(first).toMatchObject({ seq: 0, failures: [] });
    expect(first['portfolios']).toHaveLength(1);

    const changed = portfolio({ positions: [
      { instrumentId: 'BTC/USDT', qty: 2, avgPrice: 100, markPrice: 100, notional: 200, unrealizedPnl: 0, weight: 1 },
    ] });
    const second = project({ portfolios: [changed], failures: [] }) as Record<string, unknown>;
    expect(second).toMatchObject({ base: 0, seq: 1 });
    expect((second['delta'] as { upsert: unknown[] }).upsert).toHaveLength(1);

    const third = project({ portfolios: [], failures: [] }) as Record<string, unknown>;
    expect(third).toMatchObject({ base: 1, seq: 2 });
    expect((third['delta'] as { remove: string[] }).remove).toEqual(['acct:paper']);
  });

  test('planner 在 delta key 上挂 project', async () => {
    const planner = createPortfoliosPlanner({
      workspaceOf: async () => '/work/demo',
      openSubscription: () => ({ stop() {}, mode: 'stream' }),
    });
    const plain = await planner(request({}, recorder().sink));
    const delta = await planner(request({ delta: true }, recorder().sink));
    expect(plain.project).toBeUndefined();
    expect(typeof delta.project).toBe('function');
  });
});

describe('规划器', () => {
  test('目录项是结构化 key、latest、v1', () => {
    expect(PORTFOLIOS_KIND_INFO).toMatchObject({
      id: 'portfolios',
      key: 'structured',
      delivery: 'latest',
      version: 1,
    });
  });

  test('身份只含工作区；同工作区可共用上游', async () => {
    const planner = createPortfoliosPlanner({
      workspaceOf: async (_sessionId, workspace) => workspace ?? '/work/demo',
      openSubscription: () => ({ stop() {}, mode: 'stream' }),
    });
    const first = await planner(request({}, recorder().sink));
    const second = await planner(request({}, recorder().sink));
    const other = await planner(request({ workspace: '/other' }, recorder().sink));
    expect(first.identity).toBe(second.identity);
    expect(other.identity).not.toBe(first.identity);
    expect(first.identity).toContain('/work/demo');
  });

  test('key 里的 workspace 优先于会话解析', async () => {
    const seen: Array<string | undefined> = [];
    const planner = createPortfoliosPlanner({
      workspaceOf: async (_sessionId, workspace) => {
        seen.push(workspace);
        return workspace ?? '/from-session';
      },
      openSubscription: () => ({ stop() {}, mode: 'stream' }),
    });
    await planner(request({ workspace: '/explicit' }, recorder().sink));
    expect(seen).toEqual(['/explicit']);
  });

  test('拿不到工作区时拒绝', async () => {
    const planner = createPortfoliosPlanner({
      workspaceOf: async () => undefined,
      openSubscription: () => ({ stop() {}, mode: 'stream' }),
    });
    await expect(planner(request({}, recorder().sink))).rejects.toMatchObject({ code: 'bad-args' });
  });

  test('真实订阅把首帧送进 sink', async () => {
    const planner = createPortfoliosPlanner({
      workspaceOf: async () => '/work/demo',
      openSubscription: (input) => createPortfolioSubscription({
        ...input,
        read: async () => ({ portfolios: [], failures: [] }),
      }),
    });
    const rec = recorder();
    const plan = await planner(request({}, rec.sink));
    const handle = await plan.open(rec.sink);
    await new Promise((resolve) => { setTimeout(resolve, 0); });
    expect(rec.frames).toEqual([{ portfolios: [], failures: [] }]);
    handle.stop();
  });

  test('open 把帧/状态/错误接到 sink，并把 stop/refresh 透传', async () => {
    const calls: string[] = [];
    const planner = createPortfoliosPlanner({
      workspaceOf: async () => '/work/demo',
      openSubscription: (input) => {
        input.emit({ portfolios: [], failures: [] }, { asOf: 1 });
        input.status?.('live');
        input.error('upstream-error', 'nope');
        return {
          stop: () => { calls.push('stop'); },
          refresh: () => { calls.push('refresh'); },
          mode: 'stream',
        };
      },
    });
    const rec = recorder();
    const plan = await planner(request({}, rec.sink));
    const handle = await plan.open(rec.sink);
    expect(rec.frames).toEqual([{ portfolios: [], failures: [] }]);
    expect(rec.statuses).toEqual(['live']);
    expect(rec.errors).toEqual(['upstream-error']);
    handle.stop();
    handle.refresh?.();
    expect(calls).toEqual(['stop', 'refresh']);
  });
});
