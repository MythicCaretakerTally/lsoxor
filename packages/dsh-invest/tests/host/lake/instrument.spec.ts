import { mkdir, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { openLakeCache } from '../../../src/host/lake/cache.ts';
import { instrumentFileOf, readInstrument, writeInstrument } from '../../../src/host/lake/instrument.ts';
import type { LakeCache, SeriesKey } from '../../../src/host/lake/types.ts';

const key: SeriesKey = { venue: 'binance', marketType: 'usdm', symbol: 'BTCUSDT', kind: 'trade', tf: '5m' };
let root = '';
let cache: LakeCache | undefined;
afterEach(async () => {
  cache?.close();
  cache = undefined;
  if (root !== '') await rm(root, { recursive: true, force: true });
  root = '';
});

const file = {
  schemaVersion: 1 as const,
  venue: 'binance',
  marketType: 'usdm',
  symbol: 'BTCUSDT',
  status: 'TRADING',
  tickSize: 0.1,
  listings: [{ validFrom: 1_577_836_800_000 }],
};

async function open(): Promise<LakeCache> {
  root = await mkdtemp(join(tmpdir(), 'lake-inst-'));
  await mkdir(join(root, '_meta'), { recursive: true });
  cache = openLakeCache({
    path: join(root, '_cache', 'lake.sqlite'),
    lakeRoot: root,
    now: () => Date.now(),
    warn: () => { /* 测试里不关心告警 */ },
  });
  return cache;
}

describe('lake instrument', () => {
  it('写入可读回', async () => {
    const c = await open();
    await writeInstrument(root, file);
    expect(await readInstrument(root, c, key)).toEqual(file);
  });

  it('粗键读不到直接文件时，从名录表里找到精确文件', async () => {
    const c = await open();
    const precise = {
      ...file,
      venue: 'gate',
      marketType: 'future-linear-usdt-20250328',
      symbol: 'BTC%2FUSDT%3AUSDT',
    };
    await writeInstrument(root, precise);
    c.replaceInstruments([precise], 1);
    const coarse: SeriesKey = {
      venue: 'gate', marketType: 'future-usdt', symbol: 'BTC%2FUSDT%3AUSDT', kind: 'trade', tf: '1h',
    };
    expect(await readInstrument(root, c, coarse)).toEqual(precise);
  });

  it('缓存缺席时只剩直接读，不抛', async () => {
    await open();
    await writeInstrument(root, file);
    expect(await readInstrument(root, undefined, key)).toEqual(file);
    expect(await readInstrument(root, undefined, { ...key, symbol: 'NOPE' })).toBeUndefined();
  });

  it('结构校验拒绝缺 listings', () => {
    expect(instrumentFileOf({ ...file, listings: undefined })).toBeUndefined();
    expect(instrumentFileOf(file)).toBeDefined();
  });

  it('展示名随 instrument.json 与名录往返;坏名字按坏文件拒绝', async () => {
    const c = await open();
    const named = { ...file, name: '比特币' };
    await writeInstrument(root, named);
    expect(await readInstrument(root, c, key)).toEqual(named);
    c.replaceInstruments([named], 1);
    expect(c.instrumentsOf('binance', 'usdm')[0]?.name).toBe('比特币');
    expect(instrumentFileOf({ ...file, name: '' })).toBeUndefined();
    expect(instrumentFileOf({ ...file, name: 42 })).toBeUndefined();
    // 没有名字的旧文件仍然合法。
    expect(instrumentFileOf(file)).toEqual(file);
  });

  it('名录往返：按市场、按标的、计数', async () => {
    const c = await open();
    expect(c.instrumentCount()).toBe(0);
    expect(c.instrumentFetchedAt()).toBe(0);
    c.replaceInstruments([file, { ...file, symbol: 'ETHUSDT' }], 7);
    expect(c.instrumentCount()).toBe(2);
    expect(c.instrumentFetchedAt()).toBe(7);
    expect(c.symbolsOf('binance', 'usdm')).toEqual(['BTCUSDT', 'ETHUSDT']);
    expect(c.instrumentsOf('binance', 'usdm')).toHaveLength(2);
    expect(c.instrumentMarkets()).toEqual([{ venue: 'binance', marketType: 'usdm', count: 2 }]);
    expect(c.findInstrument('binance', 'BTCUSDT', 'usdm')).toEqual(file);
  });

  /*
   * 粗市场声明（future-usdt / linear-unknown）必须在表里服务到精确市场键，
   * 否则「有市场却一条名录都没有」；而 spot 只认自己。
   */
  it('粗市场声明按 marketTypeMatches 服务到精确键', async () => {
    const c = await open();
    const precise = {
      ...file,
      venue: 'gate',
      marketType: 'future-linear-usdt-20250328',
    };
    c.replaceInstruments([precise], 1);
    expect(c.symbolsOf('gate', 'future-usdt')).toEqual(['BTCUSDT']);
    expect(c.symbolsOf('gate', 'future')).toEqual(['BTCUSDT']);
    expect(c.symbolsOf('gate', 'spot')).toEqual([]);
    expect(c.symbolsOf('gate', 'future-eur')).toEqual([]);
    // 同一个 family 的精确声明不替别的结算币兜底。
    expect(c.symbolsOf('gate', 'future-usdt')).not.toContain('ETHUSDT');
  });

  it('upsert 不删别的市场：spot 与 usdm 各占各的行', async () => {
    const c = await open();
    c.replaceInstruments([file], 1);
    c.replaceInstruments([{ ...file, marketType: 'spot' }], 2);
    expect(c.instrumentCount()).toBe(2);
    expect(c.instrumentsOf('binance', 'spot')).toHaveLength(1);
    expect(c.instrumentsOf('binance', 'usdm')).toHaveLength(1);
  });

});
