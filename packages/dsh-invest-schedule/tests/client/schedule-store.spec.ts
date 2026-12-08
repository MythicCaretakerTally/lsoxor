// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/** 任务目录：SSE 直接带整份目录，浏览器不再重读。 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ScheduleApi } from '../../src/client/api.ts';
import { ScheduleStore } from '../../src/client/store.ts';
import { ACTIVE } from './fixtures.ts';

/** 只实现 store 用到的面。 */
class FakeEventSource {
  static latest: FakeEventSource;
  readonly listeners = new Map<string, (event: MessageEvent) => void>();
  onopen: (() => void) | undefined;
  onerror: (() => void) | undefined;
  closed = false;

  constructor(readonly url: string) {
    FakeEventSource.latest = this;
  }

  addEventListener(type: string, listener: (event: MessageEvent) => void): void {
    this.listeners.set(type, listener);
  }

  close(): void {
    this.closed = true;
  }

  emit(type: string, data: string): void {
    this.listeners.get(type)?.({ data } as MessageEvent);
  }
}

function apiOf() {
  const list = vi.fn(async () => ({
    ok: true as const,
    value: { tasks: [], handlers: [], sources: [], declared: [], storage: true },
  }));
  return { list, api: { list } as unknown as ScheduleApi };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('ScheduleStore SSE', () => {
  it('changed 带整份目录时直接替换快照，不再发 HTTP', async () => {
    vi.stubGlobal('EventSource', FakeEventSource);
    const { api, list } = apiOf();
    const store = new ScheduleStore(api);
    store.start();
    await Promise.resolve();
    await Promise.resolve();
    expect(list).toHaveBeenCalledTimes(1);

    FakeEventSource.latest.emit('changed', JSON.stringify({
      ok: true,
      value: { tasks: [ACTIVE], handlers: [], sources: [], declared: [], storage: true },
    }));
    expect(store.getSnapshot().tasks.map((task) => task.id)).toEqual(['task-1']);
    expect(list).toHaveBeenCalledTimes(1);

    store.dispose();
    expect(FakeEventSource.latest.closed).toBe(true);
  });

  it('老宿主的空 data 退回一次重读', async () => {
    vi.stubGlobal('EventSource', FakeEventSource);
    const { api, list } = apiOf();
    const store = new ScheduleStore(api);
    store.start();
    await Promise.resolve();
    await Promise.resolve();
    expect(list).toHaveBeenCalledTimes(1);

    FakeEventSource.latest.emit('changed', '{}');
    await Promise.resolve();
    await Promise.resolve();
    expect(list).toHaveBeenCalledTimes(2);
    store.dispose();
  });
});
