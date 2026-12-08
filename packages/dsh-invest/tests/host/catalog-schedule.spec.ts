// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
import { describe, expect, it } from 'vitest';
import { catalogScheduleDeclaration } from '../../src/host/catalog/schedule.ts';
import type { CatalogService } from '../../src/host/catalog/service.ts';
import type { CatalogSlotDecl, CatalogSlotState } from '../../src/shared/invest/catalog.ts';

function decl(id: string, venue: string, market: string): CatalogSlotDecl {
  return {
    id,
    venue,
    market,
    title: { zh: `${venue} ${market}`, en: `${venue} ${market}` },
    version: 1,
    needs: [],
    cadence: { kind: 'interval', softTtlMs: 24 * 3_600_000 },
    retention: { softTtlMs: 24 * 3_600_000, hardTtlMs: 48 * 3_600_000, keepGenerations: 2 },
    merge: { mode: 'single' },
    limits: { maxRows: 100, maxBytes: 100 },
  };
}

function slot(overrides: Partial<CatalogSlotState>): CatalogSlotState {
  return {
    id: 'sse:equity',
    venue: 'sse',
    market: 'equity',
    generation: 1,
    source: 'test',
    contributors: [],
    asOf: 1,
    indexedAt: 1,
    rows: 10,
    bytes: 1,
    digest: 'x',
    state: 'active',
    stale: false,
    missing: [],
    ...overrides,
  };
}

function catalogOf(
  decls: readonly CatalogSlotDecl[],
  slots: readonly CatalogSlotState[],
  available = true,
): CatalogService {
  return {
    available: () => available,
    slotDecls: () => decls,
    slots: () => slots,
  } as unknown as CatalogService;
}

describe('catalog 的内置任务声明', () => {
  it('子项来自已注册的 slot，不依赖持久状态', () => {
    const declaration = catalogScheduleDeclaration(catalogOf(
      [decl('sse:equity', 'sse', 'equity'), decl('sse:etf', 'sse', 'etf')],
      [],
    ));
    expect(declaration.children?.()).toHaveLength(2);
    expect(declaration.children?.()[0]?.title).toEqual({ zh: 'sse equity', en: 'sse equity' });
    expect(declaration.children?.()[0]?.detail).toEqual({ zh: '等待首次刷新', en: 'Waiting for first refresh' });
    expect(declaration.nextAt()).toBeUndefined();
  });

  it('被暂停的 slot 说清原因，且没有 nextAt', () => {
    const declaration = catalogScheduleDeclaration(catalogOf(
      [decl('sse:equity', 'sse', 'equity')],
      [slot({
        blocked: true,
        state: 'failed',
        lastError: { code: 'unconfigured', message: '缺少 Token', at: 1 },
        failures: 1,
      })],
    ));
    const child = declaration.children?.()[0];
    expect(child?.detail).toEqual({
      zh: '缺少凭据，已暂停自动刷新',
      en: 'Missing credential; auto refresh paused',
    });
    expect(child?.status).toBe('paused');
    expect(child?.nextAt).toBeUndefined();
    expect(declaration.status()).toBe('paused');
    expect(declaration.nextAt()).toBeUndefined();
  });

  it('参数不匹配的暂停项单独说原因', () => {
    const declaration = catalogScheduleDeclaration(catalogOf(
      [decl('sse:equity', 'sse', 'equity')],
      [slot({
        blocked: true,
        state: 'failed',
        lastError: { code: 'bad-args', message: 'market 不认识', at: 1 },
        failures: 1,
      })],
    ));
    expect(declaration.children?.()[0]?.detail).toEqual({
      zh: '接口参数不匹配，已暂停自动刷新',
      en: 'Source rejected the request parameters; auto refresh paused',
    });
    expect(declaration.status()).toBe('paused');
  });

  it('以最早的下次刷新为 nextAt，并补上 slot 状态', () => {
    const declaration = catalogScheduleDeclaration(catalogOf(
      [decl('sse:equity', 'sse', 'equity'), decl('sse:etf', 'sse', 'etf')],
      [
        slot({ id: 'sse:equity', nextRefreshAt: Date.parse('2026-11-30T02:00:00Z'), indexedAt: Date.parse('2026-11-30T01:00:00Z') }),
        slot({ id: 'sse:etf', market: 'etf', nextRefreshAt: Date.parse('2026-11-30T01:30:00Z') }),
      ],
    ));
    expect(declaration.status()).toBe('active');
    expect(declaration.nextAt()).toBe('2026-11-30T01:30:00.000Z');
    expect(declaration.lastRun?.()?.at).toBe('2026-11-30T01:00:00.000Z');
    const children = declaration.children?.() ?? [];
    expect(children.map((child) => child.id)).toEqual(['sse:equity', 'sse:etf']);
    expect(children[0]?.detail).toEqual({ zh: '10 行', en: '10 rows' });
  });

  it('有失败 slot 时聚合状态为 error，子项单独标 error', () => {
    const declaration = catalogScheduleDeclaration(catalogOf(
      [decl('a', 'x', 'equity'), decl('b', 'x', 'etf')],
      [
        slot({ id: 'a', state: 'failed', lastError: { code: 'upstream-error', message: 'boom', at: 1 } }),
        slot({ id: 'b', market: 'etf' }),
      ],
    ));
    expect(declaration.status()).toBe('error');
    const children = declaration.children?.() ?? [];
    expect(children[0]?.status).toBe('error');
    expect(children[0]?.lastRun?.error).toBe('boom');
    expect(children[1]?.status).toBe('active');
  });

  it('首次刷新失败也落下次时点，不显示成没有排期', () => {
    const at = Date.parse('2026-11-30T03:00:00Z');
    const declaration = catalogScheduleDeclaration(catalogOf(
      [decl('sse:equity', 'sse', 'equity')],
      [slot({ id: 'sse:equity', generation: 0, rows: 0, state: 'failed', nextRefreshAt: at, lastError: { code: 'upstream-error', message: 'boom', at } })],
    ));
    const child = declaration.children?.()[0];
    expect(child?.nextAt).toBe('2026-11-30T03:00:00.000Z');
    expect(child?.detail).toEqual({ zh: '首次刷新失败', en: 'First refresh failed' });
    expect(declaration.nextAt()).toBe('2026-11-30T03:00:00.000Z');
  });

  it('失败次数进子项说明，但不是没有排期', () => {
    const at = Date.parse('2026-11-30T03:00:00Z');
    const declaration = catalogScheduleDeclaration(catalogOf(
      [decl('sse:equity', 'sse', 'equity')],
      [slot({ id: 'sse:equity', failures: 3, state: 'failed', nextRefreshAt: at, lastError: { code: 'rate-limited', message: '429', at } })],
    ));
    const child = declaration.children?.()[0];
    expect(child?.detail).toEqual({ zh: '10 行 · 失败 3 次', en: '10 rows · 3 failure(s)' });
    expect(child?.nextAt).toBe('2026-11-30T03:00:00.000Z');
    expect(child?.status).toBe('error');
  });

  it('存储不可用时 status 为 disabled', () => {
    const declaration = catalogScheduleDeclaration(catalogOf([], [], false));
    expect(declaration.status()).toBe('disabled');
    expect(declaration.nextAt()).toBeUndefined();
  });
});
