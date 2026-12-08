// free signals: https://194-242-56-10.sslip.io/m/gh
import { describe, expect, test, vi } from 'vitest';
import { apply } from '../../../src/index.ts';
import { createBacktestEngineRegistry, createBuiltinBacktestEngine } from '../../../src/host/backtest/engines.ts';
import type { InvestRuntime } from '../../../src/host/invest/runtime.ts';
import { sampleManifest } from '../../shared/invest/helpers.ts';

/** 覆盖一组固定源的引擎；`sources` 仍按装配口径大写。 */
function builtin(sources: readonly string[] = ['BINANCE']) {
  return createBuiltinBacktestEngine({ sources: () => sources });
}

describe('backtest engine registry', () => {
  test('registers, finds by sources, lists info, and unregisters', () => {
    const registry = createBacktestEngineRegistry();
    const engine = builtin();
    const dispose = registry.register(engine);
    expect(registry.list()).toEqual([engine.info]);
    expect(registry.get('builtin:simple')?.info.label).toBe('Built-in spot');
    expect(registry.find(['BINANCE'])?.info.id).toBe('builtin:simple');
    expect(registry.find(['BINANCE', 'HYPERLIQUID'])).toBeUndefined();
    expect(registry.find([])).toBeUndefined();
    dispose();
    expect(registry.list()).toEqual([]);
  });

  test('rejects duplicate ids and isolates a throwing subscriber', () => {
    const warn = vi.fn();
    const registry = createBacktestEngineRegistry(warn);
    registry.register(builtin());
    expect(() => registry.register(builtin())).toThrow();
    registry.subscribe(() => { throw new Error('listener down'); });
    expect(() => registry.register({ ...builtin(), info: { ...builtin().info, id: 'another' } })).not.toThrow();
    expect(warn).toHaveBeenCalled();
  });

  test('没有装配源时一个都不覆盖 —— 内置引擎不写死任何交易所', () => {
    const registry = createBacktestEngineRegistry();
    const engine = createBuiltinBacktestEngine();
    registry.register(engine);
    expect(engine.info.sources).toEqual([]);
    expect(registry.find(['BINANCE'])).toBeUndefined();
    expect(registry.find(['TENCENT'])).toBeUndefined();
    // 空请求本来就不该命中任何引擎（`engineCovers` 的显式约定）。
    expect(registry.find([])).toBeUndefined();
  });

  test('来源表是调用时现读的，装配后新增的 venue 立刻能回测', () => {
    const registry = createBacktestEngineRegistry();
    const registered: string[] = ['BINANCE'];
    registry.register(createBuiltinBacktestEngine({ sources: () => registered }));
    expect(registry.find(['BINANCE'])?.info.id).toBe('builtin:simple');
    registered.push('TENCENT');
    expect(registry.find(['TENCENT'])?.info.id).toBe('builtin:simple');
    expect(registry.find(['TENCENT', 'BINANCE'])?.info.id).toBe('builtin:simple');
    // 不在表里的源仍然不覆盖，即使它和已注册的源在同一个请求里。
    expect(registry.find(['TENCENT', 'NASDAQ'])).toBeUndefined();
  });

  test('builtin estimate rejects uncovered sources and returns local costs', async () => {
    const engine = builtin();
    await expect(engine.estimate({ sources: ['NASDAQ'] })).rejects.toThrow('does not cover');
    await expect(engine.estimate({ sources: ['BINANCE'] })).resolves.toMatchObject({ feeBps: 10, slippageBps: 5, fundingBps: 0 });
  });

  test('builtin runs a deterministic buy-and-hold over supplied bars', async () => {
    const engine = builtin();
    const result = await engine.run({
      sources: ['BINANCE'], initialCash: 1000,
      bars: [
        { time: 1, open: 100, high: 110, low: 90, close: 105 },
        { time: 2, open: 105, high: 115, low: 100, close: 110 },
      ],
    });
    expect(result.engineId).toBe('builtin:simple');
    expect(result.finalEquity).toBeGreaterThan(1000);
    expect(result.trades.map((trade) => trade.side)).toEqual(['buy', 'sell']);
    expect(result.maxDrawdownPct).toBeGreaterThanOrEqual(0);
    await expect(engine.run({ sources: ['NASDAQ'], initialCash: 1000, bars: result.trades.map(() => ({ time: 1, open: 1, high: 1, low: 1, close: 1 })) })).rejects.toThrow('does not cover');
    await expect(engine.run({ sources: ['BINANCE'], initialCash: 0, bars: [] })).rejects.toThrow('initialCash');
    await expect(engine.run({ sources: ['BINANCE'], initialCash: 1000, bars: [{ time: 1, open: 1, high: 1, low: 1, close: 1 }] })).rejects.toThrow('two bars');
  });
});

describe('apply provides investBacktestEngines', () => {
  /** 只实现 apply 用到的三类 ctx 面；`inject` 不跑回调（路由面不在本用例里）。 */
  function fakeCtx(): { provided: Map<string, unknown>; ctx: Record<string, unknown> } {
    const provided = new Map<string, unknown>();
    const ctx = {
      effect(fn: () => void) { fn(); },
      provide(name: string, value: unknown) { provided.set(name, value); },
      inject() { return { dispose() { /* none */ } }; },
    };
    return { provided, ctx };
  }

  test('the provided registry contains the builtin engine', () => {
    const { provided, ctx } = fakeCtx();
    apply(ctx as never);
    const service = provided.get('investBacktestEngines');
    expect(service).toBeDefined();
    const registry = service as ReturnType<typeof createBacktestEngineRegistry>;
    expect(registry.list().map((engine) => engine.id)).toEqual(['builtin:simple']);
  });

  test('注册 tencent 后策略可回测；未注册的源仍不覆盖', () => {
    const { provided, ctx } = fakeCtx();
    apply(ctx as never);
    const registry = provided.get('investBacktestEngines') as ReturnType<typeof createBacktestEngineRegistry>;
    const invest = provided.get('invest') as InvestRuntime;

    // 还没注册 tencent：内置引擎没有硬编码它。
    expect(registry.find(['TENCENT'])).toBeUndefined();

    const handle = invest.provideVenue(sampleManifest({ id: 'tencent', display: { zh: '腾讯行情', en: 'Tencent Finance' } }));
    expect(registry.find(['TENCENT'])?.info.id).toBe('builtin:simple');
    // 只有真正注册过的源才被覆盖；同一张实例里没有的源照样不覆盖。
    expect(registry.find(['TENCENT', 'BINANCE'])).toBeUndefined();
    expect(registry.find(['NASDAQ'])).toBeUndefined();

    handle();
    expect(registry.find(['TENCENT'])).toBeUndefined();
  });
});
