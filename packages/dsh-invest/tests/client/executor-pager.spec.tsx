// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
import { afterEach, describe, expect, test, vi } from 'vitest';
import type { ReactElement } from 'react';
import { useExecutorPager, type ExecutorPageFetcher } from '../../src/client/executor-pager.ts';
import type { ExecutorInfo } from '../../src/client/trading-api.ts';
import { flush, mount } from './helpers/kit.ts';

const executor = (id: string): ExecutorInfo => ({ id, modes: ['paper'] });

function Probe({ fetchPage }: { readonly fetchPage: ExecutorPageFetcher }): ReactElement {
  const pager = useExecutorPager(fetchPage, { pageSize: 2 });
  return (
    <div>
      <span data-testid="ids">{pager.executors.map((row) => row.id).join(',')}</span>
      <span data-testid="has-next">{String(pager.hasNext)}</span>
      <span data-testid="error">{pager.error ?? ''}</span>
      <button type="button" data-testid="more" onClick={pager.loadMore} />
    </div>
  );
}

afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe('useExecutorPager', () => {
  test('loads the first page, prefetches the next, and consumes it on loadMore', async () => {
    // 让空闲预取同步跑掉，避免测试等 200ms。
    vi.stubGlobal('requestIdleCallback', (callback: () => void) => { callback(); return 1; });
    const fetchPage = vi.fn(async (options: { cursor?: string }) => options.cursor === undefined
      ? { executors: [executor('a'), executor('b')], hasNext: true, nextCursor: 'b' }
      : { executors: [executor('c')], hasNext: false });
    const view = mount(<Probe fetchPage={fetchPage as never} />);
    await flush(() => {});
    expect(view.query('[data-testid="ids"]')?.textContent).toBe('a,b');
    expect(view.query('[data-testid="has-next"]')?.textContent).toBe('true');
    // 第一页之后已经预取了 cursor=b 的下一页。
    expect(fetchPage).toHaveBeenCalledTimes(2);
    expect(fetchPage.mock.calls[1]?.[0]).toMatchObject({ cursor: 'b', limit: 2 });

    await flush(() => { (view.query('[data-testid="more"]') as HTMLButtonElement).click(); });
    await flush(() => {});
    expect(view.query('[data-testid="ids"]')?.textContent).toBe('a,b,c');
    expect(view.query('[data-testid="has-next"]')?.textContent).toBe('false');
    // 预取页被消费，没有为这一页再打一枪。
    expect(fetchPage).toHaveBeenCalledTimes(2);
    view.unmount();
  });

  test('surfaces a failed page and keeps the loaded rows', async () => {
    vi.stubGlobal('requestIdleCallback', (callback: () => void) => { callback(); return 1; });
    const fetchPage = vi.fn(async (options: { cursor?: string }) => {
      if (options.cursor === undefined) return { executors: [executor('a')], hasNext: true, nextCursor: 'a' };
      throw new Error('offline');
    });
    const view = mount(<Probe fetchPage={fetchPage as never} />);
    await flush(() => {});
    await flush(() => { (view.query('[data-testid="more"]') as HTMLButtonElement).click(); });
    await flush(() => {});
    expect(view.query('[data-testid="ids"]')?.textContent).toBe('a');
    expect(view.query('[data-testid="error"]')?.textContent).toBe('offline');
    view.unmount();
  });
});
