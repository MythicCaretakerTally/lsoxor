// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
import { describe, expect, it } from 'vitest';
import { createCatalogArbiter, type CatalogLedger } from '../../../src/host/catalog/arbiter.ts';
import type { CatalogField, CatalogSource, CatalogSlotDecl } from '../../../src/shared/invest/catalog.ts';
import type { SceneSample } from '../../../src/shared/invest/scene.ts';

const slot: CatalogSlotDecl = {
  id: 'sse:etf',
  venue: 'sse',
  market: 'etf',
  title: { zh: '沪市 ETF', en: 'SSE ETFs' },
  version: 1,
  needs: ['ticker', 'assetClass'],
  cadence: { kind: 'interval', softTtlMs: 1 },
  retention: { softTtlMs: 1, hardTtlMs: 2, keepGenerations: 3 },
  merge: { mode: 'single' },
  limits: { maxRows: 10, maxBytes: 10 },
};

function samples(): SceneSample[] {
  return [0, 1, 2].map((i) => ({ at: 100 + i, ms: 100, outcome: 'ok' as const }));
}

function source(id: string, provides: readonly CatalogField[], priority: number): CatalogSource {
  return {
    id,
    slot: slot.id,
    provides,
    cost: 'network',
    priority,
    read: async () => ({ asOf: 1, rows: (async function* () {})() }),
  };
}

function ledger(patch: Partial<CatalogLedger> = {}): CatalogLedger {
  return {
    samples: () => samples(),
    state: () => ({}),
    lastRows: () => 3,
    ...patch,
  };
}

describe('catalog arbiter', () => {
  it('缺 needs 的源被过滤', async () => {
    const arbiter = createCatalogArbiter({ ledger: ledger() });
    const list = await arbiter.order(slot, [
      source('a', ['ticker', 'assetClass', 'name'], 1),
      source('b', ['ticker', 'assetClass'], 2),
    ], ['ticker', 'assetClass', 'name'], 1_000);
    expect(list.map((one) => one.id)).toEqual(['a']);
  });

  it('熔断源排到最后', async () => {
    const arbiter = createCatalogArbiter({
      ledger: ledger({ state: (_slot, id) => id === 'a' ? { breakerUntil: 9_000 } : {} }),
    });
    const list = await arbiter.order(slot, [
      source('a', ['ticker', 'assetClass'], 1),
      source('b', ['ticker', 'assetClass'], 2),
    ], ['ticker', 'assetClass'], 1_000);
    expect(list.map((one) => one.id)).toEqual(['b', 'a']);
  });

  it('全部缺 needs 时 degraded 兜底', async () => {
    const arbiter = createCatalogArbiter({ ledger: ledger() });
    const list = await arbiter.order(slot, [
      source('a', ['ticker', 'assetClass'], 1),
    ], ['ticker', 'assetClass', 'name'], 1_000);
    expect(list).toEqual([]);
    const choice = await arbiter.choose(slot, [
      source('a', ['ticker', 'assetClass'], 1),
    ], ['ticker', 'assetClass', 'name'], 1_000);
    expect(choice?.degraded).toBe(true);
    expect(choice?.missing).toEqual(['name']);
  });

  it('全部不可用时 choose 返回 undefined', async () => {
    const arbiter = createCatalogArbiter({ ledger: ledger() });
    const unavailable: CatalogSource = {
      ...source('a', ['ticker', 'assetClass'], 1),
      available: () => false,
    };
    expect(await arbiter.choose(slot, [unavailable], ['ticker'], 1_000)).toBeUndefined();
  });
});
