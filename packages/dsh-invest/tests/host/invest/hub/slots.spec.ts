// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
import { describe, expect, it, vi } from 'vitest';
import { createSlotTable } from '../../../../src/host/invest/hub/slots.ts';

const spec = (key: string) => ({ key, series: { venue: 'x', family: 'spot' as const, symbol: 'BTCUSDT', timeframe: '1m' as const }, channel: 'bars' as const });

function driver() {
  return {
    ready: Promise.resolve(),
    subscribe: vi.fn(),
    unsubscribe: vi.fn(),
    frames: (async function* () {})() as AsyncIterable<never>,
    close: vi.fn(async () => {}),
  };
}

describe('SlotTable', () => {
  it('0→1 建连并订阅；同一 connKey 的第二条订阅复用 driver', async () => {
    const one = driver();
    const connect = vi.fn(async () => one);
    const table = createSlotTable({ connect: connect as never, port: { fetchJson: vi.fn() } as never, schedule: () => () => {} });
    const a = await table.subscribe('x#public', [spec('a')]);
    const b = await table.subscribe('x#public', [spec('b')]);
    expect(connect).toHaveBeenCalledTimes(1);
    expect(one.subscribe).toHaveBeenCalledTimes(2);
    a.stop(); b.stop();
  });

  it('proxyFor 的结果原样进 connect(init)；没有代理时不带字段', async () => {
    const seen: Array<string | undefined> = [];
    const table = createSlotTable({
      connect: (async (init: { proxyUrl?: string }) => {
        seen.push(init.proxyUrl);
        return driver();
      }) as never,
      port: {} as never,
      schedule: () => () => {},
      proxyFor: (workspace) => workspace === 'w1' ? 'http://127.0.0.1:7890' : undefined,
    });
    await table.subscribe('x#public', [{ ...spec('a'), workspace: 'w1' }], 'w1#slot', 'x');
    await table.subscribe('x#public', [{ ...spec('b'), workspace: 'w2' }], 'w2#slot', 'x');
    expect(seen).toEqual(['http://127.0.0.1:7890', undefined]);
    await table.closeAll();
  });

  it('portFor 按 slot 的 workspace 现取端口，并原样进 connect(init)', async () => {
    const seen: string[] = [];
    const table = createSlotTable({
      connect: (async (init: { port: { marker?: string } }) => {
        seen.push(init.port.marker ?? '');
        return driver();
      }) as never,
      port: { fetchJson: vi.fn(), marker: 'fallback' } as never,
      portFor: ((workspace?: string) => ({ fetchJson: vi.fn(), marker: workspace ?? 'none' })) as never,
      schedule: () => () => {},
    });
    await table.subscribe('x#public', [{ ...spec('a'), workspace: 'w1' }], 'w1#slot', 'x');
    await table.subscribe('x#public', [{ ...spec('b'), workspace: 'w2' }], 'w2#slot', 'x');
    expect(seen).toEqual(['w1', 'w2']);
    await table.closeAll();
  });

  it('1→0 延后 graceMs 才 close；宽限内再来订阅复用', async () => {
    vi.useFakeTimers();
    const one = driver();
    const table = createSlotTable({
      connect: async () => one,
      port: {} as never,
      schedule: (fn, ms) => { const t = setTimeout(fn, ms); return () => clearTimeout(t); },
      graceMs: 1000,
    });
    const a = await table.subscribe('x#public', [spec('a')]);
    a.stop();
    expect(one.close).not.toHaveBeenCalled();
    const b = await table.subscribe('x#public', [spec('b')]);
    vi.advanceTimersByTime(1000);
    expect(one.close).not.toHaveBeenCalled();
    b.stop();
    vi.advanceTimersByTime(1000);
    expect(one.close).toHaveBeenCalledTimes(1);
    vi.useRealTimers();
  });

  it('stop 幂等；unsubscribe 只在支持时调用', async () => {
    const one = driver();
    const table = createSlotTable({ connect: async () => one, port: {} as never, schedule: () => () => {} });
    const a = await table.subscribe('x#public', [spec('a')]);
    a.stop(); a.stop();
    expect(one.unsubscribe).toHaveBeenCalledTimes(1);

    const two = { ...driver(), unsubscribe: undefined };
    const table2 = createSlotTable({ connect: async () => two, port: {} as never, schedule: () => () => {} });
    const b = await table2.subscribe('x#public', [spec('b')]);
    expect(() => b.stop()).not.toThrow();
  });

  it('unwatch=false 时退订不调 driver.unsubscribe（caps 说不能发退订帧）', async () => {
    const one = driver();
    const table = createSlotTable({ connect: async () => one, port: {} as never, schedule: () => () => {} });
    const a = await table.subscribe('x#public', [spec('a')], 'slot', 'x', false);
    a.stop();
    expect(one.unsubscribe).not.toHaveBeenCalled();
  });

  it('onDriver 在 ready 后调用；closeAll 关闭所有 slot', async () => {
    const one = driver();
    const seen: string[] = [];
    const table = createSlotTable({
      connect: async () => one,
      port: {} as never,
      schedule: () => () => {},
      onDriver: (key) => seen.push(key),
    });
    const a = await table.subscribe('x#public', [spec('a')]);
    expect(seen).toEqual(['x#public']);
    await table.closeAll();
    expect(one.close).toHaveBeenCalledTimes(1);
    a.stop();
  });

  it('带工作区的 slot：宽限到点按 slotKey 关闭，不会因为 key 不同而泄漏', async () => {
    const one = driver();
    const timers: Array<() => void> = [];
    const table = createSlotTable({
      connect: async () => one,
      port: {} as never,
      schedule: (fn) => { timers.push(fn); return () => {}; },
      graceMs: 1000,
    });
    const slotKey = 'ws\u0000x#public';
    const a = await table.subscribe('x#public', [spec('a')], slotKey);
    expect(table.refs(slotKey)).toBe(1);
    a.stop();
    expect(timers).toHaveLength(1);
    timers[0]!();
    await vi.waitFor(() => expect(one.close).toHaveBeenCalledTimes(1));
    expect(table.refs(slotKey)).toBe(0);
  });

  it('closeVenue 之后 in-flight 的建连不复活：关掉驱动、reject not-covered、不 onDriver', async () => {
    const one = driver();
    let release!: (value: ReturnType<typeof driver>) => void;
    const connect = vi.fn(() => new Promise<ReturnType<typeof driver>>((resolve) => { release = resolve; }));
    const onDriver = vi.fn();
    const table = createSlotTable({
      connect: connect as never,
      port: {} as never,
      schedule: () => () => {},
      onDriver,
    });
    const slotKey = 'ws\u0000x\u0000x#public';
    const pending = table.subscribe('x#public', [spec('a')], slotKey, 'x');
    await vi.waitFor(() => expect(connect).toHaveBeenCalledTimes(1));

    // 连接还在路上时 venue 被卸载；随后它才 resolve。
    await table.closeVenue('x');
    release(one);

    await expect(pending).rejects.toMatchObject({ code: 'not-covered' });
    expect(onDriver).not.toHaveBeenCalled();
    expect(table.stats()).toEqual([]);
    expect(table.refs(slotKey)).toBe(0);
    await vi.waitFor(() => expect(one.close).toHaveBeenCalledTimes(1));
  });

  it('reconnect 卡在 open 时 closeVenue：新驱动被关、onDriver 不再调、slot 不复活', async () => {
    const first = driver();
    const second = driver();
    let release!: (value: ReturnType<typeof driver>) => void;
    const connect = vi.fn()
      .mockImplementationOnce(async () => first)
      .mockImplementationOnce(() => new Promise<ReturnType<typeof driver>>((resolve) => { release = resolve; }));
    const onDriver = vi.fn();
    const table = createSlotTable({
      connect: connect as never,
      port: {} as never,
      schedule: () => () => {},
      onDriver,
    });
    const slotKey = 'ws\u0000x\u0000x#public';
    const sub = await table.subscribe('x#public', [spec('a')], slotKey, 'x');
    expect(onDriver).toHaveBeenCalledTimes(1);

    // 重连要先关旧驱动、再 open；让 open 停在半路。
    const reconnecting = table.reconnect(slotKey);
    await vi.waitFor(() => expect(connect).toHaveBeenCalledTimes(2));
    await table.closeVenue('x');
    release(second);

    await expect(reconnecting).resolves.toBeUndefined();
    expect(second.close).toHaveBeenCalledTimes(1);
    // 只有初始建连算「有新驱动」；这次重连被卸载取消，不应再通知 Hub。
    expect(onDriver).toHaveBeenCalledTimes(1);
    expect(table.stats()).toEqual([]);
    sub.stop();
  });

  it('重连期间加订 B：新 driver 收到 A+B，不会挂在已关闭的旧 driver 上', async () => {
    const first = driver();
    const second = driver();
    let release!: (value: ReturnType<typeof driver>) => void;
    const connect = vi.fn()
      .mockImplementationOnce(async () => first)
      .mockImplementationOnce(() => new Promise<ReturnType<typeof driver>>((resolve) => { release = resolve; }));
    const table = createSlotTable({ connect: connect as never, port: {} as never, schedule: () => () => {} });
    const slotKey = 'ws\u0000x\u0000x#public';
    const a = await table.subscribe('x#public', [spec('a')], slotKey, 'x');

    const reconnecting = table.reconnect(slotKey);
    await vi.waitFor(() => expect(connect).toHaveBeenCalledTimes(2));
    // 重连卡在 open：此刻订阅 B。旧 driver 已关，B 只能等新 driver。
    const b = table.subscribe('x#public', [spec('b')], slotKey, 'x');
    release(second);
    await reconnecting;
    const bSub = await b;

    expect(first.subscribe.mock.calls.map(([one]) => (one as { key: string }).key)).toEqual(['a']);
    expect(second.subscribe.mock.calls.map(([one]) => (one as { key: string }).key)).toEqual(['a', 'b']);
    expect(table.refs(slotKey)).toBe(2);
    a.stop();
    bSub.stop();
  });

  it('driver.subscribe 抛错时回滚 refs/specs，不留下「有 spec、没订阅」的槽位', async () => {
    const broken = driver();
    broken.subscribe.mockImplementation(() => { throw new Error('subscribe rejected'); });
    const table = createSlotTable({ connect: async () => broken, port: {} as never, schedule: () => () => {} });
    const slotKey = 'ws\u0000x\u0000x#public';

    await expect(table.subscribe('x#public', [spec('a')], slotKey, 'x')).rejects.toThrow(/subscribe rejected/);
    expect(table.refs(slotKey)).toBe(0);
    expect(table.topicKeys(slotKey)).toEqual([]);
    expect(broken.unsubscribe).toHaveBeenCalledTimes(1);
  });

  it('卸载后重新订阅会另起一条连接，不会加入那条注定被关的建连', async () => {
    const doomed = driver();
    const fresh = driver();
    let release!: (value: ReturnType<typeof driver>) => void;
    const connect = vi.fn()
      .mockImplementationOnce(() => new Promise<ReturnType<typeof driver>>((resolve) => { release = resolve; }))
      .mockImplementationOnce(async () => fresh);
    const table = createSlotTable({ connect: connect as never, port: {} as never, schedule: () => () => {} });
    const slotKey = 'ws\u0000x\u0000x#public';
    const pending = table.subscribe('x#public', [spec('a')], slotKey, 'x');
    await vi.waitFor(() => expect(connect).toHaveBeenCalledTimes(1));

    await table.closeVenue('x');
    const again = table.subscribe('x#public', [spec('a')], slotKey, 'x');
    release(doomed);
    await expect(pending).rejects.toMatchObject({ code: 'not-covered' });
    const sub = await again;

    expect(connect).toHaveBeenCalledTimes(2);
    expect(fresh.subscribe).toHaveBeenCalledTimes(1);
    expect(table.stats()).toHaveLength(1);
    await vi.waitFor(() => expect(doomed.close).toHaveBeenCalledTimes(1));
    sub.stop();
  });

  it('同一 spec 的两条订阅：先走一个不退订，最后一个走才退订', async () => {
    const one = driver();
    const table = createSlotTable({ connect: async () => one, port: {} as never, schedule: () => () => {} });
    const a = await table.subscribe('x#public', [spec('same')]);
    const b = await table.subscribe('x#public', [spec('same')]);
    expect(one.subscribe).toHaveBeenCalledTimes(1);

    a.stop();
    expect(one.unsubscribe).not.toHaveBeenCalled();
    b.stop();
    expect(one.unsubscribe).toHaveBeenCalledTimes(1);
  });
});
