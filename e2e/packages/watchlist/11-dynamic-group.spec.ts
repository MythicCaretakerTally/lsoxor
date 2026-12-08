// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 用户故事 11：动态分组入口与弹窗。
 *
 * 不依赖某个具体模型是否有凭据：弹窗必须打开、必须显示宿主模型目录的**真实结果**
 * 或明确的“没有可用模型”。表单不再有数据源选择；创建动作由
 * `12-dynamic-model-cycle`（需要真实凭据）覆盖。
 */

import { expect, test, type Page } from '@playwright/test';
import { openWatchlist, seedWatchlist } from '../../support/watchlist.ts';

/**
 * 「普通分组 + 动态分组」的共享夹具。动态分组只读本地文档,不需要模型凭据。
 * 故事之间共用一份工作区,所以写入前先记下原文档,结束后还原。
 */
const DYNAMIC_DOC = {
  groups: [
    { id: 'g-default', name: '自选', parentId: null, order: 0 },
    {
      id: 'g-dyn', name: '成交额前 5', parentId: null, order: 1,
      dynamic: {
        prompt: '成交额前 5', provider: 'deepseek-account', model: 'deepseek-flash',
      },
    },
  ],
  items: [],
};

async function seedDynamicGroup(page: Page): Promise<() => Promise<void>> {
  const workspace = process.env.DSH_E2E_WORKSPACE ?? '';
  const before = await page.evaluate(async (workspaceId) => {
    const headers: Record<string, string> = workspaceId === '' ? {} : { 'x-dsh-invest-workspace': workspaceId };
    const response = await fetch('/dsh-invest/watchlist', { headers });
    const payload = await response.json() as { document?: { groups?: unknown[]; items?: unknown[] } };
    return { groups: payload.document?.groups ?? [], items: payload.document?.items ?? [] };
  }, workspace);
  await seedWatchlist(page, DYNAMIC_DOC);
  await page.reload();
  return async () => {
    await seedWatchlist(page, before);
    await page.reload();
  };
}

async function openDynamicGroup(page: Page) {
  const panel = await openWatchlist(page);
  await panel.locator('[data-group-id="g-dyn"]').click();
  await expect(panel.getByTestId('dynamic-bar')).toBeVisible();
  return panel;
}

test.describe('US-11 动态分组入口', () => {
  test.beforeEach(async ({ page }) => {
    await openWatchlist(page);
  });

  test('分组 tablist 的 + 菜单有新建入口；弹窗显示宿主模型', async ({ page }, testInfo) => {
    const surface = page.getByTestId('watchlist-surface').last();
    await surface.getByTestId('group-create').click();
    const entry = page.getByRole('menuitem', { name: /动态|dynamic/i });
    await expect(entry).toBeVisible();
    await expect(entry).toContainText(/动态|dynamic/i);
    await entry.click();

    const dialog = page.getByRole('dialog', { name: /新建动态分组|New dynamic group/ });
    await expect(dialog).toBeVisible();
    // 等淡入结束再截图:宿主的 Modal 有 120ms 的入场动画,抢在中间会拍成半透明。
    await expect(dialog).toHaveCSS('opacity', '1');
    await expect(dialog.getByTestId('dynamic-prompt')).toBeVisible();
    // 数据源选择已经删掉：表单只有问句/名称/模型。
    await expect(dialog.getByTestId('dynamic-sources')).toHaveCount(0);
    await expect(dialog.getByTestId('dynamic-name')).toBeVisible();
    await expect(dialog.getByTestId('dynamic-model')).toBeVisible();

    // 模型是一个宿主 Menu 触发器:读到目录后显示模型名,没有模型时显示空态。
    const model = dialog.getByTestId('dynamic-model');
    await expect(model).toBeVisible({ timeout: 10_000 });
    await expect(model).not.toContainText(/正在读取模型|Loading models/);
    if (await model.isDisabled()) {
      await expect(model).toContainText(/没有可用模型|No host model available/);
    }
    // 自动更新已经移除：每次进入动态分组时自动刷新。
    await expect(dialog.getByRole('switch')).toHaveCount(0);
    await expect(dialog.getByTestId('dynamic-interval')).toHaveCount(0);
    await expect(dialog.getByTestId('dynamic-progress')).toHaveCount(0);
    await page.screenshot({ path: testInfo.outputPath('us11-dynamic-dialog.png') });
  });

  test.describe('390 窄屏', () => {
    test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });

    test('新建动态分组是页面栈的一页,返回后退回自选', async ({ page }, testInfo) => {
      const surface = page.getByTestId('watchlist-surface').last();
      await surface.getByTestId('group-create').click();
      await page.getByRole('menuitem', { name: /动态|dynamic/i }).click();

      const stack = page.locator('[data-dsh-invest-page-stack]');
      await expect(stack).toBeVisible();
      await expect(stack).toHaveAttribute('aria-label', /新建动态分组|New dynamic group/);
      await expect(page.getByTestId('dynamic-page')).toBeVisible();
      await expect(page.getByTestId('dynamic-prompt')).toBeVisible();
      await expect(page.getByTestId('dynamic-sources')).toHaveCount(0);
      await expect(page.getByTestId('dynamic-name')).toBeVisible();
      // 窄屏不再出宿主 Modal。
      await expect(page.getByRole('dialog')).toHaveCount(0);
      // 入场动画结束再截图,否则 120ms 的淡入会把底页内容透出来。
      await expect(stack).toHaveCSS('opacity', '1');
      // 淡入和横向入场同时跑；等位移也归零，否则滚动宽度的测量会读到残差。
      await page.waitForTimeout(250);
      await page.screenshot({ path: testInfo.outputPath('us11-dynamic-page-390.png') });

      // 滚到底:运行设置与主操作都完整露出来,页面本身不横向溢出。
      const scrollBody = page.locator('.dsh-invest-page-stack-body');
      await scrollBody.evaluate((element) => { element.scrollTop = element.scrollHeight; });
      await expect(page.getByTestId('dynamic-create')).toBeInViewport();
      /*
       * Linux 的 Chrome 在 390 视口下会让字体/滚动条取整差出 1–4px；
       * 横向溢出（宽表、不换行的长文本）是几十像素的量级。
       */
      const overflowDelta = await scrollBody.evaluate((element) => element.scrollWidth - element.clientWidth);
      expect(overflowDelta).toBeLessThanOrEqual(4);
      await page.screenshot({ path: testInfo.outputPath('us11-dynamic-page-390-bottom.png') });

      // 320 回归档:同一页不横向溢出,底部主操作仍在视口里。
      await page.setViewportSize({ width: 320, height: 568 });
      await scrollBody.evaluate((element) => { element.scrollTop = element.scrollHeight; });
      const overflow320 = await scrollBody.evaluate((element) => element.scrollWidth - element.clientWidth);
      expect(overflow320).toBeLessThanOrEqual(4);
      await expect(page.getByTestId('dynamic-create')).toBeInViewport();
      await page.screenshot({ path: testInfo.outputPath('us11-dynamic-page-320.png') });

      await page.getByRole('button', { name: /返回|Back/ }).click();
      await expect(page.getByTestId('dynamic-page')).toHaveCount(0);
      await expect(stack).toHaveCount(0);
      await expect(surface.getByTestId('group-create')).toBeVisible();
    });

    test('动态分组里右上角是设置,点开是编辑整页', async ({ page }, testInfo) => {
      const restore = await seedDynamicGroup(page);
      try {
        const panel = await openDynamicGroup(page);
        // 分组栏末尾的新建入口不动;工具栏的 + 换成这组定义的编辑入口。
        await expect(panel.getByTestId('group-create')).toBeVisible();
        await expect(panel.getByTestId('batch-add-button')).toHaveCount(0);
        const toolbar = panel.getByTestId('watchlist-toolbar');
        const settings = toolbar.getByTestId('dynamic-settings');
        await expect(settings).toBeVisible();
        await page.screenshot({ path: testInfo.outputPath('us11-dynamic-toolbar-390.png') });

        const boxes = await panel.evaluate((element) => {
          const bar = element.querySelector('[data-testid="watchlist-toolbar"]')!;
          return [...bar.querySelectorAll('.dsh-invest-watchlist-toolbar-anchor')]
            .map((one) => one.getBoundingClientRect())
            .filter((rect) => rect.width > 0)
            .map((rect) => ({ left: rect.left, right: rect.right, width: rect.width }));
        });
        // 窄屏的图标按钮同一档宽度、相邻间距一致:第二行右侧没有多出来的空档。
        expect(new Set(boxes.map((one) => one.width)).size).toBe(1);
        for (let index = 2; index < boxes.length; index += 1) {
          expect(boxes[index]!.left - boxes[index - 1]!.right)
            .toBeCloseTo(boxes[1]!.left - boxes[0]!.right, 0);
        }

        await settings.click();
        const stack = page.locator('[data-dsh-invest-page-stack]');
        await expect(stack).toHaveAttribute('aria-label', /更新动态分组|Update dynamic group/);
        await expect(page.getByTestId('dynamic-page')).toBeVisible();
        await expect(page.getByTestId('dynamic-prompt')).toHaveValue('成交额前 5');
        await expect(page.getByRole('dialog')).toHaveCount(0);
        await expect(stack).toHaveCSS('opacity', '1');
        await page.screenshot({ path: testInfo.outputPath('us11-dynamic-settings-390.png') });

        await page.getByRole('button', { name: /返回|Back/ }).click();
        await expect(page.getByTestId('dynamic-page')).toHaveCount(0);
      } finally {
        await restore();
      }
    });
  });

  test.describe('深色', () => {
    test('动态分组表单在深色下仍可读', async ({ page }, testInfo) => {
      await page.emulateMedia({ colorScheme: 'dark' });
      try {
        const surface = page.getByTestId('watchlist-surface').last();
        await surface.getByTestId('group-create').click();
        await page.getByRole('menuitem', { name: /动态|dynamic/i }).click();
        const dialog = page.getByRole('dialog', { name: /新建动态分组|New dynamic group/ });
        await expect(dialog).toBeVisible();
        await expect(dialog).toHaveCSS('opacity', '1');
        await expect(dialog.getByTestId('dynamic-prompt')).toBeVisible();
        // 深色由宿主令牌决定:卡片不能还是浅色底。
        const background = await dialog.evaluate((element) => getComputedStyle(element).backgroundColor);
        expect(background).not.toBe('rgb(255, 255, 255)');
        await page.screenshot({ path: testInfo.outputPath('us11-dynamic-dark.png') });
      } finally {
        await page.emulateMedia({ colorScheme: 'light' });
      }
    });
  });

  test('动态分组里工具栏的 + 换成动态分组设置', async ({ page }, testInfo) => {
    const restore = await seedDynamicGroup(page);
    try {
      const panel = await openDynamicGroup(page);
      // 分组栏末尾的 + 仍管新建分组;工具栏的 + 换成这组定义的编辑入口。
      await expect(panel.getByTestId('group-create')).toBeVisible();
      await expect(panel.getByTestId('batch-add-button')).toHaveCount(0);
      const toolbar = panel.getByTestId('watchlist-toolbar');
      const settings = toolbar.getByTestId('dynamic-settings');
      await expect(settings).toBeVisible();
      await expect(settings).toHaveAccessibleName(/动态分组设置|Dynamic group settings/);
      // 紧挨在「表格设置」与「更多」左边:仍在工具栏右侧那一簇里。
      await expect(toolbar.getByTestId('table-settings-button')).toBeVisible();
      // 第二行的图标按钮同一档宽度(行模式按钮不再比单图标宽),间距才匀。
      const widths = await toolbar.evaluate((element) => [...element.querySelectorAll('button')]
        .map((one) => one.getBoundingClientRect().width));
      expect(new Set(widths).size).toBe(1);
      await page.screenshot({ path: testInfo.outputPath('us11-dynamic-toolbar.png') });

      await settings.click();
      const dialog = page.getByRole('dialog', { name: /更新动态分组|Update dynamic group/ });
      await expect(dialog).toBeVisible();
      // 等宿主的 120ms 淡入结束再截图,否则拍成半透明。
      await expect(dialog).toHaveCSS('opacity', '1');
      await expect(dialog.getByTestId('dynamic-prompt')).toHaveValue('成交额前 5');
      await page.screenshot({ path: testInfo.outputPath('us11-dynamic-settings.png') });
      await dialog.getByRole('button', { name: /取消|Cancel/ }).click();
    } finally {
      await restore();
    }
  });
});
