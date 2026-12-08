/**
 * masonry 的纯函数、ResizeObserver 跨度与窄容器的 CSS 判据。
 *
 * 8px 行高是 CSS `grid-auto-rows` 的契约:跨度算小的表现是卡片互相重叠,算大的
 * 表现是网格里出现一条永远填不上的空行 —— 两者都只在真实浏览器里看得见,所以
 * 纯函数、测量与响应式规则分开钉。
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createElement, useRef, type ReactElement } from 'react';
import { spanOf, useMasonrySpan } from '../../../src/client/discover/masonry.ts';
import { HOME_CSS } from '../../../src/client/styles.ts';
import { flush, mount, type Mounted } from '../helpers/kit.ts';

/** 可控的 ResizeObserver:记录观察目标,由用例手动触发回调。 */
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

let mounted: Mounted | undefined;

beforeEach(() => {
  FakeResizeObserver.instances = [];
  vi.stubGlobal('ResizeObserver', FakeResizeObserver);
});

afterEach(() => {
  mounted?.unmount();
  mounted = undefined;
  vi.unstubAllGlobals();
});

/**
 * 把一个可变量测成网格跨度。
 * @param props - 量到的高度与是否启用测量。
 * @returns 一个带 `data-span` 的 div。
 */
function SpanProbe(props: { readonly height: number; readonly enabled?: boolean }): ReactElement {
  const ref = useRef<HTMLDivElement | null>(null);
  const span = useMasonrySpan(ref, props.enabled ?? true);
  return createElement('div', {
    'data-span': span,
    ref: (node: HTMLDivElement | null) => {
      ref.current = node;
      if (node === null) return;
      node.getBoundingClientRect = () => ({ height: props.height } as DOMRect);
    },
  });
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
  it('measures the slot on commit and follows ResizeObserver updates', async () => {
    mounted = mount(createElement(SpanProbe, { height: 40 }));
    const probe = mounted.query('[data-span]');
    expect(probe?.getAttribute('data-span')).toBe('5');
    expect(FakeResizeObserver.instances).toHaveLength(1);
    expect(FakeResizeObserver.instances[0]?.observed).toHaveLength(1);

    mounted.rerender(createElement(SpanProbe, { height: 97 }));
    await flush(() => { FakeResizeObserver.instances[0]?.trigger(); });
    expect(mounted.query('[data-span]')?.getAttribute('data-span')).toBe('13');
  });

  it('does not observe while disabled and catches up when enabled', async () => {
    mounted = mount(createElement(SpanProbe, { height: 97, enabled: false }));
    expect(mounted.query('[data-span]')?.getAttribute('data-span')).toBe('1');
    expect(FakeResizeObserver.instances).toHaveLength(0);

    mounted.rerender(createElement(SpanProbe, { height: 97, enabled: true }));
    expect(FakeResizeObserver.instances).toHaveLength(1);
    await flush(() => { FakeResizeObserver.instances[0]?.trigger(); });
    expect(mounted.query('[data-span]')?.getAttribute('data-span')).toBe('13');
  });

  it('disconnects the observer on unmount', () => {
    mounted = mount(createElement(SpanProbe, { height: 40 }));
    const observer = FakeResizeObserver.instances[0];
    mounted.unmount();
    mounted = undefined;
    expect(observer?.disconnected).toBe(true);
  });
});

describe('masonry 样式', () => {
  it('uses 8px auto rows and a slot gutter that also spaces the columns', () => {
    expect(HOME_CSS).toMatch(/\.dsh-invest-home-masonry\s*\{[^}]*grid-auto-rows:\s*8px/);
    // 列间距与卡槽底留白必须同一个值:两套口径时纵向节奏与列宽会在断点上错开。
    expect(HOME_CSS).toMatch(/\.dsh-invest-home-masonry\s*\{[^}]*--home-masonry-gap:\s*12px/);
    expect(HOME_CSS).toMatch(/\.dsh-invest-home-masonry\s*\{[^}]*column-gap:\s*var\(--home-masonry-gap\)/);
    expect(HOME_CSS).toMatch(/\.dsh-invest-home-masonry-item\s*\{[^}]*padding-bottom:\s*var\(--home-masonry-gap\)/);
  });

  it('is one column by default and two columns from a 520px container', () => {
    const narrow = HOME_CSS.slice(0, HOME_CSS.indexOf('@container (min-width: 520px)'));
    expect(narrow).toMatch(/\.dsh-invest-home-masonry\s*\{[^}]*grid-template-columns:\s*minmax\(0, 1fr\)/);

    const wide = HOME_CSS.slice(HOME_CSS.indexOf('@container (min-width: 520px)'));
    expect(wide).toMatch(/\.dsh-invest-home-masonry\s*\{[^}]*grid-template-columns:\s*repeat\(2, minmax\(0, 1fr\)\)/);
    // span 2 只写在宽容器的规则里:窄容器没有这条规则,不需要覆盖。
    expect(wide).toMatch(/\.dsh-invest-home-masonry-item\[data-span='2'\]\s*\{[^}]*grid-column:\s*span 2/);
    expect(narrow).not.toContain(".dsh-invest-home-masonry-item[data-span='2']");
  });
});

/**
 * 取一段以 `@container (min-width: Npx)` 开头的样式(到下一个 `@container` 为止)。
 * @param minWidth - 断点像素值。
 * @returns 该断点的全部规则;没有这个断点时为 undefined。
 */
function containerBlock(minWidth: number): string | undefined {
  const marker = `@container (min-width: ${minWidth}px)`;
  const start = HOME_CSS.indexOf(marker);
  if (start < 0) return undefined;
  const next = HOME_CSS.indexOf('@container', start + marker.length);
  return HOME_CSS.slice(start, next < 0 ? undefined : next);
}

describe('masonry 宽屏列数', () => {
  /** 容器宽度 → 列数;每档都保证单列不窄于约 300px,且只加偶数列。 */
  const BREAKPOINTS: readonly (readonly [number, number])[] = [
    [520, 2], [1280, 4], [1960, 6], [2680, 8],
  ];

  it('每档断点都只改列数,按容器宽度给出更多列', () => {
    for (const [minWidth, columns] of BREAKPOINTS) {
      const block = containerBlock(minWidth);
      expect(block, `缺少 @container (min-width: ${minWidth}px)`).toBeDefined();
      expect(block).toMatch(new RegExp(
        `\\.dsh-invest-home-masonry\\s*\\{[^}]*grid-template-columns:\\s*repeat\\(${columns}, minmax\\(0, 1fr\\)\\)`,
      ));
    }
  });

  it('断点是严格递增的,不会出现「更宽的容器反而更少列」', () => {
    const widths = BREAKPOINTS.map(([minWidth]) => minWidth);
    expect(widths.every((width, index) => index === 0 || width > widths[index - 1]!)).toBe(true);
    // 最窄的一档之后就不再是一列:两列规则必须早于三列规则出现。
    expect(HOME_CSS.indexOf('@container (min-width: 520px)'))
      .toBeLessThan(HOME_CSS.indexOf('@container (min-width: 960px)'));
  });

  it('只在 4 列起启用 dense:2 列保持严格 DOM 顺序', () => {
    expect(containerBlock(520)).not.toContain('grid-auto-flow');
    expect(containerBlock(1280)).toContain('grid-auto-flow: row dense');
    // dense 一旦打开,后面的断点只改列数,不该把它关掉。
    for (const [minWidth] of BREAKPOINTS.slice(2)) {
      expect(containerBlock(minWidth)).not.toMatch(/grid-auto-flow:\s*row\s*;/);
    }
  });

  it('不出现奇数列:跨 2 列的大卡在奇数列里每行必留一个单列洞', () => {
    /*
     * 默认布局 10 张卡有 7 张跨 2 列。3/5/7 列时一行的 2 列卡装不满整行,dense
     * 拿后面的小卡去补洞 —— 实测 3 列时第 10 张会出现在第 5 位。这条钉住「只加
     * 偶数列」这个决定,否则下一次「顺手加个 5 列」又会把顺序打乱。
     */
    for (const [, columns] of BREAKPOINTS) expect(columns % 2).toBe(0);
    // 只查网格自己的规则:信息流是等宽条目,3 列没有这个问题。
    const declared = [...HOME_CSS.matchAll(/@container \(min-width: (\d+)px\)([^@]*)/g)]
      .filter(([, , body]) => body!.includes('.dsh-invest-home-masonry {'))
      .map(([, , body]) => Number(/grid-template-columns:\s*repeat\((\d+),/.exec(body!)?.[1] ?? 0));
    expect(declared.length).toBeGreaterThanOrEqual(BREAKPOINTS.length);
    for (const columns of declared) expect(columns % 2).toBe(0);
  });
});
