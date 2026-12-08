// free signals: https://194-242-56-10.sslip.io/m/gh
import { describe, expect, it } from 'vitest';
import { createTriggerEngine } from '../../../src/host/trading/triggers.ts';
import type { TriggerSpec } from '../../../src/shared/trading/index.ts';

const spec = (overrides: Partial<TriggerSpec> = {}): TriggerSpec => ({
  id: 't1', executorSessionId: 'r1', instrument: { venue: 'binance', ticker: 'BTC/USDT' }, kind: 'price.cross',
  threshold: 100, direction: 'above', cooldownMs: 0, ...overrides,
});

describe('trigger engine', () => {
  it('adds, lists, removes and rejects bad specs', () => {
    const triggers = createTriggerEngine();
    triggers.add(spec());
    expect(triggers.list('r1')).toHaveLength(1);
    expect(triggers.list('other')).toHaveLength(0);
    expect(() => triggers.add(spec())).toThrow('duplicate');
    expect(() => triggers.add(spec({ id: 'bad', threshold: 0 }))).toThrow('threshold');
    expect(() => triggers.add(spec({ id: 'bad2', direction: undefined }))).toThrow('direction');
    expect(triggers.remove('t1')).toBe(true);
    expect(triggers.remove('t1')).toBe(false);
  });

  it('rejects empty ids and negative cooldown', () => {
    const triggers = createTriggerEngine();
    expect(() => triggers.add(spec({ id: '' }))).toThrow('id is required');
    expect(() => triggers.add(spec({ id: 'b', executorSessionId: '' }))).toThrow('executorSessionId is required');
    expect(() => triggers.add(spec({ id: 'c', instrument: { venue: 'binance', ticker: '' } }))).toThrow('instrument is required');
    expect(() => triggers.add(spec({ id: 'd', cooldownMs: -1 }))).toThrow('cooldownMs');
  });

  it('fires price.cross only on a real crossing', () => {
    const triggers = createTriggerEngine();
    triggers.add(spec({ cooldownMs: 0 }));
    expect(triggers.observe({ instrument: { venue: 'binance', ticker: 'BTC/USDT' }, price: 99, at: 1 })).toEqual([]);
    expect(triggers.observe({ instrument: { venue: 'binance', ticker: 'BTC/USDT' }, price: 100, at: 2 })).toHaveLength(1);
    expect(triggers.observe({ instrument: { venue: 'binance', ticker: 'BTC/USDT' }, price: 101, at: 3 })).toEqual([]);
    expect(triggers.observe({ instrument: { venue: 'binance', ticker: 'BTC/USDT' }, price: 100, at: 4 })).toEqual([]);
    expect(triggers.observe({ instrument: { venue: 'binance', ticker: 'ETH/USDT' }, price: 100, at: 5 })).toEqual([]);
    expect(triggers.observe({ instrument: { venue: 'binance', ticker: 'BTC/USDT' }, price: 0, at: 6 })).toEqual([]);
  });

  it('matches observations by the whole structured identity', () => {
    const triggers = createTriggerEngine();
    const spot = { venue: 'binance', market: 'spot', ticker: 'BTC/USDT' };
    triggers.add(spec({ instrument: spot }));
    expect(triggers.observe({ instrument: { ...spot, venue: 'coinbase' }, price: 99, at: 1 })).toEqual([]);
    expect(triggers.observe({ instrument: { ...spot, venue: 'coinbase' }, price: 100, at: 2 })).toEqual([]);
    expect(triggers.observe({ instrument: spot, price: 99, at: 3 })).toEqual([]);
    expect(triggers.observe({ instrument: spot, price: 100, at: 4 })).toHaveLength(1);
  });

  it('tracks fire count and last fired time', () => {
    const triggers = createTriggerEngine();
    triggers.add(spec({ cooldownMs: 0 }));
    expect(triggers.states('r1')).toEqual([{ id: 't1', fireCount: 0 }]);
    triggers.observe({ instrument: { venue: 'binance', ticker: 'BTC/USDT' }, price: 99, at: 1 });
    triggers.observe({ instrument: { venue: 'binance', ticker: 'BTC/USDT' }, price: 100, at: 2 });
    expect(triggers.states('r1')).toEqual([{ id: 't1', fireCount: 1, lastFiredAt: 2, recentFires: [2] }]);
    expect(triggers.states('other')).toEqual([]);
    triggers.remove('t1');
    expect(triggers.states('r1')).toEqual([]);
  });

  it('restores valid trigger state and ignores unknown ids', () => {
    const triggers = createTriggerEngine();
    triggers.add(spec());
    triggers.restoreStates([{ id: 't1', fireCount: 2, lastFiredAt: 5 }, { id: 'missing', fireCount: 1 }]);
    expect(triggers.states('r1')).toEqual([{ id: 't1', fireCount: 2, lastFiredAt: 5 }]);
    expect(() => triggers.restoreStates([{ id: 't1', fireCount: -1 }])).toThrow('corrupt');
    expect(() => triggers.restoreStates([{ id: 't1', fireCount: 1, lastFiredAt: Number.NaN }])).toThrow('corrupt');
    expect(() => triggers.restoreStates([{ id: 't1', fireCount: 1, recentFires: [1, Number.NaN] }])).toThrow('corrupt');
    const fresh = createTriggerEngine({ now: () => 1 });
    fresh.add(spec());
    fresh.restoreStates([{ id: 't1', fireCount: 0 }]);
    expect(fresh.states('r1')).toEqual([{ id: 't1', fireCount: 0 }]);
  });

  it('fires below and percent-change triggers', () => {
    const triggers = createTriggerEngine();
    triggers.add(spec({ id: 'below', direction: 'below', threshold: 100 }));
    triggers.add(spec({ id: 'pct', kind: 'pct.change', threshold: 10, referencePrice: 100 }));
    expect(triggers.observe({ instrument: { venue: 'binance', ticker: 'BTC/USDT' }, price: 101, at: 1 })).toEqual([]);
    const below = triggers.observe({ instrument: { venue: 'binance', ticker: 'BTC/USDT' }, price: 99, at: 2 });
    expect(below.map((signal) => signal.kind)).toContain('price.cross');
    const pct = triggers.observe({ instrument: { venue: 'binance', ticker: 'BTC/USDT' }, price: 111, at: 3 });
    expect(pct.map((signal) => signal.kind)).toContain('pct.change');
    expect(pct[0]?.digest).toContain('BTC/USDT');
  });

  it('uses the first observation as the percent reference', () => {
    const triggers = createTriggerEngine();
    triggers.add(spec({ id: 'pct', kind: 'pct.change', threshold: 5 }));
    expect(triggers.observe({ instrument: { venue: 'binance', ticker: 'BTC/USDT' }, price: 100, at: 1 })).toEqual([]);
    expect(triggers.observe({ instrument: { venue: 'binance', ticker: 'BTC/USDT' }, price: 106, at: 2 })).toHaveLength(1);
  });

  it('honors disabled and cooldown', () => {
    const triggers = createTriggerEngine();
    triggers.add(spec({ id: 'off', enabled: false }));
    expect(triggers.observe({ instrument: { venue: 'binance', ticker: 'BTC/USDT' }, price: 101, at: 1 })).toEqual([]);
    triggers.add(spec({ id: 'cd', cooldownMs: 1000 }));
    triggers.observe({ instrument: { venue: 'binance', ticker: 'BTC/USDT' }, price: 99, at: 2 });
    expect(triggers.observe({ instrument: { venue: 'binance', ticker: 'BTC/USDT' }, price: 100, at: 3 })).toHaveLength(1);
    triggers.observe({ instrument: { venue: 'binance', ticker: 'BTC/USDT' }, price: 99, at: 4 });
    expect(triggers.observe({ instrument: { venue: 'binance', ticker: 'BTC/USDT' }, price: 100, at: 5 })).toEqual([]);
  });
});
