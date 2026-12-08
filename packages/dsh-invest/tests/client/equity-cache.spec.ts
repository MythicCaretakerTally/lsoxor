// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { readEquityCache, writeEquityCache } from '../../src/client/equity-cache.ts';

const point = (at: number) => ({ at, equity: at * 10, cash: at, positionsValue: at * 9 });

beforeEach(() => {
  localStorage.clear();
  vi.useRealTimers();
});

describe('equity cache', () => {
  it('reads back the same points and keeps session/account keys apart', () => {
    writeEquityCache('/w', 'es_1', undefined, [point(1), point(2)], true);
    expect(readEquityCache('/w', 'es_1', undefined)).toMatchObject({
      points: [point(1), point(2)],
      hasOlder: true,
    });
    expect(readEquityCache('/w', 'es_1', 'a1')).toBeUndefined();
    expect(readEquityCache('/w', 'es_2', undefined)).toBeUndefined();
    expect(readEquityCache('/other', 'es_1', undefined)).toBeUndefined();
  });

  it('expires after a day', () => {
    vi.useFakeTimers();
    vi.setSystemTime(1_000);
    writeEquityCache('/w', 'es_1', undefined, [point(1)], false);
    vi.setSystemTime(1_000 + 24 * 60 * 60 * 1_000 + 1);
    expect(readEquityCache('/w', 'es_1', undefined)).toBeUndefined();
  });

  it('ignores corrupt or malformed entries', () => {
    localStorage.setItem('dsh-invest:equity-pages:v1:["/w","es_1",""]', '{not json');
    expect(readEquityCache('/w', 'es_1', undefined)).toBeUndefined();
    localStorage.setItem('dsh-invest:equity-pages:v1:["/w","es_1",""]', JSON.stringify({
      points: [{ at: 1, equity: 10, cash: 1, positionsValue: 9 }, { at: 2, equity: 'x', cash: 2, positionsValue: 18 }],
      hasOlder: true,
      savedAt: Date.now(),
    }));
    expect(readEquityCache('/w', 'es_1', undefined)).toBeUndefined();
  });
});
