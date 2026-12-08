// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 进程级共享的客户端通道。
 *
 * ## 为什么需要它
 *
 * 同一个 DSH 进程里,插件可能被 apply 多次(会话切换/重载/多入口)。如果每次 apply
 * 都 `createChannel()`,就会出现两个互不相干的账本:WebSocket 升级只注册最后一条,
 * 页面把 ready 发给通道 B,而 agent 手里的 `invest_action` 工具属于通道 A ——
 * `list_actions` 永远看到 `paths: []`,客户端动作(截图)全部不可执行,
 * 而页面明明开着、画得好好的。
 *
 * 通道的语义本来就是「**这个 workspace 里哪个页面是活动页面**」,它必须与 apply
 * 的次数无关。所以用 `globalThis` 上的一个 symbol 做进程级单例,并引用计数:
 * 第一个 apply 创建,最后一个 apply 释放。
 *
 * 用 `Symbol.for` 而不是模块级变量:同一进程里若有两份物理模块副本(不同解析路径),
 * 模块级变量也各有一份,而 symbol 注册表是全局的。
 *
 * @module dsh-invest/host/channel/shared
 */

import { createChannel, type Channel } from './server.ts';

/** 共享槽位。 */
interface Holder {
  readonly channel: Channel;
  refs: number;
}

/** 槽位键:字符串形式避免跨 realm 的 symbol 类型麻烦,前缀足够独特。 */
const HOLDER_KEY = Symbol.for('dsh-invest.channel');

/** `globalThis` 上带 symbol 索引的视图。 */
type ChannelGlobal = typeof globalThis & { [key: symbol]: unknown };

/** 一次租约:拿到通道,并在不再需要时释放。 */
export interface ChannelLease {
  /** 共享通道。 */
  readonly channel: Channel;
  /** 释放一次引用;幂等。计数归零时销毁通道并从全局槽位移除。 */
  release(): void;
}

/**
 * 取得共享通道(必要时创建)。
 * @param warn - 首次创建时的告警出口。
 * @param key - 槽位键(测试用独立键隔离;生产用进程级默认键)。
 * @returns 租约;调用方必须在清理时 `release()`。
 */
export function acquireSharedChannel(
  warn: (message: string) => void,
  key: symbol = HOLDER_KEY,
): ChannelLease {
  const scope = globalThis as ChannelGlobal;
  let holder = scope[key] as Holder | undefined;
  if (holder === undefined) {
    holder = { channel: createChannel({ warn }), refs: 0 };
    scope[key] = holder;
  }
  holder.refs += 1;
  let released = false;
  return {
    channel: holder.channel,
    release() {
      if (released) return;
      released = true;
      holder!.refs -= 1;
      if (holder!.refs > 0) return;
      // 只有「现在这个槽位仍是自己」才删除:若期间被重建,不能误伤新实例。
      if (scope[key] === holder) delete scope[key];
      holder!.channel.dispose();
    },
  };
}
