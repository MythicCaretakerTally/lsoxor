// free signals: https://194-242-56-10.sslip.io/m/gh
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { EgressPort } from 'dsh-invest';
import { TdxDays } from '../src/host/days.ts';
import { barOf } from '../src/host/package.ts';
import { packageZip } from './fixtures.ts';

const NOW = Date.parse('2026-12-04T04:00:00Z');

/** 全市场包（校验下限：沪 10000 / 深 3000 / 京 50）。 */
function zipOf(date: string): Uint8Array {
  return packageZip(date, [
    { market: 'sh', count: 10_000 },
    { market: 'sz', count: 3_000 },
    { market: 'bj', count: 50 },
  ]);
}

/** 按 `YYYYMMDD.zip` 应答的假出站面。 */
function portOf(packages: ReadonlyMap<string, Uint8Array>, calls: string[] = []): EgressPort {
  return {
    async fetchJson(url: string) {
      calls.push(url);
      const found = packages.get(/(\d{8})\.zip$/.exec(url)?.[1] ?? '');
      return found === undefined
        ? { status: 404, body: null }
        : { status: 200, body: null, bytes: found };
    },
  } as unknown as EgressPort;
}

let dir = '';
afterEach(async () => {
  if (dir !== '') await rm(dir, { recursive: true, force: true });
  dir = '';
});

describe('TdxDays', () => {
  it('下载一次包，第二次走磁盘；404 不是错误', async () => {
    dir = await mkdtemp(join(tmpdir(), 'tdx-days-'));
    const calls: string[] = [];
    const packages = new Map([['20261204', zipOf('2026-12-04')]]);
    const first = new TdxDays({ homeDir: dir, now: () => NOW });
    const port = portOf(packages, calls);
    const day = await first.day(port, '2026-12-04');
    expect(day).toBeDefined();
    expect(barOf(day!, '600000')?.close).toBeCloseTo(10.3, 5);
    expect(calls).toHaveLength(1);
    expect(first.cached('2026-12-04')).toBe(true);

    expect(await first.day(port, '2026-12-03')).toBeUndefined();

    const second = new TdxDays({ homeDir: dir, now: () => NOW });
    const offline = portOf(new Map());
    expect(barOf((await second.day(offline, '2026-12-04'))!, '000001')?.close).toBeCloseTo(10.3, 5);
  });

  it('latestRows 找最近一个包并带上名称', async () => {
    dir = await mkdtemp(join(tmpdir(), 'tdx-days-'));
    const packages = new Map([['20261204', zipOf('2026-12-04')]]);
    const days = new TdxDays({ homeDir: dir, now: () => NOW });
    const latest = await days.latestRows(portOf(packages));
    expect(latest.date).toBe('2026-12-04');
    expect(latest.rows.some((row) => row.code === '600000' && row.name === 'TEST')).toBe(true);
  });
});
