// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 图库的 HTTP 客户端：列表 / 建图 / 改名 / 删除 / 当前 tab。
 *
 * 与 `DocumentsClient` 分开：文档客户端是按 slug 造的（`documentsFor`），而这几条
 * 是**整个图库**的操作。两件事共用一个客户端只会让每个调用点都要带着 slug。
 *
 * 只读语义：本页被新连接接管后，写方法直接拒绝、不发请求 —— 宿主还有一道 epoch
 * 门，两边都不省（旧页面可能绕过客户端守卫）。
 *
 * @module dsh-invest/client/charts-api
 */

import type { ChartIndex, ChartsList } from '../shared/charts.ts';
import type { ChartDocument, ChartOrigin } from '../shared/document.ts';
import { withSessionHeader } from './session.ts';
import { errorCodeOf, errorMessageOf, jsonOf } from './wire.ts';

/** 一次 fetch 的最小契约（与 shell 的 FetchLike 结构相同）。 */
type WireFetch = (
  input: string,
  init?: {
    method?: string;
    headers?: Record<string, string>;
    body?: string;
    signal?: AbortSignal;
  },
) => Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>;

/** 图库客户端。 */
export interface ChartsClient {
  list(): Promise<ChartsList>;
  create(input?: { name?: string; document?: ChartDocument; origin?: ChartOrigin }): Promise<{ slug: string }>;
  rename(slug: string, name: string): Promise<{ name: string }>;
  remove(slug: string): Promise<void>;
  setActive(input: { active: string | null; open?: string[] }): Promise<ChartIndex>;
}

/** 依赖面。 */
export interface ChartsApiOptions {
  readonly fetchImpl?: WireFetch;
  readonly epoch: number;
  readonly timeoutMs: number;
  readonly isReadonly: () => boolean;
}

/** 只读时写方法的拒绝理由（与 DocumentsClient 的 superseded 同一句话）。 */
const READONLY = '本页已被更新的连接接管,写请求不再提交。';

/** 非法响应形状。 */
function shapeError(what: string): Error {
  return new Error(`读取${what}失败:响应形状不符。`);
}

/** 造一个图库客户端。 */
export function createChartsApi(options: ChartsApiOptions): ChartsClient {
  const doFetch: WireFetch = options.fetchImpl
    ?? ((input, init) => globalThis.fetch(input, init) as unknown as ReturnType<WireFetch>);

  /** 一次带会话头与时限的请求；失败折成可读 Error。 */
  const call = async (
    path: string,
    init: { method?: string; body?: string } = {},
    writable = false,
  ): Promise<Record<string, unknown>> => {
    if (writable && options.isReadonly()) throw new Error(READONLY);
    const response = await doFetch(path, {
      ...(init.method === undefined ? {} : { method: init.method }),
      ...(init.body === undefined ? {} : { body: init.body }),
      /*
       * 会话头**必须**有：Host 靠它把请求落到会话的工作区。少了它，列表与文档读写
       * 会分裂到两个工作区（列表在建图的工作区，文档在会话的工作区），表现就是
       * 「+ 建出来的图读不到」「画线保存说没有这张图」。
       */
      headers: withSessionHeader({
        ...(init.body === undefined ? {} : { 'content-type': 'application/json' }),
        ...(writable ? { 'x-dsh-invest-epoch': String(options.epoch) } : {}),
      }),
      signal: AbortSignal.timeout(options.timeoutMs),
    });
    const body = await jsonOf(response);
    if (!response.ok || body === null) {
      throw new Error(errorMessageOf(body) ?? `图表请求失败(HTTP ${response.status})`);
    }
    const code = errorCodeOf(body);
    if (code === 'superseded') throw new Error(errorMessageOf(body) ?? READONLY);
    return body;
  };

  return {
    async list() {
      const body = await call('/dsh-invest/charts');
      if (!Array.isArray(body.charts) || !Array.isArray(body.open)) throw shapeError('图表列表');
      const active = body.active;
      if (active !== null && typeof active !== 'string') throw shapeError('图表列表');
      /*
       * 能力是**可选**的：老 Host 不带这个字段，界面按全关处理。这里不因为形状怪就
       * 让整张表读不出来 —— 云端入口少显示，比图表列表整页失败轻得多。
       */
      const raw = body.capabilities;
      const capabilities: ChartsList['capabilities'] = typeof raw === 'object' && raw !== null
        ? {
            explore: (raw as Record<string, unknown>).explore === true,
            publish: (raw as Record<string, unknown>).publish === true,
          }
        : undefined;
      // 显式覆盖：body 里如果是个怪形状（比如字符串），不能让它漏到返回值里。
      return { ...(body as unknown as ChartsList), capabilities };
    },

    async create(input = {}) {
      const body = await call('/dsh-invest/charts', {
        method: 'POST',
        body: JSON.stringify(input),
      }, true);
      if (typeof body.slug !== 'string' || body.slug === '') throw shapeError('新建结果');
      return { slug: body.slug };
    },

    async rename(slug, name) {
      const body = await call(`/dsh-invest/charts/${encodeURIComponent(slug)}`, {
        method: 'PATCH',
        body: JSON.stringify({ name }),
      }, true);
      if (typeof body.name !== 'string') throw shapeError('改名结果');
      return { name: body.name };
    },

    async remove(slug) {
      await call(`/dsh-invest/charts/${encodeURIComponent(slug)}`, { method: 'DELETE' }, true);
    },

    async setActive(input) {
      const body = await call('/dsh-invest/charts/active', {
        method: 'PUT',
        body: JSON.stringify(input),
      }, true);
      if (!Array.isArray(body.open)) throw shapeError('标签状态');
      return body as unknown as ChartIndex;
    },
  };
}
