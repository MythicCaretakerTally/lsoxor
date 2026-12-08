/**
 * US-42：ui-next 的 10 个 chat case，真实 ChatView 在浏览器里逐页渲染。
 * 由 scripts/chat-case-fixtures.mjs 用 esbuild 生成 HTML；不依赖 DSH journal。
 */
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { expect, test } from '@playwright/test';

interface ManifestRow {
  readonly id: string;
  readonly expectKind: string | null;
  readonly expectText: readonly string[];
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
const outDir = join(root, 'artifacts', 'e2e', 'chat-cases');

test.describe.configure({ retries: 0 });

test.describe('US-42 Chat 列表 11 个用例', () => {
  test('each case renders with its key content', async ({ page }, testInfo) => {
    test.setTimeout(120_000);
    execFileSync(process.execPath, [join(root, 'scripts', 'chat-case-fixtures.mjs')], { cwd: root, stdio: 'pipe' });
    const manifest = JSON.parse(readFileSync(join(outDir, 'manifest.json'), 'utf8')) as readonly ManifestRow[];
    expect(manifest).toHaveLength(11);
    await page.setViewportSize({ width: 780, height: 900 });
    for (const row of manifest) {
      await page.goto(pathToFileURL(join(outDir, `${row.id}.html`)).href, { waitUntil: 'load' });
      await expect(page.locator('[data-chat-session-intro]')).toBeVisible();
      await expect(page.locator('[data-chat-day]')).toBeVisible();
      if (row.expectKind !== null) await expect(page.locator(`[data-kind="${row.expectKind}"]:visible`).first()).toBeVisible();
      for (const text of row.expectText) await expect(page.locator('body')).toContainText(text);
      await page.screenshot({ path: testInfo.outputPath(`case-${row.id}.png`), fullPage: true });
    }
  });
});
