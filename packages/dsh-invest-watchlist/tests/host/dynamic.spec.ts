/**
 * 动态分组 host 半：问句 → SQL → 自选。
 */
import { readFile, rm } from 'node:fs/promises';
import { describe, expect, it, vi } from 'vitest';
import {
  dynamicGroupId,
  listModels,
  replaceGroupItems,
  runDynamic,
  type CatalogLike,
  type CatalogScreenRowLike,
  type DynamicRunInput,
  type LlmLike,
} from '../../src/host/dynamic.ts';
import * as dynamicRoute from '../../src/host/dynamic.ts';
import { createDynamicActions } from '../../src/host/dynamic-actions.ts';
import type { WebLike } from '../../src/host/web-tools.ts';
import type { WatchlistDocument, WatchlistHostService } from 'dsh-invest/client/service';

const DOC: WatchlistDocument = {
  schemaVersion: 3,
  revision: 3,
  createdAt: 1,
  updatedAt: 1,
  groups: [{ id: 'g-default', name: '自选', parentId: null, order: 0 }],
  items: [],
};

const SQL = 'SELECT * FROM screen_instrument ORDER BY turnover DESC LIMIT 2';

const input: DynamicRunInput = {
  name: '成交额前二',
  prompt: '成交额前 2 的标的',
  provider: 'deepseek-account',
  model: 'deepseek-flash',
};

const ROWS: readonly CatalogScreenRowLike[] = [
  { venue: 'binance', ticker: 'BTCUSDT', market: 'spot', name: 'Bitcoin' },
  { venue: 'binance', ticker: 'ETHUSDT', market: 'spot', name: 'Ethereum' },
];

function reply(sql = SQL, name = '成交额前二'): string {
  return JSON.stringify({ name, sql, reason: '按成交额排序' });
}

function fakeLlm(replies: readonly string[]): { llm: LlmLike; calls: unknown[] } {
  const calls: unknown[] = [];
  let index = 0;
  const llm: LlmLike = {
    listProviders: () => [{ id: 'deepseek-account', name: 'DeepSeek' }],
    listModels: async () => [{ provider: 'deepseek-account', id: 'deepseek-flash', name: 'Flash' }],
    stream: (options) => {
      calls.push(options);
      const text = replies[Math.min(index, replies.length - 1)] ?? '';
      index += 1;
      return (async function* () {
        yield { type: 'text-delta', text };
        yield { type: 'finish', reason: { kind: 'stop' } };
      })();
    },
  };
  return { llm, calls };
}

function fakeService(document: WatchlistDocument = DOC) {
  const commits: unknown[] = [];
  let current = document;
  const service = {
    get: vi.fn(async () => ({ ok: true as const, document: current, source: 'file' as const })),
    commit: vi.fn(async (_scope, ops: unknown) => {
      commits.push(ops);
      for (const op of ops as Array<{ kind: string; patch?: Partial<WatchlistDocument> }>) {
        if (op.kind === 'patch' && op.patch !== undefined) current = { ...current, ...op.patch };
      }
      current = { ...current, revision: current.revision + 1 };
      return { ok: true as const, document: current };
    }),
  };
  return { service: service as unknown as WatchlistHostService, commits, current: () => current };
}

function fakeCatalog(rows: readonly CatalogScreenRowLike[] = ROWS): CatalogLike & {
  screen: ReturnType<typeof vi.fn>;
} {
  return {
    slots: () => [
      {
        id: 'binance:spot',
        venue: 'binance',
        market: 'spot',
        title: { zh: 'Binance · 现货', en: 'Binance · Spot' },
        assetClass: 'crypto',
        rows: 10,
      },
      {
        id: 'tencent:stock',
        venue: 'tencent',
        market: 'stock',
        title: { zh: '腾讯行情 · A股', en: 'Tencent · A-shares' },
        assetClass: 'equity',
        rows: 5_582,
      },
    ],
    screen: vi.fn((_sql: string, limit: number) => ({
      rows: rows.slice(0, limit),
      truncated: rows.length > limit,
    })),
  };
}

describe('text2sql 选股', () => {
  it('模型生成 SQL，执行结果落成分组 items', async () => {
    const { service, current } = fakeService();
    const catalog = fakeCatalog();
    const { llm, calls } = fakeLlm([reply()]);
    const result = await runDynamic(
      { service, llm, catalog: () => catalog },
      { kind: 'workspace', workspace: '/w' },
      input,
    );
    expect(calls).toHaveLength(2);
    expect(catalog.screen).toHaveBeenCalledWith(SQL, 2_000);
    const group = result.document.groups.find((one) => one.id === result.groupId);
    expect(group?.dynamic?.sql).toBe(SQL);
    expect(group?.dynamic?.rationale).toBe('按成交额排序');
    expect(group?.name).toBe('成交额前二');
    const items = result.document.items.filter((item) => item.groupId === result.groupId);
    expect(items.map((item) => [item.venue, item.ticker, item.market, item.name])).toEqual([
      ['binance', 'BTCUSDT', 'spot', 'Bitcoin'],
      ['binance', 'ETHUSDT', 'spot', 'Ethereum'],
    ]);
    expect(calls[0]).toMatchObject({ provider: 'deepseek-account', model: 'deepseek-flash' });
    expect(JSON.stringify(calls[0])).toContain('screen_instrument');
    // 系统提示里带上了目录里的市场，模型才知道 venue/market 怎么映射。
    expect(JSON.stringify(calls[0])).toContain('binance | spot');
    expect(current().groups).toHaveLength(2);
  });

  it('运行结果回给模型复核，复核可以修正 SQL', async () => {
    const { service } = fakeService();
    const catalog = fakeCatalog();
    const correctedSql = 'SELECT * FROM screen_instrument LIMIT 1';
    const { llm, calls } = fakeLlm([
      reply(),
      JSON.stringify({ name: '复核名', reason: '复核理由', sql: correctedSql }),
    ]);
    const result = await runDynamic(
      { service, llm, catalog: () => catalog },
      { kind: 'workspace', workspace: '/w' },
      { ...input, name: undefined },
    );
    expect(calls).toHaveLength(2);
    // 第二次调用必须带上执行结果（行数 + 样本行）。
    expect(JSON.stringify(calls[1])).toContain('rowCount');
    expect(JSON.stringify(calls[1])).toContain('BTCUSDT');
    const group = result.document.groups.find((one) => one.id === result.groupId);
    expect(group?.dynamic?.sql).toBe(correctedSql);
    expect(group?.name).toBe('复核名');
    expect(catalog.screen).toHaveBeenLastCalledWith(correctedSql, 2_000);
  });

  it('结果超长时落 CSV，模型拿路径与行数', async () => {
    const rows = Array.from({ length: 60 }, (_, index) => ({
      venue: 'binance',
      ticker: `T${String(index)}`,
      market: 'spot',
      name: `标的 ${String(index)}`,
    }));
    const { service } = fakeService();
    const catalog = fakeCatalog(rows);
    const { llm, calls } = fakeLlm([reply(), JSON.stringify({ name: '长结果', reason: '完整结果已落盘' })]);
    const result = await runDynamic(
      { service, llm, catalog: () => catalog },
      { kind: 'workspace', workspace: '/w' },
      input,
      undefined,
      { persistResult: true },
    );
    const csvPath = result.outcome?.csvPath;
    expect(csvPath).toBeDefined();
    expect(result.outcome?.rowCount).toBe(60);
    expect(JSON.stringify(calls[1])).toContain('csvPath');
    const csv = await readFile(csvPath!, 'utf8');
    const lines = csv.trimEnd().split('\n');
    expect(lines).toHaveLength(61);
    expect(lines[0]).toContain('venue,market,ticker');
    expect(lines[1]).toContain('binance,spot,T0');
    await rm(csvPath!, { force: true });
  });

  it('模型返回 refresh=prompt 时随分组保存', async () => {
    const { service } = fakeService();
    const catalog = fakeCatalog();
    const { llm } = fakeLlm([
      JSON.stringify({ name: '网页名单', sql: SQL, refresh: 'prompt', reason: '名单会过期' }),
      JSON.stringify({ name: '网页名单', refresh: 'prompt', reason: '确认' }),
    ]);
    const result = await runDynamic(
      { service, llm, catalog: () => catalog },
      { kind: 'workspace', workspace: '/w' },
      input,
    );
    const group = result.document.groups.find((one) => one.id === result.groupId);
    expect(group?.dynamic?.refreshMode).toBe('prompt');
  });

  it('refreshMode=sql 时刷新直接重跑已存的 SQL，不再调用模型', async () => {
    const { service } = fakeService();
    const catalog = fakeCatalog();
    const { llm, calls } = fakeLlm([
      reply(),
      JSON.stringify({ name: '成交额前二', reason: '结果正确' }),
    ]);
    const first = await runDynamic(
      { service, llm, catalog: () => catalog },
      { kind: 'workspace', workspace: '/w' },
      input,
    );
    expect(first.document.groups.find((one) => one.id === first.groupId)?.dynamic?.refreshMode).toBe('sql');
    const second = await runDynamic(
      { service, llm, catalog: () => catalog },
      { kind: 'workspace', workspace: '/w' },
      { ...input, name: undefined, groupId: first.groupId },
      first.groupId,
    );
    expect(calls).toHaveLength(2);
    expect(catalog.screen).toHaveBeenCalledTimes(2);
    const group = second.document.groups.find((one) => one.id === first.groupId);
    expect(group?.dynamic?.sql).toBe(SQL);
    expect(group?.dynamic?.prompt).toBe(input.prompt);
    expect(group?.dynamic?.refreshMode).toBe('sql');
  });

  it('refreshMode=prompt 时刷新按问句重新生成 SQL', async () => {
    const { service } = fakeService();
    const catalog = fakeCatalog();
    const regenerated = 'SELECT * FROM screen_instrument LIMIT 1';
    const { llm, calls } = fakeLlm([
      reply(),
      JSON.stringify({ name: '成交额前二', refresh: 'prompt', reason: '结果正确' }),
      reply(regenerated, '重写后的分组'),
      JSON.stringify({ name: '重写后的分组', refresh: 'prompt', reason: '已重写' }),
    ]);
    const first = await runDynamic(
      { service, llm, catalog: () => catalog },
      { kind: 'workspace', workspace: '/w' },
      input,
    );
    expect(first.document.groups.find((one) => one.id === first.groupId)?.dynamic?.refreshMode).toBe('prompt');
    const second = await runDynamic(
      { service, llm, catalog: () => catalog },
      { kind: 'workspace', workspace: '/w' },
      { ...input, name: undefined, groupId: first.groupId },
      first.groupId,
    );
    expect(calls).toHaveLength(4);
    const group = second.document.groups.find((one) => one.id === first.groupId);
    expect(group?.dynamic?.sql).toBe(regenerated);
    expect(group?.dynamic?.refreshMode).toBe('prompt');
  });

  it('问句变了会重新生成 SQL', async () => {
    const { service } = fakeService();
    const catalog = fakeCatalog();
    const { llm, calls } = fakeLlm([reply(), reply('SELECT * FROM screen_instrument LIMIT 1', '新条件')]);
    const first = await runDynamic(
      { service, llm, catalog: () => catalog },
      { kind: 'workspace', workspace: '/w' },
      input,
    );
    const second = await runDynamic(
      { service, llm, catalog: () => catalog },
      { kind: 'workspace', workspace: '/w' },
      { ...input, prompt: '换一个问句', groupId: first.groupId },
      first.groupId,
    );
    expect(calls).toHaveLength(4);
    const group = second.document.groups.find((one) => one.id === first.groupId);
    expect(group?.dynamic?.sql).toBe('SELECT * FROM screen_instrument LIMIT 1');
  });

  it('SQL 执行失败时把错误交回模型重写一次', async () => {
    const { service } = fakeService();
    const catalog = fakeCatalog();
    catalog.screen
      .mockImplementationOnce(() => { throw new Error('no such column: volume24h'); })
      .mockReturnValue({ rows: ROWS, truncated: false });
    const { llm, calls } = fakeLlm([
      reply('SELECT volume24h FROM screen_instrument'),
      reply(),
    ]);
    const result = await runDynamic(
      { service, llm, catalog: () => catalog },
      { kind: 'workspace', workspace: '/w' },
      input,
    );
    expect(calls).toHaveLength(3);
    expect(JSON.stringify(calls[1])).toContain('no such column: volume24h');
    expect(result.document.groups.find((one) => one.id === result.groupId)?.dynamic?.sql).toBe(SQL);
  });

  it('SQL 执行两次都失败时不写新分组', async () => {
    const { service } = fakeService();
    const catalog = fakeCatalog();
    catalog.screen.mockImplementation(() => { throw new Error('boom'); });
    const { llm } = fakeLlm([reply(), reply()]);
    await expect(runDynamic(
      { service, llm, catalog: () => catalog },
      { kind: 'workspace', workspace: '/w' },
      input,
    )).rejects.toThrow('模型给出的 SQL 无法执行');
    expect(service.commit).not.toHaveBeenCalled();
  });

  it('空结果也是成功：分组写入 0 条并保留 SQL', async () => {
    const { service } = fakeService();
    const catalog = fakeCatalog([]);
    const { llm } = fakeLlm([reply()]);
    const result = await runDynamic(
      { service, llm, catalog: () => catalog },
      { kind: 'workspace', workspace: '/w' },
      input,
    );
    const group = result.document.groups.find((one) => one.id === result.groupId);
    expect(group?.dynamic?.lastStatus).toBe('ok');
    expect(group?.dynamic?.sql).toBe(SQL);
    expect(result.document.items.filter((item) => item.groupId === result.groupId)).toEqual([]);
  });

  it('已有分组失败时写回 error 状态', async () => {
    const { service, commits } = fakeService();
    const catalog = fakeCatalog();
    const { llm } = fakeLlm([reply()]);
    const first = await runDynamic(
      { service, llm, catalog: () => catalog },
      { kind: 'workspace', workspace: '/w' },
      input,
    );
    catalog.screen.mockImplementation(() => { throw new Error('catalog broke'); });
    const { llm: broken } = fakeLlm(['not json']);
    await expect(runDynamic(
      { service, llm: broken, catalog: () => catalog },
      { kind: 'workspace', workspace: '/w' },
      { ...input, prompt: '换问句', groupId: first.groupId },
      first.groupId,
    )).rejects.toThrow();
    const patch = commits.at(-1) as Array<{ patch: { groups: WatchlistDocument['groups'] } }>;
    const group = patch[0]?.patch.groups.find((one) => one.id === first.groupId);
    expect(group?.dynamic?.lastStatus).toBe('error');
    expect(group?.dynamic?.lastError).toContain('模型没有返回 JSON');
  });

  it('模型没有给出 SQL 时报可读错误', async () => {
    const { service } = fakeService();
    const { llm } = fakeLlm(['{}']);
    await expect(runDynamic(
      { service, llm, catalog: () => fakeCatalog() },
      { kind: 'workspace', workspace: '/w' },
      input,
    )).rejects.toThrow('模型没有返回 SQL');
  });
});

describe('动态分组的其它入口', () => {
  it('replaceGroupItems 只替换目标分组并保持 SQL 顺序', () => {
    const items = replaceGroupItems(DOC, 'g-dyn', [
      { venue: 'binance', ticker: 'A', market: 'spot' },
      { venue: 'tencent', ticker: 'B', name: ' 标的 B ' },
    ], 10);
    expect(items.map((item) => [item.groupId, item.venue, item.ticker, item.order, item.name])).toEqual([
      ['g-dyn', 'binance', 'A', 0, undefined],
      ['g-dyn', 'tencent', 'B', 1, '标的 B'],
    ]);
  });

  it('dynamicGroupId 每次不同', () => {
    expect(dynamicGroupId(1)).not.toBe(dynamicGroupId(1));
  });

  it('listModels 按 provider 聚合,单个 provider 失败不影响其它', async () => {
    const llm: LlmLike = {
      listProviders: () => [{ id: 'a', name: 'A' }, { id: 'b', name: 'B' }],
      listModels: async (provider) => provider === 'a'
        ? [{ id: 'm1', name: 'M1' }]
        : (() => { throw new Error('no key'); })(),
      stream: () => (async function* () {})(),
    };
    const models = await listModels(llm);
    expect(models).toEqual([{ provider: 'a', id: 'm1', name: 'M1' }]);
  });
});

interface Captured { status: number; body: unknown }
function response(): { res: dynamicRoute.DynamicResponseLike; captured: Captured } {
  const captured: Captured = { status: 0, body: undefined };
  const res: dynamicRoute.DynamicResponseLike = {
    statusCode: 0,
    setHeader: () => undefined,
    end: (body?: string) => {
      captured.status = res.statusCode;
      captured.body = body === undefined ? undefined : JSON.parse(body);
    },
  };
  return { res, captured };
}

function bodyRequest(body: unknown, path = '/dsh-invest-watchlist/dynamic/create', headers: Record<string, string> = { 'x-dsh-invest-session': 's' }): dynamicRoute.DynamicRequestLike {
  const text = JSON.stringify(body);
  return {
    url: `http://127.0.0.1:3099${path}`,
    method: 'POST',
    socket: { remoteAddress: '127.0.0.1' },
    headers,
    on(event: string, listener: (...args: unknown[]) => void) {
      if (event === 'data') queueMicrotask(() => listener(new TextEncoder().encode(text)));
      if (event === 'end') queueMicrotask(() => listener());
      return this;
    },
  };
}

describe('动态路由', () => {
  it('非本机拒绝;未知路径不处理', async () => {
    let res = response();
    expect(await dynamicRoute.handleDynamicRoute({
      url: '/dsh-invest-watchlist/dynamic/models', method: 'GET', socket: { remoteAddress: '10.0.0.1' },
    }, res.res, { service: fakeService().service })).toBe(true);
    expect(res.captured.status).toBe(403);

    res = response();
    expect(await dynamicRoute.handleDynamicRoute({
      url: '/dsh-invest/other', method: 'GET', socket: { remoteAddress: '127.0.0.1' },
    }, res.res, { service: fakeService().service })).toBe(false);
  });

  it('sources/candidates 路由已经删除', async () => {
    for (const path of ['/dynamic/sources', '/dynamic/candidates']) {
      const res = response();
      await dynamicRoute.handleDynamicRoute({
        url: `/dsh-invest-watchlist${path}`, method: 'GET', socket: { remoteAddress: '127.0.0.1' },
      }, res.res, { service: fakeService().service });
      expect(res.captured.status).toBe(404);
    }
  });

  it('models 返回模型与默认项', async () => {
    const res = response();
    const { llm } = fakeLlm([reply()]);
    await dynamicRoute.handleDynamicRoute(
      { url: '/dsh-invest-watchlist/dynamic/models', method: 'GET', socket: { remoteAddress: '127.0.0.1' } },
      res.res,
      { service: fakeService().service, llm, defaultModel: { provider: 'deepseek-account', model: 'deepseek-flash' } },
    );
    expect(res.captured.status).toBe(200);
    expect(res.captured.body).toMatchObject({ default: { provider: 'deepseek-account', id: 'deepseek-flash' } });
  });

  it('create 需要会话;缺会话给 400', async () => {
    const res = response();
    await dynamicRoute.handleDynamicRoute(bodyRequest(input, '/dsh-invest-watchlist/dynamic/create', {}), res.res, {
      service: fakeService().service, sessions: { get: () => undefined },
    });
    expect(res.captured.status).toBe(400);
    expect(res.captured.body).toMatchObject({ code: 'bad-scope' });
  });

  it('create 走会话作用域并返回 groupId', async () => {
    const { service } = fakeService();
    const { llm } = fakeLlm([reply()]);
    const res = response();
    await dynamicRoute.handleDynamicRoute(bodyRequest(input), res.res, {
      service,
      llm,
      catalog: () => fakeCatalog(),
      sessions: { get: () => ({ header: { cwd: '/w' } }) },
    });
    expect(res.captured.status).toBe(200);
    expect(typeof (res.captured.body as { groupId?: unknown }).groupId).toBe('string');
  });

  it('非法输入给 400', async () => {
    const res = response();
    await dynamicRoute.handleDynamicRoute(
      bodyRequest({ ...input, prompt: '' }),
      res.res,
      { service: fakeService().service, sessions: { get: () => ({ header: { cwd: '/w' } }) } },
    );
    expect(res.captured.status).toBe(400);
    expect(res.captured.body).toMatchObject({ code: 'bad-args' });
  });
});

describe('watchlist.dynamic 宿主动作', () => {
  it('create 用当前模型建组，run 让模型决定是否重跑已存 SQL', async () => {
    const { service, current } = fakeService();
    const catalog = fakeCatalog();
    const { llm, calls } = fakeLlm([
      reply(),
      JSON.stringify({ name: '动作组', reason: '结果正确' }),
    ]);
    const actions = createDynamicActions({
      deps: { service, llm, catalog: () => catalog },
      defaultModel: () => ({ provider: 'deepseek-account', model: 'deepseek-flash' }),
    });
    const create = actions.find((action) => action.name === 'watchlist.dynamic.create');
    const run = actions.find((action) => action.name === 'watchlist.dynamic.run');
    expect(create).toBeDefined();
    expect(run).toBeDefined();

    const created = await create!.run(
      { prompt: '成交额前 2 的标的', name: '动作组' },
      { cwd: '/w' },
    ) as {
      ok: boolean; groupId: string; name: string; sql: string; rowCount: number;
      truncated: boolean; itemCount: number;
    };
    expect(created).toMatchObject({
      ok: true,
      name: '动作组',
      sql: SQL,
      rowCount: 2,
      truncated: false,
      itemCount: 2,
    });
    expect(calls).toHaveLength(2);
    const group = current().groups.find((one) => one.id === created.groupId);
    expect(group?.dynamic?.prompt).toBe('成交额前 2 的标的');

    const before = calls.length;
    const refreshed = await run!.run({ groupId: created.groupId }, { cwd: '/w' }) as {
      groupId: string; rowCount: number; itemCount: number;
    };
    expect(refreshed).toMatchObject({ groupId: created.groupId, rowCount: 2, itemCount: 2, refreshMode: 'sql' });
    // 模型已在创建时决定只重跑 SQL，刷新不再调用模型。
    expect(calls).toHaveLength(before);
    expect(catalog.screen).toHaveBeenCalledTimes(2);
  });

  it('没有默认模型且未传 provider/model 时拒绝', async () => {
    const { service } = fakeService();
    const catalog = fakeCatalog();
    const { llm } = fakeLlm([reply()]);
    const actions = createDynamicActions({
      deps: { service, llm, catalog: () => catalog },
      defaultModel: () => undefined,
    });
    const create = actions.find((action) => action.name === 'watchlist.dynamic.create')!;
    await expect(create.run({ prompt: '成交额前 2 的标的' }, { cwd: '/w' })).rejects.toMatchObject({
      code: 'bad-args',
    });
  });

  it('run 拒绝非动态分组', async () => {
    const { service } = fakeService();
    const catalog = fakeCatalog();
    const { llm } = fakeLlm([reply()]);
    const actions = createDynamicActions({ deps: { service, llm, catalog: () => catalog } });
    const run = actions.find((action) => action.name === 'watchlist.dynamic.run')!;
    await expect(run.run({ groupId: 'g-default' }, { cwd: '/w' })).rejects.toMatchObject({
      code: 'bad-args',
    });
  });
});

describe('web 工具循环', () => {
  it('先调用 web_search，把结果回填后再生成 SQL', async () => {
    const { service } = fakeService();
    const catalog = fakeCatalog();
    const streamCalls: Array<Record<string, unknown>> = [];
    const llm: LlmLike = {
      listProviders: () => [],
      listModels: async () => [],
      stream: (options) => {
        streamCalls.push(options);
        const index = streamCalls.length;
        return (async function* () {
          if (index === 1) {
            yield {
              type: 'tool-call-delta', index: 0, id: 'call-1', name: 'web_search',
              argumentsDelta: '{"queries":["A股 市盈率"]}',
            };
            yield {
              type: 'block-end', index: 0,
              block: { type: 'tool-call', id: 'call-1', name: 'web_search', arguments: '{"queries":["A股 市盈率"]}' },
            };
            yield { type: 'finish', reason: { kind: 'tool-calls' } };
            return;
          }
          if (index === 2) {
            yield { type: 'text-delta', index: 0, text: reply() };
            yield { type: 'finish', reason: { kind: 'stop' } };
            return;
          }
          yield { type: 'text-delta', index: 0, text: JSON.stringify({ name: '网页辅助', reason: '用网页名单' }) };
          yield { type: 'finish', reason: { kind: 'stop' } };
        })();
      },
    };
    const web: WebLike = {
      search: vi.fn(async () => ({
        content: '低市盈率名单',
        sources: [{ url: 'https://a.test/pe', title: 'PE 榜单', summary: '600519 等' }],
        truncated: false,
      })),
      fetch: vi.fn(),
    };
    const result = await runDynamic(
      { service, llm, catalog: () => catalog, web },
      { kind: 'workspace', workspace: '/w' },
      input,
    );
    expect(web.search).toHaveBeenCalledWith(
      { query: 'A股 市盈率', maxResults: 5, llmProvider: 'deepseek-account' },
      undefined,
    );
    expect(streamCalls).toHaveLength(3);
    const second = streamCalls[1]!;
    expect((second['tools'] as Array<{ name: string }>).map((one) => one.name)).toEqual(['web_search', 'web_fetch']);
    const messages = second['messages'] as Array<{ role: string }>;
    expect(messages.some((message) => message.role === 'tool')).toBe(true);
    expect(JSON.stringify(messages)).toContain('https://a.test/pe');
    const group = result.document.groups.find((one) => one.id === result.groupId);
    expect(group?.dynamic?.sql).toBe(SQL);
  });
});
