// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 自选变更推送：作用域线索、帧/状态映射与没有端口时的回退。
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import type { InvestWatchlistDocumentApi } from 'dsh-invest/client/service';
import { createWatchlistChanges } from '../../src/client/changes.ts';

/** 可编程的文档订阅面。 */
function fakeDocumentApi(handle: boolean = true) {
  const state = {
    options: undefined as { scope?: 'global'; workspace?: string } | undefined,
    handlers: undefined as {
      onDocument(frame: unknown, meta: unknown): void;
      onStatus?(status: string): void;
      onError?(code: string, message: string): void;
    } | undefined,
    stop: vi.fn(),
  };
  const api: InvestWatchlistDocumentApi = {
    subscribe(options, handlers) {
      state.options = options;
      state.handlers = handlers as never;
      return handle ? { stop: state.stop, refresh: () => undefined } : undefined;
    },
  };
  return { api, state };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('createWatchlistChanges', () => {
  it('没有 watchlistDocument 能力时返回 undefined（store 继续轮询）', () => {
    expect(createWatchlistChanges({ scope: 'workspace' })).toBeUndefined();
  });

  it('工作区带上 workspace；全局只带 scope=global', () => {
    const { api, state } = fakeDocumentApi();
    createWatchlistChanges({ document: api, scope: 'workspace', workspace: '/w/x' })!
      .subscribe(() => undefined);
    expect(state.options).toEqual({ workspace: '/w/x' });

    createWatchlistChanges({ document: api, scope: 'global' })!.subscribe(() => undefined);
    expect(state.options).toEqual({ scope: 'global' });
  });

  it('onDocument 触发刷新；down/error 报 down，其他状态报 live', () => {
    const { api, state } = fakeDocumentApi();
    const onChange = vi.fn();
    const statuses: string[] = [];
    createWatchlistChanges({ document: api, scope: 'global' })!
      .subscribe(onChange, (status) => statuses.push(status));
    state.handlers?.onDocument({}, {});
    expect(onChange).toHaveBeenCalledTimes(1);
    state.handlers?.onStatus?.('live');
    state.handlers?.onStatus?.('retrying');
    state.handlers?.onStatus?.('down');
    state.handlers?.onError?.('upstream-error', 'x');
    expect(statuses).toEqual(['live', 'live', 'down', 'down']);
  });

  it('端口没装上（subscribe 返回 undefined）时报 down，stop 会调用句柄', () => {
    const first = fakeDocumentApi(false);
    const statuses: string[] = [];
    createWatchlistChanges({ document: first.api, scope: 'global' })!
      .subscribe(() => undefined, (status) => statuses.push(status));
    expect(statuses).toEqual(['down']);

    const second = fakeDocumentApi(true);
    const stop = createWatchlistChanges({ document: second.api, scope: 'global' })!
      .subscribe(() => undefined);
    stop();
    expect(second.state.stop).toHaveBeenCalledTimes(1);
  });
});
