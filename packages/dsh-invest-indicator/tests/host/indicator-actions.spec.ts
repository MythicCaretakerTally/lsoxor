// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * indicator.* 与 executor.indicator_attach。
 */

import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createIndicatorStore } from '../../src/host/store.ts';
import { registerIndicatorActions } from '../../src/host/actions.ts';
import type { CandidateAction, IndicatorActionRegistry } from '../../src/host/action-types.ts';

const dirs: string[] = [];
const stores: ReturnType<typeof createIndicatorStore>[] = [];

afterEach(async () => {
  for (const store of stores.splice(0)) store.close();
  await Promise.all(dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

async function setup(): Promise<{ registry: IndicatorActionRegistry; store: ReturnType<typeof createIndicatorStore> }> {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-indicator-actions-'));
  dirs.push(dir);
  const store = createIndicatorStore({
    file: join(dir, 'indicators.sqlite'),
    env: { DSH_E2E_ALLOW_LOOPBACK_SOURCES: '1', DSH_INVEST_INDICATOR_OFFICIAL_INDEX: new URL('../fixtures/official/index.json', import.meta.url).pathname } as NodeJS.ProcessEnv,
  });
  stores.push(store);
  const actions = new Map<string, CandidateAction>();
  const registry: IndicatorActionRegistry = {
    register(action) { actions.set(action.name, action); return () => actions.delete(action.name); },
    get(name) { return actions.get(name); },
  };
  registerIndicatorActions(registry, { store: () => store, warn: () => {} });
  return { registry, store };
}

describe('指标库 Agent 动作', () => {
  it('search 默认目录，get 返回源码', async () => {
    const { registry } = await setup();
    const search = registry.get('indicator.search');
    expect(search).toBeDefined();
    const result = await search!.run({ q: 'ema', limit: 5 }) as { items: { id: string; title: string }[] };
    expect(result.items.length).toBeGreaterThan(0);
    const get = registry.get('indicator.get');
    const source = await get!.run({ id: result.items[0]!.id }) as { source: string; sourceHash: string };
    expect(source.source).toContain('//@version=6');
    expect(source.sourceHash).toHaveLength(64);
  });

  it('executor.indicator_attach 复用 script.write 并带来源 hash', async () => {
    const { registry, store } = await setup();
    const id = store.saveMy({
      title: 'E2E 挂载', family: 'trend', overlay: true, pine: '//@version=6\nplot(close)', scope: 'global',
    });
    const submit = vi.fn(async (args: unknown) => ({ result: { scriptId: 'scr_1', digest: 'd1', chars: 7 } }));
    registry.register({
      name: 'executor.actions', side: 'host', title: 'actions', args: {}, idempotency: 'pure',
      run: async () => ({ target: { kind: 'compose', pluginId: 'pine', mode: 'paper' } }),
    });
    registry.register({
      name: 'executor.submit', side: 'host', title: 'submit', args: {}, idempotency: 'mutable',
      run: submit,
    });
    const attach = registry.get('executor.indicator_attach');
    const result = await attach!.run({ executorSessionId: 'es_1', indicatorId: id }) as {
      attached: boolean; name: string; scriptId?: string; digest?: string; chars?: number;
    };
    expect(result.attached).toBe(true);
    expect(result.name).toBe('E2E 挂载');
    expect(result).toMatchObject({ scriptId: 'scr_1', digest: 'd1', chars: 7 });
    expect(submit).toHaveBeenCalledWith(expect.objectContaining({
      executorSessionId: 'es_1', name: 'script.write', target: expect.objectContaining({ kind: 'compose' }),
      args: expect.objectContaining({ indicatorId: id, title: 'E2E 挂载', script: '//@version=6\nplot(close)' }),
    }), undefined);
  });

  it('indicator.attach_strategy 写策略模板而不是会话', async () => {
    const { registry, store } = await setup();
    const id = store.saveMy({
      title: '策略指标', family: 'trend', overlay: true, pine: '//@version=6\nplot(close)', scope: 'global',
    });
    const setSignal = vi.fn(async () => ({ path: 'signals/x.pine' }));
    registry.register({
      name: 'strategy.signal.set', side: 'host', title: 'set', args: {}, idempotency: 'mutable',
      run: setSignal,
    });
    const attach = registry.get('indicator.attach_strategy');
    const result = await attach!.run({ strategyId: 'st_1', indicatorId: id }) as { attached: boolean; strategyId: string };
    expect(result).toMatchObject({ attached: true, strategyId: 'st_1' });
    expect(setSignal).toHaveBeenCalledWith(expect.objectContaining({
      strategyId: 'st_1', script: '//@version=6\nplot(close)',
    }), undefined);
  });

  it('attach 指定不存在的 plot 回 plot-not-found', async () => {
    const { registry, store } = await setup();
    const id = store.saveMy({
      title: '无 plot', family: 'trend', overlay: true, pine: '//@version=6\nplot(close)', scope: 'global',
    });
    registry.register({
      name: 'executor.actions', side: 'host', title: 'actions', args: {}, idempotency: 'pure',
      run: async () => ({ target: { kind: 'compose' } }),
    });
    registry.register({
      name: 'executor.submit', side: 'host', title: 'submit', args: {}, idempotency: 'mutable',
      run: async () => ({}),
    });
    const attach = registry.get('executor.indicator_attach');
    await expect(attach!.run({ executorSessionId: 'es_1', indicatorId: id, plot: 'missing' }))
      .rejects.toMatchObject({ code: 'plot-not-found' });
  });
});
