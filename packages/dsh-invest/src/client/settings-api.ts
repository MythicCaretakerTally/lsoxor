// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 设置与更新检查的浏览器侧 HTTP 客户端。
 *
 * 与 `shell.ts` 里的文档客户端同一条纪律:请求头里的会话 id 在**调用时**读(不是
 * 构造时),响应先做形状再证、失败折成一句可读的 Error。区别是这里**不**做回滚或
 * 乐观回显 —— 设置对话框是「保存后以宿主返回的为准」:宿主会规整(非法值退回默认),
 * 客户端不重复实现那套规则,否则两边迟早分叉。
 *
 * `normalizeSettings` 仍然在读取时再跑一次:它只保证「客户端拿到的永远是一份完整
 * 设置」,不改变宿主已经做出的决定。
 *
 * @module dsh-invest/client/settings-api
 */

import { normalizeSettings, type InvestSettings, type ProxySettings } from '../shared/settings.ts';
import type { ProxyTestResult } from '../host/feed/egress.ts';
import { withSessionHeader } from './session.ts';
import type { FetchLike, FetchResponseLike } from './shell.ts';

/** 设置面的读取/保存/更新检查。 */
export interface SettingsApi {
  /** 读当前工作区的设置(宿主不可用时 reject)。 */
  read(): Promise<InvestSettings>;
  /** 保存设置;返回宿主规整后的那一份。 */
  write(settings: InvestSettings): Promise<InvestSettings>;
  /**
   * 用一份**尚未保存**的代理草稿测一次出站。地址非法/请求不成会 reject;
   * 测通了但上游拒答以 `ok:false` 返回。
   */
  testProxy(proxy: ProxySettings): Promise<ProxyTestResult>;
}

/** 构造参数。 */
export interface SettingsApiOptions {
  /** 注入 fetch(测试/壳)。 */
  readonly fetchImpl?: FetchLike;
  /** 单次请求时限;缺省 10 秒。 */
  readonly timeoutMs?: number;
}

/** 与文档客户端同一个缺省时限。 */
const DEFAULT_TIMEOUT_MS = 10_000;

/** 把一段 JSON 收成普通对象;失败/不是对象时 null。 */
async function jsonOf(response: FetchResponseLike): Promise<Record<string, unknown> | null> {
  try {
    const body = await response.json();
    return typeof body === 'object' && body !== null && !Array.isArray(body)
      ? body as Record<string, unknown>
      : null;
  } catch {
    return null;
  }
}

/** 从扁平 `{message}` 或 `{error:{message}}` 信封里取说明。 */
function messageOf(body: Record<string, unknown> | null): string | undefined {
  if (body === null) return undefined;
  if (typeof body['message'] === 'string') return body['message'];
  const error = body['error'];
  if (typeof error === 'object' && error !== null) {
    const message = (error as { message?: unknown }).message;
    if (typeof message === 'string') return message;
  }
  return undefined;
}

/** 从 `{settings}` 里取设置;缺失时抛一句形状错误。 */
function settingsOf(body: Record<string, unknown> | null): InvestSettings {
  const settings = body?.['settings'];
  if (typeof settings !== 'object' || settings === null || Array.isArray(settings)) {
    throw new Error('设置响应形状不符:缺 settings 对象。');
  }
  return normalizeSettings(settings);
}

/**
 * 造设置客户端。
 * @param options - 注入面。
 * @returns 客户端。
 */
export function createSettingsApi(options: SettingsApiOptions = {}): SettingsApi {
  const doFetch: FetchLike = options.fetchImpl ?? ((input, init) => globalThis.fetch(input, init));
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  return {
    async read() {
      const response = await doFetch('/dsh-invest/settings', {
        method: 'GET',
        headers: withSessionHeader(),
        signal: AbortSignal.timeout(timeoutMs),
      });
      const body = await jsonOf(response);
      if (!response.ok) {
        throw new Error(messageOf(body) ?? `读取设置失败(HTTP ${response.status})`);
      }
      return settingsOf(body);
    },

    async write(settings) {
      const response = await doFetch('/dsh-invest/settings', {
        method: 'PUT',
        headers: withSessionHeader({ 'content-type': 'application/json' }),
        body: JSON.stringify(settings),
        signal: AbortSignal.timeout(timeoutMs),
      });
      const body = await jsonOf(response);
      if (!response.ok) {
        throw new Error(messageOf(body) ?? `保存设置失败(HTTP ${response.status})`);
      }
      return settingsOf(body);
    },

    async testProxy(proxy) {
      const response = await doFetch('/dsh-invest/settings/proxy-test', {
        method: 'POST',
        headers: withSessionHeader({ 'content-type': 'application/json' }),
        body: JSON.stringify(proxy),
        // 代理测试本身要等一条 CONNECT+TLS;10 秒的请求时限会把慢代理误报成失败。
        signal: AbortSignal.timeout(Math.max(timeoutMs, 20_000)),
      });
      const body = await jsonOf(response);
      if (!response.ok) {
        throw new Error(messageOf(body) ?? `代理测试失败(HTTP ${response.status})`);
      }
      if (body === null || typeof body['ok'] !== 'boolean') {
        throw new Error('代理测试响应形状不符。');
      }
      return {
        ok: body['ok'],
        target: typeof body['target'] === 'string' ? body['target'] : '',
        latencyMs: typeof body['latencyMs'] === 'number' ? body['latencyMs'] : 0,
        ...(typeof body['status'] === 'number' ? { status: body['status'] } : {}),
        ...(typeof body['message'] === 'string' ? { message: body['message'] } : {}),
      };
    },
  };
}
