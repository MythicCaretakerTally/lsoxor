// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 执行会话渲染边界的兜底界面：弹窗报原因，页内留重试。
 * @module tests/client/executor-session-boundary
 */

import { afterEach, expect, it, vi } from 'vitest';
import type { ReactElement } from 'react';
import { translatorFor } from '../../src/client/i18n.ts';
import { ExecutorSessionBoundary } from '../../src/client/executor-session-boundary.tsx';
import { flush, mount } from './helpers/kit.ts';

/** 会抛错的子节点；`armed` 为 false 时不再抛（模拟「重试后恢复正常」）。 */
let armed = true;
function Boom(): ReactElement {
  if (armed) throw new Error('boom from child');
  return <span data-testid="recovered">recovered</span>;
}

const t = translatorFor('zh');

afterEach(() => {
  armed = false;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it('renders the child verbatim when nothing throws', () => {
  armed = false;
  const page = mount(<ExecutorSessionBoundary t={t}><Boom /></ExecutorSessionBoundary>);
  expect(page.query('[data-testid="recovered"]')).not.toBeNull();
  expect(page.query('[data-session-render-error]')).toBeNull();
  page.unmount();
});

it('reports a render failure in a host dialog and keeps a retry entry on the page', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', { status: 200 })));
  // React 会把捕获到的错误再往 console.error 打一份；静音即可，断言的是界面。
  vi.spyOn(console, 'error').mockImplementation(() => { /* 静音 */ });
  armed = true;
  const page = mount(<ExecutorSessionBoundary t={t}><Boom /></ExecutorSessionBoundary>);

  const dialog = document.body.querySelector('[role="dialog"]');
  expect(dialog?.textContent).toContain('执行会话没能画出来');
  expect(dialog?.textContent).toContain('boom from child');

  // 关掉弹窗之后，页内的重试入口还在 —— 不能只剩一块空白。
  await flush(() => {
    (dialog?.querySelector('button[aria-label="关闭"]') as HTMLButtonElement | null)?.click();
  });
  expect(document.body.querySelector('[role="dialog"]')).toBeNull();
  expect(page.query('[data-session-render-error] button')).not.toBeNull();

  // 子节点恢复正常后再重试，界面必须真的回来。
  armed = false;
  await flush(() => { (page.query('[data-session-render-error] button') as HTMLButtonElement).click(); });
  expect(page.query('[data-testid="recovered"]')).not.toBeNull();
  expect(page.query('[data-session-render-error]')).toBeNull();
  page.unmount();
});

it('keeps a way out of the page when the render failure sticks', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', { status: 200 })));
  vi.spyOn(console, 'error').mockImplementation(() => { /* 静音 */ });
  armed = true;
  const leave = vi.fn();
  const page = mount(<ExecutorSessionBoundary t={t} onLeave={leave}><Boom /></ExecutorSessionBoundary>);
  const dialog = document.body.querySelector('[role="dialog"]');
  expect(dialog?.querySelector('[data-executor-session-error-leave]')).not.toBeNull();

  await flush(() => {
    (dialog?.querySelector('[data-executor-session-error-leave]') as HTMLButtonElement | null)?.click();
  });
  expect(leave).toHaveBeenCalledTimes(1);

  // 关掉弹窗后，页内也留着同一条出路：整页盖着工作台，退不出去就点不到导航。
  await flush(() => {
    (dialog?.querySelector('button[aria-label="关闭"]') as HTMLButtonElement | null)?.click();
  });
  expect(document.body.querySelector('[role="dialog"]')).toBeNull();
  await flush(() => {
    (page.query('[data-session-render-error] [data-executor-session-error-back]') as HTMLButtonElement).click();
  });
  expect(leave).toHaveBeenCalledTimes(2);
  page.unmount();
});

it('sends the user home when a render failure cannot be retried', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', { status: 200 })));
  vi.spyOn(console, 'error').mockImplementation(() => { /* 静音 */ });
  armed = true;
  const home = vi.fn();
  const page = mount(<ExecutorSessionBoundary t={t} onHome={home}><Boom /></ExecutorSessionBoundary>);

  const dialog = document.body.querySelector('[role="dialog"]');
  const homeButton = dialog?.querySelector('[data-executor-session-error-home]') as HTMLButtonElement | null;
  expect(homeButton?.textContent).toBe('返回首页');
  expect(dialog?.querySelector('[data-executor-session-error-leave]')).toBeNull();

  await flush(() => { homeButton?.click(); });
  expect(home).toHaveBeenCalledTimes(1);

  await flush(() => {
    (dialog?.querySelector('button[aria-label="关闭"]') as HTMLButtonElement | null)?.click();
  });
  expect(document.body.querySelector('[role="dialog"]')).toBeNull();
  await flush(() => {
    (page.query('[data-session-render-error] [data-executor-session-error-home]') as HTMLButtonElement).click();
  });
  expect(home).toHaveBeenCalledTimes(2);
  page.unmount();
});

it('falls back to English when no translator is injected', () => {
  vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', { status: 200 })));
  vi.spyOn(console, 'error').mockImplementation(() => { /* 静音 */ });
  armed = true;
  const page = mount(<ExecutorSessionBoundary><Boom /></ExecutorSessionBoundary>);
  const dialog = document.body.querySelector('[role="dialog"]');
  expect(dialog?.textContent).toContain('The executor session could not be rendered');
  page.unmount();
});
