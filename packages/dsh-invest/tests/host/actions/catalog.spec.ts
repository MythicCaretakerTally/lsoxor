// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 动作目录宿主模块：wire 类型、参数键、outcome、工具注册包装、痕迹环与 catalog source。
 *
 * 钉的是**读侧与写入侧**：无 session 时不能借用别的页面、业务拒绝不能画成成功、
 * 痕迹只留键名不留值、重启后的空态靠 `since` 区分。
 * @module tests/host/actions/catalog
 */

import { describe, expect, test } from 'vitest';
import { createActionRegistry } from '../../../src/shared/actions/registry.ts';
import { registerExecutorBridgeActions } from '../../../src/host/trading/executor-actions.ts';
import {
  ACTION_ARG_KEY_LIMIT,
  ACTION_TRACE_CAPACITY,
  actionDetailOf,
  argKeysOf,
  createActionCatalogSource,
  payloadPreviewOf,
  traceOutcomeOf,
  withActionTrace,
  type ActionTrace,
} from '../../../src/host/actions/catalog.ts';
import type { ActionManifest } from '../../../src/host/actions/broker.ts';
import type { InvestAction, InvestActionInfo } from '../../../src/shared/actions.ts';
import type { InvestActionToolDefinition, ToolsLike } from '../../../src/host/actions/tool.ts';

function hostAction(name: string): InvestAction {
  return {
    name, side: 'host', title: name, idempotency: 'pure',
    args: { type: 'object', required: ['q'], properties: { q: { type: 'string' } } },
    run: async () => ({}),
  };
}

function manifestOf(actions: ActionManifest['actions']): ActionManifest {
  return { actions, client: { connected: true, paths: ['chart'], path: 'chart', sessionId: 's1' }, indicatorEngines: [] };
}

function trace(action: string, sessionId?: string): ActionTrace {
  return { at: 1, action, meta: false, outcome: 'ok', ms: 1, ...(sessionId === undefined ? {} : { sessionId }), argKeys: [] };
}

describe('action catalog module', () => {
  test('argKeysOf keeps sorted action-arg keys only', () => {
    expect(argKeysOf({ b: 'secret', a: 1 })).toEqual(['a', 'b']);
    expect(argKeysOf(undefined)).toEqual([]);
    expect(argKeysOf('x')).toEqual([]);
    expect(JSON.stringify(argKeysOf({ apiKey: 'sk-live' }))).not.toContain('sk-live');
    const many = Object.fromEntries(Array.from({ length: 25 }, (_, i) => [`k${String(i).padStart(2, '0')}`, i]));
    expect(argKeysOf(many)).toHaveLength(ACTION_ARG_KEY_LIMIT);
    expect(argKeysOf({ ['x'.repeat(80)]: 1 })[0]).toHaveLength(40);
  });

  test('executor bridge actions are in the host catalog', () => {
    const registry = createActionRegistry();
    registerExecutorBridgeActions(registry, async () => ({}) as never);
    const names = createActionCatalogSource({ hostActions: registry }).catalog().actions.map((action) => action.name);
    expect(names).toEqual(expect.arrayContaining([
      'executor.sessions',
      'executor.snapshot',
      'executor.actions',
      'executor.submit',
    ]));
  });

  test('canonical detail matches tool.actionDetailOf when that export exists', async () => {
    const fixtures: InvestActionInfo[] = [
      { name: 'a.default', side: 'host', title: 'a', idempotency: 'pure', args: { type: 'object', required: ['x'], properties: { x: { default: 7 } } } },
      { name: 'a.enum', side: 'host', title: 'a', idempotency: 'pure', args: { type: 'object', required: ['x'], properties: { x: { enum: ['buy', 'sell'] } } } },
      { name: 'a.none', side: 'host', title: 'a', idempotency: 'pure', args: { type: 'object' } },
      { name: 'a.array', side: 'host', title: 'a', idempotency: 'pure', timeoutMs: 1000, args: { type: 'object', required: ['items'], properties: { items: { type: 'array' } } } },
    ];
    // 金样本先钉住 canonical 版本本身(committed 树里 tool 还没有这个导出)。
    expect(actionDetailOf(fixtures[0]!)).toEqual({ ...fixtures[0], example: { name: 'a.default', args: { x: 7 } } });
    expect(actionDetailOf(fixtures[1]!)).toEqual({ ...fixtures[1], example: { name: 'a.enum', args: { x: 'buy' } } });
    expect(actionDetailOf(fixtures[2]!)).toEqual({ ...fixtures[2] });
    expect(actionDetailOf(fixtures[3]!)).toEqual({ ...fixtures[3], example: { name: 'a.array', args: { items: [] } } });

    const tool = await import('../../../src/host/actions/tool.ts') as unknown as {
      readonly actionDetailOf?: (action: InvestActionInfo) => unknown;
    };
    // tool.ts 里的 view_action 改动由另一位 agent 持有;导出出现时才做对照，
    // 出现后两边必须一致，否则界面详情会和模型看到的定义分叉。
    if (tool.actionDetailOf === undefined) return;
    for (const fixture of fixtures) {
      expect(actionDetailOf(fixture)).toEqual(tool.actionDetailOf(fixture));
    }
  });

  test('outcome reflects the business result, not just the tool result', () => {
    expect(traceOutcomeOf({ ok: true, result: { done: true } })).toEqual({ outcome: 'ok' });
    expect(traceOutcomeOf({ ok: true, result: { ok: false, code: 'bad-args', message: 'no' } }))
      .toEqual({ outcome: 'rejected', code: 'bad-args' });
    expect(traceOutcomeOf({ ok: false, code: 'timeout', message: 'slow', retryable: false }))
      .toEqual({ outcome: 'failed', code: 'timeout' });
  });

  test('withActionTrace wraps execute, records meta and missing names', async () => {
    const traces: ActionTrace[] = [];
    const registered: InvestActionToolDefinition[] = [];
    const inner: ToolsLike = { register(tool) { registered.push(tool); return () => undefined; } };
    const tools = withActionTrace(inner, (entry) => traces.push(entry));
    const definition: InvestActionToolDefinition = {
      name: 'invest_action', description: '', parameters: {}, output: { schema: {}, render: () => [] },
      execute: async (args) => {
        const name = typeof args === 'object' && args !== null ? (args as { name?: unknown }).name : undefined;
        return name === ''
          ? { ok: false, code: 'bad-args', message: '缺少动作名 name', retryable: false }
          : { ok: true, result: { done: true } };
      },
    };
    tools.register(definition);
    await registered[0]!.execute({ name: 'host.echo', args: { b: 2, a: 1 } }, { agent: { session: { id: 's1' } } });
    await registered[0]!.execute({ name: 'list_actions', args: { query: 'chart' } });
    await registered[0]!.execute({ name: '' });
    expect(traces[0]).toMatchObject({ action: 'host.echo', meta: false, outcome: 'ok', sessionId: 's1', argKeys: ['a', 'b'] });
    expect(traces[1]).toMatchObject({ action: 'list_actions', meta: true, argKeys: ['query'] });
    expect(traces[2]).toMatchObject({ action: '(no name)', outcome: 'failed', code: 'bad-args' });
    expect(traces[0]?.payload).toContain('"a":1');
    expect(payloadPreviewOf({ apiKey: 'sk-live', qty: 1 })).toContain('***');
    expect(payloadPreviewOf({ apiKey: 'sk-live' })).not.toContain('sk-live');
    expect(payloadPreviewOf({ account: { token: 'nested-secret', qty: 1 } })).not.toContain('nested-secret');
    expect(payloadPreviewOf({ text: 'x'.repeat(400) })!.length).toBeLessThanOrEqual(280);
  });

  test('no session id is host-only even after binding a manifest', () => {
    const registry = createActionRegistry();
    registry.register(hostAction('host.echo'));
    const source = createActionCatalogSource({ hostActions: registry, now: () => 7 });
    source.bindClientManifest(() => manifestOf([
      { name: 'host.echo', side: 'host', title: 'echo', args: {}, idempotency: 'pure' },
      { name: 'chart.get_state', side: 'client', title: 'state', args: {}, idempotency: 'pure' },
    ]));
    const payload = source.catalog();
    expect(payload.client.connected).toBe(false);
    expect(payload.actions.map((action) => action.name)).toEqual(['host.echo']);
    expect(payload.actions[0]?.example).toEqual({ name: 'host.echo', args: { q: '<string>' } });
  });

  test('a session uses the bound manifest; a throw falls back host-only', () => {
    const registry = createActionRegistry();
    registry.register(hostAction('host.echo'));
    const source = createActionCatalogSource({ hostActions: registry });
    source.bindClientManifest(() => manifestOf([
      { name: 'host.echo', side: 'host', title: 'echo', args: {}, idempotency: 'pure' },
      { name: 'chart.get_state', side: 'client', title: 'state', args: {}, idempotency: 'pure' },
    ]));
    expect(source.catalog('s1').actions.map((action) => action.name)).toEqual(['host.echo', 'chart.get_state']);
    expect(source.catalog('s1').client).toMatchObject({ connected: true, path: 'chart' });
    source.bindClientManifest(() => { throw new Error('no'); });
    expect(source.catalog('s1').client.connected).toBe(false);
    expect(source.catalog('s1').actions.map((action) => action.name)).toEqual(['host.echo']);
  });

  test('traces are newest-first, bounded and session-filtered', () => {
    const registry = createActionRegistry();
    const source = createActionCatalogSource({ hostActions: registry, now: () => 99 });
    for (const name of ['a.one', 'a.two', 'a.three']) source.trace(trace(name, 's1'));
    source.trace(trace('b.one', 's2'));
    expect(source.traces().since).toBe(99);
    expect(source.traces().traces.map((entry) => entry.action)).toEqual(['b.one', 'a.three', 'a.two', 'a.one']);
    expect(source.traces({ sessionId: 's1' }).total).toBe(3);
    expect(source.traces({ limit: 1 }).traces).toHaveLength(1);
    for (let i = 0; i < ACTION_TRACE_CAPACITY + 5; i += 1) source.trace(trace(`x.${i}`));
    expect(source.traces().total).toBe(ACTION_TRACE_CAPACITY);
  });
});
