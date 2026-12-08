// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
import { describe, expect, it } from 'vitest';
import { createTokenGate } from '../src/host/gate.ts';
import { twelveManifests } from '../src/shared/manifest.ts';

const auth = { resolve: async () => 'k' };
const gate = createTokenGate({ limit: 1, windowMs: 60_000, now: () => 0, waitMs: 0 });

describe('twelveManifests', () => {
  it('美股与外汇两个 venue，caps 固定', () => {
    const manifests = twelveManifests({ auth, gate });
    expect(manifests.map((one) => one.id)).toEqual(['twelvedata', 'twelvedata.fx']);
    expect(manifests[0]!.facets.history!.caps).toEqual({
      timeframes: ['1m', '5m', '15m', '30m', '1h', '1d'],
      pageSize: 5000,
      adjust: ['none'],
      planes: { stock: 'stock:us' },
    });
    expect(manifests[0]!.requiresApiKey).toBe(true);
  });

  it('外汇 venue 声明 fx 市场与独立平面', () => {
    const fx = twelveManifests({ auth, gate })[1]!;
    expect(fx.assetClass).toBe('fx');
    expect(fx.marketType).toBe('fx');
    expect(fx.markets[0]!.family).toBe('fx');
    expect(fx.facets.history!.caps).toEqual({
      markets: ['fx'],
      timeframes: ['1m', '5m', '15m', '30m', '1h', '1d'],
      pageSize: 5000,
      adjust: ['none'],
      planes: { fx: 'fx:twelvedata' },
    });
  });
});
