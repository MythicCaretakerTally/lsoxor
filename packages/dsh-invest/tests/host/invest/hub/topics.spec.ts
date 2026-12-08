import { describe, expect, it } from 'vitest';
import { createBroadcastPool } from '../../../../src/host/invest/hub/topics.ts';

const latest = (key: string) => ({ key, delivery: 'latest' as const });

describe('latest topics', () => {
  it('一个 sink 收到后续帧；stop 之后不再收', () => {
    const pool = createBroadcastPool();
    const got: unknown[] = [];
    const sub = pool.subscribe(latest('t1'), { push: (frame) => { got.push(frame); } });
    pool.publish('t1', { n: 1 });
    pool.publish('t1', { n: 2 });
    sub.stop();
    pool.publish('t1', { n: 3 });
    expect(got).toEqual([{ n: 1 }, { n: 2 }]);
  });

  it('新订阅者立刻拿 last，不等下一帧', () => {
    const pool = createBroadcastPool();
    pool.publish('t1', { n: 1 });
    const got: unknown[] = [];
    pool.subscribe(latest('t1'), { push: (frame) => { got.push(frame); } });
    expect(got).toEqual([{ n: 1 }]);
  });

  it('慢消费者只留 1 个待发值，恢复后拿最新值；被替换的帧计入 coalesced', () => {
    const pool = createBroadcastPool();
    let accept = false;
    const got: unknown[] = [];
    pool.subscribe(latest('t1'), {
      push: (frame) => { if (!accept) return false; got.push(frame); },
    });
    pool.publish('t1', 1);
    pool.publish('t1', 2);
    pool.publish('t1', 3);
    expect(pool.counters().coalesced).toBe(2);
    accept = true;
    pool.publish('t1', 4);
    expect(got).toEqual([4]);
  });

  it('coalesceMs 把窗口内的 publish 合成一次扇出', () => {
    const timers: Array<() => void> = [];
    const pool = createBroadcastPool({ schedule: (fn) => { timers.push(fn); return () => {}; } });
    const got: unknown[] = [];
    pool.subscribe({ ...latest('t1'), coalesceMs: 250 }, { push: (frame) => { got.push(frame); } });
    pool.publish('t1', 1);
    pool.publish('t1', 2);
    pool.publish('t1', 3);
    expect(got).toEqual([]);
    expect(timers).toHaveLength(1);
    timers[0]!();
    expect(got).toEqual([3]);
  });

  it('peek 给迟到者最后一帧；没有帧时 undefined', () => {
    const pool = createBroadcastPool();
    expect(pool.peek(latest('t1'))).toBeUndefined();
    pool.publish('t1', { n: 1 });
    expect(pool.peek(latest('t1'))).toEqual({ n: 1 });
    pool.publish('t1', { n: 2 });
    expect(pool.peek(latest('t1'))).toEqual({ n: 2 });
  });

  it('一个 sink 抛错不影响其它 sink，并计入 dropped', () => {
    const pool = createBroadcastPool();
    const got: unknown[] = [];
    pool.subscribe(latest('t1'), { push: () => { throw new Error('boom'); } });
    pool.subscribe(latest('t1'), { push: (frame) => { got.push(frame); } });
    pool.publish('t1', { n: 1 });
    expect(got).toEqual([{ n: 1 }]);
    expect(pool.stats().find((one) => one.key === 't1')?.dropped).toBe(1);
    expect(pool.counters().dropped).toBe(1);
  });

  it('扇出时每个 sink 收到独立浅拷贝，last 也存拷贝', () => {
    const pool = createBroadcastPool();
    const a: Array<{ payload: { n: number } }> = [];
    const b: Array<{ payload: { n: number } }> = [];
    pool.subscribe<{ payload: { n: number } }>(latest('t1'), { push: (frame) => { a.push(frame); } });
    pool.subscribe<{ payload: { n: number } }>(latest('t1'), { push: (frame) => { b.push(frame); } });

    const published = { payload: { n: 1 } };
    pool.publish('t1', published);
    expect(a[0]).not.toBe(b[0]);
    expect(a[0]!.payload).not.toBe(b[0]!.payload);
    expect(a[0]!.payload).not.toBe(published.payload);

    // 订阅者改写自己收到的那一份，不能影响另一个订阅者，也不能污染 last。
    a[0]!.payload.n = 99;
    expect(b[0]!.payload.n).toBe(1);
    expect(pool.peek<{ payload: { n: number } }>(latest('t1'))?.payload.n).toBe(1);

    // 发布者随后改写自己的对象，同样不能改到 last。
    published.payload.n = 7;
    expect(pool.peek<{ payload: { n: number } }>(latest('t1'))?.payload.n).toBe(1);
  });

  it('最后一个 sink 离开后 dropped 仍是 pool 级累计，不会从统计里消失', () => {
    const pool = createBroadcastPool();
    const sub = pool.subscribe(latest('t1'), { push: () => { throw new Error('boom'); } });
    pool.publish('t1', { n: 1 });
    expect(pool.counters().dropped).toBe(1);
    sub.stop();
    expect(pool.stats()).toEqual([]);
    expect(pool.counters().dropped).toBe(1);
  });

  it('drop(keys) 摘掉全部 sink、发 down，且保留累计计数', () => {
    const pool = createBroadcastPool();
    const states: string[] = [];
    pool.subscribe(latest('t1'), { push: () => { throw new Error('boom'); } });
    const other = pool.subscribe(latest('t2'), { push: () => {}, status: (state) => { states.push(state); } });
    pool.publish('t1', 1);
    pool.publish('t2', 1);
    other.stop();

    pool.subscribe(latest('t2'), { push: () => {}, status: (state) => { states.push(state); } });
    pool.drop(['t1', 't2']);
    expect(states.at(-1)).toBe('down');
    expect(pool.stats()).toEqual([]);
    expect(pool.counters().dropped).toBeGreaterThan(0);
  });

  it('stop 幂等；没有订阅者的 topic 不出现在 stats', () => {
    const pool = createBroadcastPool();
    const sub = pool.subscribe(latest('t1'), { push: () => {} });
    expect(pool.stats().map((one) => one.key)).toEqual(['t1']);
    sub.stop();
    sub.stop();
    expect(pool.stats()).toEqual([]);
  });

  it('orderbook 的 bids/asks 也各拿一份新数组（扇出深一层）', () => {
    const pool = createBroadcastPool();
    const got: Array<{ payload: { bids: number[][]; asks: number[][] } }> = [];
    pool.subscribe<{ payload: { bids: number[][]; asks: number[][] } }>({ key: 'ob', delivery: 'journal' }, {
      push: (frame) => { got.push(frame); },
    });
    const published = { payload: { bids: [[1, 1]], asks: [[2, 2]] } };
    pool.publish('ob', published);

    expect(got[0]).not.toBe(published);
    expect(got[0]!.payload).not.toBe(published.payload);
    // 盘口档位数组必须换引用：一个订阅者原地排序不能改到别人的副本。
    expect(got[0]!.payload.bids).not.toBe(published.payload.bids);
    expect(got[0]!.payload.asks).not.toBe(published.payload.asks);
    expect(got[0]!.payload.bids).toEqual([[1, 1]]);
    // 每一档也是副本：一个订阅者对 bids[0] 的原地改写不能影响发布者/别的 sink。
    expect(got[0]!.payload.bids[0]).not.toBe(published.payload.bids[0]);
    expect(got[0]!.payload.bids[0]).toEqual([1, 1]);
    got[0]!.payload.bids[0]![0] = 99;
    expect(published.payload.bids[0]).toEqual([1, 1]);
    expect(pool.peek<{ payload: { bids: number[][] } }>({ key: 'ob' })?.payload.bids)
      .not.toBe(published.payload.bids);
  });

  it('1→0 后按注入的定时器删掉空 topic 与 last；宽限内回来则取消清理', () => {
    let seq = 0;
    const timers = new Map<number, () => void>();
    const pool = createBroadcastPool({
      schedule: (fn) => {
        seq += 1;
        const id = seq;
        timers.set(id, fn);
        return () => { timers.delete(id); };
      },
      lastTtlMs: 1_000,
    });
    const sub = pool.subscribe(latest('t1'), { push: () => {} });
    pool.publish('t1', { n: 1 });
    sub.stop();
    expect(timers.size).toBe(1);

    // 宽限内回来：清理被取消，last 仍在。
    const again = pool.subscribe(latest('t1'), { push: () => {} });
    expect(pool.peek(latest('t1'))).toEqual({ n: 1 });
    expect(timers.size).toBe(0);

    again.stop();
    expect(timers.size).toBe(1);
    for (const fire of [...timers.values()]) fire();
    expect(pool.peek(latest('t1'))).toBeUndefined();
    expect(pool.stats()).toEqual([]);
  });

  it('peek 返回副本：改它不影响账本里的 last，也不影响下一次 peek', () => {
    const pool = createBroadcastPool();
    pool.publish('t1', { payload: { n: 1 } });

    const first = pool.peek<{ payload: { n: number } }>({ key: 't1' });
    expect(first).toEqual({ payload: { n: 1 } });
    first!.payload.n = 99;

    const second = pool.peek<{ payload: { n: number } }>({ key: 't1' });
    expect(second?.payload.n).toBe(1);
    expect(second).not.toBe(first);
  });

  it('只有发布者的 synthetic topic 也会过期（不是只有 1→0 才清理）', () => {
    let seq = 0;
    const timers = new Map<number, () => void>();
    const pool = createBroadcastPool({
      schedule: (fn) => {
        seq += 1;
        const id = seq;
        timers.set(id, fn);
        return () => { timers.delete(id); };
      },
      lastTtlMs: 1_000,
    });
    // 没有任何订阅者，只有 publish：旧实现里这类 topic 永远不会被清理。
    pool.publish('t1', { n: 1 });
    expect(pool.peek(latest('t1'))).toEqual({ n: 1 });
    expect(timers.size).toBe(1);

    for (const fire of [...timers.values()]) fire();
    expect(pool.peek(latest('t1'))).toBeUndefined();

    // 清掉之后再来一帧就是新 topic（同一 key 可重建）。
    pool.publish('t1', { n: 2 });
    expect(pool.peek(latest('t1'))).toEqual({ n: 2 });
  });

  it('无 sink 的 publish 每帧重置 TTL：从最后一帧算起，不从第一帧', () => {
    let now = 0;
    let seq = 0;
    const timers = new Map<number, { at: number; fire: () => void }>();
    const pool = createBroadcastPool({
      lastTtlMs: 30_000,
      schedule: (fn, ms) => {
        seq += 1;
        const id = seq;
        timers.set(id, { at: now + ms, fire: fn });
        return () => { timers.delete(id); };
      },
    });
    const advanceTo = (target: number): void => {
      now = target;
      for (const [id, timer] of [...timers]) {
        if (timer.at > now) continue;
        timers.delete(id);
        timer.fire();
      }
    };

    pool.publish('t1', { n: 1 });          // t=0
    advanceTo(20_000);
    pool.publish('t1', { n: 2 });          // t=20s，TTL 应重排到 50s
    advanceTo(30_000);                     // 第一帧之后 30s：还在（旧实现这里就删了）
    expect(pool.peek(latest('t1'))).toEqual({ n: 2 });
    advanceTo(49_999);
    expect(pool.peek(latest('t1'))).toEqual({ n: 2 });
    advanceTo(50_000);                     // 最后一帧之后 30s
    expect(pool.peek(latest('t1'))).toBeUndefined();
  });

  it('latest 慢消费者：已收盘帧不被随后形成中的帧覆盖', () => {
    const pool = createBroadcastPool();
    const got: Array<{ payload: { t: number }; closed?: boolean }> = [];
    let accept = false;
    pool.subscribe<{ payload: { t: number }; closed?: boolean }>(latest('t1'), {
      push: (frame) => {
        if (!accept) return false;
        got.push(frame);
      },
    });

    pool.publish('t1', { payload: { t: 1 }, closed: true });
    pool.publish('t1', { payload: { t: 2 } });
    // 形成中的 t2 被合并掉，收盘帧 t1 仍在待发位。
    expect(got).toEqual([]);
    // 连续收盘时位只有一个：保留最新那根（t3），并继续拒绝形成中的 t4 覆盖它。
    pool.publish('t1', { payload: { t: 3 }, closed: true });
    pool.publish('t1', { payload: { t: 4 } });
    accept = true;
    pool.publish('t1', { payload: { t: 5 } });

    expect(got.map((frame) => frame.payload.t)).toEqual([3, 5]);
    expect(got[0]!.closed).toBe(true);
    expect(pool.counters().coalesced).toBe(3);
  });

  it('lastTtlMs 缺省为 0：没有显式配置时不清 last（纯内存单测的旧行为）', () => {
    const timers: Array<() => void> = [];
    const pool = createBroadcastPool({ schedule: (fn) => { timers.push(fn); return () => {}; } });
    const sub = pool.subscribe(latest('t1'), { push: () => {} });
    pool.publish('t1', 1);
    sub.stop();
    expect(timers).toHaveLength(0);
    expect(pool.peek(latest('t1'))).toBe(1);
  });

  it('同一 key 的多种 delivery 不能混用', () => {
    const pool = createBroadcastPool();
    pool.subscribe(latest('t1'), { push: () => {} });
    expect(() => pool.subscribe({ key: 't1', delivery: 'journal' }, { push: () => {} }))
      .toThrow(/delivery/);
  });
});

describe('journal topics', () => {
  const journal = (key: string, overflow?: 'reset' | 'disconnect') => ({ key, delivery: 'journal' as const, maxQueue: 2, ...(overflow === undefined ? {} : { overflow }) });

  it('顺序投递所有帧；同步 sink 不进队列也不溢出', () => {
    const pool = createBroadcastPool();
    const got: unknown[] = [];
    pool.subscribe(journal('j1'), { push: (frame) => { got.push(frame); } });
    for (let n = 1; n <= 100; n += 1) pool.publish('j1', n);
    expect(got).toHaveLength(100);
    expect(got[99]).toBe(100);
  });

  it('慢消费者：push 返回 false 时入队，下一次 publish 按序补发', () => {
    const pool = createBroadcastPool();
    let accept = false;
    const got: unknown[] = [];
    pool.subscribe(journal('j1'), {
      push: (frame) => { if (!accept) return false; got.push(frame); },
    });
    pool.publish('j1', 1);
    expect(got).toEqual([]);
    accept = true;
    pool.publish('j1', 2);
    expect(got).toEqual([1, 2]);
  });

  it('overflow:reset 丢掉队列并调 reset(last)，被丢的帧计入 dropped', () => {
    const pool = createBroadcastPool();
    const pushed: unknown[] = [];
    const reset: unknown[] = [];
    pool.subscribe(journal('j1', 'reset'), {
      push: () => false,
      reset: (f) => reset.push(f),
    });
    for (const n of [1, 2, 3, 4]) pool.publish('j1', n);
    expect(pushed).toEqual([]);
    expect(reset).toEqual([3, 4]);
    // 3 到来时队列里的 1、2 被快照替换掉，这就是两次丢弃。
    expect(pool.counters().dropped).toBe(2);
  });

  it('overflow:disconnect 调 status(down) 并停止投递，队列与当前帧都计入 dropped', () => {
    const pool = createBroadcastPool();
    const states: string[] = [];
    const pushed: unknown[] = [];
    pool.subscribe(journal('j1', 'disconnect'), {
      push: () => false,
      status: (s) => states.push(s),
    });
    for (const n of [1, 2, 3]) pool.publish('j1', n);
    expect(pushed).toEqual([]);
    expect(states).toEqual(['down']);
    expect(pool.counters().dropped).toBe(3);
  });

  it('新订阅者拿 reset(last) 作为快照边界', () => {
    const pool = createBroadcastPool();
    pool.publish('j1', 1);
    pool.publish('j1', 2);
    const reset: unknown[] = [];
    pool.subscribe(journal('j1'), { push: () => {}, reset: (f) => reset.push(f) });
    expect(reset).toEqual([2]);
  });
});

describe('publishError', () => {
  it('只投给实现了 error 的 sink；没有主题时无操作', () => {
    const pool = createBroadcastPool();
    const seen: Array<{ code: string; message: string }> = [];
    pool.subscribe(
      { key: 'k', delivery: 'latest' },
      { push: () => true, error: (failure) => { seen.push({ code: failure.code, message: failure.message }); } },
    );
    pool.publishError('k', { code: 'rate-limited', message: 'slow down' });
    expect(seen).toEqual([{ code: 'rate-limited', message: 'slow down' }]);
    // 没有这个 topic（或没有 sink）时是空操作，不抛。
    expect(() => pool.publishError('missing', { code: 'x', message: 'y' })).not.toThrow();
    pool.dispose();
  });
});
