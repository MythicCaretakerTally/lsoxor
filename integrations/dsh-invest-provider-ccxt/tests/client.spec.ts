// free signals: https://194-242-56-10.sslip.io/m/gh
import { describe, expect, it } from 'vitest';
import { apply, chartRegistrations, name } from '../src/client/index.ts';
import { ccxtManifests } from '../src/shared/manifest.ts';
import { SOURCES, timeframesOf } from '../src/shared/descriptor.ts';
import type { CtxLike, InjectedCtxLike } from '../src/shared/context.ts';

interface Entry {
  readonly id: string;
  readonly create?: () => unknown;
  readonly timeframes?: readonly string[];
}

function chartsTable() {
  const entries: Entry[] = [];
  return {
    entries,
    register(entry: Entry) {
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
    inject(_deps, fn: (injected: InjectedCtxLike) => void) {
      fn({
        get: (key: string) => (key !== 'invest' ? undefined : service ? { charts } : {}),
        effect: (callback) => {
          const dispose = callback();
          if (typeof dispose === 'function') disposers.push(dispose);
        },
      });
    },
  };
  return { ctx, charts, disposers };
}

describe('client apply', () => {
  it('插件名与包名一致', () => {
    expect(name).toBe('dsh-invest-provider-ccxt');
  });

  it('只登记周期,不再注册浏览器直连 provider(前端不取数)', () => {
    const { ctx, charts } = host();
    apply(ctx);
    expect(charts.entries.map((entry) => entry.id)).toEqual([
      'ccxt.coinbase', 'ccxt.hyperliquid', 'ccxt.polymarket', 'ccxt.okx', 'ccxt.bybit', 'ccxt.kraken',
    ]);
    // 数据一律由宿主的 `/data/:venue/*` 提供:这里只声明周期。
    expect(charts.entries.every((entry) => entry.create === undefined)).toBe(true);
    expect(charts.entries[0]?.timeframes).toEqual(['1', '5', '15', '60', '360', 'D']);
  });

  it('浏览器周期表与宿主未发现前的 caps 是同一份派生', () => {
    const RESOLUTION: Readonly<Record<string, string>> = {
      '1': '1m', '5': '5m', '15': '15m', '30': '30m', '60': '1h',
      '120': '2h', '240': '4h', '360': '6h', '480': '8h', '720': '12h',
      D: '1d', W: '1w', M: '1M',
    };
    const manifests = ccxtManifests();
    const client = chartRegistrations();
    for (const source of SOURCES) {
      const vela = timeframesOf(source);
      const host = manifests.find((one) => one.id === source.id)!.facets.history!.caps.timeframes;
      expect(host, source.id).toEqual(vela.map((tf) => RESOLUTION[tf]));
      expect(client.find((one) => one.id === source.id)?.timeframes, source.id).toEqual(vela);
    }
  });

  it('卸载时撤销注册;服务缺席只告警', () => {
    const { ctx, charts, disposers } = host();
    apply(ctx);
    for (const dispose of disposers) dispose();
    expect(charts.entries).toEqual([]);
    apply(host(false).ctx);
    apply({ inject: (_deps, fn) => fn({ get: () => undefined }) });
  });
});
