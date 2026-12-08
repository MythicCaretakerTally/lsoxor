// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * Compose / 目录 / 痕迹的纯投影。
 * @module tests/client/actions-model
 */
import { describe, expect, test } from 'vitest';
import {
  catalogGroups,
  composeActionGroups,
  actionStatsOf,
  callCountsOf,
  filterCatalog,
  filterTraces,
  latencyBucketsOf,
  latencySlicesOf,
  schemaParamsOf,
  sortCatalog,
  tracesInRange,
  traceStatsOf,
} from '../../src/client/actions-model.ts';
import { sessionView } from './helpers.tsx';

const entries = [
  { name: 'chart.run_script', side: 'host', title: 'run', args: {}, idempotency: 'mutable' },
  { name: 'quote.get', side: 'host', title: 'quote', args: {}, idempotency: 'pure' },
  { name: 'chart.set_symbol', side: 'host', title: 'set', args: {}, idempotency: 'pure' },
  { name: 'list_actions', side: 'host', title: 'list', args: {}, idempotency: 'pure' },
] as const;

describe('actions model', () => {
  test('compose groups follow executor order and put compose last', () => {
    const groups = composeActionGroups(sessionView());
    expect(groups.map((group) => group.id)).toEqual(['paper:binance:linear-usdt', 'live:longbridge:stock', 'compose']);
    expect(groups[0]).toMatchObject({ label: 'Binance Perp', mode: 'paper', total: 1, available: 1 });
    expect(groups[2]?.rows[0]?.name).toBe('session.status');
  });

  test('catalog groups use the first name segment in first-appearance order', () => {
    expect(catalogGroups(entries).map((group) => group.id)).toEqual(['chart', 'quote', '']);
    expect(filterCatalog(entries, 'CHAR', 'all').map((entry) => entry.name)).toEqual(['chart.run_script', 'chart.set_symbol']);
    expect(filterCatalog(entries, '', 'client')).toEqual([]);
    expect(filterCatalog(entries, '', 'host')).toHaveLength(4);
  });

  test('schema params keep declaration order and required marks', () => {
    expect(schemaParamsOf({
      type: 'object',
      required: ['qty'],
      properties: {
        qty: { type: 'number', description: '数量' },
        memo: { type: 'string' },
        side: { enum: ['buy', 'sell'] },
      },
    })).toEqual([
      { name: 'qty', type: 'number', required: true, description: '数量' },
      { name: 'memo', type: 'string', required: false },
      { name: 'side', type: 'enum', required: false },
    ]);
    expect(schemaParamsOf({ type: 'object' })).toEqual([]);
  });

  test('catalog and trace stats are counts, not guesses', () => {
    const entries = [
      { name: 'chart.run_script', side: 'host', class: 'display', title: 'run', args: {}, idempotency: 'mutable' },
      { name: 'quote.get', side: 'host', class: 'headless', title: 'quote', args: {}, idempotency: 'pure' },
      { name: 'page.screenshot', side: 'client', class: 'render', title: 'shot', args: {}, idempotency: 'pure' },
    ] as const;
    expect(actionStatsOf(entries)).toMatchObject({ total: 3, host: 2, client: 1 });
    expect(actionStatsOf(entries).classes).toEqual(expect.arrayContaining([
      { key: 'display', count: 1 }, { key: 'headless', count: 1 }, { key: 'render', count: 1 },
    ]));
    const base = { at: 1, action: 'a', meta: false, argKeys: [] };
    expect(traceStatsOf([
      { ...base, outcome: 'ok', ms: 10 },
      { ...base, outcome: 'rejected', ms: 20 },
      { ...base, outcome: 'failed', ms: 30 },
    ])).toMatchObject({ total: 3, ok: 1, rejected: 1, failed: 1, averageMs: 20, maxMs: 30 });
  });

  test('latency slices aggregate by action and fold the tail', () => {
    const base = { meta: false, argKeys: [] };
    const traces = [
      { ...base, at: 1, action: 'a.one', outcome: 'ok' as const, ms: 100 },
      { ...base, at: 2, action: 'a.one', outcome: 'ok' as const, ms: 50 },
      { ...base, at: 3, action: 'b.two', outcome: 'ok' as const, ms: 90 },
      { ...base, at: 4, action: 'c.three', outcome: 'ok' as const, ms: 10 },
    ];
    expect(latencySlicesOf(traces, 2)).toEqual([
      { action: 'a.one', calls: 2, totalMs: 150, avgMs: 75, maxMs: 100 },
      { action: '', calls: 2, totalMs: 100, avgMs: 50, maxMs: 90 },
    ]);
    expect(latencySlicesOf(traces, 3)).toHaveLength(3);
    const many = [
      { ...base, at: 10, action: 'slow.once', outcome: 'ok' as const, ms: 100 },
      { ...base, at: 11, action: 'fast.many', outcome: 'ok' as const, ms: 20 },
      { ...base, at: 12, action: 'fast.many', outcome: 'ok' as const, ms: 20 },
      { ...base, at: 13, action: 'fast.many', outcome: 'ok' as const, ms: 20 },
      { ...base, at: 14, action: 'mid.one', outcome: 'ok' as const, ms: 50 },
    ];
    expect(latencySlicesOf(many, 2, 'count')[0]).toMatchObject({ action: 'fast.many', calls: 3 });
    expect(latencySlicesOf(many, 2, 'name')[0]?.action).toBe('fast.many');
  });

  test('latency buckets cover all calls on the time axis', () => {
    const base = { action: 'a', meta: false, argKeys: [], ms: 2, outcome: 'ok' as const };
    const traces = [
      { ...base, at: 0 },
      { ...base, at: 500 },
      { ...base, at: 1_000 },
    ];
    const buckets = latencyBucketsOf(traces, 4);
    expect(buckets).toHaveLength(4);
    expect(buckets.reduce((sum, bucket) => sum + bucket.calls, 0)).toBe(3);
    expect(buckets.reduce((sum, bucket) => sum + bucket.totalMs, 0)).toBe(6);
  });

  test('catalog sort uses call counts and name tiebreak', () => {
    const actions = [
      { name: 'a.one', side: 'host' as const, title: 'A', args: {}, idempotency: 'pure' as const },
      { name: 'b.two', side: 'client' as const, title: 'B', args: {}, idempotency: 'pure' as const },
      { name: 'c.three', side: 'host' as const, title: 'C', args: {}, idempotency: 'pure' as const },
    ];
    const traces = [
      { at: 1, action: 'a.one', meta: false, outcome: 'ok' as const, ms: 1, argKeys: [] },
      { at: 2, action: 'b.two', meta: false, outcome: 'ok' as const, ms: 1, argKeys: [] },
      { at: 3, action: 'b.two', meta: false, outcome: 'ok' as const, ms: 1, argKeys: [] },
    ];
    expect(sortCatalog(actions, 'calls', callCountsOf(traces)).map((a) => a.name)).toEqual(['b.two', 'a.one', 'c.three']);
    expect(sortCatalog(actions, 'side', new Map()).map((a) => a.name)).toEqual(['a.one', 'c.three', 'b.two']);
  });

  test('trace range keeps the last window', () => {
    const base = { action: 'a', meta: false, argKeys: [], ms: 1, outcome: 'ok' as const };
    const now = 1_000_000;
    const traces = [
      { ...base, at: now - 60_000 },
      { ...base, at: now - 10 * 60_000 },
      { ...base, at: now - 60 * 60_000 },
    ];
    expect(tracesInRange(traces, '5m', now)).toHaveLength(1);
    expect(tracesInRange(traces, '30m', now)).toHaveLength(2);
    expect(tracesInRange(traces, 'all', now)).toHaveLength(3);
  });

  test('trace filters select one outcome at a time', () => {
    const base = { at: 1, action: 'a', meta: false, ms: 1, argKeys: [] };
    const traces = [
      { ...base, outcome: 'ok' as const },
      { ...base, outcome: 'rejected' as const, code: 'bad-args' },
      { ...base, outcome: 'failed' as const, code: 'timeout' },
    ];
    expect(filterTraces(traces, 'rejected').map((entry) => entry.outcome)).toEqual(['rejected']);
    expect(filterTraces(traces, 'failed').map((entry) => entry.outcome)).toEqual(['failed']);
    expect(filterTraces(traces, 'ok').map((entry) => entry.outcome)).toEqual(['ok']);
    expect(filterTraces(traces, 'all')).toHaveLength(3);
  });
});
