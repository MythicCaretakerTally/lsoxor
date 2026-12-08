// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * DetailTabFrame：四态都有可断言文本，error 的按钮走传入的 retry。
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { createElement } from 'react';
import { DetailTabFrame } from '../../../src/client/detail-tabs/frame.tsx';
import { createLocaleSource, DICT_EN } from '../../../src/client/i18n.ts';
import type { DatasetState } from '../../../src/client/use-dataset.ts';
import { flush, mount, type Mounted } from '../helpers/kit.ts';

let mounted: Mounted | undefined;

afterEach(() => {
  mounted?.unmount();
  mounted = undefined;
});

function frame(state: DatasetState<unknown>, onRetry = vi.fn()) {
  return createElement(DetailTabFrame, {
    state,
    t: (key: string) => (DICT_EN as Record<string, string>)[key] ?? key,
    onRetry,
    testId: 'tab-body',
    children: createElement('span', null, 'READY'),
  });
}

const retry = (): void => undefined;

describe('DetailTabFrame', () => {
  it('loading 有 aria-busy 与可读文本', () => {
    mounted = mount(frame({ status: 'loading', retry }));
    expect(mounted.query('[data-testid="tab-body"]')?.getAttribute('aria-busy')).toBe('true');
    expect(mounted.text()).toContain(DICT_EN['state.loading']);
  });

  it('error 显示说明与重试；点按钮调用 onRetry', async () => {
    const onRetry = vi.fn();
    mounted = mount(frame({ status: 'error', code: 'upstream-error', message: 'boom', retry }, onRetry));
    expect(mounted.text()).toContain(DICT_EN['state.error']);
    expect(mounted.text()).toContain(DICT_EN['state.retry']);
    await flush(() => {
      (mounted!.query('.dsh-invest-market-text-button') as HTMLElement | null)?.click();
    });
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it('empty 与 ready 都画出来', () => {
    mounted = mount(frame({ status: 'empty', retry }));
    expect(mounted.text()).toContain(DICT_EN['state.empty']);
    mounted.unmount();
    mounted = mount(frame({ status: 'ready', value: {}, asOf: 1, stale: false, cached: false, retry }));
    expect(mounted.text()).toContain('READY');
  });
});
