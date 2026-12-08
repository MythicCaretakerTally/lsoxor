import { describe, expect, it, vi } from 'vitest';
import { createPages } from '../../src/client/invest/pages.ts';

const component = () => null;
const reg = { kind: 'x', title: (p: { id: string }) => `T:${p.id}`, component };

describe('pages', () => {
  it('open/back/top/stack 维护 LIFO，back 空栈返回 false', () => {
    const pages = createPages();
    pages.register(reg);
    const a = pages.open({ kind: 'x', params: { id: 'a' } });
    const b = pages.open({ kind: 'x', params: { id: 'b' } });
    expect(pages.stack().map((entry) => entry.id)).toEqual([a, b]);
    expect(pages.top()?.id).toBe(b);
    expect(pages.top()?.title).toBe('T:b');
    expect(pages.back()).toBe(true);
    expect(pages.top()?.id).toBe(a);
    expect(pages.back()).toBe(true);
    expect(pages.back()).toBe(false);
    expect(pages.stack()).toEqual([]);
  });

  it('过渡页在栈顶时 open 替换它，栈深度不变', () => {
    const pages = createPages();
    pages.register({ kind: 'pick', transient: true, component });
    pages.register({ kind: 'detail', component });
    const pick = pages.open({ kind: 'pick', params: {} });
    const detail = pages.open({ kind: 'detail', params: {} });
    expect(pages.stack().map((entry) => entry.id)).toEqual([detail]);
    expect(pages.top()?.kind).toBe('detail');
    expect(pick).not.toBe(detail);
  });

  it('非过渡页仍叠在栈上；过渡页只替换自己所在的那一格', () => {
    const pages = createPages();
    pages.register({ kind: 'base', component });
    pages.register({ kind: 'pick', transient: true, component });
    pages.register({ kind: 'detail', component });
    pages.open({ kind: 'base', params: {} });
    pages.open({ kind: 'pick', params: {} });
    pages.open({ kind: 'detail', params: {} });
    expect(pages.stack().map((entry) => entry.kind)).toEqual(['base', 'detail']);
  });

  it('open 可显式覆盖标题；未知 kind 抛错且不压栈', () => {
    const pages = createPages();
    pages.register(reg);
    pages.open({ kind: 'x', params: { id: 'a' }, title: 'Override' });
    expect(pages.top()?.title).toBe('Override');
    expect(() => pages.open({ kind: 'nope', params: {} })).toThrow(/nope/);
    expect(pages.stack()).toHaveLength(1);
  });

  it('注册 disposer 幂等；重复 kind 抛错；closeAll 清栈', () => {
    const pages = createPages();
    const dispose = pages.register(reg);
    expect(() => pages.register(reg)).toThrow();
    dispose();
    expect(() => pages.open({ kind: 'x', params: { id: 'a' } })).toThrow();
    pages.register(reg);
    pages.open({ kind: 'x', params: { id: 'a' } });
    pages.closeAll();
    expect(pages.stack()).toEqual([]);
  });

  it('snapshot 引用只在变更时换新；subscribe 收到通知', () => {
    const pages = createPages();
    pages.register(reg);
    const listener = vi.fn();
    pages.subscribe(listener);
    const s0 = pages.stack();
    expect(pages.stack()).toBe(s0);
    pages.open({ kind: 'x', params: { id: 'a' } });
    expect(pages.stack()).not.toBe(s0);
    expect(listener).toHaveBeenCalledTimes(1);
    pages.setSeat('main');
    expect(pages.seat()).toBe('main');
    expect(listener).toHaveBeenCalledTimes(2);
    expect(pages.setSeat('main')).toBeUndefined();
  });

  it('retainSeat：后声明的席位是活动席位，撤销后回到仍在场的席位', () => {
    const pages = createPages();
    const releaseTab = pages.retainSeat('tab');
    expect(pages.seat()).toBe('tab');
    const releaseMain = pages.retainSeat('main');
    expect(pages.seat()).toBe('main');
    releaseMain();
    expect(pages.seat()).toBe('tab');
    releaseTab();
    expect(pages.seat()).toBe('tab');
  });

  it('retainSeat：释放非活动席位不改活动席位；disposer 可重复调用', () => {
    const pages = createPages();
    const releaseMain = pages.retainSeat('main');
    const releaseTab = pages.retainSeat('tab');
    expect(pages.seat()).toBe('tab');
    releaseTab();
    releaseTab();
    expect(pages.seat()).toBe('main');
    releaseMain();
    expect(pages.seat()).toBe('tab');
  });

  it('retainSeat：显式 setSeat 之后，别的席位撤销不把活动席位抢回去', () => {
    const pages = createPages();
    const releaseMain = pages.retainSeat('main');
    pages.setSeat('tab');
    releaseMain();
    expect(pages.seat()).toBe('tab');
  });

  it('hasSeat 只在席位真的在场时为 true（页面栈渲染在挂着的席位里）', () => {
    const pages = createPages();
    expect(pages.hasSeat('tab')).toBe(false);
    expect(pages.hasSeat('main')).toBe(false);
    const releaseMain = pages.retainSeat('main');
    expect(pages.hasSeat('main')).toBe(true);
    expect(pages.hasSeat('tab')).toBe(false);
    releaseMain();
    expect(pages.hasSeat('main')).toBe(false);
    // 显式 setSeat 不代表有界面挂着 —— 它只是把活动席位指向一边。
    pages.setSeat('main');
    expect(pages.seat()).toBe('main');
    expect(pages.hasSeat('main')).toBe(false);
  });

  it('entry 的 kind/params/sharedId 可序列化（为未来 URL 层保留）', () => {
    const pages = createPages();
    pages.register({ ...reg, sharedId: () => 'card-x-title' });
    pages.open({ kind: 'x', params: { id: 'a', n: 1 } });
    expect(JSON.parse(JSON.stringify(pages.top()))).toMatchObject({
      kind: 'x',
      params: { id: 'a', n: 1 },
      sharedId: 'card-x-title',
    });
  });
});
