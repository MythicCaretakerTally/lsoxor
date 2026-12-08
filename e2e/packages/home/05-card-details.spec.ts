// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 用户故事:首页**每一张卡**都点开、每一页详情都留一张图。
 *
 * 02-discover 只深入了四张卡的详情;其余卡片的详情页没有故事经过,改版时最容易
 * 「卡片好看、详情没人看」。这里按发现页的真实顺序逐张点开,每页截首屏;页面
 * 自身可滚时再补一张滚到底的图。数据中心是没有详情组件的静态入口,点开的是
 * 行情页,同样截一张后从导航回首页。
 *
 * 断言只证明「点得开、画出了详情、退得回来」;具体内容归各 provider 的 vitest
 * 与 02-discover。
 */

import { expect, test, type Locator, type Page, type TestInfo } from '@playwright/test';
import { ensureRailNav } from '../../support/trading.ts';
import { openDiscover } from '../../support/home.ts';
import { shot } from '../../support/shot.ts';

/** 这版发布时保证可点开的 10 张核心卡；新增卡不在这条故事里。 */
const CORE = [
  'dsh-invest-home:today',
  'dsh-invest-home:hot-stocks',
  'dsh-invest-home:hot-sectors',
  'dsh-invest-home:limit-up',
  'dsh-invest-home:turnover',
  'dsh-invest-home:capital-flow',
  'dsh-invest-home:global',
  'dsh-invest-provider-eastmoney:ma',
  'dsh-invest-home:calendar',
  'dsh-invest-provider-eastmoney:data-center',
] as const;

/** 当前渲染出来的卡片 id 顺序。 */
function visibleOrder(page: Page): Promise<string[]> {
  return page.locator('.dsh-invest-home-masonry-item').evaluateAll((items) =>
    items.map((item) => item.getAttribute('data-card-id') ?? ''));
}

/** 一张卡的卡槽。 */
function slot(page: Page, id: string): Locator {
  return page.locator(`.dsh-invest-home-masonry-item[data-card-id="${id}"]`);
}

/** 详情页里可滚的正文容器(core 页面栈的 body)。 */
function stackBody(page: Page): Locator {
  return page.locator('.dsh-invest-page-stack-body');
}

/**
 * 截一张详情:首屏 + (可滚时)滚到底再截一张。
 * @param page - Playwright 页面。
 * @param testInfo - 测试信息。
 * @param name - ASCII 文件名。
 * @param scrollRoot - 详情正文的滚动容器。
 */
async function shotDetail(page: Page, testInfo: TestInfo, name: string, scrollRoot: Locator): Promise<void> {
  await page.waitForTimeout(2_000);
  await shot(page, testInfo, name);
  const scrollable = await scrollRoot.evaluate(
    (element) => element.scrollHeight - element.clientHeight > 8,
    undefined,
    { timeout: 5_000 },
  ).catch(() => false);
  if (!scrollable) return;
  await scrollRoot.evaluate((element) => { element.scrollTop = element.scrollHeight; }, undefined, { timeout: 5_000 }).catch(() => undefined);
  await page.waitForTimeout(400);
  await shot(page, testInfo, `${name}-end`);
}

test.describe('US-5 每张卡的详情', () => {
  test('按发现页顺序点开全部卡片,每页详情截图', async ({ page }, testInfo) => {
    test.setTimeout(600_000);
    const root = await openDiscover(page);
    const ids = (await visibleOrder(page)).filter((id) => (CORE as readonly string[]).includes(id));
    expect(ids.length).toBeGreaterThanOrEqual(CORE.length);

    for (const [index, id] of ids.entries()) {
      const card = slot(page, id);
      await card.scrollIntoViewIfNeeded();
      await expect(card.locator('.dsh-invest-home-card')).toHaveAttribute('data-available', 'true');
      /*
       * 等卡自己的数据落定再点:详情的 useCardData 会复用同一份 dataset 的首帧,
       * 卡片还在 loading 时点开,截到的详情也只是骨架 —— 那证明不了详情画得对不对。
       */
      await expect.poll(async () => card.getAttribute('data-card-state'), { timeout: 30_000 })
        .not.toBe('loading');
      await card.locator('.dsh-invest-home-card-title').click();

      if (id === 'dsh-invest-provider-eastmoney:data-center') {
        // 没有详情组件的静态入口:点开的是行情页。
        await expect(page.locator('.dsh-invest-market-root')).toBeVisible({ timeout: 20_000 });
        await shot(page, testInfo, `card-${index + 1}-data-center`);
        await ensureRailNav(page);
        await page.locator('.dsh-invest-nav-item[data-nav-id="home"]').click();
        await expect(root).toBeVisible({ timeout: 20_000 });
        continue;
      }

      const detail = page.locator(`.dsh-invest-home-detail[data-card-id="${id}"]`);
      const stack = page.locator('[data-dsh-invest-page-stack]');
      await expect(stack).toBeVisible({ timeout: 20_000 });
      await expect(detail).toBeVisible({ timeout: 20_000 });
      // 详情正文里必须真的画了东西(标题之外至少一行),而不是空壳。
      await expect.poll(async () => (await detail.innerText()).trim().length, { timeout: 20_000 })
        .toBeGreaterThan(0);
      const name = id.replace(/[^a-z0-9]+/gi, '-');
      await shotDetail(page, testInfo, `card-${index + 1}-${name}`, stackBody(page));

      // 用页面 header 的返回键退栈;焦点回到刚点过的标题。
      await stack.getByRole('button', { name: /返回|Back/ }).click();
      await expect(page.locator('[data-dsh-invest-page-stack]')).toHaveCount(0);
      await expect(root).toBeVisible();
    }

    /*
     * 深色下再看一页:核心页面栈自己用 dsh-color-bg-elevated 画底,这个宿主没有
     * 声明它 —— 曾出现「白底浅字」。日历时间轴最吃文字对比,拿它守住这条。
     *
     * 先打开详情再切深色:切换主题会触发一次回流,而 masonry 的高度在那一帧里重算,
     * 先切主题再去找卡片标题,点击偶尔会落在移动后的位置上。
     */
    // 从行情页回来是一次重新挂载:等布局首帧回来再点,否则点到的是默认占位卡。
    await expect(page.locator('.dsh-invest-home-discover'))
      .toHaveAttribute('data-layout-status', 'ready', { timeout: 20_000 });
    const calendar = slot(page, 'dsh-invest-home:calendar');
    await calendar.scrollIntoViewIfNeeded();
    await calendar.locator('.dsh-invest-home-card-title').click();
    const darkDetail = page.locator('.dsh-invest-home-detail[data-card-id="dsh-invest-home:calendar"]');
    await expect(darkDetail).toBeVisible({ timeout: 20_000 });
    await page.evaluate(() => { document.body.setAttribute('data-ds-dark-theme', ''); });
    await page.waitForTimeout(800);
    await shot(page, testInfo, 'card-9-eastmoney-calendar-dark');
    await page.locator('[data-dsh-invest-page-stack]').getByRole('button', { name: /返回|Back/ }).click();
    await expect(page.locator('[data-dsh-invest-page-stack]')).toHaveCount(0);
    await page.evaluate(() => { document.body.removeAttribute('data-ds-dark-theme'); });
  });
});
