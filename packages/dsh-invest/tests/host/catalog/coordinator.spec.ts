// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
import { describe, expect, it } from 'vitest';
import { createCatalogCoordinator } from '../../../src/host/catalog/coordinator.ts';
import { createCatalogEventHub } from '../../../src/host/catalog/events.ts';
import type { CatalogStore } from '../../../src/host/catalog/store.ts';
import type { CatalogSourceRegistry } from '../../../src/host/catalog/sources.ts';
import type { CatalogArbiter } from '../../../src/host/catalog/arbiter.ts';
import type { CatalogSlotDecl } from '../../../src/shared/invest/catalog.ts';

const slot: CatalogSlotDecl = {
  id: 'sse:etf', venue: 'sse', market: 'etf',
  title: { zh: 'x', en: 'x' }, version: 1, needs: ['ticker'],
  cadence: { kind: 'interval', softTtlMs: 1_000 },
  retention: { softTtlMs: 1_000, hardTtlMs: 10_000, keepGenerations: 3 },
  merge: { mode: 'single' }, limits: { maxRows: 100, maxBytes: 100_000, minRows: 1 },
};

function coordinator(claim: boolean) {
  const store = {
    snapshot: () => undefined,
    claim: () => claim,
    leaseExpiry: () => undefined,
    revision: () => 1,
    due: () => [],
    nextDueAt: () => undefined,
    gc: () => ({ generations: 0, rows: 0, bytes: 0 }),
    slot: () => undefined,
    schedule: () => {},
    record: () => {},
    commit: async () => ({ generation: 1, rows: 0, digest: '', bytes: 0, unchanged: false }),
    report: () => ({ revision: 1, slots: [], sources: [] }),
    release: () => {},
  } as unknown as CatalogStore;
  const registry = {
    slot: () => slot,
    slots: () => [slot],
    sources: () => [],
  } as unknown as CatalogSourceRegistry;
  const arbiter = {
    order: async () => [],
  } as unknown as CatalogArbiter;
  return createCatalogCoordinator({
    store, registry, arbiter,
    events: createCatalogEventHub(),
    fetchJsonFor: async () => (async () => ({ status: 200, body: {} })) as never,
    now: () => 1_000,
    warn: () => {},
  });
}

describe('catalog coordinator', () => {
  it('租约被占时 ensureFresh 不挂死', async () => {
    const service = coordinator(false);
    await expect(service.ensureFresh('sse:etf', { maxAgeMs: 0 })).rejects.toThrow('catalog-stale');
  });
});

describe('catalog overlay', () => {
  it('primary 成功后继续读 overlay，并补 status', async () => {
    const decl: CatalogSlotDecl = {
      ...slot,
      merge: {
        mode: 'overlay',
        fieldOrder: { name: ['provider:sse:etf'], status: ['lake:sse:etf'] },
      },
    };
    const committed: Parameters<CatalogStore['commit']>[0][] = [];
    const store = {
      snapshot: () => ({
        slot: decl.id, generation: 1, asOf: 1, stale: false, rows: 1, digest: '',
        iterate: async function* () {},
      }),
      claim: () => true,
      leaseExpiry: () => undefined,
      revision: () => 1,
      release: () => {},
      due: () => [],
      nextDueAt: () => undefined,
      gc: () => ({ generations: 0, rows: 0, bytes: 0 }),
      slot: () => undefined,
      schedule: () => {},
      record: () => {},
      commit: async (input: Parameters<CatalogStore['commit']>[0]) => {
        committed.push(input);
        return { generation: 1, rows: input.rows.length, digest: '', bytes: 0, unchanged: false };
      },
      report: () => ({ revision: 1, slots: [], sources: [] }),
    } as unknown as CatalogStore;
    const sources = [
      {
        id: 'provider:sse:etf',
        read: async () => ({ asOf: 1, rows: (async function* () { yield [{ ticker: 'A', market: 'etf', assetClass: 'etf' as const, base: 'A', quote: '' }]; })() }),
      },
      {
        id: 'lake:sse:etf',
        read: async () => ({ asOf: 1, rows: (async function* () { yield [{ ticker: 'A', market: 'etf', assetClass: 'etf' as const, base: 'A', quote: '', status: 'trading' as const }]; })() }),
      },
    ];
    const registry = {
      slot: () => decl, slots: () => [decl], sources: () => sources,
    } as unknown as CatalogSourceRegistry;
    const arbiter = { order: async () => sources } as unknown as CatalogArbiter;
    const service = createCatalogCoordinator({
      store, registry, arbiter, events: createCatalogEventHub(),
      fetchJsonFor: async () => (async () => ({ status: 200, body: {} })) as never,
      now: () => 1_000, warn: () => {},
    });
    service.start();
    service.refresh([decl.id]);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(committed).toHaveLength(1);
    expect(committed[0]?.rows[0]?.status).toBe('trading');
    expect(committed[0]?.contributors).toHaveLength(2);
  });
});

describe('catalog failure reporting', () => {
  it('全部源失败时报 primary 源的错误，overlay 的回退错误不盖掉它', async () => {
    const decl: CatalogSlotDecl = {
      ...slot,
      merge: { mode: 'overlay', fieldOrder: { status: ['lake:sse:etf'] } },
    };
    const scheduled: Parameters<CatalogStore['schedule']>[1][] = [];
    const store = {
      claim: () => true,
      leaseExpiry: () => undefined,
      revision: () => 1,
      release: () => {},
      due: () => [],
      nextDueAt: () => undefined,
      gc: () => ({ generations: 0, rows: 0, bytes: 0 }),
      slot: () => undefined,
      snapshot: () => undefined,
      schedule: (_slot: string, state: Parameters<CatalogStore['schedule']>[1]) => { scheduled.push(state); },
      record: () => {},
      commit: async () => { throw new Error('should not commit'); },
      report: () => ({ revision: 0, slots: [], sources: [] }),
    } as unknown as CatalogStore;
    const sources = [
      { id: 'provider:sse:etf', read: async () => { throw new Error('上游 403'); } },
      { id: 'lake:sse:etf', read: async () => { throw new Error('湖名录为空'); } },
    ];
    const registry = {
      slot: () => decl, slots: () => [decl], sources: () => sources,
    } as unknown as CatalogSourceRegistry;
    const arbiter = { order: async () => sources } as unknown as CatalogArbiter;
    const service = createCatalogCoordinator({
      store, registry, arbiter, events: createCatalogEventHub(),
      fetchJsonFor: async () => (async () => ({ status: 200, body: {} })) as never,
      now: () => 1_000, warn: () => {},
    });
    service.start();
    service.refresh([decl.id]);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(scheduled.at(-1)?.error?.message).toBe('sse:etf: 上游 403');
  });
});

describe('catalog demand budget', () => {
  it('超出每拍预算的首次刷新留在队列里，下一拍继续', async () => {
    const reads: string[] = [];
    const base = slot;
    const other: CatalogSlotDecl = { ...base, id: 'x:y', venue: 'x', market: 'y' };
    const decls = [base, other];
    const pending = new Map<string, { id: string; nextRefreshAt?: number; state: string }>();
    const store = {
      snapshot: () => undefined,
      claim: () => true,
      leaseExpiry: () => undefined,
      revision: () => 1,
      release: () => {},
      due: (at: number) => [...pending.values()].filter((row) => row.nextRefreshAt !== undefined && row.nextRefreshAt <= at),
      nextDueAt: () => {
        const times = [...pending.values()].map((row) => row.nextRefreshAt).filter((at): at is number => at !== undefined);
        return times.length === 0 ? undefined : Math.min(...times);
      },
      gc: () => ({ generations: 0, rows: 0, bytes: 0 }),
      slot: (id: string) => pending.get(id),
      schedule: (id: string, next: { nextRefreshAt?: number | null; state?: string }) => {
        pending.set(id, {
          id,
          ...(typeof next.nextRefreshAt === 'number' ? { nextRefreshAt: next.nextRefreshAt } : {}),
          state: next.state ?? 'failed',
        });
      },
      record: () => {},
      commit: async () => { throw new Error('should not commit'); },
      report: () => ({ revision: 0, slots: [], sources: [] }),
    } as unknown as CatalogStore;
    const registry = {
      slot: (id: string) => decls.find((one) => one.id === id),
      slots: () => decls,
      sources: (id: string) => [{
        id: `provider:${id}`,
        read: async () => { reads.push(id); throw new Error('upstream down'); },
      }],
    } as unknown as CatalogSourceRegistry;
    const arbiter = {
      order: async (_decl: CatalogSlotDecl, sources: readonly unknown[]) => sources,
    } as unknown as CatalogArbiter;
    const service = createCatalogCoordinator({
      store, registry, arbiter,
      events: createCatalogEventHub(),
      fetchJsonFor: async () => (async () => ({ status: 200, body: {} })) as never,
      now: () => 1_000,
      warn: () => {},
      budgetPerTick: 1,
      warmSpacingMs: 0,
    });
    service.start();
    const deadline = Date.now() + 1_500;
    while (reads.length < 2 && Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
    await service.stop();
    expect(reads.sort()).toEqual(['sse:etf', 'x:y']);
    expect(service.status().pending).toBe(0);
  });
});

describe('catalog due starvation', () => {
  it('到期但 asOf 还在保留期内的 slot 仍会刷新，不会被反复跳过占住队头', async () => {
    const decl: CatalogSlotDecl = {
      ...slot,
      cadence: { kind: 'interval', softTtlMs: 1_000 },
      retention: { softTtlMs: 60_000, hardTtlMs: 120_000, keepGenerations: 3 },
    };
    const state = {
      id: decl.id, asOf: 1_000, nextRefreshAt: 1_000, state: 'active',
      generation: 1, rows: 1, stale: false, digest: '',
    };
    const reads: string[] = [];
    const scheduled: number[] = [];
    const store = {
      snapshot: () => ({
        slot: decl.id, generation: 1, asOf: state.asOf, stale: false, rows: 1, digest: '',
        iterate: async function* () {},
      }),
      claim: () => true,
      leaseExpiry: () => undefined,
      revision: () => 1,
      release: () => {},
      due: (at: number) => (state.nextRefreshAt <= at ? [state] : []),
      nextDueAt: () => state.nextRefreshAt,
      slot: () => state,
      schedule: (_id: string, next: { nextRefreshAt?: number | null }) => {
        if (typeof next.nextRefreshAt === 'number') {
          state.nextRefreshAt = next.nextRefreshAt;
          scheduled.push(next.nextRefreshAt);
        }
      },
      record: () => {},
      commit: async () => ({ generation: 2, rows: 1, digest: '', bytes: 0, unchanged: false }),
      gc: () => ({ generations: 0, rows: 0, bytes: 0 }),
      report: () => ({ revision: 1, slots: [], sources: [] }),
    } as unknown as CatalogStore;
    const registry = {
      slot: () => decl,
      slots: () => [decl],
      sources: () => [{
        id: 'provider:sse:etf',
        read: async () => {
          reads.push(decl.id);
          return {
            asOf: 1_000,
            rows: (async function* () {
              yield [{ ticker: '510050', market: 'etf', assetClass: 'etf' as const, base: '510050', quote: '' }];
            })(),
          };
        },
      }],
    } as unknown as CatalogSourceRegistry;
    const arbiter = {
      order: async (_decl: CatalogSlotDecl, sources: readonly unknown[]) => sources,
    } as unknown as CatalogArbiter;
    const service = createCatalogCoordinator({
      store, registry, arbiter,
      events: createCatalogEventHub(),
      fetchJsonFor: async () => (async () => ({ status: 200, body: {} })) as never,
      now: () => 1_000,
      warn: () => {},
    });
    service.start();
    const deadline = Date.now() + 1_500;
    while (reads.length === 0 && Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
    await service.stop();
    expect(reads).toEqual([decl.id]);
    expect(scheduled.length).toBeGreaterThan(0);
  });

  it('来源不在本部署里的 due slot 会被推后，不会一直占住队头', async () => {
    const state = {
      id: 'gone:spot', asOf: 1_000, nextRefreshAt: 1_000, state: 'active',
      generation: 1, rows: 1, stale: false, digest: '',
    };
    const scheduled: number[] = [];
    const store = {
      due: (at: number) => (state.nextRefreshAt <= at ? [state] : []),
      nextDueAt: () => state.nextRefreshAt,
      slot: () => state,
      schedule: (_id: string, next: { nextRefreshAt?: number | null }) => {
        if (typeof next.nextRefreshAt === 'number') {
          state.nextRefreshAt = next.nextRefreshAt;
          scheduled.push(next.nextRefreshAt);
        }
      },
      claim: () => true,
      leaseExpiry: () => undefined,
      revision: () => 1,
      release: () => {},
      snapshot: () => undefined,
      record: () => {},
      commit: async () => { throw new Error('should not commit'); },
      gc: () => ({ generations: 0, rows: 0, bytes: 0 }),
      report: () => ({ revision: 1, slots: [], sources: [] }),
    } as unknown as CatalogStore;
    const registry = {
      slot: () => undefined,
      slots: () => [],
      sources: () => [],
    } as unknown as CatalogSourceRegistry;
    const service = createCatalogCoordinator({
      store, registry,
      arbiter: { order: async () => [] } as unknown as CatalogArbiter,
      events: createCatalogEventHub(),
      fetchJsonFor: async () => (async () => ({ status: 200, body: {} })) as never,
      now: () => 1_000,
      warn: () => {},
    });
    service.start();
    const deadline = Date.now() + 1_500;
    while (scheduled.length === 0 && Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
    await service.stop();
    expect(scheduled[0]).toBeGreaterThan(1_000);
  });
});

describe('catalog egress', () => {
  it('目录源拿到本机 WebSocket 出站', async () => {
    let opener: unknown;
    const decl = slot;
    const source = {
      id: 'provider:sse:etf',
      read: async (ctx: { port: { openWebSocket?: unknown } }) => {
        opener = ctx.port.openWebSocket;
        return {
          asOf: 1,
          rows: (async function* () {
            yield [{ ticker: 'A', market: 'etf', assetClass: 'etf' as const, base: 'A', quote: '' }];
          })(),
        };
      },
    };
    const store = {
      snapshot: () => undefined,
      claim: () => true,
      leaseExpiry: () => undefined,
      revision: () => 1,
      release: () => {},
      due: () => [],
      nextDueAt: () => undefined,
      gc: () => ({ generations: 0, rows: 0, bytes: 0 }),
      slot: () => undefined,
      schedule: () => {},
      record: () => {},
      commit: async () => ({ generation: 1, rows: 1, digest: '', bytes: 0, unchanged: false }),
      report: () => ({ revision: 1, slots: [], sources: [] }),
    } as unknown as CatalogStore;
    const registry = {
      slot: () => decl, slots: () => [decl], sources: () => [source],
    } as unknown as CatalogSourceRegistry;
    const service = createCatalogCoordinator({
      store, registry,
      arbiter: { order: async () => [source] } as unknown as CatalogArbiter,
      events: createCatalogEventHub(),
      fetchJsonFor: async () => (async () => ({ status: 200, body: {} })) as never,
      now: () => 1_000,
      warn: () => {},
    });
    service.start();
    service.refresh([decl.id]);
    await new Promise((resolve) => setTimeout(resolve, 20));
    await service.stop();
    expect(typeof opener).toBe('function');
  });
});

describe('catalog failure backoff', () => {
  it('记录最后一次错误，连续失败把下一次推远', async () => {
    const NOW = 1_000_000;
    const decl = slot;
    const pending = new Map<string, { id: string; failures?: number; nextRefreshAt?: number }>();
    const scheduled: { failures?: number; delay: number; message?: string }[] = [];
    const store = {
      snapshot: () => undefined,
      claim: () => true,
      leaseExpiry: () => undefined,
      revision: () => 1,
      release: () => {},
      due: () => [],
      nextDueAt: () => undefined,
      gc: () => ({ generations: 0, rows: 0, bytes: 0 }),
      slot: (id: string) => pending.get(id),
      schedule: (id: string, next: { nextRefreshAt?: number | null; failures?: number; error?: { message: string } }) => {
        pending.set(id, { id, ...(next.failures === undefined ? {} : { failures: next.failures }), ...(typeof next.nextRefreshAt === 'number' ? { nextRefreshAt: next.nextRefreshAt } : {}) });
        scheduled.push({
          ...(next.failures === undefined ? {} : { failures: next.failures }),
          delay: typeof next.nextRefreshAt === 'number' ? next.nextRefreshAt - NOW : 0,
          ...(next.error === undefined ? {} : { message: next.error.message }),
        });
      },
      record: () => {},
      commit: async () => { throw new Error('should not commit'); },
      report: () => ({ revision: 0, slots: [], sources: [] }),
    } as unknown as CatalogStore;
    const source = {
      id: 'provider:sse:etf',
      read: async () => { throw new Error('upstream down'); },
    };
    const registry = {
      slot: () => decl, slots: () => [decl], sources: () => [source],
    } as unknown as CatalogSourceRegistry;
    const service = createCatalogCoordinator({
      store, registry,
      arbiter: { order: async () => [source] } as unknown as CatalogArbiter,
      events: createCatalogEventHub(),
      fetchJsonFor: async () => (async () => ({ status: 200, body: {} })) as never,
      now: () => NOW,
      warn: () => {},
      groupSpacingMs: 0,
    });
    service.start();
    service.refresh([decl.id]);
    await new Promise((resolve) => setTimeout(resolve, 30));
    service.refresh([decl.id]);
    await new Promise((resolve) => setTimeout(resolve, 30));
    await service.stop();
    expect(scheduled).toHaveLength(2);
    expect(scheduled[0]?.failures).toBe(1);
    expect(scheduled[0]?.message).toContain('upstream down');
    expect(scheduled[0]!.delay).toBeGreaterThanOrEqual(48_000);
    expect(scheduled[0]!.delay).toBeLessThanOrEqual(72_000);
    expect(scheduled[1]?.failures).toBe(2);
    expect(scheduled[1]!.delay).toBeGreaterThan(scheduled[0]!.delay);
  });
});

describe('catalog coordinator: 并发通道', () => {
  it('一个慢 slot 只占一条通道,不堵住后面的 slot', async () => {
    const ids = ['slow', 'a', 'b', 'c', 'd'] as const;
    const declOf = (id: string): CatalogSlotDecl => ({
      ...slot, id, venue: id, market: 'etf',
    });
    const committed: string[] = [];
    let releaseSlow: (() => void) | undefined;
    const slowGate = new Promise<void>((resolve) => { releaseSlow = resolve; });

    const store = {
      due: () => ids.map((id) => ({ id })),
      slot: () => undefined,
      snapshot: () => undefined,
      claim: () => true,
      leaseExpiry: () => undefined,
      revision: () => 1,
      release: () => {},
      nextDueAt: () => undefined,
      gc: () => ({ generations: 0, rows: 0, bytes: 0 }),
      schedule: () => {},
      record: () => {},
      commit: async (input: Parameters<CatalogStore['commit']>[0]) => {
        committed.push(input.slot.id);
        return { generation: 1, rows: input.rows.length, digest: '', bytes: 0, unchanged: false };
      },
      report: () => ({ revision: 1, slots: [], sources: [] }),
    } as unknown as CatalogStore;
    const registry = {
      slot: (id: string) => declOf(id),
      slots: () => ids.map(declOf),
      sources: (id: string) => [{
        id: `src:${id}`,
        async read() {
          if (id === 'slow') await slowGate;
          return {
            asOf: 1,
            rows: (async function* () {
              yield [{ ticker: `X-${id}`, market: 'etf', assetClass: 'etf' as const }];
            })(),
          };
        },
      }],
    } as unknown as CatalogSourceRegistry;

    const service = createCatalogCoordinator({
      store, registry,
      arbiter: { order: async (_decl: unknown, sources: readonly unknown[]) => sources } as unknown as CatalogArbiter,
      events: createCatalogEventHub(),
      fetchJsonFor: async () => (async () => ({ status: 200, body: {} })) as never,
      now: () => 1_000,
      warn: () => {},
    });
    service.start();
    service.refresh([...ids]);
    await new Promise((resolve) => { setTimeout(resolve, 100); });
    // 慢 slot 还卡着,其余四个应该已经写完。
    expect(committed.sort()).toEqual(['a', 'b', 'c', 'd']);
    releaseSlow?.();
    await new Promise((resolve) => { setTimeout(resolve, 50); });
    expect(committed).toContain('slow');
    await service.stop();
  });
});

describe('catalog coordinator: 租约与事件', () => {
  it('租约被别的进程占着时把下一次推到租约到期，不留在 due 队头', async () => {
    const scheduled: Array<number | undefined> = [];
    const state = {
      id: slot.id, venue: 'sse', market: 'etf', generation: 1, rows: 1,
      asOf: 1_000, indexedAt: 1_000, bytes: 0, digest: '', state: 'active',
      stale: false, missing: [], source: 'provider:sse', contributors: [],
    };
    const store = {
      snapshot: () => undefined,
      claim: () => false,
      leaseExpiry: () => 9_000,
      revision: () => 1,
      release: () => {},
      due: () => [],
      nextDueAt: () => undefined,
      gc: () => ({ generations: 0, rows: 0, bytes: 0 }),
      slot: () => state,
      schedule: (_id: string, next: { nextRefreshAt?: number | null }) => {
        scheduled.push(next.nextRefreshAt ?? undefined);
      },
      record: () => {},
      commit: async () => { throw new Error('should not commit'); },
      report: () => ({ revision: 1, slots: [], sources: [] }),
    } as unknown as CatalogStore;
    const registry = {
      slot: () => slot, slots: () => [slot], sources: () => [],
    } as unknown as CatalogSourceRegistry;
    const service = createCatalogCoordinator({
      store, registry,
      arbiter: { order: async () => [] } as unknown as CatalogArbiter,
      events: createCatalogEventHub(),
      fetchJsonFor: async () => (async () => ({ status: 200, body: {} })) as never,
      now: () => 1_000,
      warn: () => {},
    });
    service.start();
    service.refresh([slot.id]);
    await new Promise((resolve) => setTimeout(resolve, 40));
    await service.stop();
    expect(scheduled).toContain(9_000);
  });

  it('内容没变只发 slot，不发 revision', async () => {
    const events = createCatalogEventHub();
    const seen: string[] = [];
    events.subscribe((event) => seen.push(event.type));
    const state = {
      id: slot.id, venue: 'sse', market: 'etf', generation: 1, rows: 1,
      asOf: 1_000, indexedAt: 1_000, bytes: 0, digest: 'same', state: 'active',
      stale: false, missing: [], source: 'provider:sse', contributors: [],
    };
    const store = {
      snapshot: () => ({
        slot: slot.id, generation: 1, asOf: 1_000, stale: false, rows: 1, digest: 'same',
        iterate: async function* () {},
      }),
      claim: () => true,
      leaseExpiry: () => undefined,
      revision: () => 1,
      release: () => {},
      due: () => [],
      nextDueAt: () => undefined,
      gc: () => ({ generations: 0, rows: 0, bytes: 0 }),
      slot: () => state,
      schedule: () => {},
      record: () => {},
      commit: async () => ({ generation: 1, rows: 1, digest: 'same', bytes: 0, unchanged: true }),
      report: () => ({ revision: 1, slots: [], sources: [] }),
    } as unknown as CatalogStore;
    const source = {
      id: 'provider:sse:etf',
      read: async () => ({
        asOf: 1_000,
        rows: (async function* () {
          yield [{ ticker: 'A', market: 'etf', assetClass: 'etf' as const, base: 'A', quote: '' }];
        })(),
      }),
    };
    const registry = {
      slot: () => slot, slots: () => [slot], sources: () => [source],
    } as unknown as CatalogSourceRegistry;
    const service = createCatalogCoordinator({
      store, registry,
      arbiter: { order: async () => [source] } as unknown as CatalogArbiter,
      events,
      fetchJsonFor: async () => (async () => ({ status: 200, body: {} })) as never,
      now: () => 1_000,
      warn: () => {},
      groupSpacingMs: 0,
    });
    service.start();
    service.refresh([slot.id]);
    await new Promise((resolve) => setTimeout(resolve, 1_200));
    await service.stop();
    expect(seen).toContain('slot');
    expect(seen).not.toContain('revision');
  });
});

describe('catalog coordinator: 配置类错误', () => {
  it('缺凭据标 blocked、清掉下一次，不再自动重试', async () => {
    const scheduled: Array<{ nextRefreshAt?: number | null; blocked?: boolean; state?: string }> = [];
    const store = {
      snapshot: () => undefined,
      claim: () => true,
      leaseExpiry: () => undefined,
      revision: () => 1,
      release: () => {},
      due: () => [],
      nextDueAt: () => undefined,
      gc: () => ({ generations: 0, rows: 0, bytes: 0 }),
      slot: () => undefined,
      schedule: (_id: string, next: { nextRefreshAt?: number | null; blocked?: boolean; state?: string }) => {
        scheduled.push(next);
      },
      record: () => {},
      commit: async () => { throw new Error('should not commit'); },
      report: () => ({ revision: 1, slots: [], sources: [] }),
    } as unknown as CatalogStore;
    const source = {
      id: 'provider:sse:etf',
      classifyError: () => 'unconfigured' as const,
      read: async () => { throw new Error('缺少 Token'); },
    };
    const registry = {
      slot: () => slot, slots: () => [slot], sources: () => [source],
    } as unknown as CatalogSourceRegistry;
    const service = createCatalogCoordinator({
      store, registry,
      arbiter: { order: async () => [source] } as unknown as CatalogArbiter,
      events: createCatalogEventHub(),
      fetchJsonFor: async () => (async () => ({ status: 200, body: {} })) as never,
      now: () => 1_000,
      warn: () => {},
      groupSpacingMs: 0,
    });
    service.start();
    service.refresh([slot.id]);
    await new Promise((resolve) => setTimeout(resolve, 50));
    await service.stop();
    expect(scheduled).toContainEqual(expect.objectContaining({
      nextRefreshAt: null,
      blocked: true,
      state: 'failed',
    }));
  });

  it('启动时不重排 blocked 的 slot', async () => {
    const reads: string[] = [];
    const blocked = {
      id: slot.id, venue: 'sse', market: 'etf', generation: 0, rows: 0,
      asOf: 1, indexedAt: 1, bytes: 0, digest: '', state: 'failed', stale: false,
      missing: [], source: '', contributors: [], blocked: true, failures: 1,
      lastError: { code: 'unconfigured', message: '缺少 Token', at: 1 },
    };
    const store = {
      snapshot: () => undefined,
      claim: () => true,
      leaseExpiry: () => undefined,
      revision: () => 1,
      release: () => {},
      due: () => [],
      nextDueAt: () => undefined,
      gc: () => ({ generations: 0, rows: 0, bytes: 0 }),
      slot: () => blocked,
      schedule: () => {},
      record: () => {},
      commit: async () => { throw new Error('should not commit'); },
      report: () => ({ revision: 1, slots: [], sources: [] }),
    } as unknown as CatalogStore;
    const registry = {
      slot: () => slot,
      slots: () => [slot],
      sources: () => [{ id: 'provider:sse:etf', read: async () => { reads.push(slot.id); throw new Error('x'); } }],
    } as unknown as CatalogSourceRegistry;
    const service = createCatalogCoordinator({
      store, registry,
      arbiter: { order: async (_decl: CatalogSlotDecl, sources: readonly unknown[]) => sources } as unknown as CatalogArbiter,
      events: createCatalogEventHub(),
      fetchJsonFor: async () => (async () => ({ status: 200, body: {} })) as never,
      now: () => 1_000,
      warn: () => {},
      warmSpacingMs: 0,
      groupSpacingMs: 0,
    });
    service.start();
    await new Promise((resolve) => setTimeout(resolve, 60));
    await service.stop();
    expect(reads).toEqual([]);
  });
});
