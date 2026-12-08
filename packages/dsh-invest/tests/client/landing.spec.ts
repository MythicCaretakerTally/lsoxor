// free signals: https://194-242-56-10.sslip.io/m/gh
import { afterEach, describe, expect, it, vi } from 'vitest';
import { adoptLandingPath, type LandingSession, type LandingStorage } from '../../src/client/landing.ts';
import { setSessionId } from '../../src/client/session.ts';

afterEach(() => { setSessionId(undefined); });

/** 最小的壳替身：路径变化会通知订阅者。 */
function fakeShell(initial: string) {
  let current = initial;
  const listeners = new Set<() => void>();
  return {
    getSnapshot: () => ({ path: current }),
    setPath(next: string) {
      if (next === current) return;
      current = next;
      for (const listener of [...listeners]) listener();
    },
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    get path() { return current; },
  };
}

/** 导航表替身：`register` 模拟插件晚注册。 */
function fakeNav(ids: Array<string | { id: string; order?: number }>) {
  const entries = ids.map((one) => (typeof one === 'string' ? { id: one } : { ...one }));
  const listeners = new Set<() => void>();
  return {
    list: () => [...entries].sort((a, b) => (a.order ?? 0) - (b.order ?? 0)),
    has: (id: string) => entries.some((entry) => entry.id === id),
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    register(id: string | { id: string; order?: number }) {
      entries.push(typeof id === 'string' ? { id } : { ...id });
      for (const listener of [...listeners]) listener();
    },
  };
}

/** 会话面替身：`set` 同步通知，模拟宿主切 agent session。 */
function fakeSession(initial: string | undefined): LandingSession & { set(next: string | undefined): void } {
  let current = initial;
  const listeners = new Set<() => void>();
  return {
    current: () => current,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    set(next: string | undefined) {
      if (next === current) return;
      current = next;
      for (const listener of [...listeners]) listener();
    },
  };
}

/** 按 agent session 分桶的内存存储（模拟 localStorage 的分片键）。 */
function scopedStorage(initial: Record<string, string> = {}) {
  const buckets = new Map(Object.entries(initial));
  const writes: Array<{ sessionId: string | undefined; path: string }> = [];
  const storage: LandingStorage = {
    read: (sessionId) => buckets.get(sessionId ?? ''),
    write: (sessionId, path) => {
      writes.push({ sessionId, path });
      buckets.set(sessionId ?? '', path);
    },
  };
  return { storage, writes, buckets };
}

/** 旧签名 `write(path)` 的存储替身，保留给「只看写没写」的用例。 */
function recordingStorage(read: (sessionId: string | undefined) => string | undefined) {
  const writes: string[] = [];
  const storage: LandingStorage = {
    read,
    write: (_sessionId, path) => { writes.push(path); },
  };
  return { storage, writes };
}

describe('默认落点', () => {
  it('没有存过路径时落到导航第一项（home）', () => {
    const shell = fakeShell('chart');
    const { storage, writes } = recordingStorage(() => undefined);
    adoptLandingPath({ shell, nav: fakeNav(['home', 'chart']), storage });
    expect(shell.path).toBe('home');
    expect(writes).toEqual(['home']);
  });

  it('存过的路径仍注册时优先于第一项', () => {
    const shell = fakeShell('chart');
    const { storage } = recordingStorage(() => 'chart');
    adoptLandingPath({ shell, nav: fakeNav(['home', 'chart']), storage });
    expect(shell.path).toBe('chart');
  });

  it('存过的路径不存在时回退第一项', () => {
    const shell = fakeShell('chart');
    const { storage } = recordingStorage(() => 'gone');
    adoptLandingPath({ shell, nav: fakeNav(['home', 'chart']), storage });
    expect(shell.path).toBe('home');
  });

  it('chart 先注册、更靠前的 home 后注册时改落 home', () => {
    const shell = fakeShell('chart');
    const nav = fakeNav([{ id: 'chart', order: 10 }]);
    const { storage } = recordingStorage(() => undefined);
    adoptLandingPath({ shell, nav, storage });
    expect(shell.path).toBe('chart');
    nav.register({ id: 'home', order: 0 });
    expect(shell.path).toBe('home');
  });

  it('首页比壳晚注册时，注册后补落点', () => {
    const shell = fakeShell('chart');
    const nav = fakeNav([]);
    const { storage } = recordingStorage(() => undefined);
    adoptLandingPath({ shell, nav, storage });
    expect(shell.path).toBe('chart');
    nav.register('home');
    expect(shell.path).toBe('home');
  });

  it('显式导航不被覆盖，之后的切换才持久化', () => {
    const shell = fakeShell('watchlist');
    const { storage, writes } = recordingStorage(() => undefined);
    adoptLandingPath({ shell, nav: fakeNav(['home', 'chart']), storage });
    expect(shell.path).toBe('watchlist');
    expect(writes).toEqual([]);
    shell.setPath('chart');
    expect(writes).toEqual(['chart']);
  });

  it('存过的页面比第一个页面晚注册时，补落到存过的那页', () => {
    const shell = fakeShell('chart');
    const nav = fakeNav([{ id: 'chart', order: 10 }]);
    const { storage, writes } = recordingStorage(() => 'watchlist');
    adoptLandingPath({ shell, nav, storage });
    // 自选插件还没注册：先显示 chart，但不能把它写回去。
    expect(shell.path).toBe('chart');
    expect(writes).toEqual([]);
    nav.register({ id: 'watchlist', order: 20 });
    expect(shell.path).toBe('watchlist');
    expect(writes).toEqual(['watchlist']);
  });

  it('补落存过的页面时，不被更靠前的新页面抢走', () => {
    const shell = fakeShell('chart');
    const nav = fakeNav([{ id: 'chart', order: 10 }]);
    const { storage } = recordingStorage(() => 'watchlist');
    adoptLandingPath({ shell, nav, storage });
    nav.register({ id: 'home', order: 0 });
    expect(shell.path).toBe('home');
    nav.register({ id: 'watchlist', order: 20 });
    expect(shell.path).toBe('watchlist');
  });

  it('用户先自己切页后，晚注册的存过页面不再抢', () => {
    const shell = fakeShell('chart');
    const nav = fakeNav([{ id: 'chart', order: 10 }]);
    const { storage, writes } = recordingStorage(() => 'watchlist');
    adoptLandingPath({ shell, nav, storage });
    shell.setPath('strategy');
    expect(writes).toEqual(['strategy']);
    nav.register({ id: 'watchlist', order: 20 });
    expect(shell.path).toBe('strategy');
    expect(writes).toEqual(['strategy']);
  });

  it('存过的页面一直没注册时落第一项，且不覆盖记录', () => {
    const shell = fakeShell('chart');
    const { storage, writes } = recordingStorage(() => 'gone');
    adoptLandingPath({ shell, nav: fakeNav(['home', 'chart']), storage });
    expect(shell.path).toBe('home');
    expect(writes).toEqual([]);
  });

  it('storage 读抛错等同没有记录', () => {
    const shell = fakeShell('chart');
    const { storage } = recordingStorage(() => { throw new Error('denied'); });
    adoptLandingPath({ shell, nav: fakeNav(['home', 'chart']), storage });
    expect(shell.path).toBe('home');
  });

  it('dispose 之后不再写', () => {
    const shell = fakeShell('chart');
    const write = vi.fn();
    const storage: LandingStorage = { read: () => undefined, write };
    const dispose = adoptLandingPath({ shell, nav: fakeNav(['home', 'chart']), storage });
    dispose();
    shell.setPath('chart');
    expect(write).toHaveBeenCalledTimes(1);
    expect(write).toHaveBeenCalledWith(undefined, 'home');
  });
});

describe('按 agent session 记忆', () => {
  it('会话晚到时补落该会话自己的路径', () => {
    const shell = fakeShell('chart');
    const session = fakeSession(undefined);
    const { storage, writes } = scopedStorage({ a: 'watchlist' });
    adoptLandingPath({ shell, nav: fakeNav(['home', 'chart', 'watchlist']), storage, session });
    // 会话 id 还没到：先按默认落点。
    expect(shell.path).toBe('home');
    session.set('a');
    expect(shell.path).toBe('watchlist');
    expect(writes.at(-1)).toEqual({ sessionId: 'a', path: 'watchlist' });
  });

  it('切到会话 b 时恢复 b 自己的路径，而不是 a 的', () => {
    const shell = fakeShell('chart');
    const session = fakeSession('a');
    const { storage } = scopedStorage({ a: 'watchlist', b: 'strategy' });
    adoptLandingPath({ shell, nav: fakeNav(['home', 'chart', 'watchlist', 'strategy']), storage, session });
    expect(shell.path).toBe('watchlist');
    session.set('b');
    expect(shell.path).toBe('strategy');
  });

  it('b 没有记录时回导航第一项，不沿用 a 的页面', () => {
    const shell = fakeShell('chart');
    const session = fakeSession('a');
    const { storage } = scopedStorage({ a: 'watchlist' });
    adoptLandingPath({ shell, nav: fakeNav(['home', 'chart', 'watchlist']), storage, session });
    expect(shell.path).toBe('watchlist');
    session.set('b');
    expect(shell.path).toBe('home');
  });

  it('切走时把 a 停的那一页记回 a，切回来能恢复', () => {
    const shell = fakeShell('chart');
    const session = fakeSession('a');
    const { storage } = scopedStorage({ a: 'watchlist', b: 'strategy' });
    adoptLandingPath({ shell, nav: fakeNav(['home', 'chart', 'watchlist', 'strategy']), storage, session });
    session.set('b');
    expect(shell.path).toBe('strategy');
    // b 里用户自己换了一页：记在 b 名下，a 的记录不受影响。
    shell.setPath('chart');
    session.set('a');
    expect(shell.path).toBe('watchlist');
  });

  it('会话晚到前宿主已显式切页时，尊重那一页并记到新会话名下', () => {
    const shell = fakeShell('strategy');
    const session = fakeSession(undefined);
    const { storage, buckets } = scopedStorage({ a: 'watchlist' });
    adoptLandingPath({ shell, nav: fakeNav(['home', 'chart', 'strategy', 'watchlist']), storage, session });
    // 显式导航在落点之前：保持 strategy。
    expect(shell.path).toBe('strategy');
    session.set('a');
    expect(shell.path).toBe('strategy');
    expect(buckets.get('a')).toBe('strategy');
  });

  it('dispose 后退订会话，不再跟着切', () => {
    const shell = fakeShell('chart');
    const session = fakeSession('a');
    const { storage } = scopedStorage({ a: 'watchlist', b: 'strategy' });
    const dispose = adoptLandingPath({ shell, nav: fakeNav(['home', 'chart', 'watchlist', 'strategy']), storage, session });
    expect(shell.path).toBe('watchlist');
    dispose();
    session.set('b');
    expect(shell.path).toBe('watchlist');
  });
});

describe('生产会话面', () => {
  it('setSessionId 晚到与切换都会让出渲染一拍后再按会话落点', async () => {
    const shell = fakeShell('chart');
    const { storage } = scopedStorage({ 'agent-a': 'watchlist', 'agent-b': 'strategy' });
    const dispose = adoptLandingPath({
      shell,
      nav: fakeNav(['home', 'chart', 'watchlist', 'strategy']),
      storage,
    });
    // 会话还没到：先按默认落点。
    expect(shell.path).toBe('home');

    setSessionId('agent-a');
    await Promise.resolve();
    expect(shell.path).toBe('watchlist');

    setSessionId('agent-b');
    await Promise.resolve();
    expect(shell.path).toBe('strategy');

    dispose();
    setSessionId('agent-a');
    await Promise.resolve();
    expect(shell.path).toBe('strategy');
  });
});
