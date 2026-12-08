// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
import { describe, expect, test, vi } from 'vitest';
import { createTestDetails } from '../helpers/detail-catalog.ts';
import { createDetailService } from '../../src/host/detail/service.ts';
import type { DetailSelection } from '../../src/host/detail/selection.ts';
import type {
  DetailPorts,
  DetailProvider,
  DetailQuery,
  DetailResult,
  NewsFeed,
} from '../../src/shared/detail.ts';
import type { WorkspaceHints } from '../../src/host/workspace.ts';

const query: DetailQuery = { venue: 'tencent', ticker: '600519', locale: 'zh' };

/** manifest 投影在 provider 上多带一个宿主私有声明；共享契约不认识它。 */
type TestProvider = DetailProvider & { readonly requiresApiKey?: boolean };

function provider(id: string, news: DetailProvider['news'], extra: Partial<TestProvider> = {}): TestProvider {
  return { id, label: { zh: id, en: id }, accepts: () => true, news, ...extra };
}

function ok(items: number): DetailResult<NewsFeed> {
  return {
    ok: true,
    data: { items: Array.from({ length: items }, (_, i) => ({
      id: `${i}`,
      title: `t${i}`,
      source: 's',
      publishedAt: i,
    })) },
    asOf: 10,
  };
}

function serviceOf(providers: readonly DetailProvider[], options: {
  now?: () => number;
  fetchJsonFor?: (hints: WorkspaceHints) => Promise<(url: string) => Promise<{ status: number; body: unknown }>>;
  selection?: DetailSelection;
} = {}) {
  const registry = createTestDetails();
  for (const item of providers) registry.register(item);
  let clock = 1_000;
  const now = options.now ?? (() => clock);
  return {
    registry,
    advance: (ms: number) => { clock += ms; },
    service: createDetailService({
      registry,
      fetchJsonFor: options.fetchJsonFor ?? (async () => async () => ({ status: 200, body: {} })),
      ...(options.selection === undefined ? {} : { selection: options.selection }),
      now,
      warn: () => {},
    }),
  };
}

describe('createDetailService', () => {
  test('首选成功：返回 source / asOf / fetchedAt', async () => {
    const news = vi.fn(async () => ok(2));
    const { service } = serviceOf([provider('a:news', news)]);
    const result = await service.read('news', query, {});
    expect(result).toMatchObject({
      ok: true,
      section: 'news',
      source: { id: 'a:news' },
      asOf: 10,
      fetchedAt: 1_000,
    });
    expect(news).toHaveBeenCalledTimes(1);
  });

  test('not-covered 回退到下一个 provider', async () => {
    const first = vi.fn(async (): Promise<DetailResult<NewsFeed>> => ({
      ok: false, code: 'not-covered', message: 'no',
    }));
    const second = vi.fn(async () => ok(1));
    const { service } = serviceOf([provider('a:first', first), provider('a:second', second)]);
    const result = await service.read('news', query, {});
    expect(result.ok).toBe(true);
    expect(first).toHaveBeenCalledTimes(1);
    expect(second).toHaveBeenCalledTimes(1);
  });

  test('全部 not-covered 返回 not-covered 且不可重试', async () => {
    const first = vi.fn(async (): Promise<DetailResult<NewsFeed>> => ({
      ok: false, code: 'not-covered', message: 'first',
    }));
    const second = vi.fn(async (): Promise<DetailResult<NewsFeed>> => ({
      ok: false, code: 'not-covered', message: 'second',
    }));
    const { service } = serviceOf([provider('a:first', first), provider('a:second', second)]);
    const result = await service.read('news', query, {});
    expect(result).toMatchObject({ ok: false, code: 'not-covered', retryable: false, message: 'second' });
  });

  test('not-covered + unavailable 全部失败 → not-covered，不把 unavailable 当结论', async () => {
    const first = vi.fn(async (): Promise<DetailResult<NewsFeed>> => ({
      ok: false, code: 'not-covered', message: 'no',
    }));
    const second = vi.fn(async (): Promise<DetailResult<NewsFeed>> => ({
      ok: false, code: 'unavailable', message: 'creds', retryable: true,
    }));
    const { service } = serviceOf([provider('a:first', first), provider('a:second', second)]);
    const result = await service.read('news', query, {});
    expect(result).toMatchObject({ ok: false, code: 'not-covered', retryable: false });
  });

  test('upstream-error 回退；全部失败返回记住的第一个非 not-covered', async () => {
    const first = vi.fn(async (): Promise<DetailResult<NewsFeed>> => ({
      ok: false, code: 'upstream-error', message: 'boom', retryable: true,
    }));
    const second = vi.fn(async (): Promise<DetailResult<NewsFeed>> => ({
      ok: false, code: 'not-covered', message: 'no',
    }));
    const { service } = serviceOf([provider('a:first', first), provider('a:second', second)]);
    const result = await service.read('news', query, {});
    expect(result).toMatchObject({ ok: false, code: 'upstream-error', retryable: true, message: 'boom' });
  });

  test('provider 注册后缓存失效：晚到的高优先级源不会被旧缓存挡住', async () => {
    const low = vi.fn(async (): Promise<DetailResult<NewsFeed>> => ok(1));
    const { service, registry } = serviceOf([provider('a:low', low)]);
    const first = await service.read('news', query, {});
    expect(first.ok && first.source.id).toBe('a:low');
    const high = vi.fn(async (): Promise<DetailResult<NewsFeed>> => ok(2));
    registry.register({ ...provider('a:high', high), priority: 10 });
    const second = await service.read('news', query, {});
    expect(second.ok && second.source.id).toBe('a:high');
    expect(high).toHaveBeenCalledTimes(1);
  });


  test('成功结果缓存 TTL；失败不缓存', async () => {
    const news = vi.fn(async () => ok(1));
    const { service, advance } = serviceOf([provider('a:news', news)]);
    await service.read('news', query, {});
    advance(1_000);
    await service.read('news', query, {});
    expect(news).toHaveBeenCalledTimes(1);
    advance(61_000);
    await service.read('news', query, {});
    expect(news).toHaveBeenCalledTimes(2);

    const failing = vi.fn(async (): Promise<DetailResult<NewsFeed>> => ({
      ok: false, code: 'upstream-error', message: 'x', retryable: true,
    }));
    const bad = serviceOf([provider('a:bad', failing)]);
    await bad.service.read('news', query, {});
    await bad.service.read('news', query, {});
    expect(failing).toHaveBeenCalledTimes(2);
  });

  test('同 key 并发只打一次 provider', async () => {
    let release!: (value: DetailResult<NewsFeed>) => void;
    const pending = new Promise<DetailResult<NewsFeed>>((resolve) => { release = resolve; });
    const news = vi.fn(() => pending);
    const { service } = serviceOf([provider('a:news', news)]);
    const first = service.read('news', query, {});
    const second = service.read('news', query, {});
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(news).toHaveBeenCalledTimes(1);
    release(ok(1));
    await expect(first).resolves.toMatchObject({ ok: true });
    await expect(second).resolves.toMatchObject({ ok: true });
  });

  test('缓存 key 含 locale / limit / cursor', async () => {
    const news = vi.fn(async () => ok(1));
    const { service } = serviceOf([provider('a:news', news)]);
    await service.read('news', query, {});
    await service.read('news', { ...query, locale: 'en' }, {});
    await service.read('news', { ...query, limit: 2, cursor: '2' }, {});
    expect(news).toHaveBeenCalledTimes(3);
  });

  test('fetchJsonFor 拒绝 → upstream-error 可重试', async () => {
    const news = vi.fn(async () => ok(1));
    const { service } = serviceOf([provider('a:news', news)], {
      fetchJsonFor: async () => { throw new Error('no config'); },
    });
    const result = await service.read('news', query, {});
    expect(result).toMatchObject({ ok: false, code: 'upstream-error', retryable: true });
    expect(news).not.toHaveBeenCalled();
  });

  test('缓存按工作区分开：A/B 各读一次，B 拿到 B 自己的出站端口', async () => {
    const bodies: unknown[] = [];
    const news = vi.fn(async (_q: DetailQuery, port: DetailPorts) => {
      const response = await port.fetchJson('https://example.test/news');
      bodies.push(response.body);
      return ok(1);
    });
    const { service } = serviceOf([provider('a:news', news)], {
      fetchJsonFor: async (hints) => async () => ({ status: 200, body: hints.workspace }),
    });
    await service.read('news', query, { workspace: 'AAA' });
    await service.read('news', query, { workspace: 'BBB' });
    expect(news).toHaveBeenCalledTimes(2);
    expect(bodies).toEqual(['AAA', 'BBB']);
  });

  test('缓存键含 cwd：动作面 A/B 两个 cwd 不复用', async () => {
    const bodies: unknown[] = [];
    const news = vi.fn(async (_q: DetailQuery, port: DetailPorts) => {
      const response = await port.fetchJson('https://example.test/news');
      bodies.push(response.body);
      return ok(1);
    });
    const { service } = serviceOf([provider('a:news', news)], {
      fetchJsonFor: async (hints) => async () => ({ status: 200, body: hints.cwd }),
    });
    // detail action 传的是 `{cwd}`（没有 workspace/sessionId）。
    await service.read('news', query, { cwd: '/ws/a' });
    await service.read('news', query, { cwd: '/ws/b' });
    expect(news).toHaveBeenCalledTimes(2);
    expect(bodies).toEqual(['/ws/a', '/ws/b']);
  });

  test('accepts 抛错不阻断其他 provider', async () => {
    const good = vi.fn(async () => ok(1));
    const { service } = serviceOf([
      provider('a:bad', async () => ok(1), { accepts: () => { throw new Error('bad'); } }),
      provider('a:good', good),
    ]);
    const result = await service.read('news', query, {});
    expect(result.ok).toBe(true);
    expect(good).toHaveBeenCalledTimes(1);
  });
});

describe('profile 合并（同一 section 的多个 provider 拼接）', () => {
  /** 一份最小简况：id 前缀 + 一段 facts。 */
  function doc(prefix: string, ids: readonly string[], asOf = 10): DetailResult<unknown> {
    return {
      ok: true,
      asOf,
      data: {
        title: `${prefix}标题`,
        sections: ids.map((id) => ({
          id,
          title: `${prefix}-${id}`,
          kind: 'facts' as const,
          facts: [{ label: 'L', value: prefix }],
        })),
      },
    };
  }

  function profile(id: string, result: () => Promise<DetailResult<unknown>>, priority?: number): DetailProvider {
    return {
      id,
      label: { zh: id, en: id },
      priority: priority ?? 100,
      accepts: () => true,
      // 这些用例故意返回宽形状的文档;合并服务只关心段落,类型窄化在这里没有意义。
      profile: vi.fn(result) as unknown as DetailProvider['profile'],
    };
  }

  test('按优先级拼接段落，主来源取第一个；同名 id 后者丢弃', async () => {
    const { service } = serviceOf([
      profile('a:f10', async () => doc('F10', ['overview', 'holders']), 100),
      profile('a:qa', async () => doc('QA', ['holders', 'qa'], 20), 120),
    ]);
    const result = await service.read('profile', query, {});
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const data = result.data as { title: string; sections: Array<{ id: string; title: string }> };
    expect(result.source.id).toBe('a:f10');
    expect(data.title).toBe('F10标题');
    expect(data.sections.map((one) => one.id)).toEqual(['overview', 'holders', 'qa']);
    // 后者的 holders 被丢掉，保留的是前者的。
    expect(data.sections.find((one) => one.id === 'holders')?.title).toBe('F10-holders');
  });

  test('结构化 prediction 事实随主来源保留', async () => {
    const first = vi.fn(async (): Promise<DetailResult<unknown>> => ({
      ok: true,
      asOf: 10,
      data: {
        title: 'T',
        sections: [],
        prediction: { endDate: 1_800_000_000_000, closed: false },
      },
    }));
    const second = vi.fn(async (): Promise<DetailResult<unknown>> => ({
      ok: true,
      asOf: 11,
      data: { title: 'U', sections: [] },
    }));
    const { service } = serviceOf([
      profile('a:poly', first, 100),
      profile('a:other', second, 120),
    ]);
    const result = await service.read('profile', query, {});
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.data).toMatchObject({
      title: 'T',
      prediction: { endDate: 1_800_000_000_000, closed: false },
    });
  });

  test('第二个源失败不影响合并；第一个源的 warnings 保留', async () => {
    const first = vi.fn(async (): Promise<DetailResult<unknown>> => ({
      ok: true,
      asOf: 10,
      data: { title: 'T', sections: [], warnings: ['净值读取失败'] },
    }));
    const second = vi.fn(async (): Promise<DetailResult<unknown>> => ({
      ok: false, code: 'upstream-error', message: 'boom', retryable: true,
    }));
    const { service } = serviceOf([
      profile('a:f10', first, 100),
      profile('a:qa', second, 120),
    ]);
    const result = await service.read('profile', query, {});
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.data).toMatchObject({ title: 'T', warnings: ['净值读取失败'] });
  });

  test('全部失败返回可重试错误，不是空文档', async () => {
    const { service } = serviceOf([
      profile('a:f10', async () => ({ ok: false, code: 'upstream-error', message: 'boom', retryable: true }), 100),
    ]);
    const result = await service.read('profile', query, {});
    expect(result).toMatchObject({ ok: false, code: 'upstream-error', retryable: true });
  });

  test('news 仍是回退链：第一个成功就返回，第二个不再调用', async () => {
    const first = vi.fn(async () => ok(1));
    const second = vi.fn(async () => ok(2));
    const { service } = serviceOf([provider('a:one', first), provider('a:two', second, { priority: 120 })]);
    const result = await service.read('news', query, {});
    expect(result.ok).toBe(true);
    expect(first).toHaveBeenCalledTimes(1);
    expect(second).not.toHaveBeenCalled();
  });
});

describe('createDetailService 场景选择', () => {
  test('按仲裁器顺序尝试，两条尝试都记账，成功源设现任', async () => {
    const order = vi.fn(() => ['b:news', 'a:news']);
    const record = vi.fn();
    const setIncumbent = vi.fn();
    const selection: DetailSelection = { order, record, setIncumbent };
    const first = vi.fn(async () => ok(1));
    const second = vi.fn(async (): Promise<DetailResult<NewsFeed>> => ({
      ok: false, code: 'upstream-error', message: 'boom', retryable: true,
    }));
    const { service } = serviceOf(
      [provider('a:news', first), provider('b:news', second)],
      { selection },
    );
    const result = await service.read('news', query, { workspace: '/ws/a' });
    expect(result.ok).toBe(true);
    expect(result.ok && result.source.id).toBe('a:news');
    expect(order).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'detail:news', version: 1 }),
      [{ source: 'a:news', order: 0 }, { source: 'b:news', order: 1 }],
      expect.objectContaining({ topic: expect.stringContaining('/ws/a') }),
    );
    expect(record).toHaveBeenCalledTimes(2);
    expect(record.mock.calls[0]?.[2]).toMatchObject({ outcome: 'error', code: 'upstream-error' });
    expect(record.mock.calls[1]?.[2]).toMatchObject({ outcome: 'ok' });
    expect(setIncumbent).toHaveBeenCalledWith(expect.stringContaining('detail:news'), 'a:news');
  });

  test('平面由候选自报：scene id 带平面，样本记在同一个平面下', async () => {
    const order = vi.fn(() => ['a:news', 'b:news']);
    const record = vi.fn();
    const selection: DetailSelection = { order, record, setIncumbent: () => {} };
    const first = vi.fn(async () => ok(1));
    const second = vi.fn(async () => ok(1));
    const { service } = serviceOf([
      provider('a:news', first, { planes: ['stock:cn', 'stock:us'], planeOf: () => 'stock:us' }),
      provider('b:news', second, { planes: ['stock:us'] }),
    ], { selection });
    await service.read('news', { venue: 'fmp', ticker: 'AAPL', locale: 'zh' }, {});
    expect(order).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'detail:news:stock:us' }),
      expect.any(Array),
      expect.any(Object),
    );
    expect(record.mock.calls[0]?.[0]).toMatchObject({ id: 'detail:news:stock:us' });
    expect(record.mock.calls[0]?.[1]).toBe('a:news');
  });

  test('平面未知时回落到未分平面的旧 id', async () => {
    const order = vi.fn(() => ['a:news']);
    const selection: DetailSelection = { order, record: () => {}, setIncumbent: () => {} };
    const { service } = serviceOf([provider('a:news', async () => ok(1))], { selection });
    await service.read('news', query, {});
    expect(order).not.toHaveBeenCalled();
  });

  test('not-covered 进样本但不发 failover', async () => {
    const order = vi.fn(() => ['a:news', 'b:news']);
    const record = vi.fn();
    const failover = vi.fn();
    const selection: DetailSelection = { order, record, setIncumbent: () => {}, failover };
    const first = vi.fn(async (): Promise<DetailResult<NewsFeed>> => ({
      ok: false, code: 'not-covered', message: 'no',
    }));
    const second = vi.fn(async () => ok(1));
    const { service } = serviceOf(
      [provider('a:news', first), provider('b:news', second)],
      { selection },
    );
    const result = await service.read('news', query, {});
    expect(result.ok).toBe(true);
    expect(record).toHaveBeenCalledTimes(2);
    expect(record.mock.calls[0]?.[2]).toMatchObject({ outcome: 'error', code: 'not-covered' });
    expect(record.mock.calls[1]?.[2]).toMatchObject({ outcome: 'ok' });
    expect(failover).not.toHaveBeenCalled();
  });

  test('unavailable 进样本但不发 failover', async () => {
    const order = vi.fn(() => ['a:news', 'b:news']);
    const record = vi.fn();
    const failover = vi.fn();
    const selection: DetailSelection = { order, record, setIncumbent: () => {}, failover };
    const first = vi.fn(async (): Promise<DetailResult<NewsFeed>> => ({
      ok: false, code: 'unavailable', message: 'key', retryable: true,
    }));
    const second = vi.fn(async () => ok(1));
    const { service } = serviceOf(
      [provider('a:news', first), provider('b:news', second)],
      { selection },
    );
    const result = await service.read('news', query, {});
    expect(result.ok).toBe(true);
    expect(record).toHaveBeenCalledTimes(2);
    expect(record.mock.calls[0]?.[2]).toMatchObject({ outcome: 'error', code: 'unavailable' });
    expect(record.mock.calls[1]?.[2]).toMatchObject({ outcome: 'ok' });
    expect(failover).not.toHaveBeenCalled();
  });

  test('upstream-error 仍记账，并从失败源发 failover', async () => {
    const order = vi.fn(() => ['a:news', 'b:news']);
    const record = vi.fn();
    const failover = vi.fn();
    const selection: DetailSelection = { order, record, setIncumbent: () => {}, failover };
    const first = vi.fn(async (): Promise<DetailResult<NewsFeed>> => ({
      ok: false, code: 'upstream-error', message: 'boom', retryable: true,
    }));
    const second = vi.fn(async () => ok(1));
    const { service } = serviceOf(
      [provider('a:news', first), provider('b:news', second)],
      { selection },
    );
    const result = await service.read('news', query, {});
    expect(result.ok).toBe(true);
    expect(record).toHaveBeenCalledTimes(2);
    expect(record.mock.calls[0]?.[2]).toMatchObject({ outcome: 'error', code: 'upstream-error' });
    expect(failover).toHaveBeenCalledWith(
      expect.stringContaining('detail:news'),
      'a:news',
      'b:news',
      'upstream-error',
    );
  });

  test('缓存命中不记账', async () => {
    const record = vi.fn();
    const selection: DetailSelection = {
      order: (_plane, sources) => sources.map((one) => one.source),
      record,
      setIncumbent: () => {},
    };
    const news = vi.fn(async () => ok(1));
    const { service } = serviceOf([provider('a:news', news)], { selection });
    await service.read('news', query, {});
    const afterFirst = record.mock.calls.length;
    await service.read('news', query, {});
    expect(record.mock.calls.length).toBe(afterFirst);
    expect(news).toHaveBeenCalledTimes(1);
  });

  test('profile 合并式不进入场景选择', async () => {
    const order = vi.fn(() => []);
    const record = vi.fn();
    const selection: DetailSelection = { order, record, setIncumbent: () => {} };
    const profile: DetailProvider['profile'] = async () => ({
      ok: true, asOf: 1, data: { title: 't', sections: [] },
    });
    const { service } = serviceOf([{ ...provider('a:p', undefined), profile }], { selection });
    const result = await service.read('profile', query, {});
    expect(result.ok).toBe(true);
    expect(order).not.toHaveBeenCalled();
    expect(record).not.toHaveBeenCalled();
  });
});

describe('createDetailService 载荷校验', () => {
  test('形状不对的载荷记 malformed、不缓存、不返回成功', async () => {
    const record = vi.fn();
    const selection = {
      order: (_plane: unknown, sources: readonly { source: string }[]) => sources.map((one) => one.source),
      record,
      setIncumbent: () => {},
    } as unknown as DetailSelection;
    const bad = vi.fn(async (): Promise<DetailResult<NewsFeed>> => ({
      ok: true, asOf: 1, data: { items: [{ id: 'x' }] } as unknown as NewsFeed,
    }));
    const { service } = serviceOf([provider('a:news', bad)], { selection });
    const result = await service.read('news', query, {});
    expect(result).toMatchObject({ ok: false, code: 'upstream-error' });
    expect(result.ok ? '' : result.message).toContain('载荷校验失败');
    expect(record).toHaveBeenCalledTimes(1);
    expect(record.mock.calls[0]?.[2]).toMatchObject({ outcome: 'malformed', code: 'malformed' });
    // 失败不写缓存：第二次仍然问上游。
    await service.read('news', query, {});
    expect(bad).toHaveBeenCalledTimes(2);
  });
});
