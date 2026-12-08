// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 用户故事：在宿主的「插件」页打开 Infoway，看到的是**它自己的接入说明**。
 *
 * 详情正文取自包里的 `docs/DETAIL.md` / `docs/DETAIL.zh.md`，客户端代码里没有，
 * 由 `locale/*.json` 的 `meta.detail` 指过去 —— 所以这条故事同时证明三件事：
 *   1. 包被宿主识别为一个已安装插件（标题、包名、版本）；
 *   2. `meta.detail` 的相对路径能被宿主解析（写错就是空白页）；
 *   3. 正文里的市场、Key 位置与免费档限制确实渲染出来了，外链可点。
 *
 * 不依赖 API Key：详情页是静态文档。界面语言跟随宿主，中英文都认。
 */
import { expect, test } from '@playwright/test';
import { appUrl, clickThroughGates, passModalGates } from '../../../support/trading.ts';

/** 从当前页打开 Plugins → Infoway 详情页。 */
async function openInfoway(page: import('@playwright/test').Page): Promise<void> {
  const plugins = page.getByRole('button', { name: /^Plugins$|^插件$/ }).first();
  await clickThroughGates(page, plugins);
  const title = page.getByText(/Infoway Global Markets|Infoway 全球行情/).first();
  await expect(title).toBeVisible({ timeout: 20_000 });
  await clickThroughGates(page, title, { timeout: 10_000 });
}

test('Infoway 的插件详情页展示接入说明、外链与设置', async ({ page }, testInfo) => {
  test.setTimeout(180_000);
  await page.goto(appUrl(), { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(2_000);
  // 干净的 DSH_HOME 会先弹预览说明；它不关掉，左侧导航点不动。
  await passModalGates(page);

  await openInfoway(page);

  // 包名与版本：证明打开的是我们这个插件，而不是同名的别家。
  await expect(page.getByText('dsh-invest-provider-infoway').first()).toBeVisible({ timeout: 20_000 });
  await expect(page.getByText(/^v\d+\.\d+\.\d+$/).first()).toBeVisible({ timeout: 10_000 });

  // 详情正文（`docs/DETAIL.md` / `DETAIL.zh.md`）里的第一段与链接行。
  await expect(page.getByText(/Nine markets under one API key|一个 API Key 覆盖九个市场/).first())
    .toBeVisible({ timeout: 20_000 });
  await expect(page.getByText(/API docs|API 文档/).first()).toBeVisible({ timeout: 10_000 });
  await expect(page.getByText(/Get an API key|申请 API Key/).first()).toBeVisible({ timeout: 10_000 });

  // 设置页(浏览器半 `plugins.bundle.config`):四个控件都在,Key 已配置。
  const apiKey = page.locator('#dsh-invest-infoway-api-key');
  const interval = page.locator('#dsh-invest-infoway-requestIntervalMs');
  await expect(apiKey).toBeVisible({ timeout: 20_000 });
  await expect(page.locator('#dsh-invest-infoway-apiKeyEnv')).toHaveValue('INFOWAY_API_KEY');
  await expect(interval).toHaveValue('120');
  await expect(page.locator('#dsh-invest-infoway-catalogTtlMinutes')).toHaveValue('360');
  // e2e 把 INFOWAY_API_KEY 放进启动环境,所以凭据域应当报「已配置」。
  await expect(page.getByText(/^(Configured|已配置)$/).first()).toBeVisible({ timeout: 10_000 });

  await page.screenshot({ path: testInfo.outputPath('infoway-plugin-settings.png'), fullPage: true });

  // 保存 → 刷新 → 重开:值真的写进了 profile 的 config(不是只改在内存里)。
  await interval.fill('1100');
  const save = page.getByRole('button', { name: /^(Save|保存)$/ }).first();
  await expect(save).toBeEnabled({ timeout: 10_000 });
  await save.click();
  await expect(save).toBeDisabled({ timeout: 15_000 });

  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(2_000);
  await passModalGates(page);
  await openInfoway(page);
  await expect(interval).toHaveValue('1100', { timeout: 20_000 });
  await page.screenshot({ path: testInfo.outputPath('infoway-plugin-settings-saved.png'), fullPage: true });
});
