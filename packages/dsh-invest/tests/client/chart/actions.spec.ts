/**
 * 客户端唯一的动作:`chart.screenshot`。
 *
 * 其余 `chart.*` 动作已经搬到宿主侧(见 `tests/host/charts/actions.spec.ts`)——
 * 这里只钉两件事:页面上**只剩**这一个动作,而且它被标成 `render`(没有页面就没有
 * 结果)。投影的用例在 `tests/shared/chart-projection.spec.ts`。
 *
 * @module tests/client/chart/actions
 */

import { describe, expect, it } from 'vitest';
import { actionError, registerChartActions } from '../../../src/client/chart/actions.ts';
import { createFakeController } from './fake.ts';
import type { ChartController } from '../../../src/client/chart/controller.ts';
import { createActionRegistry } from '../../../src/shared/actions/registry.ts';
import { chartContributionRegistry } from '../../../src/client/chart/contributions/registry.ts';
import type { IndicatorBar } from '../../../src/shared/indicator/engine.ts';

/** 两根 bar;截图本身不用数据,但控制器需要一份状态。 */
const BARS: IndicatorBar[] = [
  { time: 1000, open: 1, high: 2, low: 1, close: 2 },
  { time: 2000, open: 2, high: 3, low: 2, close: 3 },
];

/** 造一个注册好动作的套件。 */
function harness(options: { controller?: ChartController } = {}) {
  const actions = createActionRegistry();
  const controller = options.controller ?? createFakeController({ bars: BARS });
  let current: ChartController | undefined = controller;
  const dispose = registerChartActions({ actions, controller: () => current });
  const run = async (name: string, args: unknown): Promise<unknown> => {
    const action = actions.get(name);
    if (action === undefined) throw new Error(`没有动作 ${name}`);
    return action.run(args, {});
  };
  return {
    actions,
    controller,
    run,
    dispose,
    /** 让控制器「消失」:页面还没挂载/已卸载。 */
    unmount: () => { current = undefined; },
  };
}

describe('客户端动作清单', () => {
  it('只剩截图一条,并且标成 render', () => {
    const { actions } = harness();
    const list = actions.list();
    expect(list.map((action) => action.name)).toEqual(['chart.screenshot']);
    expect(list[0]).toMatchObject({
      side: 'client',
      class: 'render',
      autoOpen: 'chart',
      idempotency: 'pure',
      timeoutMs: 20000,
    });
    expect(list[0]?.args).toEqual({ type: 'object' });
  });

  it('disposer 注销它', () => {
    const { actions, dispose } = harness();
    expect(actions.list()).toHaveLength(1);
    dispose();
    expect(actions.list()).toEqual([]);
  });
});

describe('chart.screenshot', () => {
  it('返回控制器的 PNG data URL', async () => {
    const { run, controller } = harness();
    const result = await run('chart.screenshot', {});
    expect(result).toMatchObject({
      dataUrl: expect.stringMatching(/^data:image\/png;base64,/),
    });
    expect((controller as ReturnType<typeof createFakeController>).calls.screenshot).toBe(1);
  });

  it('渲染器不支持时是可重试的 ui-not-ready', async () => {
    const controller = createFakeController({ bars: BARS });
    controller.screenshot = () => null;
    const { run } = harness({ controller });
    await expect(run('chart.screenshot', {})).rejects.toMatchObject({ code: 'ui-not-ready' });
  });

  it('控制器还没挂载 → ui-not-ready(可重试,不是 client-unavailable)', async () => {
    const { run, unmount } = harness();
    unmount();
    await expect(run('chart.screenshot', {})).rejects.toMatchObject({ code: 'ui-not-ready' });
  });
});

describe('actionError', () => {
  it('带上失败码与 revision', () => {
    const error = actionError('stale-revision', '撞车了', 7);
    expect(error.code).toBe('stale-revision');
    expect(error.revision).toBe(7);
    expect(error.message).toBe('撞车了');
  });

  it('没有 revision 时不伪造一个', () => {
    expect('revision' in actionError('bad-args', 'x')).toBe(false);
  });
});

describe('图表 Agent 动作贡献', () => {
  it('注册进本页的动作表，并把当前 ChartApi 交给贡献', async () => {
    const dispose = chartContributionRegistry.agentAction({
      id: 'dsh-invest-test:indicator-list',
      name: 'chart.indicator_list',
      title: '列指标',
      args: { type: 'object' },
      class: 'headless',
      async run(_args, api) {
        return { symbol: api.symbol, handles: api.indicators.handles().length };
      },
    });
    try {
      const controller = createFakeController({ bars: BARS });
      controller.agentApi = () => ({ symbol: 'BINANCE:BTCUSDT', indicators: { handles: () => [] } } as never);
      const { actions, run } = harness({ controller });
      expect(actions.list().map((action) => action.name)).toEqual(['chart.screenshot', 'chart.indicator_list']);
      expect(await run('chart.indicator_list', {})).toEqual({ symbol: 'BINANCE:BTCUSDT', handles: 0 });
    } finally {
      dispose();
    }
  });
});
