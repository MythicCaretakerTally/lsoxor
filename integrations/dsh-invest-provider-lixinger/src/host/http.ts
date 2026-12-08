/**
 * 理杏仁的出站口：所有端点都是 `POST` + JSON body，`token` 在 body 里。
 *
 * 把「怎么发一次、怎么判一次失败」收在一个地方，四个 dataset 才不会各自把 429
 * 折成 `upstream-error`。`token` 永不进 URL、永不进错误消息。
 *
 * @module dsh-invest-provider-lixinger/host/http
 */

import type { DatasetReadContext } from 'dsh-invest';
import { API_ORIGIN } from '../shared/descriptor.ts';
import { LixingerError } from './errors.ts';
import { describe, isRecord, textOf } from './parse.ts';

/** 上游失败时的可读原因。 */
function failureMessageOf(body: Record<string, unknown>): string {
  const direct = textOf(body['message']);
  if (direct !== undefined) return direct;
  const error = body['error'];
  if (isRecord(error)) {
    const message = textOf(error['message']);
    if (message !== undefined) return message;
    // 参数校验失败长这样：`{ error: { messages: [{ path, message }] } }`。
    const messages = error['messages'];
    if (Array.isArray(messages)) {
      const first = messages[0];
      if (isRecord(first)) {
        const nested = textOf(first['message']);
        if (nested !== undefined) return nested;
      }
    }
  }
  return '未知错误';
}

/** 一次调用要用的入参。 */
export interface CallOptions {
  /** 端点的路径部分，如 `/api/cn/index/fundamental`。 */
  readonly path: string;
  /** body 里除 token 以外的字段。 */
  readonly body: Readonly<Record<string, unknown>>;
  /** 已解析的 Token。 */
  readonly token: string;
  /** 诊断名（出现在错误消息里，便于分清是哪个面失败）。 */
  readonly what: string;
}

/**
 * 发一次 `POST` 并返回 `data`。
 *
 * 失败语义固定：429 → `rate-limited`，非 2xx / 非 JSON 对象 / `code !== 1` →
 * `upstream-error`（消息里带上游的 `message`，绝不回显 token）。
 * @param ctx - dataset 读取上下文（出站只走 `ctx.port`）。
 * @param options - 端点、body、token、诊断名。
 * @returns 上游的 `data` 字段。
 */
export async function callLixinger(ctx: DatasetReadContext, options: CallOptions): Promise<unknown> {
  let response: Awaited<ReturnType<DatasetReadContext['port']['fetchJson']>>;
  try {
    response = await ctx.port.fetchJson(`${API_ORIGIN}${options.path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json' },
      body: JSON.stringify({ token: options.token, ...options.body }),
    });
  } catch (error) {
    throw new LixingerError('upstream-error', `${options.what}请求失败：${describe(error)}`);
  }
  if (response.status === 429) {
    throw new LixingerError('rate-limited', '理杏仁限速，请稍后重试。');
  }
  if (response.status < 200 || response.status >= 300) {
    // 4xx 的 body 常常就写着原因（比如哪个指标名在这个口径/地区不合法），
    // 不带上它，排查只能靠猜。上游不会在错误体里回显 token。
    const reason = isRecord(response.body) ? failureMessageOf(response.body) : undefined;
    throw new LixingerError(
      'upstream-error',
      reason === undefined || reason === '未知错误'
        ? `${options.what}返回 HTTP ${response.status}。`
        : `${options.what}返回 HTTP ${response.status}：${reason}`,
    );
  }
  const body = response.body;
  if (!isRecord(body)) throw new LixingerError('upstream-error', `${options.what}返回的不是对象。`);
  if (body['code'] !== 1) {
    throw new LixingerError('upstream-error', `${options.what}返回失败：${failureMessageOf(body)}`);
  }
  return body['data'];
}
