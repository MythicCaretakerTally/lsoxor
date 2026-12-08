// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * Masonry 跨度：8px 行高、实测高度与 ResizeObserver 跟随。
 *
 * 跨度算小的表现是卡片互相重叠，算大的表现是网格里出现填不上的空行 —— 两者都只在
 * 真实浏览器里看得见，所以纯函数与测量分开钉。
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useRef } from 'react';
import { spanOf, useMasonrySpan } from '../src/masonry.ts';
import { flush, mount } from './helpers/render.tsx';

class FakeResizeObserver {
  static instances: FakeResizeObserver[] = [];

  readonly observed: Element[] = [];
  disconnected = false;
  private readonly callback: ResizeObserverCallback;

  constructor(callback: ResizeObserverCallback) {
    this.callback = callback;
    FakeResizeObserver.instances.push(this);
  }

  observe(node: Element): void {
    this.observed.push(node);
  }

  unobserve(): void {
    /* 用例不关心单项取消 */
  }

  disconnect(): void {
    this.disconnected = true;
  }

  trigger(): void {
    this.callback([], this as unknown as ResizeObserver);
  }
}

beforeEach(() => {
  FakeResizeObserver.instances = [];
  vi.stubGlobal('ResizeObserver', FakeResizeObserver);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

/**
 * 把一个可变量测成网格跨度。
 * @param props - 量到的高度与是否启用测量。
 * @returns 一个带 `data-span` 的 div。
 */
function SpanProbe(props: { readonly height: number; readonly enabled?: boolean }) {
  const ref = useRef<HTMLDivElement | null>(null);
  const span = useMasonrySpan(ref, props.enabled ?? true);
  return (
    <div
      data-span={span}
      ref={(node) => {
        ref.current = node;
        if (node === null) return;
        node.getBoundingClientRect = () => ({ height: props.height } as DOMRect);
      }}
    />
  );
}

describe('spanOf', () => {
  it('rounds a slot height up to 8px grid rows and never returns zero', () => {
    expect(spanOf(97)).toBe(13);
    expect(spanOf(8)).toBe(1);
    expect(spanOf(9)).toBe(2);
    expect(spanOf(1)).toBe(1);
    expect(spanOf(0)).toBe(1);
    expect(spanOf(-5)).toBe(1);
    expect(spanOf(Number.NaN)).toBe(1);
    expect(spanOf(Number.POSITIVE_INFINITY)).toBe(1);
  });
});

describe('useMasonrySpan', () => {
  it('measures on commit and follows ResizeObserver updates', async () => {
    const view = mount(<SpanProbe height={40} />);
    expect(view.query('[data-span]')?.getAttribute('data-span')).toBe('5');
    expect(FakeResizeObserver.instances).toHaveLength(1);
    expect(FakeResizeObserver.instances[0]?.observed).toHaveLength(1);

    view.rerender(<SpanProbe height={97} />);
    await flush(() => { FakeResizeObserver.instances[0]?.trigger(); });
    expect(view.query('[data-span]')?.getAttribute('data-span')).toBe('13');
    view.unmount();
  });

  it('does not observe while disabled and catches up when enabled', async () => {
    const view = mount(<SpanProbe height={97} enabled={false} />);
    expect(view.query('[data-span]')?.getAttribute('data-span')).toBe('1');
    expect(FakeResizeObserver.instances).toHaveLength(0);

    view.rerender(<SpanProbe height={97} enabled />);
    expect(FakeResizeObserver.instances).toHaveLength(1);
    await flush(() => { FakeResizeObserver.instances[0]?.trigger(); });
    expect(view.query('[data-span]')?.getAttribute('data-span')).toBe('13');
    view.unmount();
  });

  it('disconnects the observer on unmount', () => {
    const view = mount(<SpanProbe height={40} />);
    const observer = FakeResizeObserver.instances[0];
    view.unmount();
    expect(observer?.disconnected).toBe(true);
  });
});
