// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 把一条驱动的帧泵进 topic 账本。
 *
 * 只做转发：不认识通道、不认识 payload；`closed` 原样塞进信封，状态帧走广播。
 * 迭代结束/抛错由调用方（slot 的重连链）决定是重连还是放弃。
 *
 * @module dsh-invest/host/invest/hub/pump
 */

import type { ConnectionDriver } from '../../../shared/invest/stream.ts';
import type { BroadcastPool } from './topics.ts';

/**
 * 消费一条驱动的全部帧，直到流结束。
 * @param driver - 已经 `ready` 的连接。
 * @param pool - topic 账本。
 */
export async function pumpDriver(
  driver: ConnectionDriver,
  pool: BroadcastPool,
  keys?: () => ReadonlySet<string>,
): Promise<void> {
  for await (const frame of driver.frames) {
    if (frame.kind === 'status') {
      // 状态只属于这条连接上的 topic：广播给全 Hub 会让别的 venue 的 sink 被清队。
      pool.status(frame.state, keys?.());
      continue;
    }
    pool.publish(frame.key, {
      payload: frame.payload,
      ...(frame.closed === true ? { closed: true } : {}),
    });
  }
}
