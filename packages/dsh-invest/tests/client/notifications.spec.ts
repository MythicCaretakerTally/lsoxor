// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 插件级通知面:一个挂在 `shell.overlay` 上的 store + React 宿主,文案/去重/上限/计时
 * 都在这一层定。
 *
 * 宿主跑在 jsdom 里,这里断言的是用户会看到的那几个节点与角色,不碰模块内部状态。
 *
 * @module tests/client/notifications
 */

import { createElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { ChartPage } from '../../src/client/components/chart-page.tsx';
import { InvestToastHost } from '../../src/client/components/toast-host.tsx';
import { showDetailToast, showToast } from '../../src/client/notifications.ts';
import { flush, mount, type Mounted } from './helpers/kit.ts';

const t = (key: string): string => key;

let view: Mounted | undefined;

const render = (): Mounted => {
  view = mount(createElement(InvestToastHost, { t }));
  return view;
};

const items = (): Element[] => [...document.querySelectorAll('[role="status"], [role="alert"]')];
const closes = (): HTMLElement[] => [...document.querySelectorAll<HTMLElement>('button[aria-label="toast.close"]')];

const toast = async (request: Parameters<typeof showToast>[0]): Promise<void> => {
  await flush(async () => { showToast(request); });
};
const detail = async (message: string, kind?: 'info' | 'success' | 'error'): Promise<void> => {
  await flush(async () => { showDetailToast(message, kind); });
};

afterEach(() => {
  vi.useRealTimers();
  view?.unmount();
  view = undefined;
  document.body.innerHTML = '';
});

describe('通知面', () => {
  it('展示标题与描述', async () => {
    render();
    await toast({ title: '画线未能保存', description: '磁盘满', duration: Infinity });

    expect(items()).toHaveLength(1);
    expect(items()[0]!.textContent).toContain('画线未能保存');
    expect(items()[0]!.textContent).toContain('磁盘满');
  });

  it('同一 id 原地更新,不叠第二张', async () => {
    render();
    await toast({ title: '第一次', id: 'chart.save', duration: Infinity });
    await toast({ title: '第二次', id: 'chart.save', duration: Infinity });

    expect(items()).toHaveLength(1);
    expect(items()[0]!.textContent).toContain('第二次');
    expect(items()[0]!.textContent).not.toContain('第一次');
  });

  it('详情页的 ctx.toast 落到同一面,error 是 alert', async () => {
    render();
    await detail('取数失败', 'error');

    expect(items()).toHaveLength(1);
    expect(items()[0]!.getAttribute('role')).toBe('alert');
    // 详情页一次只留一张:连续失败不该一人一张卡。
    await detail('补数据也失败', 'error');
    expect(items()).toHaveLength(1);
    expect(items()[0]!.textContent).toContain('补数据也失败');
  });

  it('最多三条,第 4 条挤掉最早的一条', async () => {
    render();
    await flush(async () => {
      for (const name of ['一', '二', '三', '四']) {
        showToast({ title: `第${name}条`, id: name, duration: Infinity });
      }
    });

    expect(items()).toHaveLength(3);
    expect(document.body.textContent).not.toContain('第一条');
    expect(document.body.textContent).toContain('第四条');
  });

  it('关闭按钮只移除本条', async () => {
    render();
    await flush(async () => {
      showToast({ title: '第一条', id: 'a', duration: Infinity });
      showToast({ title: '第二条', id: 'b', duration: Infinity });
    });

    expect(closes()).toHaveLength(2);
    await flush(async () => { closes()[0]!.click(); });
    expect(items()).toHaveLength(1);
    expect(document.body.textContent).toContain('第二条');
  });

  it('到点自动消失,Infinity 常驻', async () => {
    vi.useFakeTimers();
    render();
    await flush(async () => {
      showToast({ title: '会走', id: 'a', duration: 1000 });
      showToast({ title: '常驻', id: 'b', duration: Infinity });
    });
    expect(items()).toHaveLength(2);

    await flush(async () => { await vi.advanceTimersByTimeAsync(999); });
    expect(items()).toHaveLength(2);
    await flush(async () => { await vi.advanceTimersByTimeAsync(1); });
    expect(items()).toHaveLength(1);
    expect(document.body.textContent).toContain('常驻');
  });

  it('kind 落到 role:error 用 alert,success 用 status', async () => {
    render();
    await flush(async () => {
      showToast({ title: '失败', kind: 'error', duration: Infinity });
      showToast({ title: '成功', kind: 'success', duration: Infinity });
    });

    expect(items()[0]!.getAttribute('role')).toBe('alert');
    expect(items()[1]!.getAttribute('role')).toBe('status');
  });

  it('区域名与关闭按钮走字典', async () => {
    render();
    await toast({ title: '一条', duration: Infinity });

    expect(document.querySelector('[role="region"]')?.getAttribute('aria-label')).toBe('toast.region');
    expect(closes()[0]!.getAttribute('aria-label')).toBe('toast.close');
  });

  it('语言变化后区域名与关闭按钮重新渲染', async () => {
    let locale: 'zh' | 'en' = 'zh';
    let notify: () => void = () => {};
    view = mount(createElement(InvestToastHost, {
      t: (key: string) => `${locale}:${key}`,
      subscribeLocale: (listener) => {
        notify = listener;
        return () => { notify = () => {}; };
      },
    }));
    await toast({ title: '一条', duration: Infinity });
    expect(document.querySelector('[role="region"]')?.getAttribute('aria-label')).toBe('zh:toast.region');

    locale = 'en';
    await flush(async () => { notify(); });
    expect(document.querySelector('[role="region"]')?.getAttribute('aria-label')).toBe('en:toast.region');
    expect(document.querySelector('[role="region"] button')?.getAttribute('aria-label')).toBe('en:toast.close');
  });

  it('图表页卸载之后通知仍然出现(宿主在 shell.overlay 上,不随页卸载)', async () => {
    render();
    const page = mount(createElement(ChartPage, { slug: 'btc-1h', t }));
    page.unmount();

    await toast({ title: '切走之后也看得见', duration: Infinity });
    expect(items()).toHaveLength(1);
  });
});
