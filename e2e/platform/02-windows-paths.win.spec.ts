// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 用户故事：Windows 盘符工作区下新建的执行会话真的落到该工作区。
 *
 * 工作区路径在 Windows 上是 `C:\...`；执行会话的根目录校验曾经只认 `/` 开头，
 * 盘符路径会被当成非法根，会话建不出来也读不回来。只在 Windows runner 上跑。
 */
import { expect, test } from '@playwright/test';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { workspaceDir } from '../support/env.ts';
import { createExecutorSession, createStrategy, openTrading, unique } from '../support/trading.ts';

test.describe('US-116 Windows 盘符工作区的执行会话', () => {
  test('新建的 paper 执行会话在工作区内落盘', async ({ page }, testInfo) => {
    test.skip(process.platform !== 'win32', '只在 Windows 上验证盘符路径');
    test.setTimeout(180_000);
    expect(workspaceDir()).toMatch(/^[A-Za-z]:\\/u);
    await openTrading(page);
    const strategy = await createStrategy(page, unique('e2e-win-path'), 'Windows Path Strategy');
    const created = await createExecutorSession(
      page,
      'Windows Path Session',
      'full-access',
      { executorId: 'paper:binance:spot', cash: '10000' },
      strategy,
    );
    const database = join(workspaceDir(), '.dsh', 'invest', 'executor-sessions', created.executorSessionId, 'session.sqlite');
    await expect.poll(() => existsSync(database), { timeout: 20_000 }).toBe(true);
    await page.screenshot({ path: testInfo.outputPath('us116-windows-session.png') });
  });
});
