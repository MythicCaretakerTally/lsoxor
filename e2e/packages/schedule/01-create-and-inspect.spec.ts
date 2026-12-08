// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 事件提醒:建一条事件订阅,进详情页跑一次,看命中与直接投递回执。
 *
 * e2e 的隔离 DSH 会注册一个 `e2e:fake` 事件源（`DSH_E2E_EVENT_SOURCE=1`），
 * 所以这条故事不依赖公网，且必定命中。
 *
 * @module e2e/packages/schedule/01-create-and-inspect
 */

import { expect, test } from '@playwright/test';
import {
  back,
  eventAlertSurface,
  openEventAlerts,
  openEventEditor,
  openTask,
  resetOwnTasks,
  saveTask,
  unique,
} from './helpers.ts';

test.describe('US-92 事件提醒:建一条、看详情、跑一次', () => {
  test('空态 → 建事件订阅 → 详情页执行一次 → 命中并投递到会话 → 暂停', async ({ page }, testInfo) => {
    test.setTimeout(180_000);
    await openEventAlerts(page);
    await resetOwnTasks(page);

    const empty = page.getByTestId('event-alert-empty');
    await expect(empty).toBeVisible({ timeout: 20_000 });
    await expect(empty).toContainText(/No event alerts yet|还没有事件提醒/);
    await page.waitForTimeout(450);
    await page.screenshot({ path: testInfo.outputPath('event-alert-empty.png'), fullPage: true });

    const title = unique('Event watch');
    await openEventEditor(page);
    await saveTask(page, {
      title,
      query: '业绩预增',
      sources: ['e2e:fake'],
      keywords: '业绩预增',
      targets: 'live',
    });

    const row = page.locator('.dsh-invest-schedule-row[data-own="true"]', { hasText: title });
    await expect(row).toBeVisible({ timeout: 20_000 });
    await page.waitForTimeout(450);
    await page.screenshot({ path: testInfo.outputPath('schedule-board.png'), fullPage: true });

    const task = await openTask(page, title);
    await expect(task.getByTestId('schedule-next')).toContainText(/Next run|下次触发/);
    await expect(task.getByTestId('schedule-rule')).toContainText(/Every 60 min|每 60 分钟/);
    await expect(task.getByTestId('schedule-history')).toContainText(/No runs yet|还没有运行记录/);
    await expect(task.getByTestId('schedule-hits')).toContainText(/No hits yet|还没有命中/);

    await task.getByRole('button', { name: /^Run now$|^立即执行$/ }).click();
    await expect(task.locator('.dsh-invest-schedule-notice')).toContainText(/Run finished|已执行/, { timeout: 30_000 });
    await expect(task.locator('.dsh-invest-schedule-run')).toHaveCount(1);
    const hit = task.locator('.dsh-invest-schedule-hit').first();
    await expect(hit).toBeVisible({ timeout: 20_000 });
    await expect(hit).toHaveAttribute('data-delivery', 'targets');
    await expect(hit).toContainText(/Delivered|已投递/);
    // 投递回执里带消息 id；它是「命中直接写进了 agent 会话」的证据。
    await expect(hit.locator('.dsh-invest-schedule-hit-ref')).not.toHaveText('');
    await page.waitForTimeout(450);
    await page.screenshot({ path: testInfo.outputPath('schedule-detail.png'), fullPage: true });

    await task.getByRole('button', { name: /^Pause$|^暂停$/ }).click();
    await expect(task.locator('.dsh-invest-schedule-hero .dsh-invest-schedule-badge'))
      .toHaveText(/Paused|已暂停/, { timeout: 20_000 });

    await back(page);
    await expect(eventAlertSurface(page)).toBeVisible();
    await page.locator('.dsh-invest-schedule-filter', { hasText: /^Paused|^已暂停/ }).click();
    await expect(page.locator('.dsh-invest-schedule-row[data-own="true"]', { hasText: title }))
      .toContainText(/Paused|已暂停/);
  });
});
