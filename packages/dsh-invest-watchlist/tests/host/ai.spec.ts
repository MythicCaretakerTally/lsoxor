// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * AI 列:定义归一化、动作面、刷新计算与落盘。
 *
 * 模型用假的 `llm.stream`;这里只钉「调用几次、怎么解析、写了什么」,不碰上游。
 */

import { describe, expect, it, vi } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { instrumentRefKey } from 'dsh-invest/identity';
import type { ActionRegistry, InvestAction } from 'dsh-invest';
import type {
  WatchlistAiColumn,
  WatchlistDocument,
  WatchlistHostService,
  WatchlistQuote,
} from 'dsh-invest/client/service';
import { normalizeAiColumns } from '../../src/shared/ai.ts';
import { createAiActions, registerAiActions } from '../../src/host/ai/actions.ts';
import { registerWatchlistActions } from '../../src/host/actions.ts';
import { createAiService } from '../../src/host/ai/service.ts';
import { computeMetric } from '../../src/host/ai/compute.ts';
import type { LlmLike } from '../../src/host/dynamic.ts';

const METRIC = {
  id: 'met-1',
  label: '评分',
  prompt: '给一个 0-100 的分',
  mode: 'each' as const,
  kind: 'number' as const,
  decimals: 0 as const,
  suffix: '分',
  direction: 'higher-is-up' as const,
  provider: 'p',
  model: 'm',
};

const COLUMN: WatchlistAiColumn = { id: 'col-abc123', name: '多空判断', metrics: [METRIC] };

function docOf(options: { readonly columns?: readonly WatchlistAiColumn[] } = {}): WatchlistDocument {
  return {
    schemaVersion: 3,
    revision: 7,
    createdAt: 1,
    updatedAt: 1,
    groups: [{
      id: 'g',
      name: '自选',
      parentId: null,
      order: 0,
      ...(options.columns === undefined ? {} : { aiColumns: options.columns }),
    }],
    items: [
      { id: 'i-1', venue: 'binance', market: 'spot', ticker: 'BTCUSDT', groupId: 'g', order: 0, addedAt: 1 },
      { id: 'i-2', venue: 'binance', market: 'spot', ticker: 'ETHUSDT', groupId: 'g', order: 1, addedAt: 1 },
    ],
    view: { sort: { key: 'order', dir: 'asc' }, columns: [] },
  };
}

function quoteOf(item: { venue: string; market?: string; ticker: string }): WatchlistQuote {
  return {
    key: instrumentRefKey(item),
    venue: item.venue,
    ticker: item.ticker,
    name: item.ticker,
    market: item.market,
    price: 100,
    prevClose: 99,
    pct: 1.01,
    chg: 1,
    providerId: 'test:quotes',
    asOf: Date.now(),
    fetchedAt: Date.now(),
    stale: false,
  };
}

function fakeService(document: WatchlistDocument): {
  service: WatchlistHostService;
  commits: Array<{ ops: unknown[]; baseRevision: number }>;
} {
  const commits: Array<{ ops: unknown[]; baseRevision: number }> = [];
  const service = {
    features: [],
    get: vi.fn(async () => ({ ok: true, document, source: 'file' })),
    replace: vi.fn(),
    add: vi.fn(),
    remove: vi.fn(),
    removeInstrument: vi.fn(),
    move: vi.fn(),
    commit: vi.fn(async (_scope: unknown, ops: readonly unknown[], baseRevision: number) => {
      commits.push({ ops: [...ops], baseRevision });
      return { ok: true, document: { ...document, revision: baseRevision + 1 } };
    }),
    subscribe: vi.fn(),
    getQuotes: vi.fn(async () => ({
      ok: true,
      quotes: document.items.map(quoteOf),
    })),
  } as unknown as WatchlistHostService;
  return { service, commits };
}

function fakeAi(snapshot?: Record<string, unknown>): {
  ai: {
    values: ReturnType<typeof vi.fn>;
    refresh: ReturnType<typeof vi.fn>;
    runs: ReturnType<typeof vi.fn>;
    close: ReturnType<typeof vi.fn>;
  };
} {
  return {
    ai: {
      values: vi.fn(async () => ({
        ok: true,
        snapshot: {
          groupId: 'g',
          savedAt: 1,
          stale: [],
          values: [],
          runs: [],
          ...(snapshot ?? {}),
        },
      })),
      refresh: vi.fn(async () => ({
        ok: true,
        snapshot: { groupId: 'g', savedAt: 2, stale: [], values: [], runs: [] },
        calls: 2,
        usage: { inputTokens: 3, outputTokens: 2 },
        failed: 0,
        truncated: false,
      })),
      runs: vi.fn(async () => ({ ok: true as const, runs: [] })),
      close: vi.fn(),
    } as never,
  };
}

function actionOf(actions: readonly InvestAction[], name: string): InvestAction {
  const found = actions.find((one) => one.name === name);
  if (found === undefined) throw new Error(`missing ${name}`);
  return found;
}

const CONTEXT = { cwd: '/tmp/w', signal: new AbortController().signal } as never;

describe('AI 定义归一化', () => {
  it('最多 20 列、每列 1–2 个指标;坏条目丢弃', () => {
    const many = Array.from({ length: 25 }, (_, index) => ({
      id: `c-${String(index)}`,
      name: `列 ${String(index)}`,
      metrics: [METRIC],
    }));
    expect(normalizeAiColumns(many)).toHaveLength(20);
    expect(normalizeAiColumns([{ id: 'c', name: 'x', metrics: [] }])).toHaveLength(0);
    expect(normalizeAiColumns([{ id: 'c', name: 'x', metrics: [METRIC, { ...METRIC, id: 'met-2' }, { ...METRIC, id: 'met-3' }] }])[0]?.metrics).toHaveLength(2);
  });
});

describe('watchlist.ai_columns.set', () => {
  it('新建:写 groups + view,返回 revision 与列定义', async () => {
    const { service, commits } = fakeService(docOf());
    const { ai } = fakeAi();
    const action = actionOf(createAiActions({ ai: ai as never, service, defaultModel: () => ({ provider: 'p', model: 'm' }) }), 'watchlist.ai_columns.set');
    const result = await action.run({
      groupId: 'g',
      name: '多空判断',
      baseRevision: 7,
      width: 260,
      metrics: [{ prompt: '打分', mode: 'each', kind: 'number' }],
    }, CONTEXT) as { revision: number; column: WatchlistAiColumn };
    expect(result.revision).toBe(8);
    expect(result.column.name).toBe('多空判断');
    expect(result.column.metrics[0]?.provider).toBe('p');
    expect(commits).toHaveLength(1);
    const patch = (commits[0]!.ops[0] as { patch: { groups: WatchlistDocument['groups']; view: { columns: unknown[] } } }).patch;
    expect(patch.groups[0]?.aiColumns).toHaveLength(1);
    expect(patch.view.columns).toHaveLength(1);
    expect(patch.view.columns[0]).toMatchObject({ width: 260 });
  });

  it('更新不存在的列 → ai-column-missing;满 20 列 → ai-column-limit', async () => {
    const { service } = fakeService(docOf({ columns: [COLUMN] }));
    const { ai } = fakeAi();
    const actions = createAiActions({ ai: ai as never, service, defaultModel: () => ({ provider: 'p', model: 'm' }) });
    const update = await actionOf(actions, 'watchlist.ai_columns.set').run({
      groupId: 'g', columnId: 'col-nope', name: 'x', baseRevision: 7,
      metrics: [{ prompt: 'p', mode: 'each', kind: 'number' }],
    }, CONTEXT);
    expect(update).toMatchObject({ ok: false, code: 'ai-column-missing' });

    const full = Array.from({ length: 20 }, (_, index) => ({ ...COLUMN, id: `col-${String(index)}` }));
    const { service: fullService } = fakeService(docOf({ columns: full }));
    const fullActions = createAiActions({ ai: ai as never, service: fullService, defaultModel: () => ({ provider: 'p', model: 'm' }) });
    const limited = await actionOf(fullActions, 'watchlist.ai_columns.set').run({
      groupId: 'g', name: 'x', baseRevision: 7,
      metrics: [{ prompt: 'p', mode: 'each', kind: 'number' }],
    }, CONTEXT);
    expect(limited).toMatchObject({ ok: false, code: 'ai-column-limit' });
  });

  it('坏参数抛 bad-args', async () => {
    const { service } = fakeService(docOf());
    const { ai } = fakeAi();
    const action = actionOf(createAiActions({ ai: ai as never, service }), 'watchlist.ai_columns.set');
    await expect(action.run({ groupId: 'g', name: '', baseRevision: 7, metrics: [] }, CONTEXT))
      .rejects.toMatchObject({ code: 'bad-args' });
  });
});

describe('watchlist.ai_columns.remove / values / list / refresh', () => {
  it('remove 同时删 view 条目', async () => {
    const view = { sort: { key: 'order', dir: 'asc' as const }, columns: [{ id: 'dsh-invest-watchlist:ai.col-abc123', order: 0, width: 120, visible: true }] };
    const document = { ...docOf({ columns: [COLUMN] }), view };
    const { service, commits } = fakeService(document);
    const { ai } = fakeAi();
    const action = actionOf(createAiActions({ ai: ai as never, service }), 'watchlist.ai_columns.remove');
    const result = await action.run({ groupId: 'g', columnId: 'col-abc123', baseRevision: 7 }, CONTEXT);
    expect(result).toMatchObject({ revision: 8 });
    const patch = (commits[0]!.ops[0] as { patch: { view: { columns: unknown[] }; groups: WatchlistDocument['groups'] } }).patch;
    expect(patch.view.columns).toHaveLength(0);
    expect(patch.groups[0]?.aiColumns).toHaveLength(0);
  });

  it('values 按 membership 返回指标值', async () => {
    const { service } = fakeService(docOf({ columns: [COLUMN] }));
    const { ai } = fakeAi({
      values: [
        { columnId: COLUMN.id, metricIndex: 0, membershipId: 'i-1', num: 72, status: 'ok', computedAt: 5 },
        { columnId: COLUMN.id, metricIndex: 0, membershipId: 'i-2', status: 'error', error: 'timeout', computedAt: 0 },
      ],
    });
    const action = actionOf(createAiActions({ ai: ai as never, service }), 'watchlist.ai_columns.values');
    const result = await action.run({ groupId: 'g', columnId: COLUMN.id }, CONTEXT) as {
      rows: Array<{ membershipId: string; values: Array<{ num?: number; status: string }> }>;
      failed: number;
    };
    expect(result.failed).toBe(1);
    expect(result.rows[0]).toMatchObject({ membershipId: 'i-1', values: [{ num: 72, status: 'ok' }] });
    expect(result.rows[1]).toMatchObject({ membershipId: 'i-2', values: [{ status: 'error' }] });
  });

  it('values 分页:默认 20 行,给 total / hasMore / nextOffset', async () => {
    const document = docOf({ columns: [COLUMN] });
    const { service } = fakeService(document);
    const { ai } = fakeAi({
      values: [
        { columnId: COLUMN.id, metricIndex: 0, membershipId: 'i-1', num: 72, status: 'ok', computedAt: 5 },
        { columnId: COLUMN.id, metricIndex: 0, membershipId: 'i-2', num: 60, status: 'ok', computedAt: 5 },
      ],
    });
    const action = actionOf(createAiActions({ ai: ai as never, service }), 'watchlist.ai_columns.values');

    const page = await action.run({ groupId: 'g', columnId: COLUMN.id, limit: 1, offset: 1 }, CONTEXT) as {
      rows: Array<{ membershipId: string }>; total: number; hasMore: boolean; nextOffset?: number; limit: number;
    };
    expect(page.total).toBe(2);
    expect(page.limit).toBe(1);
    expect(page.rows.map((row) => row.membershipId)).toEqual(['i-2']);
    expect(page.hasMore).toBe(false);
    expect(page.nextOffset).toBeUndefined();

    const first = await action.run({ groupId: 'g', columnId: COLUMN.id, limit: 1 }, CONTEXT) as {
      rows: Array<{ membershipId: string }>; hasMore: boolean; nextOffset?: number;
    };
    expect(first.rows.map((row) => row.membershipId)).toEqual(['i-1']);
    expect(first.hasMore).toBe(true);
    expect(first.nextOffset).toBe(1);
  });

  it('list 返回带 AI 列的分组与最近一次运行', async () => {
    const { service } = fakeService(docOf({ columns: [COLUMN] }));
    const { ai } = fakeAi({
      runs: [{ columnId: COLUMN.id, metricIndex: 0, startedAt: 1, finishedAt: 9, calls: 2, status: 'ok' }],
    });
    const action = actionOf(createAiActions({ ai: ai as never, service }), 'watchlist.ai_columns.list');
    const result = await action.run({}, CONTEXT) as {
      groups: Array<{ columns: Array<{ id: string; lastRun?: { calls: number; status: string } }> }>;
    };
    expect(result.groups).toHaveLength(1);
    expect(result.groups[0]?.columns[0]).toMatchObject({ id: COLUMN.id, lastRun: { calls: 2, status: 'ok' } });
  });

  it('refresh 透传服务结果;失败折成业务拒绝', async () => {
    const { service } = fakeService(docOf({ columns: [COLUMN] }));
    const { ai } = fakeAi();
    const actions = createAiActions({ ai: ai as never, service });
    const ok = await actionOf(actions, 'watchlist.ai_columns.refresh')
      .run({ groupId: 'g', columnId: COLUMN.id }, CONTEXT);
    expect(ok).toMatchObject({ columnId: COLUMN.id, calls: 2, failed: 0 });
    (ai.refresh as unknown as ReturnType<typeof vi.fn>).mockResolvedValueOnce({
      ok: false, code: 'ai-busy', message: 'busy',
    });
    const busy = await actionOf(actions, 'watchlist.ai_columns.refresh')
      .run({ groupId: 'g', columnId: COLUMN.id }, CONTEXT);
    expect(busy).toMatchObject({ ok: false, code: 'ai-busy' });
  });

  it('refresh 透传 membershipId;runs 读运行历史', async () => {
    const { service } = fakeService(docOf({ columns: [COLUMN] }));
    const { ai } = fakeAi();
    const actions = createAiActions({ ai: ai as never, service });
    await actionOf(actions, 'watchlist.ai_columns.refresh')
      .run({ groupId: 'g', columnId: COLUMN.id, membershipId: 'i-1' }, CONTEXT);
    expect(ai.refresh).toHaveBeenCalledWith(expect.anything(), 'g', COLUMN.id, 'zh', 'i-1');
    const history = await actionOf(actions, 'watchlist.ai_columns.runs')
      .run({ groupId: 'g', columnId: COLUMN.id, limit: 5 }, CONTEXT);
    expect(history).toMatchObject({ runs: [] });
    expect(ai.runs).toHaveBeenCalledWith(expect.anything(), 'g', COLUMN.id, 5);
  });
});

/** 假模型:按 user 文本决定返回。 */
function fakeLlm(reply: (user: string) => string): { llm: LlmLike; calls: () => number; budgets: () => number[] } {
  let calls = 0;
  const budgets: number[] = [];
  const llm: LlmLike = {
    listProviders: () => [],
    listModels: async () => [],
    stream: (options: Record<string, unknown>) => {
      const messages = options['messages'] as Array<{ content?: Array<{ text?: string }> }>;
      const user = messages.flatMap((message) => message.content ?? []).map((block) => block.text ?? '').join('\n');
      calls += 1;
      budgets.push(Number(options['maxTokens'] ?? 0));
      return (async function* () {
        yield { type: 'text-delta', text: reply(user) };
        yield { type: 'usage', usage: { inputTokens: 3, outputTokens: 2 } };
        yield { type: 'finish', reason: { kind: 'stop' } };
      })();
    },
  };
  return { llm, calls: () => calls, budgets: () => budgets };
}

function tempDir(): string {
  return mkdtempSync(join(tmpdir(), 'dsh-watchlist-ai-'));
}

describe('AI 刷新与落盘', () => {
  it('each:每个标的一次调用;值写库并带 computedAt', async () => {
    const dir = tempDir();
    try {
      const document = docOf({ columns: [COLUMN] });
      const { service } = fakeService(document);
      const { llm, calls, budgets } = fakeLlm((user) => user.includes('BTCUSDT') ? '{"value":72}' : '{"value":18}');
      const ai = createAiService({ service, homeDir: dir, llm: () => llm });
      const result = await ai.refresh({ kind: 'workspace', workspace: dir }, 'g', COLUMN.id);
      expect(result.ok).toBe(true);
      if (!result.ok) return;
      expect(result.calls).toBe(2);
      expect(calls()).toBe(2);
      expect(budgets()).toEqual([1600, 1600]);
      expect(result.snapshot.values).toHaveLength(2);
      expect(result.snapshot.values.map((value) => value.num).sort()).toEqual([18, 72]);
      const again = await ai.values({ kind: 'workspace', workspace: dir }, 'g');
      expect(again.ok && again.snapshot.values).toHaveLength(2);
      ai.close();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('group:一次调用按身份对齐;缺失的行记 missing', async () => {
    const dir = tempDir();
    try {
      const metric = { ...METRIC, mode: 'group' as const };
      const document = docOf({ columns: [{ ...COLUMN, metrics: [metric] }] });
      const { service } = fakeService(document);
      const { llm, calls, budgets } = fakeLlm(() => '{"values":[{"venue":"binance","market":"spot","ticker":"BTCUSDT","value":72}]}');
      const ai = createAiService({ service, homeDir: dir, llm: () => llm });
      const result = await ai.refresh({ kind: 'workspace', workspace: dir }, 'g', COLUMN.id);
      expect(calls()).toBe(1);
      expect(budgets()[0]).toBeGreaterThan(1600);
      expect(result.ok).toBe(true);
      if (!result.ok) return;
      const byMember = new Map(result.snapshot.values.map((value) => [value.membershipId, value]));
      expect(byMember.get('i-1')).toMatchObject({ num: 72, status: 'ok' });
      expect(byMember.get('i-2')).toMatchObject({ status: 'error', error: 'missing' });
      expect(result.failed).toBe(1);
      ai.close();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('单行刷新只重算这一行,并把这次运行写进历史', async () => {
    const dir = tempDir();
    try {
      const document = docOf({ columns: [COLUMN] });
      const { service } = fakeService(document);
      let eth = 18;
      const { llm, calls } = fakeLlm((user) => user.includes('BTCUSDT')
        ? '{"value":72}'
        : `{"value":${String(eth)}}`);
      const ai = createAiService({ service, homeDir: dir, llm: () => llm });
      const scope = { kind: 'workspace' as const, workspace: dir };
      const full = await ai.refresh(scope, 'g', COLUMN.id);
      expect(full.ok).toBe(true);
      expect(calls()).toBe(2);
      eth = 99;
      const cell = await ai.refresh(scope, 'g', COLUMN.id, 'zh', 'i-2');
      expect(cell.ok).toBe(true);
      expect(calls()).toBe(3);
      if (!cell.ok) return;
      const byMember = new Map(cell.snapshot.values.map((value) => [value.membershipId, value]));
      expect(byMember.get('i-1')?.num).toBe(72);
      expect(byMember.get('i-2')?.num).toBe(99);
      const history = await ai.runs(scope, 'g', COLUMN.id);
      expect(history.ok).toBe(true);
      if (!history.ok) return;
      expect(history.runs).toHaveLength(2);
      expect(history.runs[0]).toMatchObject({ membershipId: 'i-2', rows: 1, failed: 0 });
      expect(history.runs[1]?.membershipId).toBeUndefined();
      ai.close();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('group 模式按 20 行切块,不把整组一次塞给模型', async () => {
    const items = Array.from({ length: 45 }, (_, index) => ({
      membershipId: `m-${String(index)}`,
      venue: 'binance',
      ticker: `T${String(index)}`,
    }));
    const { llm, calls } = fakeLlm((user) => {
      const start = user.indexOf('<data>') + '<data>'.length;
      const end = user.indexOf('</data>');
      const data = JSON.parse(user.slice(start, end)) as Array<{ venue: string; ticker: string }>;
      return JSON.stringify({
        values: data.map((row) => ({ venue: row.venue, ticker: row.ticker, value: 1 })),
      });
    });
    const outcome = await computeMetric({
      llm,
      metric: { ...METRIC, mode: 'group' as const },
      items,
      locale: 'zh',
    });
    expect(calls()).toBe(3);
    expect(outcome.values).toHaveLength(45);
    expect(outcome.values.every((value) => value.num === 1)).toBe(true);
    expect(outcome.status).toBe('ok');
  });

  it('文本值保留换行与 48 字内的两行', async () => {
    const dir = tempDir();
    try {
      const text = { ...METRIC, id: 'met-text', label: '牌', prompt: '抽牌', kind: 'text' as const, suffix: undefined, decimals: undefined, direction: undefined };
      const document = docOf({ columns: [{ ...COLUMN, metrics: [text] }] });
      const { service } = fakeService(document);
      const { llm } = fakeLlm(() => '{"value":"世界 · 逆位\\n这轮还没走完，别急着收网"}');
      const ai = createAiService({ service, homeDir: dir, llm: () => llm });
      const result = await ai.refresh({ kind: 'workspace', workspace: dir }, 'g', COLUMN.id);
      expect(result.ok).toBe(true);
      if (!result.ok) return;
      expect(result.snapshot.values.map((value) => value.text)).toEqual([
        '世界 · 逆位\n这轮还没走完，别急着收网',
        '世界 · 逆位\n这轮还没走完，别急着收网',
      ]);
      ai.close();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('定义改了、值还在 → 标 stale;刷新后清掉', async () => {
    const dir = tempDir();
    try {
      const document = docOf({ columns: [COLUMN] });
      const { service } = fakeService(document);
      const { llm } = fakeLlm(() => '{"value":72}');
      const ai = createAiService({ service, homeDir: dir, llm: () => llm });
      await ai.refresh({ kind: 'workspace', workspace: dir }, 'g', COLUMN.id);
      const changed = docOf({ columns: [{ ...COLUMN, metrics: [{ ...METRIC, prompt: '换个问法' }] }] });
      (service.get as unknown as ReturnType<typeof vi.fn>).mockResolvedValue({ ok: true, document: changed, source: 'file' });
      const stale = await ai.values({ kind: 'workspace', workspace: dir }, 'g');
      expect(stale.ok && stale.snapshot.stale).toEqual([COLUMN.id]);
      const refreshed = await ai.refresh({ kind: 'workspace', workspace: dir }, 'g', COLUMN.id);
      expect(refreshed.ok && refreshed.snapshot.stale).toEqual([]);
      ai.close();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('web:true 但宿主没有联网面 → web-unavailable,不写值', async () => {
    const dir = tempDir();
    try {
      const document = docOf({ columns: [{ ...COLUMN, metrics: [{ ...METRIC, web: true }] }] });
      const { service } = fakeService(document);
      const { llm, calls } = fakeLlm(() => '{"value":1}');
      const ai = createAiService({ service, homeDir: dir, llm: () => llm });
      const result = await ai.refresh({ kind: 'workspace', workspace: dir }, 'g', COLUMN.id);
      expect(result.ok).toBe(true);
      if (!result.ok) return;
      expect(calls()).toBe(0);
      expect(result.snapshot.values.every((value) => value.status === 'error' && value.error === 'web-unavailable')).toBe(true);
      ai.close();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('裸数字回复也能解析(不要求 JSON 外壳)', async () => {
    const dir = tempDir();
    try {
      const document = docOf({ columns: [COLUMN] });
      const { service } = fakeService(document);
      const { llm } = fakeLlm(() => '72%');
      const ai = createAiService({ service, homeDir: dir, llm: () => llm });
      const result = await ai.refresh({ kind: 'workspace', workspace: dir }, 'g', COLUMN.id);
      expect(result.ok).toBe(true);
      if (!result.ok) return;
      expect(result.snapshot.values.map((value) => value.num)).toEqual([72, 72]);
      expect(result.failed).toBe(0);
      ai.close();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('数值指标回成百分比字符串也能落成数字(概率类指标常见)', async () => {
    const dir = tempDir();
    try {
      const metric = { ...METRIC, label: '胜率', suffix: '%' };
      const document = docOf({ columns: [{ ...COLUMN, metrics: [metric] }] });
      const { service } = fakeService(document);
      const { llm } = fakeLlm((user) => user.includes('BTCUSDT') ? '{"value":"62.5%"}' : '{"value": "12％"}');
      const ai = createAiService({ service, homeDir: dir, llm: () => llm });
      const result = await ai.refresh({ kind: 'workspace', workspace: dir }, 'g', COLUMN.id);
      expect(result.ok).toBe(true);
      if (!result.ok) return;
      expect(result.snapshot.values.map((value) => value.num).sort((a, b) => (a ?? 0) - (b ?? 0)))
        .toEqual([12, 62.5]);
      expect(result.failed).toBe(0);
      ai.close();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('每分钟最多 6 次刷新', async () => {
    const dir = tempDir();
    try {
      const document = docOf({ columns: [COLUMN] });
      const { service } = fakeService(document);
      const { llm } = fakeLlm(() => '{"value":1}');
      const ai = createAiService({ service, homeDir: dir, llm: () => llm });
      const scope = { kind: 'workspace' as const, workspace: dir };
      for (let index = 0; index < 6; index += 1) {
        const result = await ai.refresh(scope, 'g', COLUMN.id);
        expect(result.ok).toBe(true);
      }
      const seventh = await ai.refresh(scope, 'g', COLUMN.id);
      expect(seventh).toMatchObject({ ok: false, code: 'ai-busy' });
      ai.close();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('AI 动作与基础 watchlist 动作共存', () => {
  it('不重复登记 watchlist 分组说明,基础动作仍能整组注册', () => {
    const names = new Set<string>();
    const described = new Set<string>();
    const registry = {
      register: (action: InvestAction) => {
        names.add(action.name);
        return () => { names.delete(action.name); };
      },
      describe: (id: string) => {
        if (described.has(id)) throw new Error(`动作说明: id '${id}' 已经注册过了`);
        described.add(id);
        return () => { described.delete(id); };
      },
    } as unknown as ActionRegistry;
    const { service } = fakeService(docOf());
    const { ai } = fakeAi();
    const disposeAi = registerAiActions(registry, {
      ai: ai as never,
      service,
      defaultModel: () => ({ provider: 'p', model: 'm' }),
    });
    const disposeBase = registerWatchlistActions(registry, service);
    expect(names.has('watchlist.ai_columns.set')).toBe(true);
    expect(names.has('watchlist.list')).toBe(true);
    expect(names.has('watchlist.group.add')).toBe(true);
    expect(described.has('watchlist')).toBe(true);
    disposeBase();
    disposeAi();
  });
});
