// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 唯一的上游调用口：`POST https://api.tushare.pro` + JSON body。
 *
 * 三件事收在这里，避免每个切面各写一份：
 *
 *  1. **Token 每次现解**（`options.token()`）——用户改完 `.env` 或设置页，下一次请求
 *     就生效，不需要重启。Token 只进 body，永不进 URL、永不进错误消息。
 *  2. **业务码判定**：TuShare 的业务错误是 HTTP 200 + `code !== 0`，所以只看状态码
 *     会把「积分不够」当成成功并解析出空表（图上就是空白）。
 *  3. **串行**：同一进程里目录、K 线、若干 dataset 会在同一秒里一起读。免费档
 *     「每分钟 50 次」是按接口算的，突发并发最容易撞线；串行化只让等待变长，
 *     不会让请求失败。刻意**不加**人为间隔：宿主的出站面已有超时与守卫，
 *     再叠一层固定延迟会让图表翻页肉眼可见地卡。
 *
 * @module dsh-invest-provider-tushare/host/http
 */

import type { EgressPort } from 'dsh-invest';
import { API_ORIGIN, TOKEN_REF } from '../shared/descriptor.ts';
import { errorOfApiCode, errorOfStatus, missingTokenError, TushareError } from './errors.ts';
import { isRecord, tableOf, textOf, type TushareTable } from './parse.ts';

/** 一次接口调用。 */
export interface TushareCall {
  /** 上游接口名，例如 `daily` / `stock_basic`。 */
  readonly api: string;
  /** 接口参数（日期 `YYYYMMDD`、`ts_code` 等）。 */
  readonly params?: Readonly<Record<string, string | number>>;
  /** 要哪些列；缺省 = 上游的默认列。 */
  readonly fields?: readonly string[];
  /**
   * 已经解出来的 Token。
   *
   * `history.fetch` 走这一条：它拿得到 `q.credentials`（宿主按工作区注入），
   * 必须优先于全局凭据域。缺省时客户端自己调 `options.token()` 现解一次。
   */
  readonly token?: string;
}

/** 调用的可注入面。 */
export interface TushareClientOptions {
  /**
   * 兜底的 Token 解析：调用方没有在 `call()` 里带 token 时才用它。
   *
   * 真实调用点（catalog / history / dataset）都自己解一次并随调用带进来 ——
   * 因为它们对「哪一级来源优先」各有别的约束（`history` 还要吃
   * `q.credentials`）。这里留一个钩子是给直接使用客户端的调用方与测试用的。
   */
  readonly token?: () => Promise<string | undefined>;
  /** 源站；测试/镜像可换。 */
  readonly origin?: string;
}

/** 上游客户端的窄面。 */
export interface TushareClient {
  /**
   * 发一次调用。
   * @param port - 宿主唯一出站面。
   * @param call - 接口名、参数与列。
   * @returns 列名与行（空表合法）。
   * @throws {@link TushareError} 限流 / 无权限 / 形状不符。
   */
  call(port: EgressPort, call: TushareCall): Promise<TushareTable>;
}

/** 上游响应的最小形状。 */
interface Envelope {
  readonly code?: unknown;
  readonly msg?: unknown;
  readonly data?: unknown;
}

/**
 * 造一个上游客户端。
 *
 * 串行队列是**每个客户端**一份：一个插件只有一个客户端，所以目录与 K 线共用同一条
 * 队列。失败不会卡住队列（下一件事照样跑），也不会把失败缓存起来。
 *
 * @param options - Token 解析与源站。
 * @returns 客户端。
 */
export function createTushareClient(options: TushareClientOptions): TushareClient {
  const origin = options.origin ?? API_ORIGIN;
  /** 队列尾：永远是一个已 settle 的 promise，所以一次失败不会毒化后面的调用。 */
  let tail: Promise<unknown> = Promise.resolve();

  const once = async (port: EgressPort, call: TushareCall): Promise<TushareTable> => {
    const token = call.token ?? await options.token?.();
    if (token === undefined) throw missingTokenError();

    const body = JSON.stringify({
      api_name: call.api,
      token,
      params: call.params ?? {},
      ...(call.fields === undefined ? {} : { fields: call.fields.join(',') }),
    });

    let response: Awaited<ReturnType<EgressPort['fetchJson']>>;
    try {
      response = await port.fetchJson(origin, {
        method: 'POST',
        headers: { 'content-type': 'application/json', accept: 'application/json' },
        body,
      });
    } catch (error) {
      throw new TushareError(
        'upstream-error',
        `TuShare ${call.api} 请求失败：${error instanceof Error ? error.message : String(error)}`,
      );
    }
    if (response.status !== 200) throw errorOfStatus(response.status, call.api);

    if (!isRecord(response.body)) {
      throw new TushareError('upstream-error', `TuShare ${call.api} 的响应不是 JSON 对象`);
    }
    const envelope = response.body as Envelope;
    const code = typeof envelope.code === 'number' ? envelope.code : Number(envelope.code);
    if (!Number.isFinite(code)) {
      throw new TushareError('upstream-error', `TuShare ${call.api} 的响应缺少 code`);
    }
    if (code !== 0) {
      throw errorOfApiCode(code, textOf(envelope.msg) ?? '', call.api);
    }
    return tableOf(envelope.data, call.api);
  };

  return {
    call(port, call) {
      // 入队。队尾永远收回一个 settled 状态，所以一次失败不会堵住后来者。
      const task = tail.then(() => once(port, call));
      tail = task.catch(() => undefined);
      return task;
    },
  };
}
