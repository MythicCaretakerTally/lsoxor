// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
import { mkdir, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { parquetWriteFile } from 'hyparquet-writer';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { openLakeCache } from '../../../src/host/lake/cache.ts';
import type { CheckRow } from '../../../src/host/lake/checks.ts';
import { coverageOf, resolveCoverage, resolveCoverageWithSummary, type CoverageDeps } from '../../../src/host/lake/coverage.ts';
import { createMarket, type Market } from '../../../src/host/lake/market.ts';
import { partName, seriesDir, seriesIdOf, tailPath } from '../../../src/host/lake/paths.ts';
import { appendTail } from '../../../src/host/lake/tail.ts';
import { bar, dataFor, lakeTimeframeMs, type Bar, type LakeCache, type SeriesKey } from '../../../src/host/lake/types.ts';
import { ALWAYS_OPEN_CALENDAR } from '../../../src/shared/lake/driver.ts';

const key: SeriesKey = { venue: 'binance', marketType: 'usdm', symbol: 'BTCUSDT', kind: 'trade', tf: '5m' };
const TF = lakeTimeframeMs(key.tf);
const T0 = Date.UTC(2026, 9, 26, 0, 0, 0);

let root = '';
let cache: LakeCache | undefined;
afterEach(async () => {
  cache?.close();
  cache = undefined;
  if (root !== '') await rm(root, { recursive: true, force: true });
  root = '';
});

async function makeRoot(): Promise<void> {
  root = await mkdtemp(join(tmpdir(), 'lake-cov-'));
  await mkdir(seriesDir(root, key), { recursive: true });
}

async function openCache(): Promise<LakeCache> {
  cache = openLakeCache({ path: join(root, '_cache', 'lake.sqlite'), lakeRoot: root, now: () => 1, warn: () => {} });
  return cache;
}

/** 写一个真 parquet part，返回路径。 */
async function writePart(target: SeriesKey, bars: readonly Bar[]): Promise<string> {
  const dir = seriesDir(root, target);
  await mkdir(dir, { recursive: true });
  const file = join(dir, partName(bars[0]!.eventTime, bars[bars.length - 1]!.eventTime));
  parquetWriteFile({ filename: file, columnData: dataFor(target.kind, bars) as never });
  return file;
}

function deps(warn: (message: string) => void = () => {}): {
  root: string;
  cache: LakeCache;
  warn: (message: string) => void;
} {
  if (cache === undefined) throw new Error('cache 未初始化');
  return { root, cache, warn };
}

function statusesOf(segments: readonly { status: string }[]): string[] {
  return segments.map((segment) => segment.status);
}

describe('lake coverageOf（record/read 用的首尾摘要）', () => {
  it('没有 part 也没有 tail ⇒ undefined', async () => {
    await makeRoot();
    expect(await coverageOf(root, key)).toBeUndefined();
  });

  it('只有 tail', async () => {
    await makeRoot();
    await appendTail(tailPath(root, key), [bar(1000, 1, 1, 1, 1), bar(2000, 1, 1, 1, 1)]);
    const coverage = await coverageOf(root, key);
    expect(coverage?.firstTs).toBe(1000);
    expect(coverage?.lastTs).toBe(2000);
    expect(coverage?.parts).toBe(0);
    expect(coverage?.tailRows).toBe(2);
  });

  it('part 与 tail 合并，bytes 求和', async () => {
    await makeRoot();
    const dir = seriesDir(root, key);
    await writeFile(join(dir, partName(1_577_836_800_000, 1_583_020_800_000)), 'x'.repeat(10));
    await writeFile(join(dir, partName(1_609_459_200_000, 1_614_556_800_000)), 'x'.repeat(20));
    await appendTail(tailPath(root, key), [bar(1_614_643_200_000, 1, 1, 1, 1)]);
    const coverage = await coverageOf(root, key);
    expect(coverage?.firstTs).toBe(1_577_836_800_000);
    expect(coverage?.lastTs).toBe(1_614_643_200_000);
    expect(coverage?.parts).toBe(2);
    expect(coverage?.bytes).toBeGreaterThanOrEqual(31);
  });
});

describe('lake resolveCoverage（唯一覆盖规则）', () => {
  it('tail 比 part 旧时首末取极值（补历史不让水位倒退）', async () => {
    await makeRoot();
    // 先落 2026-10-27 的新数据（压实成 part），再补 2026-10-26 的旧窗口（tail）。
    await writePart(key, [bar(T0 + 10 * TF, 1, 1, 1, 1), bar(T0 + 11 * TF, 1, 1, 1, 1)]);
    await appendTail(tailPath(root, key), [bar(T0, 1, 1, 1, 1), bar(T0 + TF, 1, 1, 1, 1)]);
    const coverage = await coverageOf(root, key);
    expect(coverage?.firstTs).toBe(T0);
    expect(coverage?.lastTs).toBe(T0 + 11 * TF);
  });

  it('索引覆盖的段是 covered，中间洞是 missing', async () => {
    await makeRoot();
    await openCache();
    await writePart(key, [bar(T0, 1, 1, 1, 1), bar(T0 + TF, 2, 2, 2, 2)]);
    await writePart(key, [bar(T0 + 3 * TF, 3, 3, 3, 3), bar(T0 + 4 * TF, 4, 4, 4, 4)]);

    const segments = await resolveCoverage(deps(), key, { from: T0, to: T0 + 4 * TF });

    expect(statusesOf(segments)).toEqual(['covered', 'missing', 'covered']);
    expect(segments).toEqual([
      // 覆盖是「每根 bar 管到下一根前一毫秒」：T0/T0+TF 覆盖到 T0+2TF-1，缺的是 T0+2TF 那根。
      { from: T0, to: T0 + 2 * TF - 1, status: 'covered' },
      { from: T0 + 2 * TF, to: T0 + 3 * TF - 1, status: 'missing' },
      { from: T0 + 3 * TF, to: T0 + 4 * TF, status: 'covered' },
    ]);
  });

  it('tail 的覆盖也算 covered（与 part 取并集）', async () => {
    await makeRoot();
    await openCache();
    await appendTail(tailPath(root, key), [bar(T0, 1, 1, 1, 1), bar(T0 + TF, 2, 2, 2, 2), bar(T0 + 2 * TF, 3, 3, 3, 3)]);

    const segments = await resolveCoverage(deps(), key, { from: T0, to: T0 + 3 * TF });

    expect(segments).toEqual([
      { from: T0, to: T0 + 3 * TF - 1, status: 'covered' },
      // 区间含 T0+3TF 这根 bar；它还没下，只剩这一个时间点。
      { from: T0 + 3 * TF, to: T0 + 3 * TF, status: 'missing' },
    ]);
  });

  it('相接的同状态段并成一段', async () => {
    await makeRoot();
    await openCache();
    await writePart(key, [bar(T0, 1, 1, 1, 1), bar(T0 + TF, 2, 2, 2, 2)]);
    await writePart(key, [bar(T0 + TF, 3, 3, 3, 3), bar(T0 + 2 * TF, 4, 4, 4, 4)]);

    const segments = await resolveCoverage(deps(), key, { from: T0, to: T0 + 2 * TF });

    expect(segments).toEqual([{ from: T0, to: T0 + 2 * TF, status: 'covered' }]);
  });

  it('只报告查询区间内的段（两端裁剪）', async () => {
    await makeRoot();
    await openCache();
    await writePart(key, [
      bar(T0, 1, 1, 1, 1), bar(T0 + TF, 2, 2, 2, 2), bar(T0 + 2 * TF, 3, 3, 3, 3),
      bar(T0 + 3 * TF, 4, 4, 4, 4), bar(T0 + 4 * TF, 5, 5, 5, 5),
    ]);

    const segments = await resolveCoverage(deps(), key, { from: T0 + TF, to: T0 + 3 * TF });

    expect(segments).toEqual([{ from: T0 + TF, to: T0 + 3 * TF, status: 'covered' }]);
  });

  it('没有任何 part/tail 时整段是 missing', async () => {
    await makeRoot();
    await openCache();

    const segments = await resolveCoverage(deps(), key, { from: T0, to: T0 + TF });

    expect(segments).toEqual([{ from: T0, to: T0 + TF, status: 'missing' }]);
  });

  it('读不出 parquet 的 part 是 unknown 而不是连续', async () => {
    await makeRoot();
    const lake = await openCache();
    const good = await writePart(key, [bar(T0, 1, 1, 1, 1), bar(T0 + TF, 2, 2, 2, 2)]);
    const corruptName = partName(T0 + 2 * TF, T0 + 3 * TF);
    await writeFile(join(seriesDir(root, key), corruptName), '这不是 parquet');

    const segments = await resolveCoverage(deps(), key, { from: T0, to: T0 + 3 * TF });

    // 好 part 的最后一根管到 T0+2TF-1，坏 part 从 T0+2TF 起：中间没有空洞。
    expect(statusesOf(segments)).toEqual(['covered', 'unknown']);
    expect(segments[1]).toEqual({ from: T0 + 2 * TF, to: T0 + 3 * TF, status: 'unknown' });
    // 坏 part 不能继续冒充覆盖：索引里只剩读得出的那个。
    expect(lake.partsOf(seriesIdOf(key))).toHaveLength(1);
    expect((await readdir(seriesDir(root, key))).sort()).toEqual([basename(good), `${corruptName}.corrupt`].sort());
  });

  it('unknown 优先于 covered（不知道的区间不拿另一份索引的覆盖去补）', async () => {
    await makeRoot();
    await openCache();
    await appendTail(tailPath(root, key), [bar(T0, 1, 1, 1, 1), bar(T0 + TF, 2, 2, 2, 2), bar(T0 + 2 * TF, 3, 3, 3, 3)]);
    // 坏 part 的文件名区间压在 tail 已覆盖的同一段时间上：spec §4.3 的优先级是 unknown 在前。
    await writeFile(join(seriesDir(root, key), partName(T0 + TF, T0 + 2 * TF)), '这不是 parquet');

    const segments = await resolveCoverage(deps(), key, { from: T0, to: T0 + 2 * TF });

    expect(statusesOf(segments)).toEqual(['covered', 'unknown']);
    expect(segments[1]).toEqual({ from: T0 + TF, to: T0 + 2 * TF, status: 'unknown' });
  });

  it('第二次查询复用索引（bytes/mtime 未变就不再读 parquet）', async () => {
    await makeRoot();
    const lake = await openCache();
    await writePart(key, [bar(T0, 1, 1, 1, 1), bar(T0 + TF, 2, 2, 2, 2)]);
    await writePart(key, [bar(T0 + 3 * TF, 3, 3, 3, 3), bar(T0 + 4 * TF, 4, 4, 4, 4)]);
    const first = await resolveCoverage(deps(), key, { from: T0, to: T0 + 4 * TF });
    const indexedAt = lake.partsOf(seriesIdOf(key)).map((part) => part.indexedAt);
    // 没有延迟的话「重读」与「跳过」可能落在同一毫秒，分不出是哪条路径。
    await new Promise((resolve) => setTimeout(resolve, 10));

    const second = await resolveCoverage(deps(), key, { from: T0, to: T0 + 4 * TF });

    expect(second).toEqual(first);
    expect(lake.partsOf(seriesIdOf(key)).map((part) => part.indexedAt)).toEqual(indexedAt);
  });

  it('目录列举不完整时整个查询区间记 unknown（不猜 missing）', async () => {
    await makeRoot();
    await openCache();
    await writePart(key, [bar(T0, 1, 1, 1, 1), bar(T0 + TF, 2, 2, 2, 2)]);
    expect(await resolveCoverage(deps(), key, { from: T0, to: T0 + 2 * TF })).toEqual([
      { from: T0, to: T0 + 2 * TF - 1, status: 'covered' },
      { from: T0 + 2 * TF, to: T0 + 2 * TF, status: 'missing' },
    ]);
    const dir = seriesDir(root, key);
    await rm(dir, { recursive: true, force: true });
    await writeFile(dir, '不是目录');
    const warnings: string[] = [];

    const segments = await resolveCoverage(
      deps((message) => warnings.push(message)),
      key,
      { from: T0, to: T0 + 2 * TF },
    );

    expect(segments).toEqual([{ from: T0, to: T0 + 2 * TF, status: 'unknown' }]);
    expect(warnings.some((message) => message.includes('保留'))).toBe(true);
  });

  it('from 大于 to 返回空', async () => {
    await makeRoot();
    await openCache();

    expect(await resolveCoverage(deps(), key, { from: T0 + TF, to: T0 })).toEqual([]);
  });
});

const HOUR = 3_600_000;

/** 只有 09:00–17:00 UTC 开盘的市场；`T0` 是当天 00:00。 */
function sessionMarket(extra: { holidays?: readonly string[] } = {}): Market {
  return createMarket({
    venue: 'binance',
    marketType: 'usdm',
    kinds: ['trade'],
    calendar: {
      timezone: 'UTC',
      sessions: [{ open: '09:00', close: '17:00' }],
      holidays: [...(extra.holidays ?? [])],
    },
  });
}

function check(from: number, to: number, verified = true, over: Partial<CheckRow> = {}): CheckRow {
  return {
    venue: key.venue,
    marketType: key.marketType,
    symbol: key.symbol,
    kind: key.kind,
    timeframe: key.tf,
    from,
    to,
    verified,
    ...over,
  };
}

function withChecks(market: Market | undefined, checks: readonly CheckRow[]): CoverageDeps {
  return { ...deps(), ...(market === undefined ? {} : { calendar: market.calendar }), checks };
}

describe('lake resolveCoverage 的单点区间', () => {
  it('开市日的单点没有数据时是 missing，不是 closed', async () => {
    await makeRoot();
    await openCache();
    const friday = Date.UTC(2026, 9, 30);
    const calendar = createMarket({
      venue: 'tencent', marketType: 'stock', kinds: ['trade'],
      calendar: {
        timezone: 'UTC',
        sessions: [{ open: '00:00', close: '24:00' }],
        holidays: ['2026-10-31', '2026-11-01'],
      },
    });
    const segments = await resolveCoverage(
      { ...deps(), calendar: calendar.calendar },
      { ...key, symbol: 'POINT', tf: '1d' },
      { from: friday, to: friday },
    );
    expect(segments).toEqual([{ from: friday, to: friday, status: 'missing' }]);
  });
});

describe('lake resolveCoverage 的日线周末', () => {
  it('日线跨周末时，休市日标 closed 而不是 missing', async () => {
    await makeRoot();
    await openCache();
    const daily: SeriesKey = { ...key, symbol: 'AAA', tf: '1d' };
    const friday = Date.UTC(2026, 9, 30);
    const monday = Date.UTC(2026, 10, 2);
    const tuesday = Date.UTC(2026, 10, 3);
    await writePart(daily, [
      bar(friday, 1, 1, 1, 1),
      bar(monday, 1, 1, 1, 1),
      bar(tuesday, 1, 1, 1, 1),
    ]);
    const calendar = createMarket({
      venue: 'tencent', marketType: 'stock', kinds: ['trade'],
      calendar: {
        timezone: 'UTC',
        sessions: [{ open: '00:00', close: '24:00' }],
        holidays: ['2026-10-31', '2026-11-01'],
      },
    });
    const segments = await resolveCoverage(
      { ...deps(), calendar: calendar.calendar },
      daily,
      { from: friday, to: tuesday },
    );
    expect(segments.some((segment) => segment.status === 'missing')).toBe(false);
    expect(segments.some((segment) => segment.status === 'closed')).toBe(true);
  });
});

describe('lake resolveCoverage 的核对表与日历（Task 14）', () => {
  it('verified 行把 missing 变成 verified-empty；非 verified 不变', async () => {
    await makeRoot();
    await openCache();
    const range = { from: T0 + 10 * HOUR, to: T0 + 14 * HOUR };
    const verified = [check(T0 + 11 * HOUR, T0 + 12 * HOUR)];

    expect(await resolveCoverage(withChecks(sessionMarket(), verified), key, range)).toEqual([
      // 段与段不再共享边界点：切掉 [11:00, 12:00] 后下一段从 12:00:00.001 起。
      { from: T0 + 10 * HOUR, to: T0 + 11 * HOUR - 1, status: 'missing' },
      { from: T0 + 11 * HOUR, to: T0 + 12 * HOUR, status: 'verified-empty', reason: '缺口已核对' },
      { from: T0 + 12 * HOUR + 1, to: T0 + 14 * HOUR, status: 'missing' },
    ]);

    const candidate = [check(T0 + 11 * HOUR, T0 + 12 * HOUR, false)];
    expect(await resolveCoverage(withChecks(sessionMarket(), candidate), key, range)).toEqual([
      { from: T0 + 10 * HOUR, to: T0 + 14 * HOUR, status: 'missing' },
    ]);
  });

  it('verified 不覆盖 covered（有数据优先于任何「应当为空」的断言）', async () => {
    await makeRoot();
    await openCache();
    await writePart(key, [bar(T0 + 10 * HOUR, 1, 1, 1, 1), bar(T0 + 10 * HOUR + TF, 2, 2, 2, 2)]);

    const segments = await resolveCoverage(
      withChecks(sessionMarket(), [check(T0 + 10 * HOUR, T0 + 10 * HOUR + 2 * TF)]),
      key,
      { from: T0 + 10 * HOUR, to: T0 + 10 * HOUR + 2 * TF },
    );

    expect(segments).toEqual([
      { from: T0 + 10 * HOUR, to: T0 + 10 * HOUR + 2 * TF - 1, status: 'covered' },
      // 覆盖到 10:05 那根为止还剩最后一个时间点，核对行只填它。
      { from: T0 + 10 * HOUR + 2 * TF, to: T0 + 10 * HOUR + 2 * TF, status: 'verified-empty', reason: '缺口已核对' },
    ]);
  });

  it('日历休市段是 closed', async () => {
    await makeRoot();
    await openCache();

    expect(await resolveCoverage(withChecks(sessionMarket(), []), key, { from: T0, to: T0 + 2 * HOUR })).toEqual([
      { from: T0, to: T0 + 2 * HOUR, status: 'closed', reason: '日历休市' },
    ]);
  });

  it('假期整天是 closed（session 与假期叠加）', async () => {
    await makeRoot();
    await openCache();

    const segments = await resolveCoverage(
      withChecks(sessionMarket({ holidays: ['2026-10-26'] }), []),
      key,
      { from: T0 + 8 * HOUR, to: T0 + 18 * HOUR },
    );

    expect(segments).toEqual([{ from: T0 + 8 * HOUR, to: T0 + 18 * HOUR, status: 'closed', reason: '日历休市' }]);
  });

  it('verified-empty 优先于 closed', async () => {
    await makeRoot();
    await openCache();

    const segments = await resolveCoverage(
      withChecks(sessionMarket(), [check(T0 + 8 * HOUR, T0 + 10 * HOUR)]),
      key,
      { from: T0 + 8 * HOUR, to: T0 + 10 * HOUR },
    );

    expect(segments).toEqual([
      { from: T0 + 8 * HOUR, to: T0 + 10 * HOUR, status: 'verified-empty', reason: '缺口已核对' },
    ]);
  });

  it('四种状态不重叠、铺满查询区间（段是同一份划分）', async () => {
    await makeRoot();
    await openCache();
    await writePart(key, [bar(T0 + 10 * HOUR, 1, 1, 1, 1), bar(T0 + 10 * HOUR + TF, 2, 2, 2, 2)]);
    const range = { from: T0 + 8 * HOUR, to: T0 + 18 * HOUR };
    const verifiedFrom = T0 + 12 * HOUR;
    const verifiedTo = T0 + 12 * HOUR + TF;

    const segments = await resolveCoverage(
      withChecks(sessionMarket(), [check(verifiedFrom, verifiedTo)]),
      key,
      range,
    );

    expect(segments).toEqual([
      // 休市段收在开盘前一毫秒；状态段之间不再共享端点，划分仍然铺满整个区间。
      { from: T0 + 8 * HOUR, to: T0 + 9 * HOUR - 1, status: 'closed', reason: '日历休市' },
      { from: T0 + 9 * HOUR, to: T0 + 10 * HOUR - 1, status: 'missing' },
      { from: T0 + 10 * HOUR, to: T0 + 10 * HOUR + 2 * TF - 1, status: 'covered' },
      { from: T0 + 10 * HOUR + 2 * TF, to: verifiedFrom - 1, status: 'missing' },
      { from: verifiedFrom, to: verifiedTo, status: 'verified-empty', reason: '缺口已核对' },
      { from: verifiedTo + 1, to: T0 + 17 * HOUR - 1, status: 'missing' },
      { from: T0 + 17 * HOUR, to: T0 + 18 * HOUR, status: 'closed', reason: '日历休市' },
    ]);
    expect(segments[0]?.from).toBe(range.from);
    expect(segments.at(-1)?.to).toBe(range.to);
    for (let index = 1; index < segments.length; index += 1) {
      expect(segments[index]!.from).toBeGreaterThanOrEqual(segments[index - 1]!.to);
    }
  });

  it('核对行只对同一系列（seriesPath + kind + timeframe）生效', async () => {
    await makeRoot();
    await openCache();
    const range = { from: T0 + 10 * HOUR, to: T0 + 11 * HOUR };

    expect(
      await resolveCoverage(
        withChecks(sessionMarket(), [check(T0 + 10 * HOUR, T0 + 11 * HOUR, true, { kind: 'markPrice' })]),
        key,
        range,
      ),
    ).toEqual([{ from: T0 + 10 * HOUR, to: T0 + 11 * HOUR, status: 'missing' }]);

    expect(
      await resolveCoverage(
        withChecks(sessionMarket(), [check(T0 + 10 * HOUR, T0 + 11 * HOUR, true, { seriesPath: 'binance/usdm/ETHUSDT/trade/5m' })]),
        key,
        range,
      ),
    ).toEqual([{ from: T0 + 10 * HOUR, to: T0 + 11 * HOUR, status: 'missing' }]);
  });

  it('verified 行压在读不出的 part 上仍是 unknown（不知道不能变成「确认没有」）', async () => {
    await makeRoot();
    await openCache();
    const from = T0 + 10 * HOUR;
    const to = T0 + 11 * HOUR;
    await writeFile(join(seriesDir(root, key), partName(from, to)), '这不是 parquet');

    const segments = await resolveCoverage(withChecks(sessionMarket(), [check(from, to)]), key, { from, to });

    expect(segments).toEqual([{ from, to, status: 'unknown' }]);
  });

  it('7×24 的市场没有 closed 段', async () => {
    await makeRoot();
    await openCache();
    const alwaysOpen = createMarket({ venue: 'binance', marketType: 'usdm', kinds: ['trade'], calendar: ALWAYS_OPEN_CALENDAR });

    expect(await resolveCoverage(withChecks(alwaysOpen, []), key, { from: T0, to: T0 + 2 * HOUR })).toEqual([
      { from: T0, to: T0 + 2 * HOUR, status: 'missing' },
    ]);
  });
});

describe('resolveCoverageWithSummary（一次补索引同时拿段与摘要）', () => {
  it('摘要与 coverageOf 同口径，读取不再额外列目录', async () => {
    await makeRoot();
    await openCache();
    await writePart(key, [bar(T0, 1, 1, 1, 1), bar(T0 + TF, 2, 2, 2, 2)]);

    const resolved = await resolveCoverageWithSummary(deps(), key, { from: T0, to: T0 + TF });
    const direct = await coverageOf(root, key);

    expect(resolved.segments).toEqual([{ from: T0, to: T0 + TF, status: 'covered' }]);
    expect(resolved.summary?.firstTs).toBe(direct?.firstTs);
    expect(resolved.summary?.lastTs).toBe(direct?.lastTs);
    expect(resolved.summary?.parts).toBe(direct?.parts);
  });

  it('租约期内不实扫：外部新增的 part 要等租约到期才可见', async () => {
    let clock = 1_000_000;
    const now = vi.spyOn(Date, 'now').mockImplementation(() => clock);
    try {
      await makeRoot();
      await openCache();
      await writePart(key, [bar(T0, 1, 1, 1, 1)]);
      const leased = { ...deps(), indexLeaseMs: 5_000 };
      const range = { from: T0, to: T0 + 3 * TF };

      // 只有第一根：它管到 T0+TF-1，后面是 missing。
      expect((await resolveCoverageWithSummary(leased, key, range)).segments).toEqual([
        { from: T0, to: T0 + TF - 1, status: 'covered' },
        { from: T0 + TF, to: T0 + 3 * TF, status: 'missing' },
      ]);

      // 外部新增第二段 part：租约期内仍是旧覆盖。
      await writePart(key, [bar(T0 + 2 * TF, 2, 2, 2, 2)]);
      expect((await resolveCoverageWithSummary(leased, key, range)).segments).toEqual([
        { from: T0, to: T0 + TF - 1, status: 'covered' },
        { from: T0 + TF, to: T0 + 3 * TF, status: 'missing' },
      ]);

      // 到期后重新实扫，新 part 出现：缺的那根（T0+TF）仍然缺，T0+2TF 那根补上了。
      clock += 6_000;
      expect((await resolveCoverageWithSummary(leased, key, range)).segments).toEqual([
        { from: T0, to: T0 + TF - 1, status: 'covered' },
        { from: T0 + TF, to: T0 + 2 * TF - 1, status: 'missing' },
        { from: T0 + 2 * TF, to: T0 + 3 * TF - 1, status: 'covered' },
        { from: T0 + 3 * TF, to: T0 + 3 * TF, status: 'missing' },
      ]);
    } finally {
      now.mockRestore();
    }
  });
});
