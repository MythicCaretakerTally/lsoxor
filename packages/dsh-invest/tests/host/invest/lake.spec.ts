// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
import { describe, expect, it, vi } from 'vitest';
import { projectLake } from '../../../src/host/invest/lake.ts';
import type { LakeFacet } from '../../../src/shared/invest/manifest.ts';
import { sampleManifest } from '../../shared/invest/helpers.ts';
import { ALWAYS_OPEN_CALENDAR } from '../../../src/shared/lake/driver.ts';

const facet = (create: LakeFacet['create']): LakeFacet => ({
  caps: { markets: ['etf'], kinds: ['trade'], weightPerMinute: 60, calendars: { etf: ALWAYS_OPEN_CALENDAR } },
  create,
});

describe('projectLake', () => {
  it('把当前 http 传给 create（不捕获出站面）', () => {
    const create = vi.fn(() => ({ id: 'sse', marketTypes: ['etf'], kinds: ['trade'], bars: {} }) as never);
    const factory = projectLake(sampleManifest(), facet(create));
    const fetchJson = vi.fn(async () => ({ status: 200, body: {} }));
    factory(fetchJson);
    expect(create).toHaveBeenCalledOnce();
    const port = (create.mock.calls[0] as unknown as [{ fetchJson: unknown }])[0];
    expect(port.fetchJson).toBe(fetchJson);
  });
});
