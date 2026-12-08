// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * executor session chat 状态图册：会话/轮次/动作/订单/成交/审批/对账/Agent/
 * 风控/连接/系统/密度，每个状态都打开真实 ChatView 并截图。
 *
 * 数据与渲染在 `cases.ts` / `render.mjs`；这里只负责逐页断言和截图。
 */
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { expect, test } from '@playwright/test';

interface ManifestRow {
  readonly id: string;
  readonly label: string;
  readonly group: string;
  readonly mode: string;
  readonly expectKind: string | null;
  readonly expectText: readonly string[];
  readonly expectNotText: readonly string[];
  readonly expectCount: { readonly selector: string; readonly count: number } | null;
}

const root = (() => {
  let dir = resolve(process.cwd());
  while (!existsSync(join(dir, 'playwright.config.ts'))) {
    const parent = dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return dir;
})();
const here = join(root, 'e2e', 'packages', 'executor-session', 'ui');
const outDir = join(root, 'artifacts', 'e2e', 'executor-session-ui');

test.describe.configure({ retries: 0 });

test.describe('US-UI executor session chat 状态图册', () => {
  test('每个状态都有可断言的文本与截图', async ({ page }, testInfo) => {
    test.setTimeout(180_000);
    execFileSync(process.execPath, [join(here, 'render.mjs')], { cwd: root, stdio: 'pipe' });
    const manifest = JSON.parse(readFileSync(join(outDir, 'html', 'manifest.json'), 'utf8')) as readonly ManifestRow[];
    expect(manifest.length).toBeGreaterThanOrEqual(60);
    expect(new Set(manifest.map((row) => row.id)).size, 'case ids 必须唯一').toBe(manifest.length);
    mkdirSync(outDir, { recursive: true });
    await page.setViewportSize({ width: 780, height: 900 });
    for (const row of manifest) {
      await page.goto(pathToFileURL(join(outDir, 'html', `${row.id}.html`)).href, { waitUntil: 'load' });
      await expect(page.locator('[data-chat-session-intro]'), row.id).toBeVisible();
      await expect(page.locator('[data-chat-day]'), row.id).toBeVisible();
      if (row.expectKind !== null) {
        await expect(page.locator(`[data-kind="${row.expectKind}"]:visible`).first(), `${row.id}: kind ${row.expectKind}`).toBeVisible();
      }
      /* innerText 不包含 hidden="until-found" 的折叠正文与 sr-only，避免断言假通过。 */
      const visibleText = await page.locator('.dsh-invest-executor-session-chat-rows').innerText();
      for (const text of row.expectText) {
        expect(visibleText, `${row.id}: ${text}`).toContain(text);
      }
      for (const text of row.expectNotText) {
        expect(visibleText, `${row.id}: 不应出现 ${text}`).not.toContain(text);
      }
      if (row.expectCount !== null) {
        await expect(page.locator(row.expectCount.selector), `${row.id}: ${row.expectCount.selector}`).toHaveCount(row.expectCount.count);
      }
      await page.screenshot({ path: join(outDir, `${row.id}.png`), fullPage: true });
      await testInfo.attach(`ui-${row.id}`, { path: join(outDir, `${row.id}.png`), contentType: 'image/png' });
    }
  });
});
