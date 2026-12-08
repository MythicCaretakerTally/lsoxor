// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
import { describe, expect, it } from 'vitest';
import { futuManifests } from '../src/shared/manifest.ts';

describe('futuManifests', () => {
  it('四个市场各一个 venue', () => {
    const manifests = futuManifests();
    expect(manifests.map((one) => one.id)).toEqual(['futu.hk', 'futu.us', 'futu.sh', 'futu.sz']);
    for (const manifest of manifests) {
      expect(manifest.facets.history!.caps).toEqual({
        timeframes: ['1m', '5m', '15m', '30m', '1h', '1d'], pageSize: 1000, adjust: ['none'],
        planes: {
          stock: manifest.id === 'futu.hk' ? 'stock:hk'
            : manifest.id === 'futu.us' ? 'stock:us'
              : 'stock:cn',
        },
      });
    }
  });
});
