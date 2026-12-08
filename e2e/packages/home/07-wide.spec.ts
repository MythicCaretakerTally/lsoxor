// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 用户故事 7:很宽的窗口下面板里的发现页 —— 容器越宽,列越多。
 *
 * 轨迹:1440 的右栏(两列)→ 点右栏的全屏键 → 窗口拉宽到 1960 / 2400 / 3000,
 * 网格依次是 4 / 6 / 8 列。断点判据是**容器宽度**(`@container`),所以这里量的是
 * 网格的实际轨道数,不是视口宽度。
 */

import { expect, test, type Page, type TestInfo } from '@playwright/test';
import { openDiscover } from '../../support/home.ts';
import { shot } from '../../support/shot.ts';

/**
 * 网格实际用了几列。
 *
 * computed 的 `grid-template-columns` 是解析过的像素轨道;按空白切就是轨道数,
 * 不依赖 `repeat()` 的书写形式。
 * @param page - Playwright 页面。
 * @returns 轨道数。
 */
function columnCount(page: Page): Promise<number> {
  return page.locator('.dsh-invest-home-masonry').evaluate((grid) => {
    const tracks = getComputedStyle(grid).gridTemplateColumns.split(/\s+/).filter((one) => one !== '');
    return tracks.length;
  });
}

/**
 * 两两相交的卡槽(只有真的画错位/重叠时非空)。
 *
 * masonry 的跨度是整段占位,算小了的表现是卡片互相压住 —— 这种错在截图里可能
 * 正好被下一张卡盖住一半,所以用几何再证一次。
 * @param page - Playwright 页面。
 * @returns 相交的 id 对。
 */
function overlappingSlots(page: Page): Promise<string[]> {
  return page.locator('.dsh-invest-home-masonry').evaluate((grid) => {
    const rects = [...grid.querySelectorAll('.dsh-invest-home-masonry-item')].map((element) => ({
      id: element.getAttribute('data-card-id') ?? '?',
      rect: element.getBoundingClientRect(),
    }));
    const overlaps: string[] = [];
    for (let i = 0; i < rects.length; i += 1) {
      for (let j = i + 1; j < rects.length; j += 1) {
        const left = rects[i]!;
        const right = rects[j]!;
        const across = Math.min(left.rect.right, right.rect.right) - Math.max(left.rect.left, right.rect.left);
        const down = Math.min(left.rect.bottom, right.rect.bottom) - Math.max(left.rect.top, right.rect.top);
        if (across > 1 && down > 1) overlaps.push(`${left.id} × ${right.id}`);
      }
    }
    return overlaps;
  });
}

/**
 * 打开发现页;布局首帧没到时重开一次。
 *
 * 宿主对同一 topic 的 1→0 有 5s 宽限:上一条故事关掉的页面还在宽限里时,新连接
 * 挂到同一个上游上,而 control dataset 没有后续推送,首帧可能永远不到(页面停在
 * 「正在同步布局」)。等过宽限再重开就会重新起一条上游 —— 这是宿主侧的问题,
 * 不是布局的;这里只让故事不被它拖挂。
 * @param page - Playwright 页面。
 * @param testInfo - 当前测试信息。
 * @returns 首页根节点。
 */
async function openDiscoverReady(page: Page, testInfo: TestInfo): Promise<ReturnType<typeof openDiscover>> {
  try {
    return await openDiscover(page);
  } catch {
    testInfo.annotations.push({ type: 'layout-retry', description: '布局首帧没到,等过宽限重开一次' });
    await page.waitForTimeout(6_000);
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(1_500);
    return openDiscover(page);
  }
}

test.describe('US-7 宽屏发现页', () => {
  test('2 列 → 全屏 4 列 → 6 列 → 8 列,卡片不重叠', async ({ page }, testInfo) => {
    const root = await openDiscoverReady(page, testInfo);
    const masonry = root.locator('.dsh-invest-home-masonry');
    await expect(masonry).toBeVisible();

    // ── 1440 的右栏:沿用现有的两列 ─────────────────────────────────────
    await expect.poll(() => columnCount(page), { timeout: 15_000 }).toBe(2);
    await shot(page, testInfo, 'us7-panel-2col');

    // ── 全屏:容器变成整页宽,4 列 ─────────────────────────────────────
    const fullscreen = page.locator('[data-sidebar-right-mode="fullscreen"]').first();
    await expect(fullscreen).toBeVisible({ timeout: 15_000 });
    await fullscreen.click();
    await expect.poll(() => columnCount(page), { timeout: 15_000 }).toBe(4);

    // ── 窗口继续拉宽:6 列、8 列 ───────────────────────────────────────
    for (const [width, expected, name] of [[2400, 6, 'us7-wide-6col'], [3000, 8, 'us7-wide-8col']] as const) {
      await page.setViewportSize({ width, height: 1600 });
      await expect.poll(() => columnCount(page), { timeout: 15_000 }).toBe(expected);
      /*
       * 十几张卡在 6–8 列下重新排一遍,高度测量要跟上;等至少一张卡就绪再量,免得
       * 量到骨架态的高度。等不到(数据源失败)也不影响列数的判据。
       */
      await expect.poll(async () => root.locator('.dsh-invest-home-masonry-item[data-card-state="ready"]').count(), {
        timeout: 20_000,
      }).toBeGreaterThan(0).catch(() => undefined);
      await expect.poll(() => overlappingSlots(page), { timeout: 15_000 }).toEqual([]);
      // 列数涨上去但轨道仍然缩在容器里:没有横向溢出。
      expect(await root.evaluate((element) => element.scrollWidth - element.clientWidth)).toBeLessThanOrEqual(1);
      await shot(page, testInfo, name);
    }

    // ── 网格末尾的动作条在宽容器里收窄居中,不横跨整页 ──────────────────
    const tail = await root.locator('.dsh-invest-home-discover-customize').boundingBox();
    const grid = await masonry.boundingBox();
    expect(tail).not.toBeNull();
    expect(grid).not.toBeNull();
    expect(tail!.width).toBeLessThanOrEqual(561);
    expect(tail!.x - grid!.x).toBeGreaterThan(0);

    /*
     * 信息流跟着换成多列:一列在 2900px 的页面上要横跨整屏。快讯来自东财的公开
     * 端点,上游没给数据时这一块是 error 态(它自己有文案),那时只跳过列数断言 ——
     * 那是数据面的失败,不是排版的。
     */
    await expect(root.locator('.dsh-invest-home-feed')).toHaveCount(1);
    const feedItems = root.locator('.dsh-invest-home-feed-item');
    if (await feedItems.count() > 0) {
      const feed = root.locator('.dsh-invest-home-feed-list');
      expect(await feed.evaluate((element) => getComputedStyle(element).display)).toBe('grid');
      await expect.poll(async () => feed.evaluate((element) => getComputedStyle(element).gridTemplateColumns
        .split(/\s+/).filter((one) => one !== '').length), { timeout: 15_000 }).toBeGreaterThanOrEqual(2);
    } else {
      testInfo.annotations.push({ type: 'feed', description: '快讯没到,跳过信息流列数断言' });
    }
  });
});
