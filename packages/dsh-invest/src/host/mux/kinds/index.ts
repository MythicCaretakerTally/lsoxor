// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * kind 注册表：本宿主支持哪些订阅种类、每种怎么规划。
 *
 * 注册权**只在核心**（D-54）：provider 的扩展点是 dataset，不是传输 kind。
 * 所以这里没有公开的 `register()`，只有构造时的一份清单；重复 id 直接抛错，
 * 而不是让后注册的静默覆盖前一个。
 *
 * @module dsh-invest/host/mux/kinds
 */

import type { KindId, KindInfo } from '../../../shared/mux/wire.ts';
import type { MuxPlanner } from '../broker.ts';

/** 一条 kind 的登记：目录项 + 规划器。 */
export interface KindEntry {
  readonly info: KindInfo;
  readonly plan: MuxPlanner;
}

/** 注册表面。 */
export interface KindRegistry {
  /** 目录快照（每调用一次给一份新数组；调用方可以安全持有）。 */
  kinds(): KindInfo[];
  /** 把一条订阅请求交给它所属的 kind。 */
  plan: MuxPlanner;
  has(id: KindId): boolean;
}

/**
 * 造注册表。
 * @param entries - 全部 kind。
 * @returns 注册表面。
 */
export function createKindRegistry(entries: readonly KindEntry[]): KindRegistry {
  const byKind = new Map<KindId, MuxPlanner>();
  for (const entry of entries) {
    if (byKind.has(entry.info.id)) {
      throw new Error(`mux: kind '${entry.info.id}' 重复注册`);
    }
    byKind.set(entry.info.id, entry.plan);
  }
  return {
    kinds: () => entries.map((entry) => entry.info),
    has: (id) => byKind.has(id),
    plan: async (request) => {
      const planner = byKind.get(request.kind);
      if (planner === undefined) {
        // 服务端会把 code 折成一条 err；连接保留。
        throw Object.assign(new Error(`mux: 没有 kind '${request.kind}'`), { code: 'unsupported' });
      }
      return planner(request);
    },
  };
}
