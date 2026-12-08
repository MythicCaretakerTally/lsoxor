// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 唯一的上游调用口:一个 host + 业务段 + 路径,统一带 Key、统一判 `ret`、统一排队。
 *
 * 三件事收在这里,避免九个 venue 各写一份:
 *
 *  1. **Key 每次现解**,随调用传进来(history 拿得到 `q.credentials`,目录与盘口
 *     只能走凭据域/环境)。Key 只进请求头 `apiKey`,不进 URL、不进错误消息。
 *  2. **业务码判定**:Infoway 把「套餐没权限 / 标的不存在 / 超历史范围」放在
 *     HTTP 200 + `ret` 里,所以只看状态码会把失败当成空数组。
 *  3. **排队 + 限速退避**:同一个 Key 的 HTTP 请求共享一个每秒额度(免费档是
 *     1 次/秒)。串行队列保证不并发;撞到 429 时把请求间隔抬到至少 1 秒并把
 *     这一条重试几次 —— 付费档永远不会 429,所以间隔一直停在基线,不会被拖慢。
 *     刻意**不加**固定延迟:那会让付费档的翻页也变慢。
 *
 * @module dsh-invest-provider-infoway/host/http
 */

import type { EgressPort } from 'dsh-invest';
import { API_ORIGIN, type InfowayBusiness } from '../shared/descriptor.ts';
import { errorOfRet, errorOfStatus, InfowayError } from './errors.ts';
import { isRecord, textOf } from './parse.ts';

/** 一次接口调用。 */
export interface InfowayCall {
  /** 上游业务段:`stock` / `japan` / `india` / `korea` / `taiwan` / `crypto` / `common`。 */
  readonly business: InfowayBusiness;
  /** 业务段之后的路径,例如 `v2/batch_kline` / `basic/symbols` / `batch_depth/AAPL.US`。 */
  readonly path: string;
  readonly method?: 'GET' | 'POST';
  /** POST 的 JSON body(对象)。 */
  readonly body?: unknown;
  /** Query 参数(值会被 URL 编码)。 */
  readonly query?: Readonly<Record<string, string>>;
  /** 已经解出来的 Key。 */
  readonly key: string;
  /** 一句人话(`K 线` / `目录` / `盘口`),进错误消息。 */
  readonly what: string;
}

/** 上游调用面。 */
export interface InfowayClient {
  /**
   * 发一次调用。
   * @param port - 宿主唯一出站面。
   * @param call - 业务段、路径、参数与 Key。
   * @returns 响应里的 `data`(空页是 `[]` 或 `null`,交给上层判断)。
   * @throws {@link InfowayError} 限速 / 无权限 / 标的缺失 / 形状不符。
   */
  call(port: EgressPort, call: InfowayCall): Promise<unknown>;
}

/** 调用的可注入面。 */
export interface InfowayClientOptions {
  /** 源站;测试/镜像可换。 */
  readonly origin?: string;
  /** 请求之间的基线间隔(毫秒)。可以是 getter:插件设置在线改了,下一次请求就用新值。 */
  readonly baseIntervalMs?: number | (() => number);
  /** 429 时最多重试几次(不含首次)。 */
  readonly maxRetries?: number;
  /** 等待函数;测试注入一个立即返回的版本。 */
  readonly sleep?: (ms: number) => Promise<void>;
  /** 时钟;测试注入固定值。 */
  readonly now?: () => number;
}

/** 从响应里取业务码:`ret`(行情)或 `code`(通用错误)。 */
function retCodeOf(body: unknown): number | undefined {
  if (!isRecord(body)) return undefined;
  const raw = body['ret'] ?? body['code'];
  if (typeof raw === 'number' && Number.isFinite(raw)) return raw;
  if (typeof raw === 'string' && raw.trim() !== '') {
    const parsed = Number(raw.trim());
    return Number.isFinite(parsed) ? parsed : undefined;
  }
  return undefined;
}

/** 从响应里取人话:`msg`(行情)或 `message`(通用错误)。 */
function messageOf(body: unknown): string {
  if (!isRecord(body)) return '';
  return textOf(body['msg']) ?? textOf(body['message']) ?? '';
}

/** 拼 URL;查参数值 URL 编码,路径由调用方自己编码。 */
function urlOf(origin: string, call: InfowayCall): string {
  const base = `${origin}/${call.business}/${call.path.replace(/^\/+/, '')}`;
  if (call.query === undefined) return base;
  const params = new URLSearchParams(call.query);
  return `${base}?${params.toString()}`;
}

/**
 * 造一个上游客户端。
 *
 * 队列是**每个客户端**一份:一个插件进程只有一个客户端,所以九个 venue 的目录、
 * K 线与盘口共用同一条队列 —— 限速是**按 Key** 算的,分队列反而更容易撞线。
 *
 * @param options - 源站、限速参数与可注入的时钟/等待。
 * @returns 客户端。
 */
export function createInfowayClient(options: InfowayClientOptions = {}): InfowayClient {
  const origin = (options.origin ?? API_ORIGIN).replace(/\/+$/, '');
  const baseOf = (): number => {
    const raw = typeof options.baseIntervalMs === 'function' ? options.baseIntervalMs() : options.baseIntervalMs;
    return Number.isFinite(raw) ? Math.max(0, raw as number) : 120;
  };
  const maxRetries = Math.max(0, options.maxRetries ?? 3);
  const sleep = options.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  const now = options.now ?? (() => Date.now());

  /** 429 之后抬高出来的**额外**间隔;最终间隔取它与基线的较大者。 */
  let intervalMs = 0;
  /** 上一次请求的开始时刻。 */
  let lastStartedAt = Number.NEGATIVE_INFINITY;
  /** 队列尾:永远是一个已 settle 的 promise,所以一次失败不会毒化后面的调用。 */
  let tail: Promise<unknown> = Promise.resolve();

  const waitForSlot = async (): Promise<void> => {
    const interval = Math.max(intervalMs, baseOf());
    if (interval <= 0) return;
    const wait = lastStartedAt + interval - now();
    if (wait > 0) await sleep(wait);
  };

  const once = async (port: EgressPort, call: InfowayCall): Promise<unknown> => {
    const url = urlOf(origin, call);
    const method = call.method ?? 'GET';
    const init = {
      method,
      headers: {
        apiKey: call.key,
        accept: 'application/json',
        ...(method === 'POST' ? { 'content-type': 'application/json' } : {}),
      },
      ...(call.body === undefined ? {} : { body: JSON.stringify(call.body) }),
    };

    for (let attempt = 0; ; attempt += 1) {
      await waitForSlot();
      lastStartedAt = now();

      let response: Awaited<ReturnType<EgressPort['fetchJson']>>;
      try {
        response = await port.fetchJson(url, init);
      } catch (error) {
        throw new InfowayError(
          'upstream-error',
          `Infoway ${call.what} 请求失败:${error instanceof Error ? error.message : String(error)}`,
        );
      }

      const ret = retCodeOf(response.body);
      if (response.status === 429 || ret === 429) {
        /*
         * 免费档是 1 次/秒。把间隔抬到至少 1 秒(最多 5 秒)再重试 —— 抬不上去
         * 会一直 429,抬太狠会让付费档在偶发一次 429 之后永久变慢。
         */
        intervalMs = Math.min(Math.max(intervalMs * 8, 1_000), 5_000);
        if (attempt < maxRetries) continue;
        throw errorOfStatus(429, `Infoway ${call.what}`);
      }

      if (response.status < 200 || response.status >= 300) {
        throw errorOfStatus(response.status, `Infoway ${call.what}`);
      }
      if (!isRecord(response.body)) {
        throw new InfowayError('upstream-error', `Infoway ${call.what} 的响应不是 JSON 对象`);
      }
      if (ret === undefined) {
        throw new InfowayError('upstream-error', `Infoway ${call.what} 的响应缺少 ret`);
      }
      if (ret !== 200) {
        throw errorOfRet(ret, messageOf(response.body), call.what);
      }
      return response.body['data'];
    }
  };

  return {
    call(port, call) {
      // 入队;`then` 两条分支都把队尾收回一个 settled 状态,失败才不会堵住后来者。
      const task = tail.then(
        () => once(port, call),
        () => once(port, call),
      );
      tail = task.catch(() => undefined);
      return task;
    },
  };
}
