// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
import { describe, expect, it } from 'vitest';
import { alpacaManifests } from '../src/shared/manifest.ts';

const auth = { headers: () => ({ 'APCA-API-KEY-ID': 'id', 'APCA-API-SECRET-KEY': 'secret' }) };

describe('alpacaManifests', () => {
  it('一个美股 venue，caps 固定', () => {
    const manifests = alpacaManifests({ auth });
    expect(manifests.map((one) => one.id)).toEqual(['alpaca']);
    expect(manifests[0]!.facets.history!.caps).toEqual({
      timeframes: ['1m', '5m', '15m', '30m', '1h', '1d'],
      pageSize: 5000,
      adjust: ['none'],
      planes: { stock: 'stock:us' },
    });
    expect(manifests[0]!.requiresApiKey).toBe(true);
  });
});
