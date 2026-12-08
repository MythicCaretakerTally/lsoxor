// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 宿主的 `view` 请求 → 页面栈整页。
 *
 * 钉的是三条:落点必须是 `pages.open`（入场动画只在那里发生）,同一条会话不重复
 * 压栈（否则退栈一次还在原地、动画重播）,以及不认识的 kind / 缺参数时什么都不做
 * 而不是抛错。
 * @module tests/client/view-request
 */

import { describe, expect, test } from 'vitest';
import { createPages } from '../../src/client/invest/pages.ts';
import { applyViewRequest } from '../../src/client/view-request.ts';
import { EXECUTOR_SESSION_PAGE } from '../../src/shared/pages.ts';

/** 装好执行会话整页的页面栈。 */
function stack() {
  const pages = createPages();
  pages.register({ kind: EXECUTOR_SESSION_PAGE, component: () => null });
  return pages;
}

describe('applyViewRequest', () => {
  test('把视图请求压成整页,并带上标题', () => {
    const pages = stack();
    expect(applyViewRequest({
      kind: EXECUTOR_SESSION_PAGE,
      params: { executorSessionId: 'es_1' },
      title: 'BTC 网格',
    }, pages)).toEqual({ opened: true });

    expect(pages.stack()).toHaveLength(1);
    expect(pages.top()).toMatchObject({
      kind: EXECUTOR_SESSION_PAGE,
      params: { executorSessionId: 'es_1' },
      title: 'BTC 网格',
    });
  });

  test('标题缺省时退回会话 id,不让页面栈显示空标题', () => {
    const pages = stack();
    applyViewRequest({ kind: EXECUTOR_SESSION_PAGE, params: { executorSessionId: 'es_1' } }, pages);
    expect(pages.top()?.title).toBe('es_1');
  });

  test('同一条会话已经在栈里时不再压第二页(不重播入场动画)', () => {
    const pages = stack();
    expect(applyViewRequest({ kind: EXECUTOR_SESSION_PAGE, params: { executorSessionId: 'es_1' } }, pages))
      .toEqual({ opened: true });
    expect(applyViewRequest({ kind: EXECUTOR_SESSION_PAGE, params: { executorSessionId: 'es_1' } }, pages))
      .toEqual({ opened: false });
    expect(pages.stack()).toHaveLength(1);
  });

  test('不是执行会话、或没有会话 id 时什么都不做', () => {
    const pages = stack();
    expect(applyViewRequest({ kind: 'instrument', params: { ticker: 'BTCUSDT' } }, pages))
      .toEqual({ opened: false });
    expect(applyViewRequest({ kind: EXECUTOR_SESSION_PAGE, params: {} }, pages))
      .toEqual({ opened: false });
    expect(applyViewRequest({ kind: EXECUTOR_SESSION_PAGE, params: { executorSessionId: '  ' } }, pages))
      .toEqual({ opened: false });
    expect(pages.stack()).toHaveLength(0);
  });
});
