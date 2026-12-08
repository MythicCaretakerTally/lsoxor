// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 策略目录的真实清单。
 *
 * 入参是 Strategy，列的是 `strategies/<strategy.slug>/`。这里只有策略目录:
 * 组合没有目录（组合是账本视图，不落盘，见 [18](../../../docs/architecture/18-domain-relations.md)）。
 *
 * 详情页的文件表曾经只画两行写死的条目（`sessions/` 与 `strategy.md`）：那看起来像
 * 一个目录列表，却没有读过磁盘。这里把「目录里到底有什么」交给文件存储回答，
 * 连大小与 mtime 一起带回去；读不到的项目（文件被删、目录还没建）只丢那一格，
 * 不把整张表判成失败。
 *
 * @module dsh-invest/host/trading/strategy-files
 */

import type { Strategy, StrategyFileEntry, StrategyFiles } from '../../shared/trading/index.ts';

/** 这一层只认 store 内的相对路径;绝对路径由持有工作区根的 runtime 补。 */
type RelativeListing = Omit<StrategyFiles, 'absolutePath'>;
import type { FileStore } from './file-store.ts';
import { strategyDirectory } from './strategy-document.ts';

/** 文件不存在是「这一项没有」,不是读取失败。 */
function missing(error: unknown): boolean {
  return typeof error === 'object' && error !== null && (error as { code?: unknown }).code === 'ENOENT';
}

/** 目录清单的缓存时长:策略详情页一次打开就会读文档、脚本与清单三份。 */
export const STRATEGY_FILES_CACHE_TTL_MS = 5_000;

interface CachedListing {
  readonly at: number;
  readonly listing: Promise<RelativeListing>;
}

/*
 * 与 strategy-document 同一套缓存归属:key 是 store 内的策略目录路径,外层按 store
 * 实例隔离。FileStore 把相对路径钉在自己的 root 下,所以「同一个 store + 同一个目录」
 * 就是同一个绝对目录;反过来,模块级 Map<路径> 会让两个工作区的 `strategies/main`
 * 共用一份清单。
 *
 * 只缓存 TTL 内的成功结果:TTL 过后重新 readdir + stat,策略文件(strategy.md /
 * signal.pine / signal.json)的 mtime/size 与 sessions/ 的增删最迟 5s 反映出来。
 * 失败(程序错误)立即作废,下一次调用重新读盘 —— 错误不是可以被缓存的内容。
 */
const listings = new WeakMap<FileStore, Map<string, CachedListing>>();

/** 取这个 store 的目录清单缓存。 */
function cacheOf(store: FileStore): Map<string, CachedListing> {
  let cache = listings.get(store);
  if (cache === undefined) {
    cache = new Map();
    listings.set(store, cache);
  }
  return cache;
}

/** 缓存里存的是共享对象,交给调用方之前复制一层,免得一次误改污染后续读取。 */
function copyOf(listing: RelativeListing): RelativeListing {
  return { path: listing.path, files: listing.files.map((entry) => ({ ...entry })) };
}

/** 真正读盘;只有这里会碰 readdir/stat。 */
async function readListing(store: FileStore, directory: string): Promise<RelativeListing> {
  const files: StrategyFileEntry[] = [];

  let executorSessions: string[] = [];
  try {
    executorSessions = await store.dirs(`${directory}/sessions`);
  } catch (error) {
    if (!missing(error)) throw error;
  }
  let runsUpdatedAt = 0;
  for (const slug of executorSessions) {
    try {
      const meta = await store.stat(`${directory}/sessions/${slug}`);
      runsUpdatedAt = Math.max(runsUpdatedAt, meta.mtimeMs);
    } catch (error) {
      if (!missing(error)) throw error;
    }
  }
  files.push({ name: 'sessions/', kind: 'directory', size: 0, entries: executorSessions.length, updatedAt: runsUpdatedAt });

  for (const name of ['strategy.md', 'signal.pine', 'signal.json']) {
    try {
      const meta = await store.stat(`${directory}/${name}`);
      files.push({ name, kind: 'file', size: meta.size, updatedAt: meta.mtimeMs });
    } catch (error) {
      if (!missing(error)) throw error;
    }
  }

  return { path: directory, files };
}

/**
 * 列一个策略目录:先 `sessions/`,后 `strategy.md`、`signal.pine` 与 `signal.json`
 * （与详情页的阅读顺序一致）。
 *
 * 目录行的 `updatedAt` 取它下面各 Executor Session 目录 mtime 的最大值 —— 那是「这个目录最后
 * 什么时候被改过」;一个 Executor Session 目录在两次 stat 之间被删掉只跳过它。
 *
 * 整份清单按策略目录缓存 {@link STRATEGY_FILES_CACHE_TTL_MS}:同一进程里连续打开详情页
 * 不再重复 readdir + 逐项 stat。缓存不改变读盘失败时的语义 —— 抛出的错误照旧穿出去。
 * @param store - 文件存储。
 * @param strategy - 策略。
 * @returns 目录的相对路径与条目。
 */
export async function listStrategyFiles(store: FileStore, strategy: Strategy): Promise<RelativeListing> {
  const directory = strategyDirectory(strategy);
  const cache = cacheOf(store);
  const now = Date.now();
  const cached = cache.get(directory);
  if (cached !== undefined && now - cached.at < STRATEGY_FILES_CACHE_TTL_MS) {
    return copyOf(await cached.listing);
  }
  const listing = readListing(store, directory);
  cache.set(directory, { at: now, listing });
  try {
    return copyOf(await listing);
  } catch (error) {
    // 失败的 promise 不能留在缓存里,否则这 5s 内每一次打开都会重放同一个错误。
    if (cache.get(directory)?.listing === listing) cache.delete(directory);
    throw error;
  }
}
