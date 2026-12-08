// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 聊天页 header 的执行会话入口：绑定时出现、点击打开、订阅不可用时退回一次 HTTP。
 * @module tests/client/session-binding-chip
 */

import { describe, expect, test, vi, afterEach } from 'vitest';
import type { ExecutorSessionSummaryView } from 'dsh-invest-executor-api';
import type { InvestDataApi } from '../../src/client/data-api.ts';
import { createLocaleSource } from '../../src/client/locale-source.ts';
import { SessionBindingChip, openExecutorSession } from '../../src/client/components/session-binding-chip.tsx';
import { createPages } from '../../src/client/invest/pages.ts';
import type { SessionsSelectorLike } from '../../src/client/types.ts';
import { EXECUTOR_SESSION_PAGE } from '../../src/shared/pages.ts';
import { flush, mount } from './helpers/kit.ts';

/** 一条列表行。 */
function row(
  executorSessionId: string,
  createdAt: number,
  sessionIds: readonly string[] | undefined,
  title?: string,
): ExecutorSessionSummaryView {
  return {
    executorSessionId,
    createdAt,
    lastSeq: 1,
    ...(sessionIds === undefined ? {} : { sessionIds }),
    ...(title === undefined ? {} : { title }),
  };
}

/** dataset 订阅的替身。 */
interface FakeData {
  readonly api: InvestDataApi;
  emit(rows: unknown): void;
  fail(): void;
  down(): void;
  readonly dataset: string | undefined;
  readonly params: unknown;
  readonly stopped: boolean;
}

/**
 * 造一个能手动推帧/报错的 dataset 面。
 * @param onSubscribe - 记录订阅身份。
 * @returns 替身。
 */
function fakeData(onSubscribe?: (dataset: string, params: unknown) => void): FakeData {
  let data: ((event: { readonly data: unknown; readonly asOf: number }) => void) | undefined;
  let error: ((value: unknown) => void) | undefined;
  let status: ((value: 'live' | 'retrying' | 'down') => void) | undefined;
  let dataset: string | undefined;
  let params: unknown;
  let stopped = false;
  const api = {
    subscribe(nextDataset: string, nextParams: unknown, onData: typeof data, onError: typeof error, onStatus: typeof status) {
      dataset = nextDataset;
      params = nextParams;
      data = onData;
      error = onError;
      status = onStatus;
      onSubscribe?.(nextDataset, nextParams);
      return () => { stopped = true; };
    },
  } as unknown as InvestDataApi;
  return {
    api,
    emit(rows) { data?.({ data: rows, asOf: Date.now() }); },
    fail() { error?.({ code: 'upstream-error', message: 'x', retryable: true }); },
    down() { status?.('down'); },
    get dataset() { return dataset; },
    get params() { return params; },
    get stopped() { return stopped; },
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('SessionBindingChip', () => {
  test('没绑定就不画入口', () => {
    const data = fakeData();
    const mounted = mount(<SessionBindingChip sessionId="agent-1" data={data.api} localeSource={createLocaleSource()} />);
    expect(mounted.query('[data-testid="session-binding-chip"]')).toBeNull();
    mounted.unmount();
  });

  test('收到绑定后只画一个 icon，点击打开对应会话', async () => {
    const open = vi.fn();
    const data = fakeData();
    const mounted = mount(<SessionBindingChip sessionId="agent-1" data={data.api} localeSource={createLocaleSource()} open={open} />);
    expect(data.dataset).toBe('dsh-invest:executor-sessions');
    await flush(() => { data.emit([row('es_1', 10, ['agent-1'], 'BTC 模拟盘')]); });
    const chip = mounted.query('[data-testid="session-binding-chip"]') as HTMLElement;
    expect(chip.querySelectorAll('svg')).toHaveLength(1);
    expect(chip.textContent).toBe('');
    expect(chip.getAttribute('data-executor-session-id')).toBe('es_1');
    expect(chip.getAttribute('aria-label')).toBe('Open executor session: BTC 模拟盘');
    await flush(() => { chip.click(); });
    expect(open).toHaveBeenCalledWith('es_1', 'BTC 模拟盘');
    mounted.unmount();
    expect(data.stopped).toBe(true);
  });

  test('多条绑定时用最近创建的那条', async () => {
    const open = vi.fn();
    const data = fakeData();
    const mounted = mount(<SessionBindingChip sessionId="agent-1" data={data.api} localeSource={createLocaleSource()} open={open} />);
    await flush(() => { data.emit([row('es_old', 10, ['agent-1'], '旧'), row('es_new', 20, ['agent-1'], '新')]); });
    const chip = mounted.query('[data-testid="session-binding-chip"]') as HTMLElement;
    expect(chip.getAttribute('data-executor-session-id')).toBe('es_new');
    chip.click();
    expect(open).toHaveBeenCalledWith('es_new', '新');
    mounted.unmount();
  });

  test('没有标题时用执行方式当名字，不把原始 id 摆到 header 上', async () => {
    const data = fakeData();
    const mounted = mount(<SessionBindingChip sessionId="agent-1" data={data.api} localeSource={createLocaleSource()} />);
    await flush(() => {
      data.emit([{ executorSessionId: 'es_1', createdAt: 10, lastSeq: 1, sessionIds: ['agent-1'], mode: 'paper' }]);
    });
    const chip = mounted.query('[data-testid="session-binding-chip"]') as HTMLElement;
    expect(chip.getAttribute('aria-label')).toContain('Paper');
    expect(chip.getAttribute('aria-label')).not.toContain('es_1');
    mounted.unmount();
  });

  test('绑定消失后入口跟着消失', async () => {
    const data = fakeData();
    const mounted = mount(<SessionBindingChip sessionId="agent-1" data={data.api} localeSource={createLocaleSource()} />);
    await flush(() => { data.emit([row('es_1', 10, ['agent-1'], '会话')]); });
    expect(mounted.query('[data-testid="session-binding-chip"]')).not.toBeNull();
    await flush(() => { data.emit([row('es_1', 10, [], '会话')]); });
    expect(mounted.query('[data-testid="session-binding-chip"]')).toBeNull();
    mounted.unmount();
  });

  test('工作区随订阅带上（切会话后 hello 仍指向旧会话）', () => {
    const subscribe = vi.fn();
    const data = fakeData(subscribe);
    const useSessions: SessionsSelectorLike = (selector) =>
      selector({ byId: { 'agent-1': { cwd: '/tmp/ws' } } });
    const mounted = mount(
      <SessionBindingChip
        sessionId="agent-1"
        data={data.api}
        localeSource={createLocaleSource()}
        useSessions={useSessions}
      />,
    );
    expect(subscribe).toHaveBeenCalledWith('dsh-invest:executor-sessions', { workspace: '/tmp/ws' });
    mounted.unmount();
  });

  test('推送不可用时退回一次 HTTP 读取，并带上席位给的身份', async () => {
    const rows = [row('es_1', 10, ['agent-1'], 'HTTP 会话')];
    const fetchMock = vi.fn(async () => new Response(JSON.stringify(rows), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    }));
    vi.stubGlobal('fetch', fetchMock);
    const data = fakeData();
    const useSessions: SessionsSelectorLike = (selector) =>
      selector({ byId: { 'agent-1': { cwd: '/tmp/ws' } } });
    const mounted = mount(
      <SessionBindingChip
        sessionId="agent-1"
        data={data.api}
        localeSource={createLocaleSource()}
        useSessions={useSessions}
      />,
    );
    await flush(async () => { data.down(); });
    await flush(async () => { await Promise.resolve(); });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('/dsh-invest/executor-sessions');
    expect((init.headers as Record<string, string>)['x-dsh-invest-session']).toBe('agent-1');
    expect((init.headers as Record<string, string>)['x-dsh-invest-workspace']).toBe('/tmp/ws');
    await flush(() => { /* 等 then 链 */ });
    expect(mounted.query('[data-testid="session-binding-chip"]')?.getAttribute('aria-label')).toContain('HTTP 会话');
    mounted.unmount();
  });

  test('迟到的推送帧不会被更早发出的 HTTP 结果覆盖', async () => {
    const rows = [row('es_http', 10, ['agent-1'], 'HTTP')];
    let resolveFetch: ((value: Response) => void) | undefined;
    const fetchMock = vi.fn(() => new Promise<Response>((resolve) => { resolveFetch = resolve; }));
    vi.stubGlobal('fetch', fetchMock);
    const data = fakeData();
    const mounted = mount(<SessionBindingChip sessionId="agent-1" data={data.api} localeSource={createLocaleSource()} />);
    await flush(() => { data.down(); });
    await flush(() => { data.emit([row('es_push', 20, ['agent-1'], '推送')]); });
    resolveFetch?.(new Response(JSON.stringify(rows), { status: 200, headers: { 'content-type': 'application/json' } }));
    await flush(async () => { await Promise.resolve(); });
    expect(mounted.query('[data-testid="session-binding-chip"]')?.getAttribute('aria-label')).toContain('推送');
    mounted.unmount();
  });
});

describe('openExecutorSession', () => {
  test('打开投资 tab，把执行会话整页压进 tab 席位', () => {
    const openTab = vi.fn();
    const pages = createPages();
    pages.register({ kind: EXECUTOR_SESSION_PAGE, component: () => null });
    expect(openExecutorSession('es_1', 'BTC 模拟盘', { shell: { openTab }, pages })).toBe(true);
    expect(openTab).toHaveBeenCalledWith('dsh-invest');
    expect(pages.seat()).toBe('tab');
    expect(pages.stack()).toHaveLength(1);
    expect(pages.stack()[0]?.params).toEqual({ executorSessionId: 'es_1' });
    expect(pages.stack()[0]?.title).toBe('BTC 模拟盘');
  });

  test('同一页已经开着就不再压第二页', () => {
    const openTab = vi.fn();
    const pages = createPages();
    pages.register({ kind: EXECUTOR_SESSION_PAGE, component: () => null });
    openExecutorSession('es_1', undefined, { shell: { openTab }, pages });
    openExecutorSession('es_1', undefined, { shell: { openTab }, pages });
    expect(openTab).toHaveBeenCalledTimes(2);
    expect(pages.stack()).toHaveLength(1);
  });

  test('打不开右侧栏时不压页面栈', () => {
    const pages = createPages();
    pages.register({ kind: EXECUTOR_SESSION_PAGE, component: () => null });
    const warn = vi.fn();
    expect(openExecutorSession('es_1', undefined, {
      shell: { openTab: () => { throw new Error('no session surface is mounted'); } },
      pages,
      warn,
    })).toBe(false);
    expect(pages.stack()).toEqual([]);
    expect(warn).toHaveBeenCalled();
  });

  test('空 id 直接拒绝', () => {
    expect(openExecutorSession('   ', undefined, { shell: { openTab: vi.fn() }, pages: createPages() })).toBe(false);
  });
});
