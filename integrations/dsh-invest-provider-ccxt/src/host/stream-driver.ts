// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 非合并 Hyperliquid 频道素材 → `ConnectionDriver` 的适配器。
 *
 * CCXT 的 Hyperliquid 推送是**一条订阅一条 socket**（URL 固定、建连后发 subscribe
 * 帧）。所以 `connKey` 是 per-series 的：同一 symbol+timeframe 复用一条连接，不同
 * 组合各开一条。重连仍归 Hub。
 *
 * @module dsh-invest-provider-ccxt/host/stream-driver
 */

import type {
  ConnectionDriver,
  ConnectionInit,
  StreamFrame,
  StreamSpec,
} from 'dsh-invest';
import type { HyperliquidStream } from './channels.ts';

/** 契约层周期 → Vela。 */
export type VelaTimeframeOf = (timeframe: string) => string | undefined;

/**
 * 单条连接允许积压的帧数上限。
 *
 * 背压是 Hub 的职责,provider 侧不是:消费者(Hub)一旦慢下来,这里没有上限就是
 * 无界内存,而且每条连接各涨一份。所以满了丢**最旧**的帧 —— 推送是「最新状态覆盖
 * 旧状态」,留旧帧反而更没用;丢数据也比进程被拖垮好。
 */
export const MAX_QUEUED_FRAMES = 1024;

/** 造驱动的可注入面。 */
export interface CcxtStreamOptions {
  /** 诊断出口;积压到上限开始丢帧时报一次(缺省 `console.warn`)。 */
  readonly warn?: (message: string) => void;
  /** 积压上限;缺省 {@link MAX_QUEUED_FRAMES}。 */
  readonly maxQueued?: number;
}

/** 一条 spec 的查询；周期翻不出来时 undefined。 */
function queryOf(spec: StreamSpec, velaOf: VelaTimeframeOf): { ticker: string; timeframe: string } | undefined {
  const timeframe = velaOf(spec.series.timeframe);
  if (timeframe === undefined) return undefined;
  return { ticker: spec.series.symbol, timeframe };
}

/**
 * 把一条非合并频道折成驱动。
 * @param stream - `hyperliquidStream()` 这类描述。
 * @param velaOf - 契约周期 → Vela。
 * @param options - 诊断出口与积压上限。
 * @returns `connect(init)`。
 */
export function connectCcxtStream(
  stream: HyperliquidStream,
  velaOf: VelaTimeframeOf,
  options: CcxtStreamOptions = {},
): (init: ConnectionInit) => Promise<ConnectionDriver> {
  const maxQueued = options.maxQueued ?? MAX_QUEUED_FRAMES;
  const warn = options.warn ?? ((message: string) => console.warn(message));
  return async (init) => {
    if (init.openSocket === undefined) {
      throw new Error('ccxt: 宿主没有提供 WebSocket 端口（ConnectionInit.openSocket）');
    }
    const first = init.specs[0];
    const query = first === undefined ? undefined : queryOf(first, velaOf);
    if (first === undefined || query === undefined) {
      throw new Error('ccxt: 这条连接没有可用的 spec');
    }
    const url = stream.url(query);
    if (url === undefined) throw new Error(`ccxt: venue ${stream.id} 的推送 URL 拼不出来`);

    const socket = await init.openSocket(url);
    const queue: StreamFrame[] = [];
    let wake: (() => void) | undefined;
    let ended = false;
    let failure: unknown;
    const subscribed = new Set<string>();
    const notify = (): void => {
      wake?.();
      wake = undefined;
    };
    /** 持续积压期间只报一次;队列排空(消费者追上)之后才允许再报。 */
    let overflowWarned = false;
    /**
     * 入队一帧;满了丢最旧的。
     *
     * 不抛错:抛进 socket 的 onMessage 只会让这条连接被上层重连,积压问题一点没解决。
     * 不阻塞:回调里 await 会把 socket 的读循环卡住,背压要回给上游,而不是停在这里。
     * @param frame - 待投递的帧。
     * @returns 这次入队是否丢掉了更旧的一帧。
     */
    const enqueue = (frame: StreamFrame): boolean => {
      let evicted = false;
      if (queue.length >= maxQueued) {
        queue.shift();
        evicted = true;
        if (!overflowWarned) {
          overflowWarned = true;
          warn(`ccxt: ${stream.id} 的推送积压超过 ${maxQueued} 帧,开始丢弃最旧的帧(消费者跟不上时会持续丢)`);
        }
      }
      queue.push(frame);
      notify();
      return evicted;
    };

    let opened = false;
    let rejectReady: ((error: unknown) => void) | undefined;
    const ready = new Promise<void>((resolve, reject) => {
      rejectReady = reject;
      socket.onOpen(() => {
        opened = true;
        resolve();
      });
    });
    socket.onError((error) => {
      failure = error;
      ended = true;
      if (!opened) rejectReady?.(error);
      notify();
    });
    socket.onClose(() => {
      ended = true;
      if (!opened) rejectReady?.(new Error('ccxt: 连接在 ready 之前关闭'));
      notify();
    });
    socket.onMessage((data) => {
      let payload: unknown;
      try {
        payload = JSON.parse(data) as unknown;
      } catch {
        return;
      }
      for (const item of stream.parse(payload)) {
        enqueue({
          kind: 'frame',
          key: first.key,
          payload: item.bar,
          ...(item.closed === true ? { closed: true } : {}),
        });
      }
      notify();
    });

    async function* frames(): AsyncGenerator<StreamFrame> {
      for (;;) {
        const next = queue.shift();
        if (next !== undefined) {
          // 队列排空 = 消费者追上了,下一次积压值得再报一次。
          if (queue.length === 0) overflowWarned = false;
          yield next;
          continue;
        }
        if (ended) {
          if (failure !== undefined) throw failure;
          return;
        }
        await new Promise<void>((resolve) => {
          wake = resolve;
        });
      }
    }

    return {
      ready,
      subscribe(spec) {
        if (subscribed.has(spec.key)) return;
        const next = queryOf(spec, velaOf);
        if (next === undefined) return;
        const frame = stream.subscribe?.(next);
        if (frame !== undefined) socket.send(JSON.stringify(frame));
        subscribed.add(spec.key);
      },
      unsubscribe(spec) {
        // Hyperliquid 的 WS 没有退订帧；关连接由 Hub 的 slot 生命周期负责。
        subscribed.delete(spec.key);
      },
      frames: frames(),
      async close() {
        ended = true;
        notify();
        socket.close();
      },
    };
  };
}
