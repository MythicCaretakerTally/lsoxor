// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * provider 状态投影:按包名归并 venue 与配置后端,读失败的配置项单列。
 * @module tests/host/invest/provider-status
 */

import { describe, expect, it } from 'vitest';
import type { ProviderConfigBackend, ProviderConfigField } from '../../../src/shared/provider-config.ts';
import type { DatasetInfo } from '../../../src/shared/invest/dataset.ts';
import type { VenueInfo } from '../../../src/shared/invest/projection.ts';
import { projectProviderStatus } from '../../../src/host/invest/provider-status.ts';

/** 一个最小 venue 投影。 */
function venueOf(id: string, plugin?: string): VenueInfo {
  return {
    id: id as VenueInfo['id'],
    ...(plugin === undefined ? {} : { plugin }),
    display: { zh: id, en: id },
    markets: [],
    caps: {},
  };
}

/** 一个只有 secret 字段的配置后端。 */
function backendOf(
  id: string,
  plugin: string | undefined,
  options: { configured?: boolean; fails?: boolean; writable?: boolean } = {},
): ProviderConfigBackend {
  const fields: ProviderConfigField[] = [
    { key: 'apiKey', label: { zh: 'Key', en: 'Key' }, kind: 'secret', env: `${id.toUpperCase()}_API_KEY` },
  ];
  return {
    id,
    label: { zh: id, en: id },
    ...(plugin === undefined ? {} : { plugin }),
    fields,
    async read() {
      if (options.fails === true) throw new Error(`${id} unreadable`);
      return { apiKey: options.configured === true ? 'stored' : '' };
    },
    async write(values) {
      return { apiKey: typeof values['apiKey'] === 'string' ? values['apiKey'] : '' };
    },
    ...(options.writable === false ? {} : {}),
  };
}

describe('projectProviderStatus', () => {
  it('按包名归并 venue 与配置项,并按包名排序', async () => {
    const status = await projectProviderStatus({
      revision: 7,
      venues: [
        venueOf('fmp', 'dsh-invest-provider-fmp'),
        venueOf('coingecko', 'dsh-invest-provider-coingecko'),
        venueOf('sse', 'dsh-invest-provider-sse'),
      ],
      backends: [
        backendOf('fmp', 'dsh-invest-provider-fmp', { configured: true }),
        backendOf('coingecko', 'dsh-invest-provider-coingecko'),
      ],
    });
    expect(status.revision).toBe(7);
    expect(status.errors).toEqual([]);
    expect(status.providers.map((entry) => entry.package)).toEqual([
      'dsh-invest-provider-coingecko',
      'dsh-invest-provider-fmp',
      'dsh-invest-provider-sse',
    ]);
    const fmp = status.providers.find((entry) => entry.package === 'dsh-invest-provider-fmp')!;
    expect(fmp).toMatchObject({ venues: ['fmp'], configs: ['fmp'], configured: true, writable: true });
    const sse = status.providers.find((entry) => entry.package === 'dsh-invest-provider-sse')!;
    expect(sse).toMatchObject({ venues: ['sse'], configs: [], configured: false, writable: false });
  });

  it('同一包的多张卡片归到一起;一张已配置就算已配置', async () => {
    const status = await projectProviderStatus({
      revision: 1,
      venues: [],
      backends: [
        backendOf('binance', 'dsh-invest-provider-binance'),
        backendOf('binance-testnet', 'dsh-invest-provider-binance', { configured: true }),
      ],
    });
    expect(status.providers).toEqual([{
      package: 'dsh-invest-provider-binance',
      venues: [],
      configs: ['binance', 'binance-testnet'],
      datasets: [],
      configured: true,
      writable: true,
      inUse: { charts: 0, watchlist: 0 },
    }]);
  });

  it('没有 plugin 归属的 venue/后端不猜归属', async () => {
    const status = await projectProviderStatus({
      revision: 2,
      venues: [venueOf('sse'), venueOf('fmp', 'dsh-invest-provider-fmp')],
      backends: [backendOf('mystery', undefined, { configured: true })],
    });
    expect(status.providers.map((entry) => entry.package)).toEqual(['dsh-invest-provider-fmp']);
  });

  it('dataset 型 provider 也进表（没有 venue 也能有归属）', async () => {
    const datasets: DatasetInfo[] = [
      { id: 'sina:global', plugin: 'dsh-invest-provider-sina', title: { zh: '新浪', en: 'Sina' }, control: false, current: 1, versions: [1], schemas: 'opaque', minIntervalMs: 0, hasSubscribe: false },
      { id: 'anon:rows', title: { zh: '匿名', en: 'Anon' }, control: false, current: 1, versions: [1], schemas: 'opaque', minIntervalMs: 0, hasSubscribe: false },
    ];
    const status = await projectProviderStatus({
      revision: 1,
      venues: [],
      backends: [],
      datasets,
    });
    expect(status.providers).toHaveLength(1);
    expect(status.providers[0]).toMatchObject({
      package: 'dsh-invest-provider-sina',
      venues: [],
      configs: [],
      datasets: ['sina:global'],
      configured: false,
      writable: false,
      inUse: { charts: 0, watchlist: 0 },
    });
  });

  it('按 venue 汇总图库/自选计数', async () => {
    const status = await projectProviderStatus({
      revision: 1,
      venues: [venueOf('fmp', 'dsh-invest-provider-fmp'), venueOf('coingecko', 'dsh-invest-provider-coingecko')],
      backends: [],
      usage: {
        charts: { fmp: 2, coingecko: 1 },
        watchlist: { fmp: 3 },
      },
    });
    const fmp = status.providers.find((entry) => entry.package === 'dsh-invest-provider-fmp')!;
    expect(fmp.inUse).toEqual({ charts: 2, watchlist: 3 });
    const gecko = status.providers.find((entry) => entry.package === 'dsh-invest-provider-coingecko')!;
    expect(gecko.inUse).toEqual({ charts: 1, watchlist: 0 });
  });

  it('health 取最晚成功;比成功更晚的错误才保留', async () => {
    const status = await projectProviderStatus({
      revision: 1,
      venues: [venueOf('fmp', 'dsh-invest-provider-fmp')],
      backends: [],
      health: {
        fmp: { lastSuccess: 200, lastError: { at: 100, message: 'old failure' } },
      },
    });
    expect(status.providers[0]!.health).toEqual({ lastSuccess: 200 });

    const failing = await projectProviderStatus({
      revision: 1,
      venues: [venueOf('fmp', 'dsh-invest-provider-fmp')],
      backends: [],
      health: {
        fmp: { lastSuccess: 100, lastError: { at: 200, message: 'new failure' } },
      },
    });
    expect(failing.providers[0]!.health).toEqual({
      lastSuccess: 100,
      lastError: { at: 200, message: 'new failure', venue: 'fmp' },
    });
  });

  it('一个配置项读失败只进 errors,并且这个包不算可写', async () => {
    const status = await projectProviderStatus({
      revision: 3,
      venues: [venueOf('fmp', 'dsh-invest-provider-fmp')],
      backends: [backendOf('fmp', 'dsh-invest-provider-fmp', { fails: true })],
    });
    expect(status.errors).toEqual([{ id: 'fmp', message: 'fmp unreadable' }]);
    const fmp = status.providers.find((entry) => entry.package === 'dsh-invest-provider-fmp')!;
    expect(fmp).toMatchObject({ configured: false, writable: false, venues: ['fmp'], configs: ['fmp'] });
  });
});
