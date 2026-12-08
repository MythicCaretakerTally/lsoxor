// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 进程级共享的 mux。
 *
 * ## 为什么需要它
 *
 * 与 [`host/channel/shared.ts`](../channel/shared.ts) 同一条理由，也是同一种事故：
 * 同一个 DSH 进程里插件可能被 apply 多次（会话切换 / 重载 / 多入口）。如果每次 apply
 * 都建一套 `createMuxServer` + `createMuxBroker`，就会出现两套账本：
 *
 * - WebSocket 升级只注册最后一条，页面把 `hello` 发给 B；
 * - `shared` 去重与 `refs` 计数各记各的 —— 同一份 dataset 上游被读两次（W1 的
 *   「两个消费者上游只读一次」直接失效）；
 * - `/health.mux` 读到的那一份与实际连着的连接对不上（`sockets: 0` 而页面明明活着）。
 *
 * 订阅面的语义（谁在订阅什么、上游开了几条）本来就必须与 apply 次数无关，
 * 所以用 `globalThis` 上的一个 symbol 做进程级单例，引用计数：第一个 apply 创建，
 * 最后一个 apply 释放。用 `Symbol.for` 而不是模块级变量 —— 同一进程里若有两份物理
 * 模块副本（不同解析路径），模块级变量也各有一份，而 symbol 注册表是全局的。
 *
 * @module dsh-invest/host/mux/shared
 */

import type { MuxHealth } from './health.ts';

/** 一份可共享的 mux；`close()` 只在最后一个租约释放时调用一次。 */
export interface MuxBundle {
  /** `/health.mux` 的读数（闭包里带着 server/broker 的统计）。 */
  readonly health: () => MuxHealth;
  /** 释放底层资源：摘路由、关 server、停 broker、关 ws。 */
  close(): void;
}

/** 共享槽位。 */
interface Holder {
  readonly mux: MuxBundle;
  refs: number;
}

/** 槽位键：字符串形式避免跨 realm 的 symbol 类型麻烦，前缀足够独特。 */
const HOLDER_KEY = Symbol.for('dsh-invest.mux');

/** `globalThis` 上带 symbol 索引的视图。 */
type MuxGlobal = typeof globalThis & { [key: symbol]: unknown };

/** 一次租约：拿到 mux，并在不再需要时释放。 */
export interface MuxLease {
  /** 共享的 mux。 */
  readonly mux: MuxBundle;
  /** 释放一次引用；幂等。计数归零时关掉 mux 并从全局槽位移除。 */
  release(): void;
}

/**
 * 租一份进程级 mux。
 *
 * @param build - 没有现成实例时用它构造（只会在第一次调用）。
 * @returns 租约；调用方**必须**在清理链里 `release()`。
 */
export function leaseMux(build: () => MuxBundle): MuxLease {
  const slot = globalThis as MuxGlobal;
  const existing = slot[HOLDER_KEY] as Holder | undefined;
  if (existing !== undefined) {
    existing.refs += 1;
    return { mux: existing.mux, release: releaserOf(existing) };
  }
  const holder: Holder = { mux: build(), refs: 1 };
  slot[HOLDER_KEY] = holder;
  return { mux: holder.mux, release: releaserOf(holder) };
}

/** 当前是否已经有人持有 mux（测试与诊断用）。 */
export function hasMux(): boolean {
  return (globalThis as MuxGlobal)[HOLDER_KEY] !== undefined;
}

function releaserOf(holder: Holder): () => void {
  let released = false;
  return () => {
    if (released) return;
    released = true;
    holder.refs -= 1;
    if (holder.refs > 0) return;
    const slot = globalThis as MuxGlobal;
    if (slot[HOLDER_KEY] === holder) delete slot[HOLDER_KEY];
    holder.mux.close();
  };
}
