// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 截图：写进本次运行的产物目录，并 attach 到 Playwright 报告。
 *
 * 只用 `testInfo.outputPath` 不够 —— 测试通过后 output 目录会被清掉，
 * 「跑绿了就看不到图」正是 e2e 最该避免的；attach 让图留在 HTML 报告里。
 *
 * @module e2e/support/shot
 */

import { writeFile } from 'node:fs/promises';
import type { Page, TestInfo } from '@playwright/test';

/**
 * 截图并留进报告。
 * @param page - Playwright 页面。
 * @param testInfo - 当前测试信息。
 * @param name - ASCII 文件名（不含扩展名）。
 * @param fullPage - 是否整页。
 */
export async function shot(page: Page, testInfo: TestInfo, name: string, fullPage = true): Promise<void> {
  const png = await page.screenshot({ fullPage });
  await writeFile(testInfo.outputPath(`${name}.png`), png);
  await testInfo.attach(name, { body: png, contentType: 'image/png' });
}
