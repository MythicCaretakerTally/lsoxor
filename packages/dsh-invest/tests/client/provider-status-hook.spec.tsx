// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * `/provider-status` 的读取缓存：同一请求身份内复用，切会话/工作区后重读。
 *
 * `inUse` 统计的是当前会话所在工作区的图库与自选，缓存不带上身份就会把上一个
 * 工作区的用量显示在 B 的数据源管理板上。
 * @module tests/client/provider-status-hook
 */

import { createElement, type ReactElement } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { readProviderStatus, useProviderStatus } from '../../src/client/provider-status-hook.ts';
import type { ProviderStatusApi } from '../../src/client/provider-status-api.ts';
import type { ProviderStatusList } from '../../src/shared/provider-status.ts';
import { setRequestWorkspace, setSessionId } from '../../src/client/session.ts';
import { flush, mount } from './helpers/kit.ts';

/** 一份最小状态表。 */
function statusList(): ProviderStatusList {
  return {
    revision: 1,
    providers: [],
    errors: [],
  };
}

/** 记录读取次数的客户端。 */
function countingApi(): { readonly api: ProviderStatusApi; readonly calls: string[] } {
  const calls: string[] = [];
  return {
    calls,
    api: {
      list: async () => {
        calls.push('list');
        return statusList();
      },
    },
  };
}

/** 挂一个只报告状态的探针。 */
function Probe({ api }: { readonly api: ProviderStatusApi }): ReactElement {
  const { status } = useProviderStatus(api);
  return createElement('span', { 'data-state': status.state }, status.state);
}

afterEach(() => {
  setSessionId(undefined);
  setRequestWorkspace(undefined);
});

describe('readProviderStatus', () => {
  it('同一身份内复用，切会话后重读', async () => {
    const { api, calls } = countingApi();
    setSessionId('session-a');
    setRequestWorkspace('/ws/a');
    await readProviderStatus(api);
    await readProviderStatus(api);
    expect(calls).toHaveLength(1);

    setSessionId('session-b');
    setRequestWorkspace('/ws/b');
    await readProviderStatus(api);
    expect(calls).toHaveLength(2);
  });

  it('同一会话、工作区晚到也重读', async () => {
    const { api, calls } = countingApi();
    setSessionId('session-a');
    await readProviderStatus(api);
    setRequestWorkspace('/ws/a');
    await readProviderStatus(api);
    expect(calls).toHaveLength(2);
  });
});

describe('useProviderStatus', () => {
  it('挂载期间切会话就地重读', async () => {
    setSessionId('session-a');
    setRequestWorkspace('/ws/a');
    const { api, calls } = countingApi();
    const view = mount(createElement(Probe, { api }));
    await flush(() => {});
    expect(calls).toHaveLength(1);

    await flush(() => {
      setSessionId('session-b');
      setRequestWorkspace('/ws/b');
    });
    await flush(() => {});
    expect(calls).toHaveLength(2);
    expect(view.query('[data-state="ready"]')).not.toBeNull();
    view.unmount();
  });
});
