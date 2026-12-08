/**
 * 宿主动作：让 agent 直接建/刷动态分组。
 *
 * 与 HTTP 路由共用 `runDynamic`：模型把问句翻成只读 SQL，宿主校验、执行、写组。
 * 模型默认取当前会话选择；动作参数里也能显式指定 provider/model。
 *
 * @module dsh-invest-watchlist/host/dynamic-actions
 */

import type { ActionRegistry, InvestAction } from 'dsh-invest';
import type { WatchlistGroup } from 'dsh-invest/client/service';
import { scopeOfContext } from './actions.ts';
import {
  refreshDynamic,
  runDynamic,
  type DynamicHostDeps,
  type DynamicOutcome,
  type DynamicRunInput,
} from './dynamic.ts';

/** 动作工厂依赖。 */
export interface DynamicActionOptions {
  readonly deps: DynamicHostDeps;
  /** 当前会话模型；每次调用时求值，切换模型后立即生效。 */
  readonly defaultModel?: () => { readonly provider: string; readonly model: string } | undefined;
}

/** 参数失败。 */
function codedError(code: 'bad-args', message: string): Error & { code: 'bad-args' } {
  const error = new Error(message) as Error & { code: 'bad-args' };
  error.code = code;
  return error;
}

const MAX_PROMPT = 4_000;
const MAX_NAME = 32;

function recordOf(value: unknown): Record<string, unknown> | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : undefined;
}

function textOf(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

/** 动作返回的紧凑结果。 */
interface DynamicActionResult {
  readonly ok: true;
  readonly groupId: string;
  readonly name: string;
  readonly sql: string;
  readonly refreshMode: 'sql' | 'prompt';
  readonly rowCount: number;
  readonly truncated: boolean;
  readonly itemCount: number;
  readonly csvPath?: string;
}

function resultOf(
  groupId: string,
  group: WatchlistGroup | undefined,
  outcome: DynamicOutcome | undefined,
  itemCount: number,
): DynamicActionResult {
  return {
    ok: true,
    groupId,
    name: group?.name ?? '',
    sql: group?.dynamic?.sql ?? '',
    refreshMode: group?.dynamic?.refreshMode ?? 'sql',
    rowCount: outcome?.rowCount ?? 0,
    truncated: outcome?.truncated ?? false,
    itemCount,
    ...(outcome?.csvPath === undefined ? {} : { csvPath: outcome.csvPath }),
  };
}

/** 建组/刷新的返回形状。 */
const RETURNS = {
  type: 'object',
  required: ['ok', 'groupId', 'name', 'sql', 'refreshMode', 'rowCount', 'truncated', 'itemCount'],
  properties: {
    ok: { type: 'boolean' },
    groupId: { type: 'string', description: '新分组 id' },
    name: { type: 'string', description: '分组名' },
    sql: { type: 'string', description: '保存下来供刷新复用的 SQL' },
    refreshMode: {
      type: 'string',
      enum: ['sql', 'prompt'],
      description: '生成 SQL 时模型一并决定的刷新路径：sql 只重跑它，prompt 每次按问句重写',
    },
    rowCount: { type: 'integer', description: 'SQL 执行返回的行数（最多 2000）' },
    truncated: { type: 'boolean', description: '是否触到 2000 行上限' },
    itemCount: { type: 'integer', description: '实际写入分组的自选条数（最多 60）' },
    csvPath: { type: 'string', description: '结果超过 50 行时的完整 CSV 路径' },
  },
} as const;

/** 造两条动态分组动作。 */
export function createDynamicActions(options: DynamicActionOptions): InvestAction[] {
  const resolveModel = (input: Record<string, unknown>): { provider: string; model: string } => {
    const provider = textOf(input['provider']);
    const model = textOf(input['model']);
    if (provider !== '' || model !== '') {
      if (provider === '' || model === '') {
        throw codedError('bad-args', 'provider 与 model 要一起给');
      }
      return { provider, model };
    }
    const fallback = options.defaultModel?.();
    if (fallback === undefined) {
      throw codedError('bad-args', '当前会话没有模型；先选模型，或在参数里给 provider/model');
    }
    return fallback;
  };

  const create: InvestAction = {
    name: 'watchlist.dynamic.create',
    side: 'host',
    title: '新建动态分组（问句 → 只读 SQL → 自选；返回 group id 与行数）',
    args: {
      type: 'object',
      required: ['prompt'],
      properties: {
        prompt: { type: 'string', description: '自然语言筛选问句，例如「成交额前 20 的 A 股」' },
        name: { type: 'string', description: '分组名；省略时用模型生成的名字' },
        provider: { type: 'string', description: '模型 provider；省略时用当前会话模型' },
        model: { type: 'string', description: '模型 id；省略时用当前会话模型' },
      },
    },
    returns: RETURNS,
    idempotency: 'mutable',
    timeoutMs: 180_000,
    examples: [
      { prompt: '成交额前 20 的 A 股' },
      { prompt: '币安现货里代号含 BTC/ETH 的标的' },
    ],
    errors: ['bad-args', 'timeout', 'script-error'],
    links: ['watchlist.list', 'watchlist.dynamic.run'],
    async run(args, context) {
      const input = recordOf(args);
      if (input === undefined) throw codedError('bad-args', '参数必须是对象');
      const prompt = textOf(input['prompt']);
      if (prompt === '' || prompt.length > MAX_PROMPT) {
        throw codedError('bad-args', `prompt 不能为空且不超过 ${String(MAX_PROMPT)} 字符`);
      }
      const name = textOf(input['name']);
      if (name.length > MAX_NAME) throw codedError('bad-args', `name 不超过 ${String(MAX_NAME)} 字符`);
      const model = resolveModel(input);
      const runInput: DynamicRunInput = {
        prompt,
        provider: model.provider,
        model: model.model,
        ...(name === '' ? {} : { name }),
      };
      const result = await runDynamic(
        options.deps,
        scopeOfContext(context),
        runInput,
        undefined,
        { persistResult: true },
      );
      const group = result.document.groups.find((one) => one.id === result.groupId);
      const itemCount = result.document.items.filter((item) => item.groupId === result.groupId).length;
      return resultOf(result.groupId, group, result.outcome, itemCount);
    },
  };

  const run: InvestAction = {
    name: 'watchlist.dynamic.run',
    side: 'host',
    title: '刷新动态分组（按分组保存的 refreshMode 重跑 SQL 或按问句重写）',
    args: {
      type: 'object',
      required: ['groupId'],
      properties: {
        groupId: { type: 'string', description: '动态分组 id（watchlist.list 可见）' },
      },
    },
    returns: RETURNS,
    idempotency: 'mutable',
    timeoutMs: 120_000,
    examples: [{ groupId: 'g-dyn-...' }],
    errors: ['bad-args', 'timeout', 'script-error'],
    links: ['watchlist.list', 'watchlist.dynamic.create'],
    async run(args, context) {
      const input = recordOf(args);
      if (input === undefined) throw codedError('bad-args', '参数必须是对象');
      const groupId = textOf(input['groupId']);
      if (groupId === '') throw codedError('bad-args', 'groupId 必须是非空字符串');
      const scope = scopeOfContext(context);
      const read = await options.deps.service.get(scope);
      if (!read.ok) throw codedError('bad-args', read.message);
      const group = read.document.groups.find((one) => one.id === groupId);
      if (group === undefined) throw codedError('bad-args', `分组不存在：${groupId}`);
      if (group.dynamic === undefined) throw codedError('bad-args', `分组不是动态分组：${group.name}`);
      const result = await refreshDynamic(
        options.deps,
        scope,
        { groupId },
        { persistResult: true },
      );
      const updated = result.document.groups.find((one) => one.id === groupId);
      const itemCount = result.document.items.filter((item) => item.groupId === groupId).length;
      return resultOf(result.groupId, updated, result.outcome, itemCount);
    },
  };

  return [create, run];
}

/**
 * 注册动态分组动作；与基础动作一样，失败时回滚已注册的一半。
 * @param registry - 宿主动作注册表。
 * @param options - 依赖与当前模型来源。
 * @returns 幂等 disposer。
 */
export function registerDynamicActions(registry: ActionRegistry, options: DynamicActionOptions): () => void {
  const disposers: Array<() => void> = [];
  try {
    for (const action of createDynamicActions(options)) {
      disposers.push(registry.register(action));
    }
  } catch (error) {
    for (const dispose of disposers.reverse()) {
      try {
        dispose();
      } catch {
        /* 已清理 */
      }
    }
    throw error;
  }
  return () => {
    for (const dispose of disposers.reverse()) {
      try {
        dispose();
      } catch {
        /* 已清理 */
      }
    }
  };
}
