// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * `/health` 的 `mux` 段：一条 socket 到底被用成了什么样。
 *
 * 这一段的判据是可读的数，不是形容词（next.html §21.4）：
 *  - `sockets` 应该等于**页面数**，不是页面数 × 3；
 *  - `logical` 是逻辑订阅数（按 kind 分派的那一层）；
 *  - `shared` 是 broker 里被复用的身份数 —— US-3「两个面板同一只票上游只读一次」看它；
 *  - `dropped` 是背压/坏帧的真实丢弃计数；
 *
 * 纯函数：装配处只负责把几个账本的数字递进来，方便单测逐项钉住。
 *
 * @module dsh-invest/host/mux/health
 */

/** 装配处递进来的原始计数。 */
export interface MuxHealthInput {
  /** 物理连接数。 */
  readonly sockets: number;
  /** 逻辑订阅数（所有连接上的 `sub` 之和）。 */
  readonly subscriptions: number;
  /** broker 里被复用的身份数。 */
  readonly shared: number;
  /** broker 的订阅者引用数（同一身份可能有多个页面在用）。 */
  readonly refs: number;
  /** 坏帧 / 超水位 / 未知 kind 的累计丢弃。 */
  readonly dropped: number;
  /** 已写出的帧数。 */
  readonly framesOut: number;
  /** 数据车道按 kind 的投递计数(累计);回答「哪一根订阅在刷宿主」。 */
  readonly pushedByKind?: Readonly<Record<string, number>>;
  /** 目录里声明的 kind 数。 */
  readonly kinds: number;
  /** 目录里的 kind id（按注册顺序）。用于排查「目录被装配两次」这类环境问题。 */
  readonly kindIds?: readonly string[];
  /** 目录里声明的 dataset 数。 */
  readonly datasets: number;
}

/** `/health.mux` 的形状。 */
export interface MuxHealth {
  readonly sockets: number;
  readonly logical: number;
  readonly shared: number;
  readonly refs: number;
  readonly dropped: number;
  readonly framesOut: number;
  /** 数据车道按 kind 的投递计数（累计）。 */
  readonly pushedByKind?: Readonly<Record<string, number>>;
  readonly kinds: number;
  /** 目录里的 kind id（按注册顺序）。用于排查「目录被装配两次」这类环境问题。 */
  readonly kindIds: readonly string[];
  readonly datasets: number;
}

/**
 * `/health.mux` 的投影。
 *
 * 字段名与 next.html §21.4 对齐（`sockets` / `logical` / `shared` / `dropped`），
 * 另外三项（`refs` / `framesOut` / `kinds` / `datasets`）只用于诊断。
 * @param input - 各账本的计数。
 * @returns 可以直接序列化进 `/health` 的对象。
 */
export function muxHealthOf(input: MuxHealthInput): MuxHealth {
  return {
    sockets: input.sockets,
    logical: input.subscriptions,
    shared: input.shared,
    refs: input.refs,
    dropped: input.dropped,
    framesOut: input.framesOut,
    ...(input.pushedByKind === undefined ? {} : { pushedByKind: input.pushedByKind }),
    kinds: input.kinds,
    kindIds: input.kindIds ?? [],
    datasets: input.datasets,
  };
}
