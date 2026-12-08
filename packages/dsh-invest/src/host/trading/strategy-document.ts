// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 策略目录里的 `strategy.md`。
 *
 * 目录是 `strategies/<strategy.slug>/`,策略正文是 `strategy.md`。正文由用户/Agent
 * 编辑,所以读失败必须是可区分的错误,而不是返回一段看起来像策略的默认文本并
 * 覆盖原文件。组合没有正文:组合是账本视图（[18](../../../docs/architecture/18-domain-relations.md)）。
 *
 * @module dsh-invest/host/trading/strategy-document
 */

import type { Strategy } from '../../shared/trading/index.ts';
import type { FileStore } from './file-store.ts';

/** 一次读取的结果。 */
export interface StrategyDocument {
  readonly path: string;
  readonly markdown: string;
}

/** 策略目录。 */
export function strategyDirectory(strategy: Strategy): string {
  return `strategies/${strategy.slug}`;
}

/** 策略文件相对路径。 */
export function strategyPath(strategy: Strategy): string {
  return `${strategyDirectory(strategy)}/strategy.md`;
}

/** 文件不存在时的默认正文。只用于首次创建,不覆盖已有文件。 */
export function defaultStrategyMarkdown(strategy: Strategy): string {
  return `# ${strategy.name}\n\n<!-- dsh-invest: edit this file to describe the strategy for the agent. -->\n\n- strategy: ${strategy.slug}\n`;
}

function missing(error: unknown): boolean {
  return typeof error === 'object' && error !== null && (error as { code?: unknown }).code === 'ENOENT';
}

/** 一份正文连同它来自的那次 stat 身份。 */
interface CachedDocument {
  readonly mtimeMs: number;
  readonly size: number;
  readonly markdown: string;
}

/*
 * 缓存挂在 FileStore 的生命周期上:store 是「一个工作区一个运行时」,相对路径只在
 * 它自己的 root 下有定义。模块级 Map<相对路径> 会让两个工作区的同名策略互相串正文;
 * WeakMap 让 store 被回收时缓存跟着消失,也不用额外的清理钩子。路径仍是 store 内的 key。
 */
const documents = new WeakMap<FileStore, Map<string, CachedDocument>>();

/** 取这个 store 的正文缓存。 */
function cacheOf(store: FileStore): Map<string, CachedDocument> {
  let cache = documents.get(store);
  if (cache === undefined) {
    cache = new Map();
    documents.set(store, cache);
  }
  return cache;
}

/**
 * 读策略正文;首次访问时创建默认文件。
 *
 * 按 stat 身份(mtimeMs + size)复用上一次读到的正文:详情页每打开一次都要这份文本,
 * 而它通常没变。文件被改/被删后身份对不上,照旧重新读;读取失败永远不进缓存
 * (不能把一次 EACCES 伪装成「空正文」)。
 * @param store - 文件存储。
 * @param strategy - 策略。
 * @returns 路径与正文。
 */
export async function readStrategyDocument(store: FileStore, strategy: Strategy): Promise<StrategyDocument> {
  const path = strategyPath(strategy);
  const cache = cacheOf(store);
  let meta: { size: number; mtimeMs: number } | undefined;
  try {
    meta = await store.stat(path);
  } catch (error) {
    if (!missing(error)) throw error;
    // 文件已经不在:上一次缓存的正文不能再交出去。
    cache.delete(path);
  }
  if (meta !== undefined) {
    const cached = cache.get(path);
    if (cached !== undefined && cached.mtimeMs === meta.mtimeMs && cached.size === meta.size) {
      return { path, markdown: cached.markdown };
    }
    try {
      const markdown = await store.readText(path);
      cache.set(path, { mtimeMs: meta.mtimeMs, size: meta.size, markdown });
      return { path, markdown };
    } catch (error) {
      if (!missing(error)) throw error;
      // stat 之后、read 之前被删:仍走首次创建,与原先 readText 直接 ENOENT 同一条路。
      cache.delete(path);
    }
  }
  const markdown = defaultStrategyMarkdown(strategy);
  await store.replace(path, markdown);
  return { path, markdown };
}

/** 写入策略正文;空正文不是合法策略文件。 */
export async function writeStrategyDocument(store: FileStore, strategy: Strategy, markdown: string): Promise<StrategyDocument> {
  if (markdown.trim() === '') throw new Error('strategy document is empty');
  const path = strategyPath(strategy);
  const normalized = markdown.endsWith('\n') ? markdown : `${markdown}\n`;
  await store.replace(path, normalized);
  // mtime 的精度不足以区分同一毫秒内的两次同长度写入;本进程刚写过就自己作废缓存。
  cacheOf(store).delete(path);
  return { path, markdown: normalized };
}

/** 首次创建 Strategy 时落一份默认 strategy.md。 */
export async function ensureStrategyDocument(store: FileStore, strategy: Strategy): Promise<void> {
  const path = strategyPath(strategy);
  try {
    await store.readText(path);
  } catch (error) {
    if (!missing(error)) throw error;
    await store.replace(path, defaultStrategyMarkdown(strategy));
    cacheOf(store).delete(path);
  }
}
