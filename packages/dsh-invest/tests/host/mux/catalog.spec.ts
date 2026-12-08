import { describe, expect, it } from 'vitest';
import { createCatalogPlanner } from '../../../src/host/mux/kinds/catalog.ts';
import type { CatalogService } from '../../../src/host/catalog/service.ts';

function service(): CatalogService {
  return {
    available: () => true, start: () => {}, close: () => {},
    search: () => ({ q: '', rows: [], total: 0, limit: 1, revision: 1, staleSlots: [] }),
    get: () => undefined, eventRows: () => undefined, snapshot: () => undefined, snapshotFor: () => undefined,
    screen: () => ({ rows: [], truncated: false }),
    catalogRowsForVenue: async () => undefined,
    slotSummaries: () => [],
    ensureFresh: async () => { throw new Error('unused'); },
    refresh: () => ({ accepted: [], skipped: [] }),
    report: () => ({ revision: 1, slots: [], sources: [] }),
    slotDecls: () => [], slots: () => [],
    revision: () => 1,
    scheduler: () => ({ running: true, pending: 0, active: 0, queued: 0, inflight: 0 }),
    subscribe: () => () => {}, registerVenue: () => () => {}, slotForVenue: () => undefined, resume: () => 0,
  };
}

describe('catalog mux kind', () => {
  it('先发 snapshot，再按 slot 过滤事件', async () => {
    const svc = service();
    const listeners = new Set<(event: any) => void>();
    svc.subscribe = (listener) => { listeners.add(listener); return () => listeners.delete(listener); };
    const planner = createCatalogPlanner({ service: svc });
    const frames: unknown[] = [];
    const plan = await planner({ kind: 'catalog', key: { slot: 'sse:etf' }, id: 'catalog:1' } as never);
    const handle = await plan.open!({
      push: (payload: unknown) => { frames.push(payload); return true; },
      status: () => {}, error: () => {},
    } as never);
    for (const listener of listeners) listener({ type: 'slot', slot: 'sse:etf', state: 'active' });
    for (const listener of listeners) listener({ type: 'slot', slot: 'binance:spot', state: 'active' });
    expect(frames).toHaveLength(2);
    expect(frames[0]).toMatchObject({ type: 'snapshot' });
    expect(frames[1]).toMatchObject({ slot: 'sse:etf' });
    handle.stop();
    for (const listener of listeners) listener({ type: 'slot', slot: 'sse:etf', state: 'stale' });
    expect(frames).toHaveLength(2);
  });
});
