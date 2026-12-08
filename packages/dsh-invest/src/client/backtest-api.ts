// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 图表页回测的 HTTP 客户端：跑一次、读一次的结果明细。
 *
 * 与 `charts-api` 分开：那几条是图库与文档的读写，这两条只服务回测，并且运行请求
 * 要 60 秒超时（取一段行情再跑脚本，比起普通读写慢得多）。
 *
 * @module dsh-invest/client/backtest-api
 */

import type { ReportMode } from '../shared/document.ts';
import { withSessionHeader } from './session.ts';
import { errorCodeOf, errorMessageOf, jsonOf } from './wire.ts';

/** 一次 fetch 的最小契约（与 `charts-api` 的结构相同）。 */
type WireFetch = (
  input: string,
  init?: {
    method?: string;
    headers?: Record<string, string>;
    body?: string;
    signal?: AbortSignal;
  },
) => Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>;

/** 一次运行的指标字典。 */
export type ChartBacktestMetrics = Readonly<Record<string, number>>;

/** 运行摘要，与宿主动作 `backtest.run` 的返回同形。 */
export interface ChartBacktestRun {
  readonly name: string;
  readonly mode: ReportMode;
  readonly metrics: ChartBacktestMetrics;
  readonly scriptHash: string;
  readonly resultPath: string;
  readonly reportAppended: boolean;
  readonly chart?: string;
  readonly studyId?: string;
  readonly staged?: boolean;
  readonly warnings?: readonly ChartBacktestWarning[];
  readonly warning?: string;
}

/** 一次暂存回测的告警。 */
export interface ChartBacktestWarning {
  readonly message: string;
  readonly line?: number;
}

/** 净值曲线上的一个点。 */
export interface ChartBacktestEquityPoint {
  readonly time: number;
  readonly value: number;
}

/** 一笔成交；`qty` 带符号，正数做多、负数做空。 */
export interface ChartBacktestTrade {
  readonly entryTime: number;
  readonly entryPrice: number;
  readonly exitTime?: number;
  readonly exitPrice?: number;
  readonly qty: number;
  readonly pnl: number;
}

/** 一次运行的明细。 */
export interface ChartBacktestDetail {
  readonly name: string;
  readonly mode: ReportMode;
  readonly initialCash: number;
  readonly scriptHash: string;
  readonly metrics: ChartBacktestMetrics;
  readonly equity: readonly ChartBacktestEquityPoint[];
  readonly trades: readonly ChartBacktestTrade[];
  readonly studyId?: string;
  readonly inputs?: Readonly<Record<string, unknown>>;
  readonly from?: number;
  readonly to?: number;
}

/** 运行入参。 */
export interface RunChartBacktestInput {
  readonly slug: string;
  readonly study: string;
  readonly from?: number;
  readonly to?: number;
  readonly stage?: boolean;
  readonly source?: string;
  readonly inputs?: Readonly<Record<string, unknown>>;
}

/** 一次 commit 的返回。 */
export interface ChartBacktestCommit {
  readonly reportAppended: boolean;
  readonly chart?: string;
  readonly warning?: string;
}

/** 回测客户端。 */
export interface BacktestClient {
  run(input: RunChartBacktestInput): Promise<ChartBacktestRun>;
  read(slug: string, run: string): Promise<ChartBacktestDetail>;
  commit(slug: string, run: string, studyId?: string): Promise<ChartBacktestCommit>;
}

/** 依赖面。 */
export interface BacktestApiOptions {
  readonly fetchImpl?: WireFetch;
  /** 运行请求的时限；缺省 60 秒。 */
  readonly timeoutMs?: number;
  readonly isReadonly?: () => boolean;
}

/** 只读时拒绝写请求的理由（与文档客户端同一句话）。 */
const READONLY = '本页已被更新的连接接管,写请求不再提交。';

/** 一次请求；失败折成带 `code` 的 Error，界面按码给文案。 */
async function call(
  doFetch: WireFetch,
  path: string,
  init: { method?: string; body?: string } = {},
  timeoutMs = 60_000,
): Promise<Record<string, unknown>> {
  const response = await doFetch(path, {
    ...(init.method === undefined ? {} : { method: init.method }),
    ...(init.body === undefined ? {} : { body: init.body }),
    headers: withSessionHeader(
      init.body === undefined ? {} : { 'content-type': 'application/json' },
    ),
    signal: AbortSignal.timeout(timeoutMs),
  });
  const body = await jsonOf(response);
  if (!response.ok || body === null) {
    const error = new Error(errorMessageOf(body) ?? `回测请求失败(HTTP ${response.status})`) as Error & {
      code?: string;
    };
    const code = errorCodeOf(body);
    if (code !== undefined) error.code = code;
    throw error;
  }
  return body;
}

/** 数值字典；非数的值直接丢掉，界面只会显示有限数。 */
function metricsOf(value: unknown): ChartBacktestMetrics {
  const out: Record<string, number> = {};
  const source = typeof value === 'object' && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {};
  for (const [key, entry] of Object.entries(source)) {
    if (typeof entry === 'number' && Number.isFinite(entry)) out[key] = entry;
  }
  return out;
}

/** 净值点。 */
function equityOf(value: unknown): ChartBacktestEquityPoint[] {
  if (!Array.isArray(value)) return [];
  const points: ChartBacktestEquityPoint[] = [];
  for (const entry of value) {
    if (typeof entry !== 'object' || entry === null) continue;
    const point = entry as { time?: unknown; value?: unknown };
    if (typeof point.time !== 'number' || !Number.isFinite(point.time)) continue;
    if (typeof point.value !== 'number' || !Number.isFinite(point.value)) continue;
    points.push({ time: point.time, value: point.value });
  }
  return points;
}

/** 成交表。 */
function tradesOf(value: unknown): ChartBacktestTrade[] {
  if (!Array.isArray(value)) return [];
  const trades: ChartBacktestTrade[] = [];
  for (const entry of value) {
    if (typeof entry !== 'object' || entry === null) continue;
    const trade = entry as Record<string, unknown>;
    const number = (key: string): number | undefined => {
      const raw = trade[key];
      return typeof raw === 'number' && Number.isFinite(raw) ? raw : undefined;
    };
    const entryTime = number('entryTime');
    const entryPrice = number('entryPrice');
    const qty = number('qty');
    const pnl = number('pnl');
    if (entryTime === undefined || entryPrice === undefined || qty === undefined || pnl === undefined) continue;
    const exitTime = number('exitTime');
    const exitPrice = number('exitPrice');
    trades.push({
      entryTime,
      entryPrice,
      ...(exitTime === undefined ? {} : { exitTime }),
      ...(exitPrice === undefined ? {} : { exitPrice }),
      qty,
      pnl,
    });
  }
  return trades;
}

/** 告警投影;非对象条目直接丢掉。 */
function warningsOf(value: unknown): ChartBacktestWarning[] {
  if (!Array.isArray(value)) return [];
  const out: ChartBacktestWarning[] = [];
  for (const entry of value) {
    if (typeof entry !== 'object' || entry === null) continue;
    const record = entry as Record<string, unknown>;
    if (typeof record['message'] !== 'string') continue;
    out.push({
      message: record['message'],
      ...(typeof record['line'] === 'number' && Number.isFinite(record['line'])
        ? { line: record['line'] }
        : {}),
    });
  }
  return out;
}

/**
 * 造一个回测客户端。
 * @param options - 依赖面。
 * @returns 两个方法：运行与读明细。
 */
export function createBacktestApi(options: BacktestApiOptions = {}): BacktestClient {
  const doFetch: WireFetch = options.fetchImpl
    ?? ((input, init) => globalThis.fetch(input, init) as unknown as ReturnType<WireFetch>);
  const timeoutMs = options.timeoutMs ?? 60_000;
  const isReadonly = options.isReadonly ?? (() => false);

  return {
    async run(input) {
      if (isReadonly()) throw new Error(READONLY);
      const body = await call(
        doFetch,
        `/dsh-invest/charts/${encodeURIComponent(input.slug)}/backtests`,
        {
          method: 'POST',
          body: JSON.stringify({
            study: input.study,
            ...(input.from === undefined ? {} : { from: input.from }),
            ...(input.to === undefined ? {} : { to: input.to }),
            ...(input.stage === undefined ? {} : { stage: input.stage }),
            ...(input.source === undefined ? {} : { source: input.source }),
            ...(input.inputs === undefined ? {} : { inputs: input.inputs }),
          }),
        },
        timeoutMs,
      );
      return {
        name: typeof body['name'] === 'string' ? body['name'] : '',
        mode: body['mode'] === 'strategy' ? 'strategy' : 'signal',
        metrics: metricsOf(body['metrics']),
        scriptHash: typeof body['scriptHash'] === 'string' ? body['scriptHash'] : '',
        resultPath: typeof body['resultPath'] === 'string' ? body['resultPath'] : '',
        reportAppended: body['reportAppended'] === true,
        ...(typeof body['chart'] === 'string' ? { chart: body['chart'] } : {}),
        ...(typeof body['studyId'] === 'string' ? { studyId: body['studyId'] } : {}),
        ...(body['staged'] === true ? { staged: true } : {}),
        ...(Array.isArray(body['warnings']) ? { warnings: warningsOf(body['warnings']) } : {}),
        ...(typeof body['warning'] === 'string' ? { warning: body['warning'] } : {}),
      };
    },
    async read(slug, run) {
      const body = await call(
        doFetch,
        `/dsh-invest/charts/${encodeURIComponent(slug)}/backtests/${encodeURIComponent(run)}`,
        {},
        timeoutMs,
      );
      return {
        name: typeof body['name'] === 'string' ? body['name'] : run,
        mode: body['mode'] === 'strategy' ? 'strategy' : 'signal',
        initialCash: typeof body['initialCash'] === 'number' ? body['initialCash'] : 0,
        scriptHash: typeof body['scriptHash'] === 'string' ? body['scriptHash'] : '',
        metrics: metricsOf(body['metrics']),
        equity: equityOf(body['equity']),
        trades: tradesOf(body['trades']),
        ...(typeof body['studyId'] === 'string' ? { studyId: body['studyId'] } : {}),
        ...(typeof body['inputs'] === 'object' && body['inputs'] !== null && !Array.isArray(body['inputs'])
          ? { inputs: body['inputs'] as Readonly<Record<string, unknown>> }
          : {}),
        ...(typeof body['from'] === 'number' && Number.isFinite(body['from']) ? { from: body['from'] } : {}),
        ...(typeof body['to'] === 'number' && Number.isFinite(body['to']) ? { to: body['to'] } : {}),
      };
    },
    async commit(slug, run, studyId) {
      if (isReadonly()) throw new Error(READONLY);
      const body = await call(
        doFetch,
        `/dsh-invest/charts/${encodeURIComponent(slug)}/backtests/${encodeURIComponent(run)}/commit`,
        {
          method: 'POST',
          body: JSON.stringify(studyId === undefined ? {} : { studyId }),
        },
        timeoutMs,
      );
      return {
        reportAppended: body['reportAppended'] === true,
        ...(typeof body['chart'] === 'string' ? { chart: body['chart'] } : {}),
        ...(typeof body['warning'] === 'string' ? { warning: body['warning'] } : {}),
      };
    },
  };
}
