// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 价格预警：空态 → 新建 → 假行情穿线 → 状态/命中 → 暂停。
 *
 * e2e 隔离 DSH 用 `DSH_E2E_PRICE_ALERT=1` 注入 schedule 包内的假行情面：
 * read 播种 99，订阅后 400ms 发一根 101 的收盘 bar 穿过 100。
 *
 * @module e2e/packages/schedule/05-price-alert
 */

import { expect, test } from '@playwright/test';
import { openHome } from '../../support/home.ts';

/** 页面栈里的页面会盖住一级导航；回首页/价格预警页之前先退回工作台。 */
async function backToWorkbench(page: import('@playwright/test').Page): Promise<void> {
  for (let attempt = 0; attempt < 4; attempt += 1) {
    const back = page.locator('.dsh-invest-page-back').first();
    if (!(await back.isVisible().catch(() => false))) return;
    await back.click({ timeout: 5_000 }).catch(() => {});
    await page.waitForTimeout(200);
  }
}
import {
  openPriceAlert,
  openPriceAlertEditor,
  openPriceAlerts,
  priceAlertDetailSurface,
  priceAlertSurface,
  resetOwnPriceAlerts,
  savePriceAlert,
  unique,
} from './helpers.ts';

test.describe('US-93 价格预警:建一条、等穿线、看命中', () => {
  test('空态 → 新建 → 命中 → 暂停', async ({ page }, testInfo) => {
    test.setTimeout(180_000);
    await openPriceAlerts(page);
    await resetOwnPriceAlerts(page);
    await page.reload();
    await openPriceAlerts(page);

    const empty = page.getByTestId('price-alert-empty');
    await expect(empty).toBeVisible({ timeout: 20_000 });
    await page.waitForTimeout(400);
    await page.screenshot({ path: testInfo.outputPath('price-alert-empty.png'), fullPage: true });

    const title = unique('Price alert');
    const editor = await openPriceAlertEditor(page);
    // symbol picker 用核心 `dsh-invest` 命名空间，不能把 schedule 的 t 传进去。
    await editor.getByRole('button', { name: /^(Pick|选择)$/ }).click();
    await expect(page.getByPlaceholder(/Search by pair or name|按交易对或名称搜索/)).toBeVisible({ timeout: 5_000 });
    await page.keyboard.press('Escape');
    await page.waitForTimeout(200);
    await page.screenshot({ path: testInfo.outputPath('price-alert-picker.png'), fullPage: true });
    await savePriceAlert(page, {
      title,
      ticker: 'BTCUSDT',
      level: '100',
      timeframe: '1m',
      targets: 'none',
    });

    const surface = priceAlertSurface(page);
    const row = surface.locator('[data-testid="price-alert-row"]', { hasText: title }).first();
    await expect(row).toBeVisible({ timeout: 20_000 });
    await expect(row).toContainText(/Active|运行中/, { timeout: 20_000 });
    /*
     * 命中在 400ms 后由假源发出。列表行能重新渲染成「最近触发 101」只能来自
     * mux alerts 推送；没有轮询兜底。
     */
    await expect(row).toContainText(/(Last hit|最近触发)\s*101/, { timeout: 5_000 });
    // 命中写进 outbox；核心浏览器半在右下角弹 toast。
    const toast = page.locator('.dsh-invest-toast').filter({ hasText: /BTCUSDT|Cross above|上穿/ }).first();
    await expect(toast).toBeVisible({ timeout: 5_000 });
    // 通知展示行情事实，不展示可自动生成的规则标题（Price alert-…）。
    await expect(toast).not.toContainText(title);
    await page.waitForTimeout(450);
    await page.screenshot({ path: testInfo.outputPath('price-alert-list.png'), fullPage: true });
    await page.screenshot({ path: testInfo.outputPath('price-alert-toast.png'), fullPage: true });

    // 同一条命中在首页「消息」里：outbox 列表按日分组，行标题是规则标题。
    await backToWorkbench(page);
    await openHome(page);
    const bell = page.getByRole('button', { name: /^(Messages|消息)$/ });
    await expect(bell.locator('.dsh-invest-home-icon-badge')).toBeVisible();
    await bell.click();
    // 消息中心是宿主页面栈的一页，不是弹窗。
    const outbox = page.getByTestId('outbox-page');
    await expect(outbox).toBeVisible({ timeout: 10_000 });
    await expect(page.locator('.dsh-invest-page-stack')).toBeVisible();
    await expect(outbox).toContainText(/BTCUSDT.*(上穿|above)/, { timeout: 10_000 });
    await expect(outbox.locator('.dsh-invest-outbox-row').first()).toContainText(/BTCUSDT|Break|上穿/);
    await expect(outbox).not.toContainText(title);

    // 第二级缓存确实写进了 IndexedDB：断开宿主后列表还能先出内容。
    const cachedTitles = await page.evaluate(async () => {
      const db = await new Promise<IDBDatabase>((resolve, reject) => {
        const request = indexedDB.open('dsh-invest:outbox');
        request.onsuccess = () => { resolve(request.result); };
        request.onerror = () => { reject(request.error); };
      });
      const tx = db.transaction('messages', 'readonly');
      const rows = await new Promise<unknown[]>((resolve, reject) => {
        const request = tx.objectStore('messages').getAll();
        request.onsuccess = () => { resolve(request.result); };
        request.onerror = () => { reject(request.error); };
      });
      db.close();
      return rows.map((row) => (row as { message?: { title?: string } }).message?.title ?? '');
    });
    expect(cachedTitles.some((one) => /BTCUSDT.*(上穿|above)/.test(one))).toBe(true);
    expect(cachedTitles).not.toContain(title);
    await page.waitForTimeout(450);
    await page.screenshot({ path: testInfo.outputPath('outbox-list.png'), fullPage: true });

    // 深色面同一条列表：令牌全部来自宿主，未读竖条与分组标题仍要可读。
    await page.emulateMedia({ colorScheme: 'dark' });
    await page.waitForTimeout(400);
    await page.screenshot({ path: testInfo.outputPath('outbox-list-dark.png'), fullPage: true });
    await page.emulateMedia({ colorScheme: 'light' });
    await backToWorkbench(page);
    await expect(page.getByTestId('outbox-page')).toBeHidden();
    await openPriceAlerts(page);

    const detail = await openPriceAlert(page, title);
    await expect(detail.getByTestId('price-alert-hit').first()).toContainText('101', { timeout: 5_000 });
    await page.waitForTimeout(450);
    await page.screenshot({ path: testInfo.outputPath('price-alert-detail.png'), fullPage: true });

    await detail.getByTestId('price-alert-toggle').click();
    await expect(priceAlertDetailSurface(page)).toContainText(/Paused|已暂停/, { timeout: 20_000 });
  });
});
