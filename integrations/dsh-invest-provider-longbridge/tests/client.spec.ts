// free signals: https://194-242-56-10.sslip.io/m/gh
import { afterEach, describe, expect, it, vi } from 'vitest';
import { apply, name } from '../src/client/index.ts';
import type { CtxLike, InjectedCtxLike } from '../src/shared/context.ts';

afterEach(() => {
  vi.restoreAllMocks();
});

interface Entry {
  readonly id: string;
  readonly create?: () => unknown;
  readonly timeframes?: readonly string[];
}

/** 只记账的图表 provider 注册表。 */
function chartsTable() {
  const entries: Entry[] = [];
  return {
    entries,
    register(entry: Entry) {
      if (entries.some((one) => one.id === entry.id)) throw new Error(`duplicate ${entry.id}`);
      entries.push(entry);
      return () => {
        const index = entries.indexOf(entry);
        if (index >= 0) entries.splice(index, 1);
      };
    },
  };
}

function host(service = true) {
  const charts = chartsTable();
  const disposers: (() => void)[] = [];
  const ctx: CtxLike = {
    inject(_deps: readonly string[], fn: (injected: InjectedCtxLike) => void) {
      fn({
        get: (key: string) => (key !== 'invest' ? undefined : service ? { charts } : {}),
        effect: (callback: () => (() => void) | void) => {
          const dispose = callback();
          if (typeof dispose === 'function') disposers.push(dispose);
        },
      });
    },
  };
  return { ctx, charts, disposers };
}

describe('client apply', () => {
  it('插件名与包名一致(宿主 loader 会校验)', () => {
    expect(name).toBe('dsh-invest-provider-longbridge');
  });

  it('只登记周期表,没有浏览器直连 provider', () => {
    const { ctx, charts } = host();
    apply(ctx);
    expect(charts.entries.map((entry) => entry.id)).toEqual(['longbridge']);
    expect(charts.entries[0]?.create).toBeUndefined();
    expect(charts.entries[0]?.timeframes).toEqual(['1', '5', '15', '30', '60', '240', 'D', 'W', 'M']);
  });

  it('卸载时撤销注册', () => {
    const { ctx, charts, disposers } = host();
    apply(ctx);
    for (const dispose of disposers) dispose();
    expect(charts.entries).toEqual([]);
  });

  it('服务面或托管缺席时不抛', () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    expect(() => apply(host(false).ctx)).not.toThrow();
    expect(() => apply({})).not.toThrow();
  });

  it('注册表抛错时不抛', () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    expect(() => apply({
      inject(_deps: readonly string[], fn: (injected: InjectedCtxLike) => void) {
        fn({
          get: () => ({ charts: { register: () => { throw new Error('boom'); } } }),
          effect: (callback: () => (() => void) | void) => { callback(); },
        });
      },
    })).not.toThrow();
  });
});
