// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 声明式 dataset 工厂：一个 `JsonDatasetSpec` → 一个 `DatasetProvider`。
 *
 * 107 个端点里绝大多数只差「路径 + 参数 + 裁剪」，把公共部分收在这里：
 * Key 解析、令牌闸、GET/POST、`X-Finnhub-Token`、错误归一、`ticker` 回显。
 *
 * @module dsh-invest-provider-finnhub/host/datasets/factory
 */

import type { DatasetProvider, DatasetReadContext, LocalizedText } from 'dsh-invest';
import type { FinnhubAuthOptions } from '../auth.ts';
import type { TokenGate } from '../gate.ts';
import { callFinnhub, endpoint, FinnhubError } from '../http.ts';
import { recordOf } from '../parse.ts';
import { cryptoSymbolOf, finnhubSymbolOf, forexSymbolOf } from '../symbol.ts';

/** 标的类型决定 ticker 的归一规则。 */
export type SymbolKind = 'stock' | 'forex' | 'crypto';

/** 数据集共用的宿主面。 */
export interface DatasetOptions {
  readonly auth: FinnhubAuthOptions;
  readonly gate?: TokenGate;
  readonly base?: string;
}

/** 一个端点的声明。 */
export interface JsonDatasetSpec {
  readonly id: string;
  readonly title: LocalizedText;
  readonly description?: LocalizedText;
  readonly path: string;
  readonly method?: 'GET' | 'POST';
  readonly symbol?: SymbolKind;
  readonly params?: Readonly<Record<string, unknown>>;
  readonly query?: (params: Readonly<Record<string, unknown>>) => Readonly<Record<string, string>>;
  readonly body?: (params: Readonly<Record<string, unknown>>) => Readonly<Record<string, unknown>>;
  readonly take?: (body: unknown, params: Readonly<Record<string, unknown>>) => unknown;
  readonly minIntervalMs?: number;
  readonly cacheTtlMs?: number;
  readonly maxBytes?: number;
}

/** 带数据面错误码的异常。 */
export type DatasetErrorCode =
  | 'bad-args'
  | 'rate-limited'
  | 'not-covered'
  | 'unconfigured'
  | 'upstream-error';

export class DatasetError extends Error {
  readonly code: DatasetErrorCode;

  constructor(code: DatasetErrorCode, message: string) {
    super(message);
    this.name = 'DatasetError';
    this.code = code;
  }
}

/** 把上游异常折成数据集错误。 */
export function datasetErrorOf(error: unknown, what: string): DatasetError {
  if (error instanceof DatasetError) return error;
  // 本地令牌闸抛的是普通 Error，消息以 rate-limited 开头。
  if (error instanceof Error && /rate-limited/.test(error.message)) {
    return new DatasetError('rate-limited', `${what}：${error.message}`);
  }
  if (error instanceof FinnhubError) {
    if (error.code === 'missing-key' || error.code === 'unauthorized') {
      return new DatasetError('unconfigured', error.message);
    }
    if (error.code === 'forbidden') {
      return new DatasetError('not-covered', `${what}：这个端点需要付费档（HTTP 403）。`);
    }
    if (error.code === 'rate-limited') return new DatasetError('rate-limited', `${what}：${error.message}`);
  }
  return new DatasetError('upstream-error', `${what}：${error instanceof Error ? error.message : String(error)}`);
}

/** 数据集错误码的对外投影。 */
export function classifyDatasetError(
  error: unknown,
): 'rate-limited' | 'not-covered' | 'unconfigured' | 'upstream-error' | undefined {
  if (error instanceof DatasetError && error.code !== 'bad-args') return error.code;
  return undefined;
}

/** 文本参数。 */
export function textParam(
  params: Readonly<Record<string, unknown>>,
  key: string,
  options: { readonly required?: boolean; readonly maxLength?: number } = {},
): string | undefined {
  const raw = params[key];
  if (raw === undefined || raw === null) {
    if (options.required === true) throw new DatasetError('bad-args', `${key} 必填`);
    return undefined;
  }
  if (typeof raw !== 'string') throw new DatasetError('bad-args', `${key} 必须是字符串`);
  const value = raw.trim();
  if (value === '') {
    if (options.required === true) throw new DatasetError('bad-args', `${key} 必填`);
    return undefined;
  }
  if (value.length > (options.maxLength ?? 200)) throw new DatasetError('bad-args', `${key} 太长`);
  return value;
}

/** 可选标的参数；给了就必须合法。 */
export function optionalSymbolParam(
  params: Readonly<Record<string, unknown>>,
  kind: SymbolKind,
  normalize?: (raw: string) => string | undefined,
): string | undefined {
  const raw = params['ticker'] ?? params['symbol'];
  if (raw === undefined || raw === null || (typeof raw === 'string' && raw.trim() === '')) return undefined;
  if (typeof raw !== 'string') throw new DatasetError('bad-args', 'ticker 必须是字符串');
  const symbol = normalize === undefined
    ? kind === 'forex'
      ? forexSymbolOf(raw)
      : kind === 'crypto'
        ? cryptoSymbolOf(raw)
        : finnhubSymbolOf(raw)
    : normalize(raw);
  if (symbol === undefined) throw new DatasetError('bad-args', `ticker 形状不对：${raw}`);
  return symbol;
}

/** 标的参数（`ticker` 优先，兼容 `symbol` 别名）。 */
export function symbolParam(params: Readonly<Record<string, unknown>>, kind: SymbolKind): string {
  const symbol = optionalSymbolParam(params, kind);
  if (symbol === undefined) throw new DatasetError('bad-args', 'ticker 必填，例如 AAPL');
  return symbol;
}

/** 按序列化字节数裁行，最少留一行。 */
export function fitRows<T>(rows: readonly T[], maxBytes = 480_000): readonly T[] {
  const out = [...rows];
  while (out.length > 1 && JSON.stringify(out).length > maxBytes) out.pop();
  return out;
}

/** 条数上限。 */
export function limitParam(
  params: Readonly<Record<string, unknown>>,
  fallback: number,
  max: number,
): number {
  const raw = params['limit'];
  if (raw === undefined) return fallback;
  if (typeof raw !== 'number' || !Number.isInteger(raw) || raw < 1 || raw > max) {
    throw new DatasetError('bad-args', `limit 必须是 1–${max} 的整数`);
  }
  return raw;
}

/** `YYYY-MM-DD` 日期参数。 */
export function dateParam(
  params: Readonly<Record<string, unknown>>,
  key: string,
  options: { readonly required?: boolean } = {},
): string | undefined {
  const value = textParam(params, key, { required: options.required === true, maxLength: 10 });
  if (value === undefined) return undefined;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || Number.isNaN(Date.parse(`${value}T00:00:00Z`))) {
    throw new DatasetError('bad-args', `${key} 必须是 YYYY-MM-DD`);
  }
  return value;
}

/** `YYYY-MM-DD` → epoch 秒。 */
export function daySeconds(day: string): string {
  return String(Math.floor(Date.parse(`${day}T00:00:00Z`) / 1000));
}

/**
 * 生成一批 dataset。
 * @param specs - 端点声明。
 * @param options - 认证、令牌闸与 origin。
 * @returns dataset provider 列表。
 */
export function createDatasets(
  specs: readonly JsonDatasetSpec[],
  options: DatasetOptions,
): readonly DatasetProvider[] {
  return specs.map((spec): DatasetProvider => ({
    id: spec.id,
    title: spec.title,
    ...(spec.description === undefined ? {} : { description: spec.description }),
    ...(spec.params === undefined ? {} : { params: spec.params }),
    ...(spec.minIntervalMs === undefined ? {} : { minIntervalMs: spec.minIntervalMs }),
    ...(spec.cacheTtlMs === undefined ? {} : { cacheTtlMs: spec.cacheTtlMs }),
    ...(spec.maxBytes === undefined ? {} : { maxBytes: spec.maxBytes }),
    classifyError: classifyDatasetError,
    async read(ctx: DatasetReadContext) {
      const symbol = spec.symbol === undefined ? undefined : symbolParam(ctx.params, spec.symbol);
      let payload: unknown;
      try {
        const query = spec.query?.(ctx.params) ?? {};
        const body = spec.method === 'POST' ? JSON.stringify(spec.body?.(ctx.params) ?? {}) : undefined;
        payload = await callFinnhub({
          fetch: ctx.port.fetchJson,
          url: endpoint(spec.path, query, options.base),
          auth: options.auth,
          ...(options.gate === undefined ? {} : { gate: options.gate }),
          ...(spec.method === undefined ? {} : { method: spec.method }),
          ...(body === undefined ? {} : { body }),
        });
      } catch (error) {
        throw datasetErrorOf(error, spec.title.zh);
      }
      let out: unknown;
      try {
        out = spec.take === undefined
          ? (Array.isArray(payload) ? { rows: payload } : payload)
          : spec.take(payload, ctx.params);
      } catch (error) {
        throw datasetErrorOf(error, spec.title.zh);
      }
      const record = recordOf(out);
      if (symbol !== undefined && record !== undefined) return { ticker: symbol, ...record };
      return out;
    },
  }));
}
