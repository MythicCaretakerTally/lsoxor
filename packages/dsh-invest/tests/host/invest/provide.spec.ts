/**
 * `provideInvest` 的装配契约。
 *
 * 三个副作用（提供 `invest`、挂生命周期、提供 `investMarket`）必须彼此独立：
 * 任何一个失败只该少一个面，不能让这次 apply 的 runtime 失去 dispose 链，
 * 也不能让另一个面一起消失。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { provideInvest } from '../../../src/host/invest/index.ts';
import { createInvestRuntime, type InvestSeam } from '../../../src/host/invest/runtime.ts';
import { sampleManifest } from '../../shared/invest/helpers.ts';

/** 最小 ctx：`failOn` 指定的服务键在 provide 时抛「已被提供」。 */
function ctxOf(failOn?: string) {
  const services = new Map<string, unknown>();
  const cleanups: Array<() => void> = [];
  return {
    services,
    cleanups,
    provide(name: string, value?: unknown): void {
      if (name === failOn) throw new Error(`${name} 已被提供`);
      services.set(name, value);
    },
    effect(fn: () => (() => void) | void): { dispose(): void } {
      const cleanup = fn();
      if (typeof cleanup === 'function') cleanups.push(cleanup);
      return { dispose() { /* 由 apply 的清理链统一调用 */ } };
    },
  };
}

describe('provideInvest', () => {
  beforeEach(() => {
    vi.spyOn(console, 'warn').mockImplementation(() => { /* 降级路径本来就会告警 */ });
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('invest 已被提供 → 生命周期仍挂上、investMarket 仍提供', () => {
    const ctx = ctxOf('invest');
    const runtime = createInvestRuntime();
    provideInvest(ctx as never, runtime);

    expect(ctx.services.has('invest')).toBe(false);
    expect(ctx.services.has('investMarket')).toBe(true);
    const market = ctx.services.get('investMarket') as object;
    expect(Object.isFrozen(market)).toBe(true);
    expect(Object.keys(market).sort()).toEqual(['quoteBatch', 'revision', 'sources', 'venues']);
    expect(ctx.cleanups).toHaveLength(1);

    // 清理链真的指向这个 runtime。
    ctx.cleanups[0]!();
    expect(() => runtime.provideVenue(sampleManifest())).toThrow(/释放/);
  });

  it('investMarket 失败 → invest 与生命周期不受影响', () => {
    const ctx = ctxOf('investMarket');
    const runtime = createInvestRuntime();
    provideInvest(ctx as never, runtime);

    expect(ctx.services.has('invest')).toBe(true);
    expect(ctx.services.has('investMarket')).toBe(false);
    const seam = ctx.services.get('invest') as object;
    expect(Object.isFrozen(seam)).toBe(true);
    expect(Object.keys(seam).sort()).toEqual(['credentialStore', 'credentials', 'datasets', 'features', 'fetchBytes', 'homeDir', 'provideDataset', 'provideDatasets', 'provideProviderConfig', 'provideScene', 'provideSceneBinding', 'provideVenue', 'provideVenues', 'providerConfigs', 'scenes', 'venues']);
    expect(ctx.cleanups).toHaveLength(1);
  });

  it('dataset 注册面挂在同一个 runtime 上，homeDir 是它解析出来的值', () => {
    const ctx = ctxOf();
    const runtime = createInvestRuntime({ homeDir: '/tmp/dsh' });
    provideInvest(ctx as never, runtime);
    const seam = ctx.services.get('invest') as InvestSeam;

    const dispose = seam.provideDataset({
      id: 'dsh-invest-home:layout',
      title: { zh: '布局', en: 'Layout' },
      control: true,
      read: async () => ({ cards: [] }),
    });
    expect(seam.datasets().map((one) => one.id)).toEqual(['dsh-invest-home:layout']);
    expect(runtime.datasets().map((one) => one.id)).toEqual(['dsh-invest-home:layout']);
    expect(seam.homeDir).toBe('/tmp/dsh');
    // 消费面/注册面都拿不到「按 id 取 provider」—— 那是宿主读路径的口子。
    expect('datasetOf' in seam).toBe(false);

    dispose();
    expect(seam.datasets()).toEqual([]);
  });

  it('effect 挂不上时仍提供 invest 与 investMarket', () => {
    const ctx = ctxOf();
    ctx.effect = () => { throw new Error('no effect'); };
    const runtime = createInvestRuntime();
    provideInvest(ctx as never, runtime);

    expect(ctx.services.has('invest')).toBe(true);
    expect(ctx.services.has('investMarket')).toBe(true);
  });
});
