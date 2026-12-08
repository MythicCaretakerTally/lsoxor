// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * Router 的 HTTP 薄层：只做查询串解析与状态码映射。
 *
 * 路径（调用方已剥掉 `/dsh-invest`）:
 *  - `GET|HEAD /router/catalog?venue=&market=`
 *  - `GET|HEAD /router/history?venue=&ticker=&market=&type=&timeframe=&from=&to=&limit=&session=&partial=`
 *  - `GET|HEAD /router/query?…`（同 history 的参数，响应带 source/gaps）
 *  - `GET|HEAD /router/coverage?venue=&ticker=&market=&timeframe=&from=&to=`
 *  - `GET|HEAD /router/quote?venue=&ticker=&market=`
 *
 * 序列/报价只接受 `venue` + `ticker`（+ 可选 `market`）。
 *
 * 业务判断全在 `router.ts`；这一层不 import `HostFeed`，因此可以用一个纯替身
 * 测全部分支。返回 `false` 表示「不是我的路径」，调用方继续走旧分派。
 *
 * @module dsh-invest/host/invest/routes
 */

import { instrumentQueryOf } from './http-input.ts';
import type { DataErrorCode, DataResult, InvestRouter, SeriesQuery } from './router.ts';

/** 请求的最小面（与宿主 handler 的入参兼容）。 */
export interface RouterRequest {
  readonly method?: string;
  readonly url?: string;
}

/** 响应的最小面。 */
export interface RouterResponse {
  statusCode: number;
  setHeader(name: string, value: string): void;
  end(body?: string): void;
}

/** 失败码 → HTTP 状态。 */
const STATUS: Readonly<Record<DataErrorCode, number>> = Object.freeze({
  'bad-args': 400,
  'not-covered': 404,
  'rate-limited': 429,
  'upstream-error': 502,
  cancelled: 499,
});

/** 只接受 GET/HEAD。 */
const METHODS = new Set(['GET', 'HEAD']);

/** 这一层接手的路径。 */
const PATHS = new Set([
  '/router/catalog',
  '/router/history',
  '/router/query',
  '/router/quote',
  '/router/coverage',
]);

/** 写一个 JSON 响应；HEAD 不写 body。 */
function write(res: RouterResponse, req: RouterRequest, status: number, payload: unknown): void {
  res.statusCode = status;
  res.setHeader('content-type', 'application/json; charset=utf-8');
  if ((req.method ?? 'GET').toUpperCase() === 'HEAD') {
    res.end();
    return;
  }
  res.end(JSON.stringify(payload));
}

/** 读一个可选的数字查询参数；非法（给了但不是有限数）返回 undefined。 */
function numberParam(params: URLSearchParams, name: string): number | undefined {
  const raw = params.get(name);
  if (raw === null || raw.trim() === '') return undefined;
  const value = Number(raw);
  return Number.isFinite(value) ? value : undefined;
}

/** 可选字符串参数（空串按缺省处理）。 */
function stringParam(params: URLSearchParams, name: string): string | undefined {
  const value = params.get(name);
  return value === null || value.trim() === '' ? undefined : value;
}

interface ParsedSeries {
  readonly venue: string;
  readonly ticker: string;
  readonly market?: string;
  readonly type?: string;
  readonly timeframe: string;
  readonly from?: number;
  readonly to?: number;
  readonly limit?: number;
  readonly session?: 'regular' | 'extended';
  /** 先画后补的第一帧；`1` / `true` 都认。 */
  readonly partial?: true;
}

/**
 * 解析一条序列查询。
 *
 * 两个端点（history / query）用同一份解析：否则同一组参数会在两条路径上给出
 * 不同的 400，而调用方只能靠猜。
 */
function seriesParams(params: URLSearchParams): { ok: true; value: ParsedSeries } | { ok: false; message: string } {
  const target = instrumentQueryOf(params);
  const type = stringParam(params, 'type');
  const timeframe = stringParam(params, 'timeframe');
  if (timeframe === undefined) {
    return { ok: false, message: 'timeframe 必填' };
  }
  if (target === undefined) {
    return { ok: false, message: 'venue 与 ticker 必填' };
  }
  const session = stringParam(params, 'session');
  if (session !== undefined && session !== 'regular' && session !== 'extended') {
    return { ok: false, message: 'session 只能是 regular 或 extended' };
  }
  for (const name of ['from', 'to', 'limit']) {
    if (params.has(name) && numberParam(params, name) === undefined) {
      return { ok: false, message: `${name} 必须是有限数` };
    }
  }
  const from = numberParam(params, 'from');
  const to = numberParam(params, 'to');
  const limit = numberParam(params, 'limit');
  const partial = params.get('partial');
  return {
    ok: true,
    value: {
      venue: target.venue,
      ticker: target.ticker,
      ...(target.market === undefined ? {} : { market: target.market }),
      ...(type === undefined ? {} : { type }),
      timeframe,
      ...(from === undefined ? {} : { from }),
      ...(to === undefined ? {} : { to }),
      ...(limit === undefined ? {} : { limit }),
      ...(session === undefined ? {} : { session }),
      ...(partial === '1' || partial === 'true' ? { partial: true as const } : {}),
    },
  };
}


/** 失败信封 → HTTP。 */
function writeResult<T>(req: RouterRequest, res: RouterResponse, result: DataResult<T>): void {
  if (!result.ok) {
    write(res, req, STATUS[result.code], result);
    return;
  }
  write(res, req, 200, result);
}

/**
 * 处理 `/router/*`。
 * @param req - 请求（`url` 已含查询串）。
 * @param res - 响应。
 * @param router - Router 面。
 * @returns 是否已处理。
 */
export async function handleRouterRoute(
  req: RouterRequest,
  res: RouterResponse,
  router: InvestRouter,
): Promise<boolean> {
  const url = new URL(req.url ?? '/', 'http://router.local');
  if (!PATHS.has(url.pathname)) return false;
  if (!METHODS.has((req.method ?? 'GET').toUpperCase())) {
    // 路由层的失败也要进 `/health.errors`：它没经过 Router 的 `counted()`。
    router.noteError?.('bad-args');
    write(res, req, 405, { ok: false, code: 'bad-args', message: '只支持 GET / HEAD' });
    return true;
  }

  if (url.pathname === '/router/quote') {
    const params = url.searchParams;
    const venue = stringParam(params, 'venue');
    const ticker = stringParam(params, 'ticker');
    const market = stringParam(params, 'market');
    if (venue === undefined || ticker === undefined) {
      router.noteError?.('bad-args');
      write(res, req, 400, { ok: false, code: 'bad-args', message: 'venue+ticker 必填' });
      return true;
    }
    writeResult(req, res, await router.quote({
      venue,
      ticker,
      ...(market === undefined ? {} : { market }),
    }));
    return true;
  }

  if (url.pathname === '/router/catalog') {
    const venue = stringParam(url.searchParams, 'venue');
    const market = stringParam(url.searchParams, 'market');
    const limit = Math.min(2000, Math.max(1, Math.trunc(Number(url.searchParams.get('limit') ?? 500) || 500)));
    const offset = Math.max(0, Math.trunc(Number(url.searchParams.get('offset') ?? 0) || 0));
    const result = await router.catalog({
      ...(venue === undefined ? {} : { venue }),
      ...(market === undefined ? {} : { market }),
    });
    if (!result.ok) {
      writeResult(req, res, result);
      return true;
    }
    // 目录可能十几万行(预测市场);分页与 `/data/:venue/symbols` 同一套参数。
    const rows = result.data.rows;
    const page = rows.slice(offset, offset + limit);
    const next = offset + page.length;
    writeResult(req, res, {
      ...result,
      data: {
        ...result.data,
        rows: page,
        total: rows.length,
        offset,
        limit,
        nextOffset: next < rows.length ? next : null,
      },
    });
    return true;
  }

  const parsed = seriesParams(url.searchParams);
  if (!parsed.ok) {
    router.noteError?.('bad-args');
    write(res, req, 400, { ok: false, code: 'bad-args', message: parsed.message });
    return true;
  }
  const series: SeriesQuery = parsed.value;

  if (url.pathname === '/router/coverage') {
    if (series.from === undefined || series.to === undefined) {
      router.noteError?.('bad-args');
      write(res, req, 400, { ok: false, code: 'bad-args', message: 'from 与 to 必填' });
      return true;
    }
    writeResult(req, res, await router.coverage({
      venue: series.venue,
      ticker: series.ticker,
      ...(series.market === undefined ? {} : { market: series.market }),
      timeframe: series.timeframe,
      from: series.from,
      to: series.to,
    }));
    return true;
  }

  writeResult(req, res, url.pathname === '/router/query'
    ? await router.query(series)
    : await router.history(series));
  return true;
}
