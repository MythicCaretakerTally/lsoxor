// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 湖的路径与 part 命名。
 *
 * 所有会进路径的字符串都在 {@link assertSegment} 一处做围栏（`../`、分隔符、控制字符），
 * 于是「读到湖外」不可能在某个拼接点被忘掉。身份由 {@link SeriesKey} 的显式字段给出。
 *
 * @module dsh-invest/host/lake/paths
 */

import type { Dirent } from 'node:fs';
import { readdir, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { dshHome } from '../paths.ts';
import { DATA_KINDS, lakeTimeframeOf, type DataKind, type SeriesKey, type Timeframe } from './types.ts';
import { compareTimeframes } from '../../shared/market/time.ts';

/** 一个 part 文件。 */
export interface PartFile {
  readonly path: string;
  readonly name: string;
  readonly firstTs: number;
  readonly lastTs: number;
  readonly bytes: number;
  /** 文件 mtime（毫秒）；索引行靠它判断 part 是否被同名覆盖写过。 */
  readonly mtimeMs: number;
}

/**
 * 一次目录列举的结果。
 *
 * `complete === false` 表示目录**没读全**（权限、IO 或路径不是目录），此时
 * `parts` 不能当作「目录里全部的文件」；拿它删索引会把读不出的文件误判成已删除。
 *
 * 目录不存在（`ENOENT`）是完整列举：空目录与不存在的目录都确实没有 part。
 */
export interface PartListing {
  readonly parts: PartFile[];
  readonly complete: boolean;
  readonly error?: unknown;
}

function isNotFound(error: unknown): boolean {
  return typeof error === 'object' && error !== null && (error as { code?: unknown }).code === 'ENOENT';
}

const CONTROL = /\p{Cc}/u;
const WINDOWS_RESERVED = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\..*)?$/i;
const PART_PATTERN = /^part-(\d{8}T\d{9})_(\d{8}T\d{9})\.parquet$/;

/**
 * 湖根：`DSH_HOME`（缺省 `~/.dsh`）下的 `invest/lake`，全局一份。
 *
 * 湖里是用户下载下来的历史，不随工作区走：同一个标的在哪个仓库里看都是同一份。
 */
export function lakeRoot(): string {
  return join(dshHome(), 'invest', 'lake');
}

/**
 * 一个路径段在目标平台上是否可移植。
 *
 * Windows 会把 `CON`/`NUL` 这类保留名与尾随空格/点规范化，`mkdir` 直接失败；
 * 这类名字不该等到运行时才炸。
 */
export function isPortableSegment(value: string, platform: NodeJS.Platform = process.platform): boolean {
  if (value === '' || value === '.' || value === '..') return false;
  if (value.includes('/') || value.includes('\\') || value.includes(':') || CONTROL.test(value)) return false;
  if (platform === 'win32') {
    if (WINDOWS_RESERVED.test(value)) return false;
    if (/[ .]$/.test(value)) return false;
  }
  return true;
}

function assertSegment(value: string): string {
  if (!isPortableSegment(value)) {
    throw new TypeError(`lake: 非法路径段 "${value}"`);
  }
  return value;
}

/** 市场映射的键：`venue:marketType`，与 `seriesIdOf` / 注册表同一口径。 */
export function marketKeyOf(venue: string, marketType: string): string {
  return `${venue}:${marketType}`;
}

/**
 * 五段序列键的构造器：逐段校验，不经过字符串。
 *
 * `seriesIdOf` 与 HTTP 的结构化入口都走这里；任何一段不可移植或 kind/tf 不在
 * 白名单时立刻抛错，不会先拼出一个读不回来的 id。
 */
export function seriesKeyOfParts(parts: SeriesKey): SeriesKey {
  if (!(DATA_KINDS as readonly string[]).includes(parts.kind)) {
    throw new TypeError(`lake: 未知 kind "${parts.kind}"`);
  }
  const tf = lakeTimeframeOf(parts.tf);
  if (tf === undefined) {
    throw new TypeError(`lake: 未知 tf "${parts.tf}"`);
  }
  return {
    venue: assertSegment(parts.venue),
    marketType: assertSegment(parts.marketType),
    symbol: assertSegment(parts.symbol),
    kind: parts.kind,
    tf,
  };
}

/** 5 段的序列 id。 */
export function seriesIdOf(key: SeriesKey): string {
  const valid = seriesKeyOfParts(key);
  return [valid.venue, valid.marketType, valid.symbol, valid.kind, valid.tf].join(':');
}

/** 序列 id 的逆运算：恒 5 段，kind/tf 必须在白名单里。 */
export function parseSeriesId(id: string): SeriesKey {
  const parts = id.split(':');
  if (parts.length !== 5) throw new TypeError(`lake: 非法 seriesId "${id}"`);
  const [venue, marketType, symbol, kind, tf] = parts as [string, string, string, string, string];
  return seriesKeyOfParts({
    venue,
    marketType,
    symbol,
    kind: kind as DataKind,
    tf: tf as Timeframe,
  });
}

/**
 * 从水位行的身份列还原 `SeriesKey`。
 *
 * 列由写入方给出；`seriesId` 只用来核对两份额外身份一致，不再反解。
 * @param state - 带五段身份列的水位行。
 * @returns 序列键；列缺失或与 id 不一致时 undefined。
 */
export function seriesKeyOf(state: {
  readonly seriesId: string;
  readonly venue: string;
  readonly marketType: string;
  readonly symbol: string;
  readonly kind: string;
  readonly tf: string;
}): SeriesKey | undefined {
  if (!(state.venue && state.marketType && state.symbol && state.kind && state.tf)) return undefined;
  const fromColumns: SeriesKey = {
    venue: state.venue,
    marketType: state.marketType,
    symbol: state.symbol,
    kind: state.kind as DataKind,
    tf: state.tf as Timeframe,
  };
  return seriesIdOf(fromColumns) === state.seriesId ? fromColumns : undefined;
}

/** 市场目录（一个市场一份台账与日历）。 */
export function marketDir(root: string, venue: string, marketType: string): string {
  return join(root, assertSegment(venue), assertSegment(marketType));
}

/** 序列目录。 */
export function seriesDir(root: string, key: SeriesKey): string {
  return join(
    root,
    assertSegment(key.venue),
    assertSegment(key.marketType),
    assertSegment(key.symbol),
    assertSegment(key.kind),
    assertSegment(key.tf),
  );
}

/** 热尾路径。 */
export function tailPath(root: string, key: SeriesKey): string {
  return join(seriesDir(root, key), 'tail.jsonl');
}

/** `YYYYMMDDTHHMMSSmmm`（UTC，毫秒精度）。 */
function stamp(ts: number): string {
  return new Date(ts).toISOString().slice(0, 23).replace(/[-:.]/g, '');
}

function unstamp(value: string): number | undefined {
  const match = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})(\d{3})$/.exec(value);
  if (match === null) return undefined;
  const [, y, mo, d, h, mi, sec, ms] = match as unknown as [string, string, string, string, string, string, string, string];
  const ts = Date.UTC(Number(y), Number(mo) - 1, Number(d), Number(h), Number(mi), Number(sec), Number(ms));
  return Number.isFinite(ts) ? ts : undefined;
}

/** part 文件名：覆盖区间唯一标识一个 part。 */
export function partName(firstTs: number, lastTs: number): string {
  return `part-${stamp(firstTs)}_${stamp(lastTs)}.parquet`;
}

/** 解析 part 文件名；不合法或区间倒置返回 `undefined`。 */
export function parsePartName(name: string): { firstTs: number; lastTs: number } | undefined {
  const match = PART_PATTERN.exec(name);
  if (match === null) return undefined;
  const firstTs = unstamp(match[1] as string);
  const lastTs = unstamp(match[2] as string);
  if (firstTs === undefined || lastTs === undefined || firstTs > lastTs) return undefined;
  return { firstTs, lastTs };
}

/**
 * 列出一个目录里的 part，并带上「是否读完」的标记。
 *
 * 只收普通文件，坏名静默跳过，按 `firstTs` 升序。单个文件在 `readdir` 与 `stat`
 * 之间被压实删掉是正常竞态（`ENOENT` 跳过且仍算读全）；其它 `stat` 失败会把
 * `complete` 置 false，避免把「读不出」当成「不存在」。
 */
export async function listPartsDetailed(dir: string): Promise<PartListing> {
  let entries: Dirent[];
  try {
    entries = await readdir(dir, { withFileTypes: true });
  } catch (error) {
    if (isNotFound(error)) return { parts: [], complete: true };
    return { parts: [], complete: false, error };
  }
  const parts: PartFile[] = [];
  let complete = true;
  for (const entry of entries) {
    if (!entry.isFile()) continue;
    const parsed = parsePartName(entry.name);
    if (parsed === undefined) continue;
    const path = join(dir, entry.name);
    const info = await stat(path).catch((error: unknown) => {
      if (!isNotFound(error)) complete = false;
      return undefined;
    });
    if (info === undefined) continue;
    parts.push({ path, name: entry.name, ...parsed, bytes: info.size, mtimeMs: info.mtimeMs });
  }
  return { parts: parts.sort((a, b) => a.firstTs - b.firstTs), complete };
}

/** 列出一个目录里的 part（只收普通文件，坏名静默跳过，按 `firstTs` 升序）。 */
export async function listParts(dir: string): Promise<PartFile[]> {
  return (await listPartsDetailed(dir)).parts;
}

/**
 * 遍历湖里所有序列目录（跳过 `_meta` / `_cache` / 点开头）。
 *
 * 只认白名单里的 kind/tf；其它目录视为手误或未来版本，静默跳过。
 */
export async function* listSeriesDirs(root: string): AsyncGenerator<SeriesKey> {
  const readDirs = async (path: string): Promise<string[]> => {
    const entries = await readdir(path, { withFileTypes: true }).catch(() => []);
    return entries
      .filter((entry) => entry.isDirectory() && !entry.name.startsWith('_') && !entry.name.startsWith('.'))
      .map((entry) => entry.name);
  };
  for (const venue of await readDirs(root)) {
    for (const marketType of await readDirs(join(root, venue))) {
      for (const symbol of await readDirs(join(root, venue, marketType))) {
        const symbolDir = join(root, venue, marketType, symbol);
        const children = await readdir(symbolDir, { withFileTypes: true }).catch(() => []);
        const kindsPresent = new Set(children.filter((entry) => entry.isDirectory()).map((entry) => entry.name));
        for (const kind of DATA_KINDS) {
          if (!kindsPresent.has(kind)) continue;
          const tfEntries = await readdir(join(symbolDir, kind), { withFileTypes: true }).catch(() => []);
          const tfs = new Set(tfEntries.filter((entry) => entry.isDirectory()).map((entry) => entry.name));
          const ordered = [...tfs]
            .flatMap((name) => {
              const tf = lakeTimeframeOf(name);
              return tf !== undefined && tf === name ? [tf] : [];
            })
            .sort(compareTimeframes);
          for (const tf of ordered) {
            yield { venue, marketType, symbol, kind, tf };
          }
        }
      }
    }
  }
}
