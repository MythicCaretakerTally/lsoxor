/**
 * 资金费序列：湖自己的 `funding` 目录，一行一条 JSON。
 *
 * 资金费装不进 `Bar`（没有 OHLCV 列），也不该落到 provider 的 sidecar —— 它和 bar
 * 一样是湖的序列，受单写者与指纹约束。区别只在维度：资金费没有 tf，`eventTime`
 * 本身就是唯一键，所以目录比 `seriesDir` 少 kind/tf 两层。
 *
 * 三条硬约束沿用热尾（`tail.ts`）的理由：
 * 1. 追加前截断半行 —— 否则崩溃留下的无换行尾行会和新行粘成一条坏 JSON；
 * 2. 坏行只丢自己 —— 一行解析失败不能让整条序列读不出来；
 * 3. 写入 = 整批一次 write + fsync；空批不建文件。
 *
 * @module dsh-invest/host/lake/funding
 */

import { mkdir, open, readFile, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { writeJsonAtomic } from './instrument.ts';
import { isPortableSegment } from './paths.ts';
import { withSeriesLock } from './serial.ts';
import type { FundingRecord, FundingSeriesKey } from './venues/types.ts';

/** 覆盖：首尾记录时刻与去重后的条数。 */
export interface FundingCoverage {
  readonly firstTime: number;
  readonly lastTime: number;
  readonly records: number;
}

/** 读依赖。 */
export interface FundingReadDeps {
  readonly root: string;
}

/** 写依赖。`now` 只进 `coverage.json` 的 `updatedAt`，不参与任何判断。 */
export interface FundingRecordDeps extends FundingReadDeps {
  readonly now: () => number;
  readonly warn?: (message: string) => void;
}

/** 区间（两端闭）。 */
export interface FundingRange {
  readonly from: number;
  readonly to: number;
}

function segment(value: string): string {
  if (!isPortableSegment(value)) throw new TypeError(`lake: 非法路径段 "${value}"`);
  return value;
}

/** `<root>/<venue>/<marketType>/<symbol>/funding`。 */
export function fundingDir(root: string, key: FundingSeriesKey): string {
  return join(root, segment(key.venue), segment(key.marketType), segment(key.symbol), 'funding');
}

/**
 * 写锁的键。与 bar 的 `seriesIdOf` 分开：两者目录不同、生命周期不同，抢同一把锁
 * 只会让 funding 的追加被 bar 的压实挡住。
 */
function lockKey(key: FundingSeriesKey): string {
  return ['funding', segment(key.venue), segment(key.marketType), segment(key.symbol)].join(':');
}

function tailPath(dir: string): string {
  return join(dir, 'tail.jsonl');
}

function coveragePath(dir: string): string {
  return join(dir, 'coverage.json');
}

/**
 * 一条记录的结构校验；不合法返回 `undefined`。
 *
 * `eventTime` 是去重/排序键，非正数没有意义（epoch 之前没有交易所）；`fundingRate`
 * 带了就必须是有限数 —— `null` / `NaN` 进了 JSON 就变成 `null` 或丢失，回放时会
 * 静默按 0 结算。
 *
 * `markPrice` 坏掉只丢这个字段，不丢整条：一次结算真实发生了，回放缺 mark 还有
 * 「用帧 mark + `funding-mark-frame` 警告」的兜底，丢记录则会漏掉一笔资金费。
 */
function recordOf(raw: unknown): FundingRecord | undefined {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return undefined;
  const value = raw as Record<string, unknown>;
  const eventTime = value['eventTime'];
  const fundingRate = value['fundingRate'];
  const markPrice = value['markPrice'];
  if (typeof eventTime !== 'number' || !Number.isFinite(eventTime) || eventTime <= 0) return undefined;
  if (typeof fundingRate !== 'number' || !Number.isFinite(fundingRate)) return undefined;
  if (typeof markPrice === 'number' && Number.isFinite(markPrice)) return { eventTime, fundingRate, markPrice };
  return { eventTime, fundingRate };
}

function lineOf(value: unknown): FundingRecord | undefined {
  if (typeof value !== 'string') return undefined;
  try {
    return recordOf(JSON.parse(value));
  } catch {
    return undefined;
  }
}

/** tail 里所有可解析的记录，按 `eventTime` 去重升序（同值后写优先）。 */
async function scanTail(path: string): Promise<FundingRecord[]> {
  const raw = await readFile(path, 'utf8').catch(() => undefined);
  if (raw === undefined || raw === '') return [];
  const byTime = new Map<number, FundingRecord>();
  for (const line of raw.split('\n')) {
    if (line.trim() === '') continue;
    const value = lineOf(line);
    if (value !== undefined) byTime.set(value.eventTime, value);
  }
  return [...byTime.values()].sort((a, b) => a.eventTime - b.eventTime);
}

/** 读区间内的记录；坏行/半行只丢自己。 */
export async function readFunding(
  deps: FundingReadDeps,
  key: FundingSeriesKey,
  range: FundingRange,
): Promise<readonly FundingRecord[]> {
  const records = await scanTail(tailPath(fundingDir(deps.root, key)));
  return records.filter((value) => value.eventTime >= range.from && value.eventTime <= range.to);
}

/** 追加一批记录。 */
async function appendRecords(path: string, records: readonly FundingRecord[]): Promise<void> {
  await truncateTornLine(path);
  const text = records.map((value) => `${JSON.stringify(value)}\n`).join('');
  const handle = await open(path, 'a');
  try {
    const { bytesWritten } = await handle.write(text);
    if (bytesWritten !== Buffer.byteLength(text)) {
      throw new Error(`lake: funding tail 短写（写入 ${bytesWritten}/${Buffer.byteLength(text)} 字节）`);
    }
    await handle.sync();
  } finally {
    await handle.close();
  }
}

async function truncateTornLine(path: string): Promise<void> {
  const info = await stat(path).catch(() => undefined);
  if (info === undefined || info.size === 0) return;
  const raw = await readFile(path, 'utf8');
  if (raw.endsWith('\n')) return;
  const cut = raw.lastIndexOf('\n') + 1;
  // 与 tail.ts 同一取舍：不用「读全文 → O_TRUNC 重写」，那会在崩溃时丢掉整段 tail。
  const handle = await open(path, 'r+');
  try {
    await handle.truncate(cut);
    await handle.sync();
  } finally {
    await handle.close();
  }
}

/**
 * 读覆盖；缺失/损坏时扫 tail 重算（只读，不回写）。
 *
 * `coverage.json` 有效也要和 tail 对一遍：崩溃或外部截断能留下「覆盖说得通、tail
 * 却少了尾部」的组合，而覆盖是 ensure 判断「还缺哪段」的输入 —— 信它就会在零条
 * 记录时报告完整。资金费一天几条，重扫的代价远小于漏掉一段。
 */
export async function fundingCoverage(root: string, key: FundingSeriesKey): Promise<FundingCoverage | undefined> {
  const dir = fundingDir(root, key);
  const raw = await readFile(coveragePath(dir), 'utf8').catch(() => undefined);
  const stored = raw === undefined ? undefined : coverageOf(raw);
  const records = await scanTail(tailPath(dir));
  if (records.length === 0) return undefined;
  const actual: FundingCoverage = {
    firstTime: records[0]!.eventTime,
    lastTime: records[records.length - 1]!.eventTime,
    records: records.length,
  };
  if (stored !== undefined
    && stored.firstTime === actual.firstTime
    && stored.lastTime === actual.lastTime
    && stored.records === actual.records) return stored;
  return actual;
}

function coverageOf(raw: string): FundingCoverage | undefined {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return undefined;
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return undefined;
  const value = parsed as Record<string, unknown>;
  if (value['schemaVersion'] !== 1) return undefined;
  const { firstTime, lastTime, records } = value;
  if (typeof firstTime !== 'number' || !Number.isFinite(firstTime)) return undefined;
  if (typeof lastTime !== 'number' || !Number.isFinite(lastTime)) return undefined;
  if (typeof records !== 'number' || !Number.isInteger(records) || records <= 0) return undefined;
  if (firstTime > lastTime) return undefined;
  return { firstTime, lastTime, records };
}

/**
 * 落一批资金费：校验/去重/排序 → 追加 tail（fsync 后才继续）→ 原子写覆盖。
 *
 * 返回的 `accepted` 是**本批**写进 tail 的条数；同一 `eventTime` 重复写入仍算
 * accepted（它是一行真实的追加），覆盖里的 `records` 才是去重后的真相。
 */
export async function recordFunding(
  deps: FundingRecordDeps,
  key: FundingSeriesKey,
  records: readonly FundingRecord[],
): Promise<{ accepted: number }> {
  const byTime = new Map<number, FundingRecord>();
  let dropped = 0;
  for (const raw of records) {
    const value = recordOf(raw);
    if (value === undefined) {
      dropped += 1;
      continue;
    }
    byTime.set(value.eventTime, value);
  }
  if (dropped > 0) deps.warn?.(`lake: 丢弃 ${dropped} 条非法 funding 记录`);
  const list = [...byTime.values()].sort((a, b) => a.eventTime - b.eventTime);
  if (list.length === 0) return { accepted: 0 };

  await withSeriesLock(lockKey(key), async () => {
    const dir = fundingDir(deps.root, key);
    await mkdir(dir, { recursive: true });
    await appendRecords(tailPath(dir), list);

    // 覆盖必须按 tail 重算而不是按本批累加：跨批次重复的 eventTime 只在文件里一行算数。
    const merged = await scanTail(tailPath(dir));
    await writeJsonAtomic(coveragePath(dir), {
      schemaVersion: 1,
      firstTime: merged[0]!.eventTime,
      lastTime: merged[merged.length - 1]!.eventTime,
      records: merged.length,
      updatedAt: deps.now(),
    });
  });
  return { accepted: list.length };
}
