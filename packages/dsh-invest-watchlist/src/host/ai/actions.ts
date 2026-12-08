// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * AI 列的宿主动作:`watchlist.ai_columns.*`。
 *
 * 定义写进 `watchlist.json` 的分组(`patch: { groups, view }`),值由 AI 服务读写。
 * 动作自描述:args / returns / examples / errors / links 都写在动作面上,agent 只靠
 * `list_actions` / `view_action` 就能用。
 *
 * @module dsh-invest-watchlist/host/ai/actions
 */

import type { ActionRegistry, InvestAction } from 'dsh-invest';
import type {
  WatchlistAiColumn,
  WatchlistAiMetric,
  WatchlistDocument,
  WatchlistHostService,
  WatchlistScope,
  WatchlistView,
} from 'dsh-invest/client/service';
import {
  AI_LIMITS,
  aiContributionId,
  codePointsOf,
  newAiColumnId,
  newAiMetricId,
  normalizeAiColumns,
  type AiRun,
  type AiValueCell,
} from '../../shared/ai.ts';
import { scopeOfContext } from '../actions.ts';
import { planColumnRemove, planColumnWrite, type AiService } from './service.ts';

/** 动作依赖。 */
export interface AiActionDeps {
  readonly ai: AiService;
  readonly service: WatchlistHostService;
  readonly defaultModel?: () => { readonly provider: string; readonly model: string } | undefined;
}

type Coded = 'bad-args' | 'stale-revision' | 'script-error' | 'timeout';

function codedError(code: Coded, message: string): Error & { code: Coded } {
  const error = new Error(message) as Error & { code: Coded };
  error.code = code;
  return error;
}

function rejected(code: string, message: string): { readonly ok: false; readonly code: string; readonly message: string } {
  return { ok: false, code, message };
}

function recordOf(value: unknown): Record<string, unknown> | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : undefined;
}

function stringOf(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined;
}

function integerOf(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 ? value : undefined;
}

function metricsOf(raw: unknown, defaultModel: (() => { provider: string; model: string } | undefined) | undefined): WatchlistAiMetric[] | string {
  if (!Array.isArray(raw) || raw.length < 1 || raw.length > AI_LIMITS.metrics) {
    return `metrics 必须是 1–${String(AI_LIMITS.metrics)} 项的数组`;
  }
  const metrics: WatchlistAiMetric[] = [];
  const ids = new Set<string>();
  const labels: string[] = [];
  for (const [index, entry] of raw.entries()) {
    const record = recordOf(entry);
    if (record === undefined) return `metrics[${String(index)}] 必须是对象`;
    const prompt = stringOf(record['prompt']);
    if (prompt === undefined || [...prompt].length > AI_LIMITS.prompt) {
      return `metrics[${String(index)}].prompt 必须是 1–${String(AI_LIMITS.prompt)} 字符的字符串`;
    }
    const mode = record['mode'];
    if (mode !== 'each' && mode !== 'group') return `metrics[${String(index)}].mode 必须是 each 或 group`;
    const kind = record['kind'];
    if (kind !== 'number' && kind !== 'text') return `metrics[${String(index)}].kind 必须是 number 或 text`;
    const rawLabel = record['label'];
    const label = rawLabel === undefined ? undefined : stringOf(rawLabel);
    if (rawLabel !== undefined && (label === undefined || [...label].length > AI_LIMITS.label)) {
      return `metrics[${String(index)}].label 必须是 1–${String(AI_LIMITS.label)} 字符`;
    }
    if (label !== undefined) {
      if (labels.includes(label)) return `metrics[${String(index)}].label 与另一个指标重复`;
      labels.push(label);
    }
    const rawDecimals = record['decimals'];
    const decimals = rawDecimals === undefined
      ? undefined
      : typeof rawDecimals === 'number' && [0, 1, 2, 3].includes(rawDecimals) ? rawDecimals as 0 | 1 | 2 | 3 : undefined;
    if (rawDecimals !== undefined && decimals === undefined) return `metrics[${String(index)}].decimals 必须是 0–3 的整数`;
    const rawSuffix = record['suffix'];
    const suffix = rawSuffix === undefined ? undefined : typeof rawSuffix === 'string' ? codePointsOf(rawSuffix, AI_LIMITS.suffix) : undefined;
    if (rawSuffix !== undefined && typeof rawSuffix !== 'string') return `metrics[${String(index)}].suffix 必须是字符串`;
    const rawDirection = record['direction'];
    if (rawDirection !== undefined && rawDirection !== 'higher-is-up' && rawDirection !== 'lower-is-up' && rawDirection !== 'none') {
      return `metrics[${String(index)}].direction 必须是 higher-is-up / lower-is-up / none`;
    }
    const fallback = defaultModel?.();
    const provider = stringOf(record['provider']) ?? fallback?.provider;
    const model = stringOf(record['model']) ?? fallback?.model;
    if (provider === undefined || model === undefined) return 'metrics 缺少 provider/model,且宿主没有默认模型';
    const rawId = record['id'];
    const id = rawId === undefined ? newAiMetricId() : stringOf(rawId);
    if (id === undefined || ids.has(id)) return `metrics[${String(index)}].id 必须是唯一字符串`;
    ids.add(id);
    metrics.push({
      id,
      ...(label === undefined ? {} : { label }),
      prompt,
      mode,
      kind,
      ...(decimals === undefined ? {} : { decimals }),
      ...(suffix === undefined || suffix === '' ? {} : { suffix }),
      ...(rawDirection === undefined ? {} : { direction: rawDirection }),
      provider,
      model,
      ...(record['web'] === true ? { web: true } : {}),
    });
  }
  if (metrics.length === 2) {
    if (metrics.some((metric) => metric.label === undefined)) return '两个指标时每个都要有 label';
    if (metrics[0]!.label === metrics[1]!.label) return '两个指标的 label 必须不同';
  }
  return metrics;
}

function nameOf(raw: unknown): string | undefined {
  const name = stringOf(raw);
  return name === undefined || [...name].length > AI_LIMITS.name ? undefined : name;
}

/**
 * 给 view 追加一列;已有条目时只在给了新宽度时改宽度。
 * @param view - 当前视图。
 * @param columnId - AI 列定义 id。
 * @param width - 列宽(px);省略时新建用 120、已有条目保持原宽。
 * @returns 新视图。
 */
function viewWithColumn(view: WatchlistView | undefined, columnId: string, width?: number): WatchlistView {
  const id = aiContributionId(columnId);
  const existing = view?.columns.find((entry) => entry.id === id);
  if (existing !== undefined && view !== undefined) {
    if (width === undefined || existing.width === width) return view;
    return {
      sort: view.sort,
      columns: view.columns.map((entry) => entry.id === id ? { ...entry, width } : entry),
    };
  }
  const order = view === undefined || view.columns.length === 0
    ? 5_000
    : Math.max(...view.columns.map((entry) => entry.order)) + 1;
  return {
    sort: view?.sort ?? { key: 'order', dir: 'asc' },
    columns: [
      ...(view?.columns ?? []),
      { id, order, width: width ?? 120, visible: true },
    ],
  };
}

/** 从 view 删一列。 */
function viewWithoutColumn(view: WatchlistView | undefined, columnId: string): WatchlistView | undefined {
  if (view === undefined) return undefined;
  const id = aiContributionId(columnId);
  if (!view.columns.some((entry) => entry.id === id)) return undefined;
  return { sort: view.sort, columns: view.columns.filter((entry) => entry.id !== id) };
}

async function readDocument(
  service: WatchlistHostService,
  scope: WatchlistScope,
): Promise<{ ok: true; document: WatchlistDocument } | { ok: false; value: ReturnType<typeof rejected> }> {
  const read = await service.get(scope);
  if (read.ok) return { ok: true, document: read.document };
  if (read.code === 'not-implemented') throw codedError('script-error', read.message);
  return { ok: false, value: rejected(read.code, read.message) };
}

function commitOf(result: Awaited<ReturnType<WatchlistHostService['commit']>>): unknown {
  if (result.ok) return { revision: result.document.revision };
  if (result.code === 'stale-revision') {
    throw codedError('stale-revision', result.revision === undefined
      ? result.message
      : `${result.message}(当前 revision ${String(result.revision)})`);
  }
  return rejected(result.code, result.message);
}

function lastRunOf(
  snapshot: Awaited<ReturnType<AiService['values']>>,
  columnId: string,
): { finishedAt: number; calls: number; usage?: { inputTokens: number; outputTokens: number }; status: 'ok' | 'partial' | 'error'; failed: number } | undefined {
  if (!snapshot.ok) return undefined;
  const runs = snapshot.snapshot.runs.filter((run) => run.columnId === columnId);
  if (runs.length === 0) return undefined;
  const usage = runs.reduce(
    (sum, run) => ({
      inputTokens: sum.inputTokens + (run.usage?.inputTokens ?? 0),
      outputTokens: sum.outputTokens + (run.usage?.outputTokens ?? 0),
    }),
    { inputTokens: 0, outputTokens: 0 },
  );
  const failed = snapshot.snapshot.values.filter((value) => value.columnId === columnId && value.status === 'error').length;
  return {
    finishedAt: Math.max(...runs.map((run) => run.finishedAt)),
    calls: runs.reduce((sum, run) => sum + run.calls, 0),
    ...(usage.inputTokens === 0 && usage.outputTokens === 0 ? {} : { usage }),
    status: runs.some((run) => run.status === 'error') ? 'error' : runs.some((run) => run.status === 'partial') ? 'partial' : 'ok',
    failed,
  };
}

/**
 * 造五条动作。
 * @param deps - AI 服务、自选服务与默认模型。
 * @returns 动作列表。
 */
export function createAiActions(deps: AiActionDeps): InvestAction[] {
  const list: InvestAction = {
    name: 'watchlist.ai_columns.list',
    side: 'host',
    title: '列出分组里的 AI 列定义与最近一次刷新摘要',
    args: {
      type: 'object',
      properties: {
        groupId: { type: 'string', description: '只看这个分组;省略则返回所有带 AI 列的分组' },
      },
    },
    returns: {
      type: 'object',
      required: ['revision', 'groups'],
      properties: {
        revision: { type: 'integer', description: '当前文档 revision;写操作带上它' },
        groups: {
          type: 'array',
          items: {
            type: 'object',
            required: ['id', 'name', 'columns'],
            properties: {
              id: { type: 'string' },
              name: { type: 'string' },
              columns: {
                type: 'array',
                items: {
                  type: 'object',
                  required: ['id', 'name', 'metrics'],
                  properties: {
                    id: { type: 'string' },
                    name: { type: 'string' },
                    metrics: { type: 'array', items: { type: 'object', description: '指标定义(prompt/mode/kind/provider/model/label)' } },
                    lastRun: {
                      type: 'object',
                      properties: {
                        finishedAt: { type: 'integer' },
                        calls: { type: 'integer' },
                        usage: { type: 'object', properties: { inputTokens: { type: 'integer' }, outputTokens: { type: 'integer' } } },
                        status: { type: 'string', enum: ['ok', 'partial', 'error'] },
                        failed: { type: 'integer' },
                      },
                    },
                  },
                },
              },
            },
          },
        },
      },
    },
    examples: [{ groupId: 'g-default' }],
    errors: ['bad-args'],
    idempotency: 'pure',
    timeoutMs: 10_000,
    links: ['watchlist.ai_columns.values', 'watchlist.ai_columns.refresh'],
    async run(args, context) {
      const input = recordOf(args) ?? {};
      const scope = scopeOfContext(context);
      const read = await readDocument(deps.service, scope);
      if (!read.ok) return read.value;
      const groupId = stringOf(input['groupId']);
      if (groupId !== undefined && !read.document.groups.some((group) => group.id === groupId)) {
        return rejected('ai-group-missing', `分组 '${groupId}' 不存在`);
      }
      const groups = [];
      for (const group of read.document.groups) {
        if (groupId !== undefined && group.id !== groupId) continue;
        const columns = normalizeAiColumns(group.aiColumns);
        if (columns.length === 0) continue;
        const snapshot = await deps.ai.values(scope, group.id);
        groups.push({
          id: group.id,
          name: group.name,
          columns: columns.map((column) => {
            const lastRun = lastRunOf(snapshot, column.id);
            return {
              id: column.id,
              name: column.name,
              metrics: column.metrics,
              ...(lastRun === undefined ? {} : { lastRun }),
            };
          }),
        });
      }
      return { revision: read.document.revision, groups };
    },
  };

  const values: InvestAction = {
    name: 'watchlist.ai_columns.values',
    side: 'host',
    title: '读一列 AI 的当前值(按 membership,可分页)',
    args: {
      type: 'object',
      required: ['groupId', 'columnId'],
      properties: {
        groupId: { type: 'string' },
        columnId: { type: 'string', description: 'AI 列 id(从 watchlist.ai_columns.list 拿)' },
        limit: { type: 'integer', minimum: 1, maximum: 500, description: '每页行数,默认 20' },
        offset: { type: 'integer', minimum: 0, description: '跳过前几行,默认 0' },
      },
    },
    returns: {
      type: 'object',
      required: ['columnId', 'stale', 'rows', 'failed'],
      properties: {
        columnId: { type: 'string' },
        stale: { type: 'boolean', description: '值来自旧定义,需要刷新' },
        total: { type: 'integer', description: '这一列覆盖的 membership 总数' },
        offset: { type: 'integer' },
        limit: { type: 'integer' },
        hasMore: { type: 'boolean' },
        nextOffset: { type: 'integer', description: '还有下一页时给下一次的 offset' },
        rows: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              membershipId: { type: 'string' },
              venue: { type: 'string' },
              market: { type: 'string' },
              ticker: { type: 'string' },
              values: {
                type: 'array',
                items: {
                  type: 'object',
                  properties: {
                    metricIndex: { type: 'integer' },
                    num: { type: 'number' },
                    text: { type: 'string' },
                    status: { type: 'string', enum: ['ok', 'error'] },
                    error: { type: 'string' },
                    computedAt: { type: 'integer' },
                  },
                },
              },
            },
          },
        },
        failed: { type: 'integer' },
        runs: { type: 'array', items: { type: 'object', description: '每个指标最近一次刷新' } },
      },
    },
    examples: [{ groupId: 'g-default', columnId: 'col-abc123', limit: 20 }],
    errors: ['bad-args'],
    idempotency: 'pure',
    timeoutMs: 10_000,
    links: ['watchlist.ai_columns.refresh', 'watchlist.ai_columns.set'],
    async run(args, context) {
      const input = recordOf(args);
      if (input === undefined) throw codedError('bad-args', '参数必须是对象');
      const groupId = stringOf(input['groupId']);
      const columnId = stringOf(input['columnId']);
      if (groupId === undefined || columnId === undefined) throw codedError('bad-args', 'groupId 与 columnId 必填');
      const rawLimit = input['limit'];
      const limit = rawLimit === undefined ? 20 : integerOf(rawLimit);
      if (limit === undefined || limit < 1 || limit > 500) throw codedError('bad-args', 'limit 必须是 1–500 的整数');
      const rawOffset = input['offset'];
      const offset = rawOffset === undefined ? 0 : integerOf(rawOffset);
      if (offset === undefined) throw codedError('bad-args', 'offset 必须是非负整数');
      const scope = scopeOfContext(context);
      const read = await readDocument(deps.service, scope);
      if (!read.ok) return read.value;
      const snapshot = await deps.ai.values(scope, groupId);
      if (!snapshot.ok) return snapshot;
      const group = read.document.groups.find((one) => one.id === groupId);
      const column = normalizeAiColumns(group?.aiColumns).find((one) => one.id === columnId);
      if (column === undefined) return rejected('ai-column-missing', `AI 列 '${columnId}' 不存在`);
      const childIds = new Set(
        read.document.groups.filter((child) => child.parentId === groupId).map((child) => child.id),
      );
      const matched = read.document.items
        .filter((item) => item.groupId === groupId || childIds.has(item.groupId))
        .sort((left, right) => {
          if ((left.pinned === true) !== (right.pinned === true)) return left.pinned === true ? -1 : 1;
          return left.order - right.order;
        });
      const items = matched.slice(offset, offset + limit);
      const byMember = new Map<string, AiValueCell[]>();
      for (const value of snapshot.snapshot.values) {
        if (value.columnId !== columnId) continue;
        const list = byMember.get(value.membershipId) ?? [];
        list.push(value);
        byMember.set(value.membershipId, list);
      }
      const rows = items.map((item) => ({
        membershipId: item.id,
        venue: item.venue,
        ...(item.market === undefined ? {} : { market: item.market }),
        ticker: item.ticker,
        values: (byMember.get(item.id) ?? [])
          .sort((left, right) => left.metricIndex - right.metricIndex)
          .map((value) => ({
            metricIndex: value.metricIndex,
            ...(value.num === undefined ? {} : { num: value.num }),
            ...(value.text === undefined ? {} : { text: value.text }),
            status: value.status,
            ...(value.error === undefined ? {} : { error: value.error }),
            computedAt: value.computedAt,
          })),
      }));
      const next = offset + items.length;
      return {
        columnId,
        stale: snapshot.snapshot.stale.includes(columnId),
        total: matched.length,
        offset,
        limit,
        hasMore: next < matched.length,
        ...(next < matched.length ? { nextOffset: next } : {}),
        rows,
        failed: snapshot.snapshot.values.filter((value) => value.columnId === columnId && value.status === 'error').length,
        runs: snapshot.snapshot.runs.filter((run) => run.columnId === columnId),
      };
    },
  };

  const set: InvestAction = {
    name: 'watchlist.ai_columns.set',
    side: 'host',
    title: '新建或更新一个 AI 列(1–2 个指标;可顺手刷新)',
    args: {
      type: 'object',
      required: ['groupId', 'name', 'metrics', 'baseRevision'],
      properties: {
        baseRevision: { type: 'integer', minimum: 0, description: '从 watchlist.ai_columns.list 读到的 revision' },
        groupId: { type: 'string' },
        columnId: { type: 'string', description: '更新已有列时带上;省略则新建' },
        name: { type: 'string', description: `列名,1–${String(AI_LIMITS.name)} 字符` },
        width: { type: 'integer', minimum: 40, maximum: 600, description: '表格里的列宽(px);新建缺省 120,更新时省略保持原宽' },
        refresh: { type: 'boolean', description: '写入后立即刷新一次(默认 false)' },
        metrics: {
          type: 'array',
          minItems: 1,
          maxItems: AI_LIMITS.metrics,
          items: {
            type: 'object',
            required: ['prompt', 'mode', 'kind'],
            properties: {
              id: { type: 'string', description: '更新时带原 id;新建省略' },
              label: { type: 'string', description: `指标短名;两个指标时必填,1–${String(AI_LIMITS.label)} 字符` },
              prompt: { type: 'string', description: '给模型的指令' },
              mode: { type: 'string', enum: ['each', 'group'], description: 'each 每个标的一次调用;group 整组一次调用' },
              kind: { type: 'string', enum: ['number', 'text'] },
              decimals: { type: 'integer', minimum: 0, maximum: 3 },
              suffix: { type: 'string', description: '数值后缀,如 % / 分 / x' },
              direction: { type: 'string', enum: ['higher-is-up', 'lower-is-up', 'none'], description: '数值的正负怎么映射涨跌色' },
              provider: { type: 'string', description: '模型 provider;省略用宿主默认' },
              model: { type: 'string', description: '模型 id;省略用宿主默认' },
              web: { type: 'boolean', description: '允许联网检索' },
            },
          },
        },
      },
    },
    returns: {
      type: 'object',
      required: ['revision', 'column'],
      properties: {
        revision: { type: 'integer' },
        column: { type: 'object', description: '写入后的列定义' },
        refresh: {
          type: 'object',
          description: 'refresh:true 时的刷新摘要',
          properties: {
            calls: { type: 'integer' },
            usage: { type: 'object', properties: { inputTokens: { type: 'integer' }, outputTokens: { type: 'integer' } } },
            failed: { type: 'integer' },
            error: { type: 'string' },
          },
        },
      },
    },
    examples: [
      {
        groupId: 'g-default',
        name: '多空判断',
        baseRevision: 12,
        refresh: true,
        metrics: [{
          label: '评分',
          prompt: '按当日涨跌幅、成交额与量比给一个 0–100 的多空分,越大越偏多。',
          mode: 'each',
          kind: 'number',
          decimals: 0,
          suffix: '分',
          direction: 'higher-is-up',
        }],
      },
      {
        groupId: 'g-default',
        name: '风险',
        baseRevision: 12,
        metrics: [
          { label: '等级', prompt: '给低/中/高风险。', mode: 'group', kind: 'text' },
          { label: '理由', prompt: '用不超过 12 字说明理由。', mode: 'group', kind: 'text' },
        ],
      },
    ],
    errors: ['bad-args', 'stale-revision', 'script-error', 'timeout'],
    idempotency: 'mutable',
    timeoutMs: 240_000,
    links: ['watchlist.ai_columns.refresh', 'watchlist.ai_columns.values'],
    async run(args, context) {
      const input = recordOf(args);
      if (input === undefined) throw codedError('bad-args', '参数必须是对象');
      const baseRevision = integerOf(input['baseRevision']);
      if (baseRevision === undefined) throw codedError('bad-args', 'baseRevision 必须是非负整数');
      const groupId = stringOf(input['groupId']);
      if (groupId === undefined) throw codedError('bad-args', 'groupId 必填');
      const name = nameOf(input['name']);
      if (name === undefined) throw codedError('bad-args', `name 必须是 1–${String(AI_LIMITS.name)} 字符`);
      const metrics = metricsOf(input['metrics'], deps.defaultModel);
      if (typeof metrics === 'string') throw codedError('bad-args', metrics);
      const rawColumnId = input['columnId'];
      const columnId = rawColumnId === undefined ? newAiColumnId() : stringOf(rawColumnId);
      if (columnId === undefined || !/^[a-z][a-z0-9-]{2,40}$/.test(columnId)) {
        throw codedError('bad-args', 'columnId 必须是 3–41 位小写字母、数字或短横线');
      }
      const rawWidth = input['width'];
      const width = rawWidth === undefined ? undefined : integerOf(rawWidth);
      if (rawWidth !== undefined && (width === undefined || width < 40 || width > 600)) {
        throw codedError('bad-args', 'width 必须是 40–600 的整数');
      }
      const scope = scopeOfContext(context);
      const read = await readDocument(deps.service, scope);
      if (!read.ok) return read.value;
      const group = read.document.groups.find((one) => one.id === groupId);
      if (group === undefined) return rejected('ai-group-missing', `分组 '${groupId}' 不存在`);
      const existing = normalizeAiColumns(group.aiColumns);
      const found = existing.find((one) => one.id === columnId);
      if (rawColumnId !== undefined && found === undefined) {
        return rejected('ai-column-missing', `AI 列 '${columnId}' 不存在`);
      }
      if (rawColumnId === undefined && existing.length >= AI_LIMITS.columns) {
        return rejected('ai-column-limit', `每个分组最多 ${String(AI_LIMITS.columns)} 个 AI 列`);
      }
      const column: WatchlistAiColumn = { id: columnId, name, metrics };
      const groups = planColumnWrite(read.document.groups, groupId, column);
      if (groups === undefined) return rejected('ai-group-missing', `分组 '${groupId}' 不存在`);
      const view = viewWithColumn(read.document.view, columnId, width);
      const result = await deps.service.commit(scope, [{
        kind: 'patch',
        patch: { groups, view },
      }], baseRevision);
      const committed = commitOf(result);
      if (isRejected(committed)) return committed;
      const revision = (committed as { revision: number }).revision;
      if (input['refresh'] !== true) return { revision, column };
      const refreshed = await deps.ai.refresh(scope, groupId, columnId);
      if (!refreshed.ok) return { revision, column, refresh: { error: refreshed.message } };
      return {
        revision,
        column,
        refresh: { calls: refreshed.calls, usage: refreshed.usage, failed: refreshed.failed },
      };
    },
  };

  const remove: InvestAction = {
    name: 'watchlist.ai_columns.remove',
    side: 'host',
    title: '删除一个 AI 列(定义与表格列一起删;值在下次读取时清理)',
    args: {
      type: 'object',
      required: ['groupId', 'columnId', 'baseRevision'],
      properties: {
        groupId: { type: 'string' },
        columnId: { type: 'string' },
        baseRevision: { type: 'integer', minimum: 0 },
      },
    },
    returns: {
      type: 'object',
      required: ['revision'],
      properties: { revision: { type: 'integer' } },
    },
    examples: [{ groupId: 'g-default', columnId: 'col-abc123', baseRevision: 12 }],
    errors: ['bad-args', 'stale-revision'],
    idempotency: 'mutable',
    timeoutMs: 15_000,
    links: ['watchlist.ai_columns.list'],
    async run(args, context) {
      const input = recordOf(args);
      if (input === undefined) throw codedError('bad-args', '参数必须是对象');
      const baseRevision = integerOf(input['baseRevision']);
      const groupId = stringOf(input['groupId']);
      const columnId = stringOf(input['columnId']);
      if (baseRevision === undefined || groupId === undefined || columnId === undefined) {
        throw codedError('bad-args', 'groupId、columnId、baseRevision 必填');
      }
      const scope = scopeOfContext(context);
      const read = await readDocument(deps.service, scope);
      if (!read.ok) return read.value;
      const group = read.document.groups.find((one) => one.id === groupId);
      if (group === undefined) return rejected('ai-group-missing', `分组 '${groupId}' 不存在`);
      if (!normalizeAiColumns(group.aiColumns).some((one) => one.id === columnId)) {
        return rejected('ai-column-missing', `AI 列 '${columnId}' 不存在`);
      }
      const groups = planColumnRemove(read.document.groups, groupId, columnId);
      if (groups === undefined) return rejected('ai-group-missing', `分组 '${groupId}' 不存在`);
      const view = viewWithoutColumn(read.document.view, columnId);
      const result = await deps.service.commit(scope, [{
        kind: 'patch',
        patch: { groups, ...(view === undefined ? {} : { view }) },
      }], baseRevision);
      const committed = commitOf(result);
      if (isRejected(committed)) return committed;
      // 触发一次值读取,让服务按新文档清理掉这一列的行。
      void deps.ai.values(scope, groupId);
      return committed;
    },
  };

  const refresh: InvestAction = {
    name: 'watchlist.ai_columns.refresh',
    side: 'host',
    title: '刷新一列 AI(同步等待结果;超过限流会返回 ai-busy)',
    args: {
      type: 'object',
      required: ['groupId', 'columnId'],
      properties: {
        groupId: { type: 'string' },
        columnId: { type: 'string' },
        membershipId: { type: 'string', description: '只刷新这一行;省略则刷新整列' },
        locale: { type: 'string', enum: ['zh', 'en'], description: '文本指标的输出语言;缺省 zh' },
      },
    },
    returns: {
      type: 'object',
      required: ['columnId', 'finishedAt', 'calls', 'failed'],
      properties: {
        columnId: { type: 'string' },
        finishedAt: { type: 'integer' },
        calls: { type: 'integer' },
        usage: { type: 'object', properties: { inputTokens: { type: 'integer' }, outputTokens: { type: 'integer' } } },
        failed: { type: 'integer' },
        truncated: { type: 'boolean', description: '分组超过 60 个标的,只算了前 60 行' },
        runs: { type: 'array', items: { type: 'object', description: '每个指标的运行状态' } },
      },
    },
    examples: [{ groupId: 'g-default', columnId: 'col-abc123' }],
    errors: ['bad-args', 'script-error', 'timeout'],
    idempotency: 'mutable',
    timeoutMs: 240_000,
    links: ['watchlist.ai_columns.values'],
    async run(args, context) {
      const input = recordOf(args);
      if (input === undefined) throw codedError('bad-args', '参数必须是对象');
      const groupId = stringOf(input['groupId']);
      const columnId = stringOf(input['columnId']);
      if (groupId === undefined || columnId === undefined) throw codedError('bad-args', 'groupId 与 columnId 必填');
      const membershipId = stringOf(input['membershipId']);
      const locale = input['locale'] === 'en' ? 'en' : 'zh';
      const result = await deps.ai.refresh(scopeOfContext(context), groupId, columnId, locale, membershipId);
      if (!result.ok) return rejected(result.code, result.message);
      return {
        columnId,
        finishedAt: result.snapshot.savedAt,
        calls: result.calls,
        usage: result.usage,
        failed: result.failed,
        truncated: result.truncated,
        runs: result.snapshot.runs.filter((run) => run.columnId === columnId),
      };
    },
  };

  const runs: InvestAction = {
    name: 'watchlist.ai_columns.runs',
    side: 'host',
    title: '读一列最近的运行记录(整列或单行,新的在前)',
    args: {
      type: 'object',
      required: ['groupId', 'columnId'],
      properties: {
        groupId: { type: 'string' },
        columnId: { type: 'string' },
        limit: { type: 'integer', minimum: 1, maximum: AI_LIMITS.runHistory, description: `最多几条,默认 20,上限 ${String(AI_LIMITS.runHistory)}` },
      },
    },
    returns: {
      type: 'object',
      required: ['runs'],
      properties: {
        runs: {
          type: 'array',
          items: {
            type: 'object',
            description: '一次运行:范围(整列/单行)、时间、调用数、Token、行数、失败数与错误',
          },
        },
      },
    },
    examples: [{ groupId: 'g-default', columnId: 'col-abc123', limit: 20 }],
    errors: ['bad-args'],
    idempotency: 'pure',
    timeoutMs: 10_000,
    links: ['watchlist.ai_columns.values'],
    async run(args, context) {
      const input = recordOf(args);
      if (input === undefined) throw codedError('bad-args', '参数必须是对象');
      const groupId = stringOf(input['groupId']);
      const columnId = stringOf(input['columnId']);
      if (groupId === undefined || columnId === undefined) throw codedError('bad-args', 'groupId 与 columnId 必填');
      const rawLimit = input['limit'];
      const limit = rawLimit === undefined ? undefined : integerOf(rawLimit);
      if (rawLimit !== undefined && (limit === undefined || limit < 1 || limit > AI_LIMITS.runHistory)) {
        throw codedError('bad-args', `limit 必须是 1–${String(AI_LIMITS.runHistory)} 的整数`);
      }
      const result = await deps.ai.runs(scopeOfContext(context), groupId, columnId, limit);
      if (!result.ok) return rejected(result.code, result.message);
      return { runs: result.runs as AiRun[] };
    },
  };

  return [list, values, set, remove, refresh, runs];
}

function isRejected(value: unknown): value is { readonly ok: false; readonly code: string; readonly message: string } {
  return typeof value === 'object' && value !== null && (value as { ok?: unknown }).ok === false;
}

/**
 * 注册 AI 列动作;全有或全无。
 * @param registry - 宿主动作注册表。
 * @param deps - 依赖。
 * @returns 幂等 disposer。
 */
export function registerAiActions(registry: ActionRegistry, deps: AiActionDeps): () => void {
  const disposers: Array<() => void> = [];
  try {
    /*
     * 不在这里 describe('watchlist')：基础动作组已经登记了同一个 id。重复登记会让
     * 基础动作整组注册失败，AI 动作反而成了唯一能用的那几条。
     */
    for (const action of createAiActions(deps)) disposers.push(registry.register(action));
  } catch (error) {
    for (const dispose of disposers.reverse()) {
      try { dispose(); } catch { /* 已清理 */ }
    }
    throw error;
  }
  return () => {
    for (const dispose of disposers.reverse()) {
      try { dispose(); } catch { /* 已清理 */ }
    }
  };
}
