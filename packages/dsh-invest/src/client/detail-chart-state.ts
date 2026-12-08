// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 详情页图表状态的客户端：`GET/PUT /dsh-invest/detail-chart/:venue/:ticker`。
 *
 * 详情页不走图库的 `chart.json`，状态落在宿主的 SQLite 里。这里只负责拼路径、
 * 带会话头、把 404 折成「还没有状态」；数据库/工作区解析在宿主。
 *
 * @module dsh-invest/client/detail-chart-state
 */

import { withSessionHeader } from './session.ts';

/** 客户端 fetch 的最小面（测试注入）。 */
export type DetailChartFetchLike = (
  input: string,
  init?: {
    readonly method?: string;
    readonly headers?: Record<string, string>;
    readonly body?: string;
    readonly signal?: AbortSignal;
  },
) => Promise<{ readonly ok: boolean; readonly status: number; json(): Promise<unknown> }>;

/** 详情图表状态面。 */
export interface DetailChartStateApi {
  /** 读一只标的；没有状态时 undefined。 */
  load(venue: string, ticker: string, market?: string): Promise<unknown | undefined>;
  /** 写一只标的。 */
  save(venue: string, ticker: string, market: string | undefined, state: unknown): Promise<void>;
}

/** 构造参数。 */
export interface DetailChartStateOptions {
  readonly fetchImpl?: DetailChartFetchLike;
  readonly timeoutMs?: number;
}

/** 只取响应里的 state。 */
function stateOf(body: unknown): unknown | undefined {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) return undefined;
  return (body as { state?: unknown }).state;
}

/**
 * 造一个详情图表状态客户端。
 * @param options - fetch 与超时注入。
 * @returns 状态面。
 */
export function createDetailChartStateApi(options: DetailChartStateOptions = {}): DetailChartStateApi {
  const fetchImpl: DetailChartFetchLike = options.fetchImpl ?? ((input, init) => fetch(input, init));
  const timeoutMs = options.timeoutMs ?? 4_000;

  function urlOf(venue: string, ticker: string, market?: string): string {
    const base = `/dsh-invest/detail-chart/${encodeURIComponent(venue)}/${encodeURIComponent(ticker)}`;
    return market === undefined || market === '' ? base : `${base}?market=${encodeURIComponent(market)}`;
  }

  async function withTimeout<T>(run: (signal: AbortSignal) => Promise<T>): Promise<T> {
    const controller = new AbortController();
    const timer = setTimeout(() => { controller.abort(new Error('detail chart state timeout')); }, timeoutMs);
    try {
      return await run(controller.signal);
    } finally {
      clearTimeout(timer);
    }
  }

  return {
    async load(venue, ticker, market) {
      return withTimeout(async (signal) => {
        const response = await fetchImpl(urlOf(venue, ticker, market), {
          method: 'GET',
          headers: withSessionHeader(),
          signal,
        });
        if (response.status === 404) return undefined;
        if (!response.ok) throw new Error(`详情图表状态读取失败(${response.status})`);
        const body = await response.json();
        return stateOf(body);
      });
    },
    async save(venue, ticker, market, state) {
      await withTimeout(async (signal) => {
        const response = await fetchImpl(urlOf(venue, ticker, market), {
          method: 'PUT',
          headers: withSessionHeader({ 'content-type': 'application/json' }),
          body: JSON.stringify({ state }),
          signal,
        });
        if (!response.ok) throw new Error(`详情图表状态写入失败(${response.status})`);
        await response.json();
      });
    },
  };
}
