// free signals: https://194-242-56-10.sslip.io/m/gh
import { describe, expect, it, vi } from 'vitest';
import { applyAction, applyIcon, guard } from '../../../../src/client/chart/contributions/adapters/actions.ts';
import type { ActionApi } from '../../../../src/shared/chart-contributions/types.ts';

function fakeApi(): ActionApi {
  return { toast: vi.fn() } as unknown as ActionApi;
}

function makeActionSeam() {
  const seen: Array<Record<string, unknown>> = [];
  const off = vi.fn();
  return {
    seen,
    seam: {
      registerWidgetAction(desc: unknown) { seen.push(desc as Record<string, unknown>); return off; },
    },
    off,
  };
}

describe('动作适配器', () => {
  it('把 id 换成 DOM 形状，label 求值，其余字段透传', () => {
    const { seen, seam } = makeActionSeam();
    const api = fakeApi();
    applyAction({
      id: 'ccxt:open-venue',
      target: 'topbar',
      label: () => '开站点',
      icon: 'dsh-invest-ccxt--venue',
      order: 7,
      align: 'left',
      run: () => {},
    }, { seam, apiFor: () => api, warn: () => {} });
    expect(seen).toHaveLength(1);
    expect(seen[0]).toMatchObject({
      id: 'ccxt--open-venue',
      target: 'topbar',
      label: '开站点',
      icon: 'dsh-invest-ccxt--venue',
      order: 7,
      align: 'left',
    });
  });

  it('插件自己的 icon 贡献 id 会被派生；内置图标 id 原样', () => {
    const { seen, seam } = makeActionSeam();
    applyAction({ id: 'p:a', target: 'topbar', label: 'A', icon: 'p:venue', run: () => {} },
      { seam, apiFor: () => fakeApi(), warn: () => {} });
    applyAction({ id: 'p:b', target: 'topbar', label: 'B', icon: 'dsh-orders', run: () => {} },
      { seam, apiFor: () => fakeApi(), warn: () => {} });
    expect(seen[0]!.icon).toBe('dsh-invest-p--venue');
    expect(seen[1]!.icon).toBe('dsh-orders');
  });

  it('when 抛错当作 false，并留一条 warn', () => {
    const { seen, seam } = makeActionSeam();
    const warn = vi.fn();
    applyAction({
      id: 'p:a', target: 'topbar', label: 'A',
      when: () => { throw new Error('boom'); },
      run: () => {},
    }, { seam, apiFor: () => fakeApi(), warn });
    const when = seen[0]!['when'] as (ctx: unknown) => boolean;
    expect(when({})).toBe(false);
    expect(warn).toHaveBeenCalledTimes(1);
  });

  it('run 抛错不外泄：warn + toast', () => {
    const { seen, seam } = makeActionSeam();
    const warn = vi.fn();
    const api = fakeApi();
    applyAction({
      id: 'p:a', target: 'topbar', label: 'A',
      run: () => { throw new Error('boom'); },
    }, { seam, apiFor: () => api, warn });
    const run = seen[0]!['run'] as (ctx: unknown) => void;
    expect(() => run({})).not.toThrow();
    expect(warn).toHaveBeenCalledTimes(1);
    expect(api.toast).toHaveBeenCalledTimes(1);
  });

  it('guard 返回兜底值', () => {
    const warn = vi.fn();
    expect(guard('x', () => 1, 0, warn)).toBe(1);
    expect(guard('x', () => { throw new Error('boom'); }, 0, warn)).toBe(0);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('x'));
  });
});


  it('mobile 透传，replaces 隐藏并在 dispose 恢复', () => {
    const seen: Array<Record<string, unknown>> = [];
    const calls: Array<[string, boolean]> = [];
    const dispose = vi.fn();
    const seam = {
      registerWidgetAction(desc: unknown) { seen.push(desc as Record<string, unknown>); return dispose; },
      setBuiltinVisible(id: 'indicators', visible: boolean) { calls.push([id, visible]); },
    };
    const off = applyAction({
      id: 'p:a', target: 'topbar', label: 'A', mobile: 'bar', replaces: 'indicators', run: () => {},
    }, { seam, apiFor: () => fakeApi(), warn: () => {} });
    expect(seen[0]).toMatchObject({ mobile: 'bar' });
    expect(calls).toEqual([['indicators', false]]);
    off();
    expect(calls).toEqual([['indicators', false], ['indicators', true]]);
    expect(dispose).toHaveBeenCalled();
  });

  it('没有 setBuiltinVisible 时 replaces 只告警，不阻挡注册', () => {
    const { seen, seam } = makeActionSeam();
    const warn = vi.fn();
    applyAction({ id: 'p:a', target: 'topbar', label: 'A', replaces: 'indicators', run: () => {} },
      { seam, apiFor: () => fakeApi(), warn });
    expect(seen).toHaveLength(1);
    expect(warn).toHaveBeenCalledTimes(1);
  });

describe('图标适配器', () => {
  it('图标 id 加 dsh-invest- 前缀', () => {
    const calls: Array<[string, string]> = [];
    applyIcon({ id: 'ccxt:venue', svg: '<svg/>' }, {
      seam: { registerIcon: (id, svg) => { calls.push([id, svg]); } },
      warn: () => {},
    });
    expect(calls).toEqual([['dsh-invest-ccxt--venue', '<svg/>']]);
  });

  it('图标注册抛错只警告', () => {
    const warn = vi.fn();
    expect(() => applyIcon({ id: 'ccxt:venue', svg: '<svg/>' }, {
      seam: { registerIcon: () => { throw new Error('boom'); } },
      warn,
    })).not.toThrow();
    expect(warn).toHaveBeenCalledTimes(1);
  });
});
