// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 入口:导出 `Config` / `apply`,manifest + 湖 + 详情各注册一次,凭据来源只报「从哪来」。
 * @module tests/index
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { InvestHostCtx, VenueManifest } from 'dsh-invest';
import { apply, Config, name, readConfig } from '../src/index.ts';
import { credentialSourceLabel } from '../src/shared/descriptor.ts';

afterEach(() => {
  vi.restoreAllMocks();
});

beforeEach(() => {
  vi.spyOn(console, 'info').mockImplementation(() => { /* 启动日志不是断言对象 */ });
});

/** 造一个替身宿主：只有 `ctx.invest` 与 `ctx.effect`（注册面已收敛到 manifest）。 */
function harness(): {
  ctx: InvestHostCtx;
  manifests: VenueManifest[];
  datasets: Array<{ id: string }>;
  bindings: Array<{
    scene: string;
    source: string;
    available?: () => boolean | Promise<boolean>;
    supports?: (input: { params: unknown }) => boolean | Promise<boolean>;
  }>;
} {
  const manifests: VenueManifest[] = [];
  const datasets: Array<{ id: string }> = [];
  const bindings: Array<{
    scene: string;
    source: string;
    available?: () => boolean | Promise<boolean>;
    supports?: (input: { params: unknown }) => boolean | Promise<boolean>;
  }> = [];
  const ctx = {
    get: () => undefined,
    effect: (fn: () => (() => void) | void) => { fn(); },
    invest: {
      provideVenues(batch: readonly VenueManifest[]) {
        manifests.push(...batch);
        return () => { manifests.splice(0, manifests.length); };
      },
      provideDatasets(batch: readonly { id: string }[]) {
        datasets.push(...batch);
        return () => {};
      },
      provideSceneBinding(binding: {
        scene: string;
        source: string;
        available?: () => boolean | Promise<boolean>;
        supports?: (input: { params: unknown }) => boolean | Promise<boolean>;
      }) {
        bindings.push(binding);
        return () => {};
      },
    },
  } as unknown as InvestHostCtx;
  return { ctx, manifests, datasets, bindings };
}

describe('apply', () => {
  it('插件名与包名一致', () => {
    expect(name).toBe('dsh-invest-provider-fmp');
  });

  it('注册 fmp / fmp-1d / fmp.fx 三份 manifest（含详情与湖切面）', () => {
    const { ctx, manifests } = harness();
    apply(ctx);
    expect(manifests).toHaveLength(3);
    expect(manifests.map((one) => one.id)).toEqual(['fmp', 'fmp-1d', 'fmp.fx']);
    expect(manifests[0]!.id).toBe('fmp');
    expect(manifests[0]!.assetClass).toBe('equity');
    expect(manifests[0]!.marketType).toBe('stock');
    expect(Object.keys(manifests[0]!.facets).sort()).toEqual(['catalog', 'detail', 'execution', 'history', 'lake']);
    expect(manifests[0]!.facets.detail).toBeDefined();
    expect(manifests[0]!.facets.detail!.caps.sections).toEqual(['profile', 'news']);
    expect(manifests[0]!.facets.lake).toBeDefined();
  });

  it('注册活跃榜 dataset、首页美股涨跌与 ETF 持仓绑定', async () => {
    vi.stubEnv('FMP_API_KEY', '');
    const host = harness();
    apply(host.ctx);
    expect(host.datasets.map((one) => one.id)).toContain('fmp:movers');
    expect(host.bindings.map((one) => one.scene)).toEqual([
      'home:ranking:eastmoney.us-gainers',
      'home:ranking:eastmoney.us-losers',
      'instrument:etf-holdings',
    ]);
    expect(await host.bindings[0]!.available!()).toBe(false);
    const holdings = host.bindings.find((one) => one.scene === 'instrument:etf-holdings')!;
    expect(holdings.source).toBe('fmp:etf-holdings');
    expect(await holdings.supports!({ params: { market: 'us', ticker: 'SPY' } })).toBe(true);
    expect(await holdings.supports!({ params: { market: 'cn', ticker: '510050' } })).toBe(false);
    vi.unstubAllEnvs();
  });

  it('凭据来源的日志文本不回显 Key 值', () => {
    const literal = credentialSourceLabel({ literalApiKey: 'super-secret-key', credentialRef: 'FMP_API_KEY' });
    expect(literal).not.toContain('super-secret-key');
    expect(credentialSourceLabel({ credentialRef: 'FMP_API_KEY' })).toContain('FMP_API_KEY');
  });

  it('最小 ctx 下 apply 不抛（已经没有动态注入面）', () => {
    const ctx = {
      effect: () => {},
      invest: { provideVenues: () => () => {} },
    } as unknown as InvestHostCtx;
    expect(() => apply(ctx)).not.toThrow();
  });

  it('周期表按注册期的 intraday 决定(改开关要重载,不再「菜单里有、点了报错」)', () => {
    const closed = harness();
    apply(closed.ctx, { intraday: false });
    expect(closed.manifests[0]!.facets.history!.caps.timeframes).toEqual(['1d', '1w', '1M']);

    const open = harness();
    apply(open.ctx, { intraday: true });
    expect(open.manifests[0]!.facets.history!.caps.timeframes)
      .toEqual(['1m', '5m', '15m', '30m', '1h', '4h', '1d', '1w', '1M']);
  });

  it('Config 与 readConfig 都从入口重新导出(宿主/测试用同一份)', () => {
    expect(typeof Config).toBe('function');
    expect(readConfig({ intraday: true }).intraday).toBe(true);
  });
});


describe('effect 失败回滚', () => {
  it('effect 在回调之后抛错时，注册被显式撤销', () => {
    let disposed = 0;
    const dispose = (): void => { disposed += 1; };
    const ctx = {
      effect(callback: () => (() => void) | void) {
        callback();
        throw new Error('effect failed');
      },
      invest: {
        provideVenue: () => dispose,
        provideVenues: () => dispose,
      },
    };
    try {
      apply(ctx as never);
    } catch {
      // 有的包让 effect 错误冒泡，有的折成告警；两种都必须先撤销注册。
    }
    expect(disposed).toBe(1);
  });
});
