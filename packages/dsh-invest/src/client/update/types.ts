/**
 * 插件更新在浏览器半的对外面。
 *
 * 状态机刻意与 desktop 那个更新指示器同构,但**只有四种会出现在界面上**:
 * 有新版本、正在更新、需重启、上次更新失败。检查失败与「这个安装不支持在线更新」
 * 都不画按钮 —— 首页头部不是一个该天天冒错的地方。
 *
 * @module dsh-invest/client/update/types
 */

import type { InvestUpdateSnapshot, UpdateChannel } from '../../shared/update.ts';

/** 更新动作的步骤(来自 `plugin-manager/update-state`)。 */
export type InvestUpdateStep = 'checking' | 'removing' | 'installing' | 'restoring';

/** 一次安装的收场。 */
export type InvestUpdateOutcome =
  | { readonly kind: 'applied' }
  | { readonly kind: 'restart-required' }
  | { readonly kind: 'cancelled' }
  | { readonly kind: 'failed'; readonly message: string; readonly restored: boolean };

/** 正在等的那个更新。 */
export interface InvestUpdatePending {
  readonly bundle: string;
  readonly from: string;
  readonly to: string;
  /** 确认更新的时刻(epoch 毫秒)。 */
  readonly at: number;
}

/** 一次性的结果提示(重挂/刷新后由新代码读出来)。 */
export interface InvestUpdateReceipt extends InvestUpdatePending {
  readonly outcome: InvestUpdateOutcome['kind'];
  /** `failed` 时的可读原因。 */
  readonly message?: string;
  /** 失败但旧版本已经装回来了。 */
  readonly restored?: boolean;
}

/** 界面看到的状态。 */
export interface InvestUpdateState {
  /**
   * 阶段。`idle` 与 `up-to-date` 都不画按钮;`error` / `unavailable` 只有设置页
   * 会显示文字,首页按钮不画。
   */
  readonly phase:
    | 'idle'
    | 'checking'
    | 'available'
    | 'up-to-date'
    | 'blocked'
    | 'unavailable'
    | 'error'
    | 'updating'
    | 'restart-required'
    | 'failed';
  /** 最近一次检查的原始结论。 */
  readonly check?: InvestUpdateSnapshot;
  /** 正在跑(或重挂前发起)的更新。 */
  readonly pending?: InvestUpdatePending;
  /** 一次性提示;读完由 `dismiss()` 清掉。 */
  readonly receipt?: InvestUpdateReceipt;
  /** 更新中的步骤。 */
  readonly step?: InvestUpdateStep;
  /** 上一次更新失败的可读说明。 */
  readonly failure?: string;
  /** 当前更新通道(来自偏好 store;读不到时退回 `latest`)。 */
  readonly channel: UpdateChannel;
  /** 通道能不能改(没有设置面/只读时为 false)。 */
  readonly channelWritable: boolean;
  /** 正在切换通道。 */
  readonly channelSwitching: boolean;
  /** 上一次切换通道失败的可读说明。 */
  readonly channelFailure?: string;
  /** 当前会话有没有安装权限(只读 peer 没有)。 */
  readonly allowed: boolean;
}

/** 通道偏好的读写端口(装配侧接到偏好 store 上)。 */
export interface InvestUpdateChannelPort {
  /** 当前通道。 */
  read(): UpdateChannel;
  /** 现在能不能写(宿主侧设置面尚未到达/只读时为 false)。 */
  writable(): boolean;
  /** 落盘;resolve 时写入已经收场(成功或被拒并回滚)。 */
  write(channel: UpdateChannel): Promise<void>;
  /** 订阅偏好变化;别的界面改了通道时通知 store。 */
  subscribe?(listener: () => void): () => void;
}

/** 浏览器半的更新面(`ctx.invest.update`)。 */
export interface InvestUpdateFace {
  /** 供 `useSyncExternalStore` 订阅。第一次订阅会启动那一轮惰性检查。 */
  subscribe(listener: () => void): () => void;
  /** 引用稳定:没变时返回同一个对象。 */
  getSnapshot(): InvestUpdateState;
  /**
   * 主动检查一次。
   * @param options - `force` 绕过 host 的 24h 缓存(设置页的「检查更新」)。
   */
  check(options?: { readonly force?: boolean }): Promise<void>;
  /** 安装已知的新版本;只在 `available` 时有效。 */
  start(): Promise<void>;
  /**
   * 切换更新通道:落盘成功后强制重查一次。
   *
   * 落盘失败或宿主没接受时保留旧通道并写 `channelFailure`,不会留下一个只活在
   * 屏幕上的选择。
   * @param channel - 目标通道。
   */
  setChannel(channel: UpdateChannel): Promise<void>;
  /** 清掉一次性提示。 */
  dismiss(): void;
  /**
   * 装配侧给出的安装权限(只读 peer 为 false)。
   *
   * 它不改检查结果,只让两个界面知道「能不能点」:首页据此不画按钮,设置页据此
   * 说明原因。放在面上而不是组件里,是因为权限快照来自宿主,晚到且会变。
   */
  setAllowed(allowed: boolean): void;
  /** 关掉重挂后仍要收的尾(测试/卸载用)。 */
  dispose(): void;
}
