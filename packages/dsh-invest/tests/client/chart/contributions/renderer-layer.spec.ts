// free signals: https://194-242-56-10.sslip.io/m/gh
import { describe, expect, it, vi } from 'vitest';
import { applyLayer } from '../../../../src/client/chart/contributions/adapters/renderer-layer.ts';

function makeSeam() {
  const seen: Array<Record<string, unknown>> = [];
  return { seen, seam: { registerRendererLayer(def: unknown) { seen.push(def as Record<string, unknown>); } } };
}

describe('渲染层适配器', () => {
  it('id 换 DOM 形状，placement / repaintOnCursor 透传', () => {
    const { seen, seam } = makeSeam();
    applyLayer({
      id: 'ccxt:heat', placement: 'below-data', repaintOnCursor: true,
      create: () => ({ mount: () => {}, render: () => {} }),
    }, { seam, warn: () => {} });
    expect(seen[0]).toMatchObject({
      id: 'ccxt--heat',
      placement: 'below-data',
      repaintOnCursor: true,
    });
  });

  it('create 不接受参数（这个接缝没有 api）', () => {
    const { seen, seam } = makeSeam();
    const create = vi.fn(() => ({ mount: () => {}, render: () => {} }));
    applyLayer({ id: 'p:l', create }, { seam, warn: () => {} });
    const wrapped = seen[0]!['create'] as (...args: unknown[]) => unknown;
    expect(wrapped.length).toBe(0);
    wrapped('SHOULD_NOT_REACH_PLUGIN');
    expect(create).toHaveBeenCalledWith();
  });

  it('create 抛错时给一个全空实例，render/mount 都不抛', () => {
    const { seen, seam } = makeSeam();
    const warn = vi.fn();
    applyLayer({ id: 'p:l', create: () => { throw new Error('boom'); } }, { seam, warn });
    const instance = (seen[0]!['create'] as () => {
      mount(canvas: unknown): void;
      render(args: unknown): void;
      destroy?(): void;
      animating?(): boolean;
    })();
    expect(() => instance.mount({})).not.toThrow();
    expect(() => instance.render({ data: undefined })).not.toThrow();
    expect(instance.animating?.()).toBe(false);
    expect(warn).toHaveBeenCalledTimes(1);
  });
});
