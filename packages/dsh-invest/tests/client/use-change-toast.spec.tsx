/**
 * 边沿触发的通知:值变了才发,重复同值不发,首帧按「没有上一次」处理。
 *
 * @module tests/client/use-change-toast
 */

import { createElement, Fragment } from 'react';
import { afterEach, describe, expect, it } from 'vitest';

import { InvestToastHost } from '../../src/client/components/toast-host.tsx';
import { useChangeToast } from '../../src/client/components/use-change-toast.ts';
import { flush, mount, type Mounted } from './helpers/kit.ts';

const t = (key: string): string => key;
const items = (): Element[] => [...document.querySelectorAll('[role="status"], [role="alert"]')];

let view: Mounted | undefined;

afterEach(() => {
  view?.unmount();
  view = undefined;
  document.body.textContent = '';
});

function Probe({ down }: { down: boolean }) {
  useChangeToast(down, (previous, next) => {
    // 首帧没有「上一次」:已经断线才说,正常就不说。
    if (previous === undefined) return next ? downToast() : undefined;
    return next ? downToast() : {
      title: '已恢复实时',
      kind: 'success',
      duration: Infinity,
      id: 'chart.live',
    };
  });
  return null;
}

function downToast() {
  return { title: '实时不可用', kind: 'error' as const, duration: Infinity, id: 'chart.live' };
}

const render = (down: boolean): void => {
  const element = createElement(Fragment, null,
    createElement(InvestToastHost, { t }),
    createElement(Probe, { down }),
  );
  if (view === undefined) view = mount(element);
  else view.rerender(element);
};

describe('useChangeToast', () => {
  it('首帧为 false 不发;翻到 true 发一条;重复 true 不叠', async () => {
    render(false);
    await flush(async () => {});
    expect(items()).toHaveLength(0);

    render(true);
    await flush(async () => {});
    expect(items()).toHaveLength(1);
    expect(document.body.textContent).toContain('实时不可用');

    render(true);
    await flush(async () => {});
    expect(items()).toHaveLength(1);
  });

  it('回落到 false 会说“恢复”,再回落到 false 不重复', async () => {
    render(true);
    await flush(async () => {});
    expect(document.body.textContent).toContain('实时不可用');

    render(false);
    await flush(async () => {});
    expect(document.body.textContent).toContain('已恢复实时');

    render(false);
    await flush(async () => {});
    expect(items()).toHaveLength(1);
  });
});
