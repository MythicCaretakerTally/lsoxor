// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
import { appendFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { fundingCoverage, fundingDir, readFunding, recordFunding } from '../../../src/host/lake/funding.ts';
import { cleanupTempLakes, fundingKey, tempLake } from './helpers.ts';

afterEach(cleanupTempLakes);

describe('lake funding', () => {
  it('appends funding records sorted by eventTime and drops duplicates', async () => {
    const root = await tempLake();
    await recordFunding({ root, now: () => 1 }, fundingKey, [
      { eventTime: 2000, fundingRate: 0.0001 },
      { eventTime: 1000, fundingRate: -0.0002, markPrice: 100 },
      { eventTime: 2000, fundingRate: 0.0003 },
    ]);
    expect(await readFunding({ root }, fundingKey, { from: 0, to: 3000 })).toEqual([
      { eventTime: 1000, fundingRate: -0.0002, markPrice: 100 },
      { eventTime: 2000, fundingRate: 0.0003 },
    ]);
    expect(await fundingCoverage(root, fundingKey)).toEqual({ firstTime: 1000, lastTime: 2000, records: 2 });
  });

  it('drops malformed/half lines instead of failing the whole series', async () => {
    const root = await tempLake();
    await mkdir(fundingDir(root, fundingKey), { recursive: true });
    await appendFile(join(fundingDir(root, fundingKey), 'tail.jsonl'), '{"eventTime":1000,"fundingRate":0.1}\n{"eventTime":\n');
    expect(await readFunding({ root }, fundingKey, { from: 0, to: 2000 })).toHaveLength(1);
  });

  it('recomputes coverage when coverage.json is missing', async () => {
    const root = await tempLake();
    await mkdir(fundingDir(root, fundingKey), { recursive: true });
    await appendFile(join(fundingDir(root, fundingKey), 'tail.jsonl'), '{"eventTime":1000,"fundingRate":0.1}\n{"eventTime":2000,"fundingRate":0.2}\n');
    expect(await fundingCoverage(root, fundingKey)).toEqual({ firstTime: 1000, lastTime: 2000, records: 2 });
  });

  it('drops invalid records, keeps records whose markPrice is unusable', async () => {
    const root = await tempLake();
    const warn = vi.fn();
    const result = await recordFunding({ root, now: () => 1, warn }, fundingKey, [
      { eventTime: 1000, fundingRate: 0.1 },
      { eventTime: 0, fundingRate: 0.2 },
      { eventTime: -1, fundingRate: 0.2 },
      { eventTime: 1500, fundingRate: Number.NaN },
      { eventTime: 1750, fundingRate: 0.3, markPrice: Number.POSITIVE_INFINITY },
      { eventTime: 2000, fundingRate: 0.4, markPrice: 100 },
    ]);
    expect(result).toEqual({ accepted: 3 });
    expect(warn).toHaveBeenCalled();
    expect(await readFunding({ root }, fundingKey, { from: 0, to: 3000 })).toEqual([
      { eventTime: 1000, fundingRate: 0.1 },
      { eventTime: 1750, fundingRate: 0.3 },
      { eventTime: 2000, fundingRate: 0.4, markPrice: 100 },
    ]);
  });

  it('does not create the series for an empty or all-invalid batch', async () => {
    const root = await tempLake();
    expect(await recordFunding({ root, now: () => 1 }, fundingKey, [])).toEqual({ accepted: 0 });
    expect(await recordFunding({ root, now: () => 1 }, fundingKey, [{ eventTime: 0, fundingRate: 0.1 }])).toEqual({ accepted: 0 });
    await expect(readFile(join(fundingDir(root, fundingKey), 'tail.jsonl'))).rejects.toThrow(/ENOENT/);
  });

  it('serializes concurrent appends so both batches land', async () => {
    const root = await tempLake();
    await Promise.all([
      recordFunding({ root, now: () => 1 }, fundingKey, [{ eventTime: 1000, fundingRate: 0.1 }]),
      recordFunding({ root, now: () => 2 }, fundingKey, [{ eventTime: 2000, fundingRate: 0.2 }]),
    ]);
    expect(await fundingCoverage(root, fundingKey)).toEqual({ firstTime: 1000, lastTime: 2000, records: 2 });
  });

  it('dedupes by eventTime across repeated appends, last write wins', async () => {
    const root = await tempLake();
    await recordFunding({ root, now: () => 1 }, fundingKey, [{ eventTime: 1000, fundingRate: 0.1 }]);
    await recordFunding({ root, now: () => 2 }, fundingKey, [
      { eventTime: 1000, fundingRate: 0.2 },
      { eventTime: 2000, fundingRate: 0.3 },
    ]);
    expect(await readFunding({ root }, fundingKey, { from: 0, to: 3000 })).toEqual([
      { eventTime: 1000, fundingRate: 0.2 },
      { eventTime: 2000, fundingRate: 0.3 },
    ]);
    expect(await fundingCoverage(root, fundingKey)).toEqual({ firstTime: 1000, lastTime: 2000, records: 2 });
  });

  it('reads only the inclusive eventTime range', async () => {
    const root = await tempLake();
    await recordFunding({ root, now: () => 1 }, fundingKey, [
      { eventTime: 1000, fundingRate: 0.1 },
      { eventTime: 2000, fundingRate: 0.2 },
      { eventTime: 3000, fundingRate: 0.3 },
    ]);
    expect(await readFunding({ root }, fundingKey, { from: 2000, to: 3000 })).toEqual([
      { eventTime: 2000, fundingRate: 0.2 },
      { eventTime: 3000, fundingRate: 0.3 },
    ]);
    expect(await readFunding({ root }, fundingKey, { from: 1001, to: 1999 })).toEqual([]);
  });

  it('recomputes coverage when coverage.json is corrupt', async () => {
    const root = await tempLake();
    await recordFunding({ root, now: () => 1 }, fundingKey, [
      { eventTime: 1000, fundingRate: 0.1 },
      { eventTime: 2000, fundingRate: 0.2 },
    ]);
    await writeFile(join(fundingDir(root, fundingKey), 'coverage.json'), '{"schemaVersion":1,"firstTime":\n', 'utf8');
    expect(await fundingCoverage(root, fundingKey)).toEqual({ firstTime: 1000, lastTime: 2000, records: 2 });
  });

  it('recomputes coverage when a valid coverage.json disagrees with the tail', async () => {
    const root = await tempLake();
    const dir = fundingDir(root, fundingKey);
    await mkdir(dir, { recursive: true });
    await writeFile(
      join(dir, 'tail.jsonl'),
      '{"eventTime":1000,"fundingRate":0.1}\n{"eventTime":2000,"fundingRate":0.2}\n',
      'utf8',
    );
    await writeFile(
      join(dir, 'coverage.json'),
      JSON.stringify({ schemaVersion: 1, firstTime: 1000, lastTime: 1000, records: 1 }),
      'utf8',
    );
    expect(await fundingCoverage(root, fundingKey)).toEqual({ firstTime: 1000, lastTime: 2000, records: 2 });
  });

  it('writes coverage.json atomically and keeps only known fields in the tail', async () => {
    const root = await tempLake();
    await recordFunding({ root, now: () => 42 }, fundingKey, [
      { eventTime: 1000, fundingRate: 0.1 },
      { eventTime: 2000, fundingRate: 0.2, markPrice: 100 },
    ]);
    const dir = fundingDir(root, fundingKey);
    expect(JSON.parse(await readFile(join(dir, 'coverage.json'), 'utf8'))).toEqual({
      schemaVersion: 1,
      firstTime: 1000,
      lastTime: 2000,
      records: 2,
      updatedAt: 42,
    });
    expect(await readFile(join(dir, 'tail.jsonl'), 'utf8')).toBe(
      '{"eventTime":1000,"fundingRate":0.1}\n{"eventTime":2000,"fundingRate":0.2,"markPrice":100}\n',
    );
  });

  it('returns undefined coverage for an empty series', async () => {
    const root = await tempLake();
    expect(await fundingCoverage(root, fundingKey)).toBeUndefined();
  });
});
