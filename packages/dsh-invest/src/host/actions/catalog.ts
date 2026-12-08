// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 动作目录的宿主模块：read-only wire 类型、动作详情/示例、outcome 判定、工具注册包装、
 * 有界痕迹环，以及「宿主注册表 + 当前页面 self-report」的 catalog source。
 *
 * 这一层只读：不执行动作、不写文件、不持久化痕迹。它把三条本来分散在路由里的规则
 * 收在一处：
 *  · 没有 session 时只给 host 动作 —— 绝不借用 broker 的 legacy 桶；
 *  · 「成没成」按业务结果算，风控/订单门的拒绝不是成功；
 *  · 痕迹只留参数键名，不留值。
 *
 * `tool.ts` 目前带着另一份未提交的 `view_action` 改动，所以这里不改它：痕迹在
 * `tools.register` 这一层包住 `execute`，动作详情/示例也在这里给出 canonical 版本。
 *
 * @module dsh-invest/host/actions/catalog
 */

import type { ActionResult, InvestActionInfo } from '../../shared/actions.ts';
import type { ActionRegistry } from '../../shared/actions/registry.ts';
import type { ActionManifest } from './broker.ts';
import {
  actionContextOf,
  type InvestActionToolDefinition,
  type ToolsLike,
} from './tool.ts';

/** 一次调用「事情做成了没有」。 */
export type ActionTraceOutcome = 'ok' | 'rejected' | 'failed';

/** 一条调用痕迹。参数留键名与脱敏后的单行摘要，结果正文不留。 */
export interface ActionTrace {
  /** 调用开始时间（`Date.now()`）。 */
  readonly at: number;
  /** `invest_action` 的 `args.name`；缺名时是 `'(no name)'`。 */
  readonly action: string;
  /** 元操作（`list_actions` / `view_action`）。 */
  readonly meta: boolean;
  /** 业务是否做成；风控/订单门的拒绝是 `rejected`。 */
  readonly outcome: ActionTraceOutcome;
  /** `rejected` / `failed` 的失败码。 */
  readonly code?: string;
  /** 墙钟耗时（含截图落盘）。 */
  readonly ms: number;
  /** 调用方 agent 会话；没有会话线索时缺席。 */
  readonly sessionId?: string;
  /** 动作参数对象的顶层键名（排序、截断）。 */
  readonly argKeys: readonly string[];
  /** 参数的单行摘要（敏感键脱敏、限长）；只在本进程内存里。 */
  readonly payload?: string;
}

/** 痕迹查询。 */
export interface ActionTraceFilter {
  /** 精确匹配的调用方会话；省略 = 全部。 */
  readonly sessionId?: string;
  /** 最多返回多少条；缺省/非法时用默认值。 */
  readonly limit?: number;
}

/** 痕迹列表。 */
export interface ActionTraceList {
  /** 这次宿主启动建环的时刻；用来区分「重启后没调用」与「从没调用」。 */
  readonly since: number;
  readonly traces: readonly ActionTrace[];
  /** 过滤后、未截断的总数。 */
  readonly total: number;
}

/** 当前页面（agent 会话）的 ready 状态。 */
export interface ActionCatalogClient {
  readonly connected: boolean;
  readonly paths: readonly string[];
  readonly path?: string;
  readonly sessionId?: string;
  readonly workspace?: string;
}

/** 目录里的一项：动作元数据 + 按 schema 生成的示例。 */
export interface ActionCatalogEntry extends InvestActionInfo {
  readonly example?: {
    readonly name: string;
    readonly args: Readonly<Record<string, unknown>>;
  };
}

/** 目录响应里与版本无关的部分。 */
export interface ActionCatalogPayload {
  readonly client: ActionCatalogClient;
  readonly actions: readonly ActionCatalogEntry[];
}

/** 痕迹环容量。 */
export const ACTION_TRACE_CAPACITY = 200;
/** 默认返回条数。 */
export const ACTION_TRACE_DEFAULT_LIMIT = 50;
/** 单次最多返回条数。 */
export const ACTION_TRACE_MAX_LIMIT = 200;
/** 每条痕迹最多保留的参数键数。 */
export const ACTION_ARG_KEY_LIMIT = 20;
/** 单个参数键名的最大长度。 */
export const ACTION_ARG_KEY_MAX_LENGTH = 40;

/**
 * 只取参数对象的顶层键名。
 *
 * 用键名而不是 `Object.keys` 的原始顺序：同一组参数在两次调用里应该得到同一形状。
 * 值一律不返回 —— 那是凭据与业务数据的入口。
 * @param args - 动作参数（未知输入）。
 * @returns 排序、去空、截断后的键名。
 */
export function argKeysOf(args: unknown): readonly string[] {
  if (typeof args !== 'object' || args === null || Array.isArray(args)) return [];
  return Object.keys(args)
    .filter((key) => key !== '')
    .sort()
    .slice(0, ACTION_ARG_KEY_LIMIT)
    .map((key) => key.slice(0, ACTION_ARG_KEY_MAX_LENGTH));
}

/** 一个字段的占位值。 */
function placeholderOf(property: unknown): unknown {
  if (typeof property !== 'object' || property === null || Array.isArray(property)) return '<value>';
  const schema = property as Record<string, unknown>;
  if (schema['default'] !== undefined) return schema['default'];
  const values = schema['enum'];
  if (Array.isArray(values) && values.length > 0) return values[0];
  switch (schema['type']) {
    case 'string': return '<string>';
    case 'number':
    case 'integer': return 0;
    case 'boolean': return false;
    case 'array': return [];
    case 'object': return {};
    default: return '<value>';
  }
}

/**
 * 按 schema 的顶层 `required` 生成参数示例。
 * @param schema - 参数 schema。
 * @returns 示例参数；没有 required 时 undefined（不编造空示例）。
 */
function exampleArgsOf(schema: Record<string, unknown>): Record<string, unknown> | undefined {
  const required = schema['required'];
  if (!Array.isArray(required) || required.length === 0) return undefined;
  const properties = schema['properties'];
  const table = typeof properties === 'object' && properties !== null && !Array.isArray(properties)
    ? properties as Record<string, unknown>
    : {};
  const args: Record<string, unknown> = {};
  for (const key of required) {
    if (typeof key !== 'string' || key === '') continue;
    args[key] = placeholderOf(table[key]);
  }
  return Object.keys(args).length === 0 ? undefined : args;
}

/**
 * 单个动作的完整定义 + 示例。
 *
 * 与 `invest_action` 的 `view_action` 同语义；本模块是 canonical 版本，将来 tool.ts
 * 的未提交实现可以改为从这里导入。
 * @param action - 清单里的动作元数据。
 * @returns 可直接渲染/序列化的定义。
 */
export function actionDetailOf(action: InvestActionInfo): ActionCatalogEntry {
  const args = exampleArgsOf(action.args);
  return {
    ...action,
    ...(args === undefined ? {} : { example: { name: action.name, args } }),
  };
}

const SENSITIVE_KEY = /token|api[-_]?key|authorization|secret|password|cookie/i;

/**
 * 参数的单行摘要：敏感键脱敏、整体限长。
 *
 * 只用于本进程内存里的调试痕迹，不落盘；写出去之前就把凭据换掉，避免 UI 只是
 * 「展示层脱敏」而数据本身仍带着秘密。
 * @param args - 动作参数。
 * @returns 单行 JSON；非对象或序列化失败时 undefined。
 */
export function payloadPreviewOf(args: unknown): string | undefined {
  if (typeof args !== 'object' || args === null || Array.isArray(args)) return undefined;
  const redact = (value: unknown, depth: number): unknown => {
    if (depth > 4) return '…';
    if (Array.isArray(value)) return value.map((entry) => redact(entry, depth + 1));
    if (typeof value !== 'object' || value === null) return value;
    return Object.fromEntries(Object.entries(value).map(([key, entry]) => [
      key,
      SENSITIVE_KEY.test(key) ? '***' : redact(entry, depth + 1),
    ]));
  };
  try {
    const text = JSON.stringify(redact(args, 0));
    return text.length > 280 ? `${text.slice(0, 279)}…` : text;
  } catch {
    return undefined;
  }
}

/** 业务拒绝的形状（工具成功、事情没成）。 */
function businessFailureOf(value: unknown): { code: string } | undefined {
  if (typeof value !== 'object' || value === null) return undefined;
  const record = value as { ok?: unknown; code?: unknown };
  if (record.ok !== false) return undefined;
  return { code: typeof record.code === 'string' ? record.code : 'rejected' };
}

/**
 * 把工具结果折成「事情做成没有」。
 * @param result - 工具结果信封。
 * @returns outcome 与失败码。
 */
export function traceOutcomeOf(result: ActionResult): { outcome: ActionTraceOutcome; code?: string } {
  if (!result.ok) return { outcome: 'failed', code: result.code };
  const rejection = businessFailureOf(result.result);
  return rejection === undefined ? { outcome: 'ok' } : { outcome: 'rejected', code: rejection.code };
}

/**
 * 包住 `tools.register`：每次 `execute` 记一条痕迹。
 *
 * 只在工具成功返回后记录，异常则记 `failed` 后原样抛出；记录本身绝不改变结果。
 * @param tools - 宿主的 tools 注册面。
 * @param onTrace - 痕迹出口。
 * @returns 同一个注册面，但 `execute` 被包装。
 */
export function withActionTrace(tools: ToolsLike, onTrace: (entry: ActionTrace) => void): ToolsLike {
  return {
    register(tool: InvestActionToolDefinition): () => void {
      const wrapped: InvestActionToolDefinition = {
        ...tool,
        execute: async (args, exec) => {
          const started = Date.now();
          const payload = typeof args === 'object' && args !== null
            ? args as { readonly name?: unknown; readonly args?: unknown }
            : undefined;
          const rawName = typeof payload?.name === 'string' ? payload.name : '';
          const context = actionContextOf(exec);
          const preview = payloadPreviewOf(payload?.args);
          const record = (outcome: ActionTraceOutcome, code?: string): void => {
            onTrace({
              at: started,
              action: rawName === '' ? '(no name)' : rawName,
              meta: rawName === 'list_actions' || rawName === 'view_action',
              outcome,
              ...(code === undefined ? {} : { code }),
              ms: Date.now() - started,
              ...(context.sessionId === undefined ? {} : { sessionId: context.sessionId }),
              argKeys: argKeysOf(payload?.args),
              ...(preview === undefined ? {} : { payload: preview }),
            });
          };
          try {
            const result = await tool.execute(args, exec);
            const { outcome, code } = traceOutcomeOf(result);
            record(outcome, code);
            return result;
          } catch (error) {
            const code = typeof error === 'object' && error !== null && typeof (error as { code?: unknown }).code === 'string'
              ? (error as { code: string }).code
              : undefined;
            record('failed', code);
            throw error;
          }
        },
      };
      return tools.register(wrapped);
    },
  };
}

/** 目录/痕迹的读侧。 */
export interface ActionCatalogSource {
  /** 目录：没有 session 时 host-only。 */
  catalog(sessionId?: string): ActionCatalogPayload;
  /** 痕迹；新到旧。 */
  traces(filter?: ActionTraceFilter): ActionTraceList;
  /** 记一条痕迹。 */
  trace(entry: ActionTrace): void;
  /** 接上 broker 的 manifest（只影响带 session 的目录请求）。 */
  bindClientManifest(manifest: (sessionId: string) => ActionManifest): void;
}

/** 构造参数。 */
export interface CreateActionCatalogSourceOptions {
  readonly hostActions: Pick<ActionRegistry, 'list'>;
  /** 痕迹环的 `since`；测试注入。 */
  readonly now?: () => number;
  /** 详情投影；缺省 `actionDetailOf`。 */
  readonly detailOf?: (action: InvestActionInfo) => ActionCatalogEntry;
}

/**
 * 造一个 catalog source。
 * @param options - 宿主注册表与可选时钟/详情投影。
 * @returns 读侧。
 */
export function createActionCatalogSource(options: CreateActionCatalogSourceOptions): ActionCatalogSource {
  const since = (options.now ?? Date.now)();
  const detailOf = options.detailOf ?? actionDetailOf;
  const ring: ActionTrace[] = [];
  let manifestFace: ((sessionId: string) => ActionManifest) | undefined;

  const hostOnly = (): ActionCatalogPayload => ({
    client: { connected: false, paths: [] },
    actions: options.hostActions.list()
      .filter((action) => action.side === 'host')
      .map((action) => detailOf(action)),
  });

  return {
    catalog(sessionId) {
      if (sessionId === undefined || manifestFace === undefined) return hostOnly();
      try {
        const manifest = manifestFace(sessionId);
        return {
          client: { ...manifest.client, paths: [...manifest.client.paths] },
          actions: manifest.actions.map((action) => detailOf(action)),
        };
      } catch {
        return hostOnly();
      }
    },
    traces(filter = {}) {
      const matching = filter.sessionId === undefined
        ? ring
        : ring.filter((entry) => entry.sessionId === filter.sessionId);
      const requested = filter.limit;
      const limit = typeof requested === 'number' && Number.isInteger(requested) && requested > 0
        ? Math.min(requested, ACTION_TRACE_MAX_LIMIT)
        : ACTION_TRACE_DEFAULT_LIMIT;
      return { since, traces: matching.slice(0, limit), total: matching.length };
    },
    trace(entry) {
      ring.unshift(entry);
      if (ring.length > ACTION_TRACE_CAPACITY) ring.length = ACTION_TRACE_CAPACITY;
    },
    bindClientManifest(manifest) {
      manifestFace = manifest;
    },
  };
}
