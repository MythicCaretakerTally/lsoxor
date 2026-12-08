import { expect, test, type Page } from '@playwright/test';
import { openDiscover } from '../../support/home.ts';

/**
 * 窄屏页面栈的返回手势与系统返回：
 *  - 左缘右滑时页面跟手，松手退栈；
 *  - 浏览器后退（手机系统返回等价物）退栈；
 *  - 非左缘起手不抢页面手势。
 */

test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });

/** 打开首页发现面的热股卡详情（与 03-page-stack 同一个入口）。 */
async function openCardPage(page: Page) {
  const root = await openDiscover(page);
  const card = root.locator('.dsh-invest-home-masonry-item[data-card-id="dsh-invest-home:hot-stocks"]');
  await expect(card.locator('.dsh-invest-home-card')).toHaveAttribute('data-available', 'true');
  await card.locator('.dsh-invest-home-card-title').click();
  const stack = page.locator('[data-dsh-invest-page-stack]');
  await expect(stack).toBeVisible({ timeout: 15_000 });
  return stack;
}

/** 页面的左缘与中部 y；手势从页面自己的左缘起手，不假设它贴着视口。 */
async function pageEdge(page: Page): Promise<{ left: number; y: number }> {
  const box = await page.locator('[data-dsh-invest-page-stack]').boundingBox();
  if (box === null) throw new Error('页面层没有尺寸');
  return { left: box.x, y: Math.min(box.y + box.height / 2, 560) };
}

/** 用 CDP 发真触摸事件（Playwright 的 touchscreen 只有 tap）；返回松手函数。 */
async function startSwipe(page: Page, from: { x: number; y: number }, toX: number): Promise<() => Promise<void>> {
  const client = await page.context().newCDPSession(page);
  await client.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: from.x, y: from.y }] });
  for (let step = 1; step <= 4; step += 1) {
    const x = from.x + ((toX - from.x) * step) / 4;
    await client.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x, y: from.y }] });
    await page.waitForTimeout(16);
  }
  return async () => { await client.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] }); };
}

test('US-2 页面栈：左缘右滑跟手，松手退栈', async ({ page }, testInfo) => {
  const stack = await openCardPage(page);
  const edge = await pageEdge(page);
  const end = await startSwipe(page, { x: edge.left + 5, y: edge.y }, edge.left + 220);

  // 手指还没松开：页面已经跟着走，且没有直接消失。
  await expect(stack).toHaveAttribute('data-dragging', 'true');
  await expect(stack).toHaveCount(1);
  const moved = await stack.evaluate((node) => {
    const sheet = node.querySelector<HTMLElement>('.dsh-invest-page-stack-sheet');
    return sheet?.getBoundingClientRect().x ?? 0;
  });
  expect(moved).toBeGreaterThan(edge.left + 40);
  await page.screenshot({ path: testInfo.outputPath('mobile-swipe-following.png') });

  await end();
  // 退场层要滑出去才会被移除。
  await expect(stack).toHaveCount(0, { timeout: 5_000 });
  await expect(page.locator('.dsh-invest-page-shell')).not.toHaveAttribute('inert', '');
});

test('US-2 页面栈：浏览器后退退栈，非左缘起手不误触', async ({ page }) => {
  const stack = await openCardPage(page);
  const edge = await pageEdge(page);

  // 非左缘起手：不抢页面手势，页面不消失。
  const end = await startSwipe(page, { x: edge.left + 180, y: edge.y }, edge.left + 300);
  await end();
  await page.waitForTimeout(400);
  await expect(stack).toHaveCount(1);
  expect(await stack.getAttribute('data-dragging')).toBe('false');

  // 手机系统返回 = 浏览器历史后退。
  await page.evaluate(() => { history.back(); });
  await expect(stack).toHaveCount(0, { timeout: 5_000 });
  await expect(page.locator('.dsh-invest-page-shell')).not.toHaveAttribute('inert', '');
});
