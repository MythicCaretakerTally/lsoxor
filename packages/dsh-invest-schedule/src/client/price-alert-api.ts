// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 价格预警的浏览器客户端。
 *
 * 每个方法只做「发请求 + 把 `{ok:false}` 与网络错误折成同一个结果形状」；
 * 页面不做乐观更新，写成功后重读。
 *
 * @module dsh-invest-schedule/client/price-alert-api
 */

import { SCHEDULE_ROUTE_PREFIX } from '../shared/constants.ts';
import type {
  CreatePriceAlertInput,
  PriceAlertDetail,
  PriceAlertFilter,
  PriceAlertView,
  UpdatePriceAlertPatch,
} from '../shared/price-alert.ts';

/** 失败。 */
export interface PriceAlertApiFailure {
  readonly ok: false;
  readonly code: string;
  readonly message: string;
}

/** 成功。 */
export interface PriceAlertApiSuccess<T> {
  readonly ok: true;
  readonly value: T;
}

/** 结果。 */
export type PriceAlertApiResult<T> = PriceAlertApiSuccess<T> | PriceAlertApiFailure;

/** 列表载荷。 */
export interface PriceAlertListPayload {
  readonly alerts: readonly PriceAlertView[];
}

/** 客户端。 */
export interface PriceAlertApi {
  list(filter?: PriceAlertFilter, search?: string): Promise<PriceAlertApiResult<PriceAlertListPayload>>;
  view(id: string): Promise<PriceAlertApiResult<PriceAlertDetail>>;
  create(input: CreatePriceAlertInput): Promise<PriceAlertApiResult<PriceAlertView>>;
  update(id: string, patch: UpdatePriceAlertPatch, expectedUpdatedAt?: string): Promise<PriceAlertApiResult<PriceAlertView>>;
  pause(id: string, expectedUpdatedAt?: string): Promise<PriceAlertApiResult<PriceAlertView>>;
  resume(id: string, expectedUpdatedAt?: string): Promise<PriceAlertApiResult<PriceAlertView>>;
  remove(id: string): Promise<PriceAlertApiResult<{ readonly deleted: boolean }>>;
}

function failureOf(payload: unknown, status: number): PriceAlertApiFailure {
  if (typeof payload === 'object' && payload !== null) {
    const record = payload as { code?: unknown; message?: unknown };
    return {
      ok: false,
      code: typeof record.code === 'string' ? record.code : `http-${String(status)}`,
      message: typeof record.message === 'string' ? record.message : `HTTP ${String(status)}`,
    };
  }
  return { ok: false, code: `http-${String(status)}`, message: `HTTP ${String(status)}` };
}

async function request<T>(
  path: string,
  init?: { readonly method?: string; readonly body?: unknown },
): Promise<PriceAlertApiResult<T>> {
  let response: Response;
  try {
    response = await fetch(`${SCHEDULE_ROUTE_PREFIX}${path}`, {
      method: init?.method ?? 'GET',
      headers: init?.body === undefined ? { accept: 'application/json' } : {
        accept: 'application/json',
        'content-type': 'application/json',
      },
      ...(init?.body === undefined ? {} : { body: JSON.stringify(init.body) }),
    });
  } catch (error) {
    return { ok: false, code: 'network', message: error instanceof Error ? error.message : String(error) };
  }
  let payload: unknown;
  try {
    payload = await response.json();
  } catch {
    return { ok: false, code: 'bad-response', message: `HTTP ${String(response.status)} 没有 JSON 响应` };
  }
  if (response.ok) {
    if (typeof payload === 'object' && payload !== null && (payload as { ok?: unknown }).ok === true) {
      return { ok: true, value: (payload as { value: T }).value };
    }
    return { ok: false, code: 'bad-response', message: '响应缺少 ok/value' };
  }
  return failureOf(payload, response.status);
}

/** 造一个客户端。 */
export function createPriceAlertApi(): PriceAlertApi {
  const idPath = (id: string): string => `/alerts/${encodeURIComponent(id)}`;
  return {
    list(filter = 'all', search = '') {
      const query = new URLSearchParams();
      if (filter !== 'all') query.set('status', filter);
      if (search.trim() !== '') query.set('search', search.trim());
      const serialized = query.toString();
      return request<PriceAlertListPayload>(`/alerts${serialized === '' ? '' : `?${serialized}`}`);
    },
    view(id) {
      return request<PriceAlertDetail>(idPath(id));
    },
    create(input) {
      return request<PriceAlertView>('/alerts', { method: 'POST', body: input });
    },
    update(id, patch, expectedUpdatedAt) {
      return request<PriceAlertView>(idPath(id), {
        method: 'PATCH',
        body: { patch, ...(expectedUpdatedAt === undefined ? {} : { expectedUpdatedAt }) },
      });
    },
    pause(id, expectedUpdatedAt) {
      return request<PriceAlertView>(`${idPath(id)}/pause`, {
        method: 'POST',
        ...(expectedUpdatedAt === undefined ? {} : { body: { expectedUpdatedAt } }),
      });
    },
    resume(id, expectedUpdatedAt) {
      return request<PriceAlertView>(`${idPath(id)}/resume`, {
        method: 'POST',
        ...(expectedUpdatedAt === undefined ? {} : { body: { expectedUpdatedAt } }),
      });
    },
    remove(id) {
      return request<{ readonly deleted: boolean }>(idPath(id), { method: 'DELETE' });
    },
  };
}
