// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 行情落盘缓存（`bars.sqlite`）。
 *
 * 钉四件事：键归一化、追加/合并语义、`marks` 跨源聚合、坏库不抛。
 *
 * @module tests/host/feed/bars-cache
 */

import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createBarsDiskCache, timeframeLabel, type BarsDiskCache } from '../../../src/host/feed/bars-cache.ts';
import type { FeedBar } from '../../../src/host/feed/index.ts';

const roots: string[] = [];
const opened: BarsDiskCache[] = [];

afterEach(async () => {
  for (const cache of opened.splice(0)) cache.close?.();
  for (const dir of roots.splice(0)) await rm(dir, { recursive: true, force: true });
});

async function tempRoot(prefix: string): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), prefix));
  roots.push(dir);
  return dir;
}

async function makeCache(options: { readonly maxBars?: number } = {}) {
  const warned: string[] = [];
  const root = await tempRoot('dsh-invest-bars-cache-');
  const cache = createBarsDiskCache({
    root,
    warn: (message) => warned.push(message),
    ...(options.maxBars === undefined ? {} : { maxBars: options.maxBars }),
  });
  opened.push(cache);
  return { cache, warned, root };
}

function bar(time: number, close: number): FeedBar {
  return { time, open: close - 1, high: close + 1, low: close - 2, close, volume: 10 };
}

const key = { source: 'binance', symbol: 'BTCUSDT', timeframe: '60' } as const;

describe('bars cache', () => {
  it('stores one database under the cache root', async () => {
    const { cache, root } = await makeCache();
    await cache.write(key, [bar(3_600_000, 100)], 5_000);
    expect(cache.paths(key)).toEqual({ dir: root, file: join(root, 'bars.sqlite') });
  });

  it('reads back the same bars and normalises the symbol key', async () => {
    const { cache } = await makeCache();
    await cache.write({ ...key, symbol: 'BTC/USDT' }, [bar(3_600_000, 100), bar(7_200_000, 101)], 5_000);
    const entry = await cache.read({ ...key, symbol: 'btcusdt' });
    expect(entry?.bars.map((one) => one.close)).toEqual([100, 101]);
    expect(entry?.updatedAt).toBe(5_000);
    expect(await cache.read({ ...key, symbol: 'ETHUSDT' })).toBeUndefined();
  });

  it('merges by time, lets the newer value win, and keeps only the newest maxBars', async () => {
    const { cache } = await makeCache({ maxBars: 3 });
    await cache.write(key, [bar(1, 10), bar(2, 11), bar(3, 12)], 1_000);
    // 2 号桶被修正，并追加 4 号：合并后只留最近 3 根（2/3/4）。
    await cache.write(key, [bar(2, 99), bar(4, 13)], 2_000);
    const entry = await cache.read(key);
    expect(entry?.bars.map((one) => [one.time, one.close])).toEqual([[2, 99], [3, 12], [4, 13]]);
    expect(entry?.updatedAt).toBe(2_000);
    expect(await cache.info('binance', 'BTCUSDT')).toMatchObject({
      schemaVersion: 1,
      source: 'binance',
      symbol: 'BTCUSDT',
      updatedAt: 2_000,
      timeframes: { '1h': { bars: 3, from: 2, to: 4, updatedAt: 2_000 } },
    });
  });

  it('derives marks from bar closes at the bar close time, per source and timeframe', async () => {
    const { cache } = await makeCache();
    await cache.write(key, [bar(3_600_000, 100)], 1);
    await cache.write({ source: 'coinbase', symbol: 'BTCUSDT', timeframe: '1' }, [bar(3_600_000, 100.5)], 1);
    expect((await cache.marks({ source: 'binance', symbol: 'BTC/USDT' })).map((one) => [one.at, one.price]))
      .toEqual([[7_200_000, 100]]);
    expect((await cache.marks({ source: 'coinbase', symbol: 'BTCUSDT' })).map((one) => [one.at, one.price]))
      .toEqual([[3_660_000, 100.5]]);
  });

  it('answers a miss with undefined and never throws on a corrupt database', async () => {
    const { cache, root } = await makeCache();
    expect(await cache.read(key)).toBeUndefined();
    expect(await cache.info('binance', 'BTCUSDT')).toBeUndefined();
    expect(await cache.marks({ source: 'binance', symbol: 'BTCUSDT' })).toEqual([]);
    // 坏库要在打开时被发现；开着连接去改文件只会改到 WAL 外面。
    cache.close?.();
    for (const suffix of ['-wal', '-shm']) await rm(join(root, `bars.sqlite${suffix}`), { force: true });
    await writeFile(join(root, 'bars.sqlite'), 'not a database', 'utf8');

    const warned: string[] = [];
    const reopened = createBarsDiskCache({ root, warn: (message) => warned.push(message) });
    opened.push(reopened);
    expect(await reopened.read(key)).toBeUndefined();
    expect(warned.join('\n')).toContain('行情缓存');
    await reopened.write(key, [bar(3_600_000, 100)], 1);
    expect((await reopened.read(key))?.bars.length).toBe(1);
  });

  it('does not reopen after close', async () => {
    const { cache } = await makeCache();
    await cache.write(key, [bar(1, 10)], 1);
    cache.close?.();
    expect(await cache.read(key)).toBeUndefined();
  });

  it('maps Vela timeframes to storage labels', () => {
    expect(timeframeLabel('1')).toBe('1m');
    expect(timeframeLabel('60')).toBe('1h');
    expect(timeframeLabel('240')).toBe('4h');
    expect(timeframeLabel('D')).toBe('1d');
    expect(timeframeLabel('W')).toBe('1w');
    expect(timeframeLabel('Y')).toBe('1y');
    expect(timeframeLabel('7')).toBe('7m');
  });
});
