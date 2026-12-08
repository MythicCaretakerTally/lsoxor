/**
 * WS 端点解析：桌面 carrier 的 `__DSH_TRANSPORT__.streamBaseUrl` 优先于
 * `location.host` —— 页面在 `dsh-app://app` 下时后者是 `app`，连不上宿主。
 */

import { afterEach, describe, expect, it } from 'vitest';
import { wsUrlOf } from '../../src/client/ws-url.ts';

/** 测试用的 carrier 全局。 */
function setTransport(value: unknown): void {
  (globalThis as { __DSH_TRANSPORT__?: unknown }).__DSH_TRANSPORT__ = value;
}

afterEach(() => {
  delete (globalThis as { __DSH_TRANSPORT__?: unknown }).__DSH_TRANSPORT__;
});

describe('wsUrlOf', () => {
  it('有 streamBaseUrl 时用它（http → ws，https → wss）', () => {
    setTransport({ streamBaseUrl: 'http://127.0.0.1:50144' });
    expect(wsUrlOf('/dsh-invest/mux')).toBe('ws://127.0.0.1:50144/dsh-invest/mux');
    setTransport({ streamBaseUrl: 'https://host.example' });
    expect(wsUrlOf('/dsh-invest/mux')).toBe('wss://host.example/dsh-invest/mux');
  });

  it('没有 carrier 全局时回落到同源', () => {
    expect(wsUrlOf('/dsh-invest/mux')).toBe(`ws://${location.host}/dsh-invest/mux`);
    setTransport({ streamBaseUrl: '' });
    expect(wsUrlOf('/dsh-invest/mux')).toBe(`ws://${location.host}/dsh-invest/mux`);
  });

  it('相对路径也按绝对路径拼，不叠在页面目录上', () => {
    setTransport({ streamBaseUrl: 'http://127.0.0.1:50144' });
    expect(wsUrlOf('dsh-invest/mux')).toBe('ws://127.0.0.1:50144/dsh-invest/mux');
  });
});
