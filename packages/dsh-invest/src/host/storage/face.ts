// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 宿主 storage domain 的**运行期**结构面(打开与读写)。
 *
 * 与 `shape.ts` 同一个理由:不 import `@deepseek-ai/dsh-storage-domain`,只重述它
 * 真正被用到的那几个方法。区别在于这里是**运行期**的形状,所以每个面在使用点
 * 都要再证一次 —— 这是本仓库对宿主契约的一贯做法(见 `src/client/services.ts`)。
 *
 * 证不过时的行为是**降级**,不是抛错:`storageDomain` 缺席或形状不符 ⇒ 数据面退回
 * 内存态,界面照常可用,状态里说得清原因。这条对应 AGENTS.md 的
 * 「没有它界面还能用吗?能,就走动态注入 + 降级」。
 *
 * @module dsh-invest/host/storage/face
 */

import type { InvestDomainSpec } from './shape.ts';

/**
 * 一张表的运行期面(宿主 `KvTable` 的子集)。
 *
 * 只声明我们真的会调的方法:`get` / `entries` 是同步读内存,`put` / `delete` 是
 * 落到介质上才算 resolved 的写。**故意不声明 `update`** —— 它虽然提供了
 * 链上的原子读-改-写,但我们所有的写都是"整条记录替换"(读改写发生在内存镜像里),
 * 少声明一个方法就少一处会随宿主漂移的表面。
 */
export interface KvTableLike<V> {
  /** 从内存快照里同步读一条。 */
  get(key: string): V | undefined;
  /** 遍历全部记录(写落地期间保持稳定)。 */
  entries(): IterableIterator<[string, V]>;
  /** 写入并等它真的落到介质上。 */
  put(key: string, value: V): Promise<void>;
  /** 删除;返回是否真的删掉了(幂等)。 */
  delete(key: string): Promise<boolean>;
}

/** 一个已打开的 domain(宿主 `Domain` 的子集)。 */
export interface DomainLike {
  /** domain 名。 */
  readonly name: string;
  /** 取一张表。表名一定是声明里出现过的,否则宿主自己会抛。 */
  table(name: string): KvTableLike<unknown>;
  /** 关掉它。生命周期归调用者(见 `store.ts` 的 `close`)。 */
  close(): Promise<void>;
}

/** `ctx.storageDomain` 服务面。 */
export interface StorageDomainFace {
  /** 按声明打开一个 domain;失败即整体 reject。 */
  open(spec: InvestDomainSpec): Promise<unknown>;
}

/**
 * 从一个未知值里取出 `ctx.storageDomain` 的服务面。
 * @param value - `injected.get('storageDomain')` 的返回值。
 * @returns 形状符合时的服务面,否则 `undefined`。
 */
export function storageDomainFaceOf(value: unknown): StorageDomainFace | undefined {
  if (typeof value !== 'object' || value === null) return undefined;
  const open: unknown = (value as { open?: unknown }).open;
  return typeof open === 'function' ? value as StorageDomainFace : undefined;
}

/**
 * 再证一次 `open()` 的返回值。
 *
 * 这一步不是形式主义:`open` 是宿主实现,它返回的东西形状不对时,失败会在**第一次
 * 读写**上以"某个莫名其妙的方法不是函数"的形式出现 —— 那时代码已经跑进了业务逻辑。
 * 在边界上折成一次降级,失败就只有一个落点、一条原因。
 * @param value - `storageDomain.open(spec)` 的返回值。
 * @returns 形状符合时的 domain,否则 `undefined`。
 */
export function domainLikeOf(value: unknown): DomainLike | undefined {
  if (typeof value !== 'object' || value === null) return undefined;
  const candidate = value as { table?: unknown; close?: unknown };
  if (typeof candidate.table !== 'function' || typeof candidate.close !== 'function') {
    return undefined;
  }
  return value as DomainLike;
}
