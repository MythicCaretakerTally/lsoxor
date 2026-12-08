// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 动态分组客户端 API。
 *
 * 浏览器只发问句与模型；宿主把问句翻译成只读 SQL、执行后写回分组。刷新可以
 * 只带 groupId —— 宿主按分组保存的刷新路径重跑 SQL 或按问句重写。
 *
 * @module dsh-invest-watchlist/client/dynamic
 */

import type { FetchLike } from './api.ts';

export interface DynamicModelInfo {
  readonly provider: string;
  readonly id: string;
  readonly name: string;
}

/** 新建动态分组的入参。 */
export interface DynamicCreateInput {
  readonly name?: string;
  readonly prompt: string;
  readonly provider: string;
  readonly model: string;
}

/** 刷新/更新动态分组的入参；省略的字段沿用分组自己的定义。 */
export interface DynamicRunInput {
  readonly groupId: string;
  readonly name?: string;
  readonly prompt?: string;
  readonly provider?: string;
  readonly model?: string;
  /** 结果超过阈值时是否落完整 CSV；进入分组的自动刷新不落。 */
  readonly persistResult?: boolean;
}

/** 一次运行的对外结果。 */
export interface DynamicOutcome {
  readonly rowCount: number;
  readonly truncated: boolean;
  readonly csvPath?: string;
}

export interface DynamicApi {
  models(): Promise<{
    ok: true;
    models: DynamicModelInfo[];
    default?: { provider: string; id: string };
  } | { ok: false; message: string }>;
  create(input: DynamicCreateInput): Promise<
    { ok: true; groupId: string; outcome?: DynamicOutcome } | { ok: false; message: string }
  >;
  run(input: DynamicRunInput): Promise<
    { ok: true; groupId: string; outcome?: DynamicOutcome } | { ok: false; message: string }
  >;
}

interface Options {
  readonly fetcher: FetchLike;
  readonly sessionId?: () => string | undefined;
  readonly basePath?: string;
  /** `global` 时所有请求带 `?scope=global`；缺省按会话工作区。 */
  readonly scope?: 'workspace' | 'global';
}

function messageOf(payload: unknown, fallback: string): string {
  if (typeof payload === 'object' && payload !== null) {
    const message = (payload as { message?: unknown }).message;
    if (typeof message === 'string' && message !== '') return message;
  }
  return fallback;
}

/** 造动态分组客户端。 */
export function createDynamicApi(options: Options): DynamicApi {
  const base = options.basePath ?? '/dsh-invest-watchlist/dynamic';
  const headers = (extra: Record<string, string> = {}): Record<string, string> => {
    const sessionId = options.sessionId?.();
    return {
      accept: 'application/json',
      ...extra,
      ...(sessionId === undefined || sessionId === '' ? {} : { 'x-dsh-invest-session': sessionId }),
    };
  };
  const send = async (path: string, init?: { method?: string; headers?: Record<string, string>; body?: string }): Promise<
    { ok: true; payload: unknown } | { ok: false; message: string }
  > => {
    try {
      const suffix = options.scope === 'global' ? '?scope=global' : '';
      const response = await options.fetcher(`${base}${path}${suffix}`, init);
      let payload: unknown;
      try { payload = await response.json(); } catch { payload = undefined; }
      if (response.ok) return { ok: true, payload };
      return { ok: false, message: messageOf(payload, `HTTP ${response.status}`) };
    } catch (error) {
      return { ok: false, message: String(error) };
    }
  };
  const post = async (path: string, input: unknown) => send(path, {
    method: 'POST',
    headers: headers({ 'content-type': 'application/json' }),
    body: JSON.stringify(input),
  });
  const groupOf = (payload: unknown): string | undefined => {
    if (typeof payload !== 'object' || payload === null) return undefined;
    const id = (payload as { groupId?: unknown }).groupId;
    return typeof id === 'string' ? id : undefined;
  };
  const outcomeOf = (payload: unknown): DynamicOutcome | undefined => {
    if (typeof payload !== 'object' || payload === null) return undefined;
    const raw = (payload as { outcome?: unknown }).outcome;
    if (typeof raw !== 'object' || raw === null) return undefined;
    const record = raw as { rowCount?: unknown; truncated?: unknown; csvPath?: unknown };
    if (typeof record.rowCount !== 'number' || !Number.isFinite(record.rowCount)) return undefined;
    return {
      rowCount: record.rowCount,
      truncated: record.truncated === true,
      ...(typeof record.csvPath === 'string' && record.csvPath !== '' ? { csvPath: record.csvPath } : {}),
    };
  };
  return {
    async models() {
      const result = await send('/models', { method: 'GET', headers: headers() });
      if (!result.ok) return result;
      const models = (result.payload as { models?: unknown }).models;
      if (!Array.isArray(models)) return { ok: false, message: '模型列表形状不对' };
      const preferred = (result.payload as { default?: unknown }).default;
      const fallback = typeof preferred === 'object' && preferred !== null
        ? preferred as { provider?: unknown; id?: unknown }
        : undefined;
      return {
        ok: true,
        models: models as DynamicModelInfo[],
        ...(typeof fallback?.provider === 'string' && typeof fallback.id === 'string'
          ? { default: { provider: fallback.provider, id: fallback.id } }
          : {}),
      };
    },
    async create(input) {
      const result = await post('/create', input);
      if (!result.ok) return result;
      const groupId = groupOf(result.payload);
      if (groupId === undefined) return { ok: false, message: '创建结果缺少 groupId' };
      const outcome = outcomeOf(result.payload);
      return { ok: true, groupId, ...(outcome === undefined ? {} : { outcome }) };
    },
    async run(input) {
      const result = await post('/run', input);
      if (!result.ok) return result;
      const groupId = groupOf(result.payload);
      if (groupId === undefined) return { ok: false, message: '刷新结果缺少 groupId' };
      const outcome = outcomeOf(result.payload);
      return { ok: true, groupId, ...(outcome === undefined ? {} : { outcome }) };
    },
  };
}
