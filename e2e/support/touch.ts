// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 真触摸与鼠标选字的 e2e 小工具。
 *
 * Playwright 的 `touchscreen` 只有 tap；翻页器的触摸拖动要用 CDP 发
 * `Input.dispatchTouchEvent`。桌面上下文不需要打开触摸模拟：CDP 的触摸事件
 * 已经会派发 `pointerType: "touch"`，且不会把整页样式切成 `(pointer: coarse)`。
 *
 * @module e2e/support/touch
 */

import type { Locator, Page } from '@playwright/test';

/** 元素在视口里的矩形。 */
export interface DragBox {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

/**
 * 在矩形内做一次真触摸横滑。
 * @param page - Playwright 页面。
 * @param box - 手势区域（通常是翻页器视口）。
 * @param options - 起止比例（0..1）与可选 y；缺省取垂直中点。
 */
export async function touchDrag(
  page: Page,
  box: DragBox,
  options: { readonly from: number; readonly to: number; readonly y?: number },
): Promise<void> {
  const client = await page.context().newCDPSession(page);
  const y = options.y ?? box.y + box.height / 2;
  const fromX = box.x + box.width * options.from;
  const toX = box.x + box.width * options.to;
  await client.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: fromX, y }] });
  for (let step = 1; step <= 10; step += 1) {
    const x = fromX + ((toX - fromX) * step) / 10;
    await client.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x, y }] });
    await page.waitForTimeout(16);
  }
  await client.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
}

/**
 * 用鼠标横拖过一段文字，返回浏览器当前选中的文本。
 *
 * 在鼠标还按着时读取选区，然后把指针移到页面空白处再松手：卡片/行情行本身
 * 有点击行为，原地松手会被当成一次点击，把详情页打开、选区也被清掉。
 * @param page - Playwright 页面。
 * @param target - 要拖选的元素。
 * @returns 选中的文本（没选上时为空串）。
 */
export async function selectAcross(page: Page, target: Locator): Promise<string> {
  const box = await target.boundingBox();
  if (box === null) throw new Error('要拖选的元素不在视口里');
  const y = box.y + box.height / 2;
  await page.mouse.move(box.x + 2, y);
  await page.mouse.down();
  await page.mouse.move(box.x + Math.max(2, box.width - 2), y, { steps: 6 });
  const selected = await page.evaluate(() => window.getSelection()?.toString() ?? '');
  // 中间聊天区的空白：不是卡片，松手不会触发详情；选区已在上一行取走。
  await page.mouse.move(400, 500, { steps: 5 });
  await page.mouse.up();
  return selected;
}
