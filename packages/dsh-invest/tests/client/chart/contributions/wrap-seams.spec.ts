// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
import { describe, expect, it, vi } from 'vitest';
import { applyState } from '../../../../src/client/chart/contributions/adapters/state.ts';
import { applyKeybinding } from '../../../../src/client/chart/contributions/adapters/keymap.ts';
import { applyAttachment } from '../../../../src/client/chart/contributions/adapters/attachment.ts';
import { applyLegendAction, applyLegendCallout } from '../../../../src/client/chart/contributions/adapters/legend.ts';
import type { ChartApi } from '../../../../src/shared/chart-contributions/types.ts';

const api = { toast: vi.fn() } as unknown as ChartApi;

function captureSeam<K extends string>(method: K) {
  const seen: Array<Record<string, unknown>> = [];
  const off = vi.fn();
  return {
    seen,
    off,
    seam: { [method]: (value: unknown) => { seen.push(value as Record<string, unknown>); return off as () => void; } } as unknown as Record<K, (value: unknown) => () => void>,
  };
}

describe('状态持久化', () => {
  it('key 用命名空间 id，serialize / restore 收到 api', () => {
    const { seen, seam } = captureSeam('registerStatePersistence');
    const serialize = vi.fn(() => ({ a: 1 }));
    const restore = vi.fn();
    applyState({ id: 'p:x', scope: 'global', serialize, restore }, {
      seam: seam as never, apiFor: () => api, warn: () => {},
    });
    const handler = seen[0] as {
      key: string; scope: string;
      serialize(ctx: unknown): unknown;
      restore(payload: unknown, ctx: unknown): void;
    };
    expect(handler.key).toBe('p:x');
    expect(handler.scope).toBe('global');
    expect(handler.serialize({})).toEqual({ a: 1 });
    handler.restore({ b: 2 }, {});
    expect(serialize).toHaveBeenCalledWith(api);
    expect(restore).toHaveBeenCalledWith({ b: 2 }, api);
  });

  it('serialize 抛错返回 undefined 并告警', () => {
    const { seen, seam } = captureSeam('registerStatePersistence');
    const warn = vi.fn();
    applyState({
      id: 'p:x', scope: 'cell',
      serialize: () => { throw new Error('boom'); },
      restore: () => {},
    }, { seam: seam as never, apiFor: () => api, warn });
    const handler = seen[0] as { serialize(ctx: unknown): unknown };
    expect(handler.serialize({})).toBeUndefined();
    expect(warn).toHaveBeenCalledTimes(1);
  });
});

describe('快捷键', () => {
  it('keys 原样，run 收到 api，when 抛错为 false', () => {
    const { seen, seam } = captureSeam('register');
    const run = vi.fn();
    applyKeybinding({
      id: 'p:k', keys: 'Mod+K',
      when: () => { throw new Error('boom'); },
      run,
    }, { seam: seam as never, api: () => api, warn: () => {} });
    const desc = seen[0] as { id: string; keys: unknown; when(ctx: unknown): boolean; run(ctx: unknown): void };
    expect(desc.id).toBe('p--k');
    expect(desc.keys).toBe('Mod+K');
    expect(desc.when({})).toBe(false);
    desc.run({});
    expect(run).toHaveBeenCalledWith(api);
  });
});

describe('附件', () => {
  it('mount 收到 api，返回值当 disposer', () => {
    const { seen, seam } = captureSeam('registerWidgetAttachment');
    const dispose = vi.fn();
    applyAttachment({ id: 'p:a', mount: () => dispose }, {
      seam: seam as never, apiFor: () => api, warn: () => {},
    });
    const att = seen[0] as { id: string; mount(ctx: unknown): () => void };
    expect(att.id).toBe('p--a');
    const undo = att.mount({});
    undo();
    expect(dispose).toHaveBeenCalledTimes(1);
  });

  it('mount 抛错不外泄', () => {
    const { seen, seam } = captureSeam('registerWidgetAttachment');
    const warn = vi.fn();
    applyAttachment({ id: 'p:a', mount: () => { throw new Error('boom'); } }, {
      seam: seam as never, apiFor: () => api, warn,
    });
    const att = seen[0] as { mount(ctx: unknown): () => void };
    expect(() => att.mount({})).not.toThrow();
    expect(warn).toHaveBeenCalledTimes(1);
  });
});

describe('图例', () => {
  it('action 的 when / run 收到 api 与 indicator', () => {
    const { seen, seam } = captureSeam('registerLegendAction');
    const run = vi.fn();
    applyLegendAction({
      id: 'p:l', icon: 'dsh-orders', tooltip: 'T',
      when: (_api, info) => info.id === 'i1',
      run,
    }, { seam: seam as never, apiFor: () => api, warn: () => {} });
    const desc = seen[0] as {
      id: string; icon: string;
      when(api: ChartApi, info: { id: string; title: string }): boolean;
      run(api: ChartApi, info: { id: string; title: string }): void;
    };
    expect(desc.id).toBe('p--l');
    expect(desc.when(api, { id: 'i1', title: 'T' })).toBe(true);
    desc.run(api, { id: 'i1', title: 'T' });
    expect(run).toHaveBeenCalledWith(api, { id: 'i1', title: 'T' });
  });

  it('callout 里的 run 被包成 (info) =>', () => {
    const { seen, seam } = captureSeam('registerLegendCallout');
    const run = vi.fn();
    applyLegendCallout({
      id: 'p:c',
      callout: () => ({ icon: 'x', content: { items: [{ type: 'button', label: 'Go', run }] } }),
    }, { seam: seam as never, apiFor: () => api, warn: () => {} });
    const desc = seen[0] as { callout(info: unknown): Record<string, unknown> };
    const spec = desc.callout({ id: 'i1', title: 'T' }) as {
      content: { items: Array<{ run(context: unknown, info: unknown): void }> };
    };
    spec.content.items[0]!.run({}, { id: 'i1', title: 'T' });
    expect(run).toHaveBeenCalledWith(api, { id: 'i1', title: 'T' });
  });
});
