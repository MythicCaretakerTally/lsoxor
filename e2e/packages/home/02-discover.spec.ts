// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 用户故事 2:首页「发现」页 —— 卡片网格、详情栈、自定义布局与搜索。
 *
 * 上游是真实 DSH + 真实数据源插件(tencent / 东财 / viben mock),所以断言只落到
 * **形状、顺序与可读文案**上,不绑定某一刻的行情数字。
 *
 * 四条轨迹:
 *  1. 进入发现页 → 10 张真卡(今天炒什么 + 7 张东财 + 成交趋势 + 全球机会)取到数据、
 *     没有非真卡位置 → masonry 容器与末尾「自定义首页」→ 点开卡片详情 → Esc 返回;
 *  2. 自定义首页:关掉一张卡、把热门股票下移 → 保存 → 网格立刻变 → 刷新后仍是新布局
 *     → 恢复默认(把工作区还给下一条故事);
 *  3. 数据中心(静态入口):卡片没有 dataset,四个入口与整卡标题都落到行情页;
 *  4. 搜索浮层:打开、输入、落到一个可断言的状态、Esc 关闭;空态(全部卡片关掉)、
 *     深色与窄容器。
 *
 * 五态里 `loading`/`error`/`stale` **不**在这里造:它们由上游时序与失败注入决定,
 * 断言在 `packages/dsh-invest-home/tests/client/discover/*` 与东财的卡片测试里。
 * 这条故事证明的是「真页面里用户能看到什么」,不是重测五态分派。
 */

import { expect, test, type Locator, type Page, type TestInfo } from '@playwright/test';
import { dismissStartupGates } from '../../support/chart.ts';
import { openDiscover } from '../../support/home.ts';

/**
 * 十张已随本版发布真数据的卡片:今天炒什么(首页内建,数据来自东财)+ 七张东财
 * (最后一张是没有 dataset 的静态入口)+ 成交趋势(腾讯)+ 全球机会(卡片在腾讯包,
 * 数据来自新浪)。顺序按默认布局。
 */
const REAL = [
  'today',
  'hot-stocks',
  'hot-sectors',
  'limit-up',
  'turnover',
  'capital-flow',
  'global',
  'ma',
  'calendar',
  'data-center',
] as const;

/** local 对应的完整卡 id（详情页的 data-card-id 用完整 id）。 */
function fullOf(local: string): string {
  // 通用卡归首页；只有东财私有口径的两张还在 provider 包里。
  if (local === 'ma' || local === 'data-center') return `dsh-invest-provider-eastmoney:${local}`;
  return `dsh-invest-home:${local}`;
}
/** 目录里有、但这版没有数据源的 0 个位置(全球机会已接真数据)。 */
const PLACEHOLDERS: readonly string[] = [];

/** 默认布局必须一直在的核心卡（其余卡随已注册数据源增长，不锁数量）。 */
const CORE = ['today', 'hot-stocks', 'turnover', 'global', 'data-center'] as const;

/**
 * 每张真卡 body 根上的「客户端组件已挂载」标记。
 *
 * 首页画的卡统一用 `data-home-card`（卡片归首页后六张通用卡也在这里）；留在东财包里
 * 的几张仍用 `data-eastmoney-card`，所以按 id 取，缺省是东财的那条。
 */
const CARD_MARKERS: Record<string, string> = {
  today: '[data-home-card="today"]',
  'hot-stocks': '[data-home-card="hot-stocks"]',
  turnover: '[data-home-card="turnover"]',
  global: '[data-home-card="global"]',
  'capital-flow': '[data-home-card="capital-flow"]',
  calendar: '[data-home-card="calendar"]',
  'limit-up': '[data-home-card="limit-up"]',
  'hot-sectors': '[data-home-card="hot-sectors"]',
};
const DEFAULT_CARD_MARKER = '[data-eastmoney-card]';

/** 数据中心卡打开的一级页(`dsh-invest-market` 注册的 nav id)。 */
const DATA_CENTER_PAGE = 'market';

const CUSTOMIZE_TITLE = /自定义首页|Customize home/;
const SAVE = /^保存$|^Save$/;
const RESET = /恢复默认|Restore defaults/;

/** 一个卡槽（外框 + 状态）。`data-card-local` 是语义槽位，不随 owner 变。 */
function slot(page: Page, local: string): Locator {
  return page.locator(`.dsh-invest-home-masonry-item[data-card-local="${local}"]`);
}

/** 当前渲染出来的卡片 local 顺序。 */
function visibleOrder(page: Page): Promise<string[]> {
  return page.locator('.dsh-invest-home-masonry-item').evaluateAll((items) =>
    items.map((item) => item.getAttribute('data-card-local') ?? ''));
}

/**
 * 截图:写进 `testInfo.outputPath`,同时 attach 一份。
 *
 * 只用 `outputPath` 不够 —— Playwright 默认在测试通过后删掉 output 目录,
 * 「跑绿了就看不到图」正是 e2e 最该避免的。attach 让它留在 HTML 报告里。
 * @param page - Playwright 页面。
 * @param testInfo - 当前测试的信息。
 * @param name - 文件名(ASCII)。
 * @param fullPage - 是否整页。
 */
async function shot(page: Page, testInfo: TestInfo, name: string, fullPage = true): Promise<void> {
  const path = testInfo.outputPath(`${name}.png`);
  await page.screenshot({ path, fullPage });
  await testInfo.attach(name, { path, contentType: 'image/png' });
}

/**
 * 把一张卡滚到视口中央,并等它真的完整可见。
 *
 * 别的卡会随数据晚到继续长高、把目标卡往下推,所以每轮先滚再量可见比例 ——
 * 只滚一次就截,整页截图也只截到内部滚动容器的首屏。这不是数据断言,只为取景。
 * @param page - Playwright 页面。
 * @param card - 目标卡槽。
 */
async function settleCard(page: Page, card: Locator): Promise<void> {
  const visibleRatio = (): Promise<number> => card.evaluate((element) => {
    const rect = element.getBoundingClientRect();
    if (rect.height <= 0) return 0;
    const visible = Math.min(rect.bottom, window.innerHeight) - Math.max(rect.top, 0);
    return Math.max(0, Math.min(1, visible / rect.height));
  });
  await expect.poll(async () => {
    await card.evaluate((element) => { element.scrollIntoView({ block: 'center' }); });
    await page.waitForTimeout(250);
    return visibleRatio();
  }, { timeout: 30_000 }).toBeGreaterThan(0.9);
}

/** 打开「自定义首页」弹窗(宿主 Modal,portal 到 body)。 */
async function openCustomize(page: Page): Promise<Locator> {
  await page.locator('.dsh-invest-home-discover-customize').click();
  const dialog = page.getByRole('dialog', { name: CUSTOMIZE_TITLE });
  await expect(dialog).toBeVisible({ timeout: 15_000 });
  return dialog;
}

/**
 * 把布局恢复成默认,让重试与后续故事从同一页开始。
 *
 * 上一条失败的运行可能留下「关了某张卡 / 调过顺序」的布局;故事开头不能假设它是
 * 干净的。网格顺序与数量直接回答「是不是默认」。
 * @param page - Playwright 页面。
 */
async function ensureDefaultLayout(page: Page): Promise<void> {
  const order = await visibleOrder(page);
  const hasCore = CORE.every((id) => order.includes(id));
  const defaultOrder = hasCore
    && order.indexOf('hot-stocks') < order.indexOf('hot-sectors');
  if (defaultOrder) return;
  const dialog = await openCustomize(page);
  await dialog.getByRole('button', { name: RESET }).click();
  await expect(dialog).toBeHidden({ timeout: 15_000 });
  await expect.poll(async () => {
    const next = await visibleOrder(page);
    return CORE.every((id) => next.includes(id));
  }, { timeout: 15_000 }).toBe(true);
}

test.describe('US-2 首页发现卡片', () => {
  test('卡片网格、详情栈与自定义布局(保存/刷新/恢复)', async ({ page }, testInfo) => {
    const root = await openDiscover(page);
    await ensureDefaultLayout(page);

    // ── masonry 容器与末尾「自定义首页」──────────────────────────────
    const masonry = root.locator('.dsh-invest-home-masonry');
    await expect(masonry).toBeVisible();
    expect(await masonry.evaluate((element) => getComputedStyle(element).display)).toBe('grid');
    await expect(slot(page, 'hot-stocks')).toHaveAttribute('data-span', '1');

    const customize = root.locator('.dsh-invest-home-discover-customize');
    await expect(customize).toBeVisible();
    await expect(customize).toContainText(CUSTOMIZE_TITLE);
    // 尾巴在网格之后(同一 section 的最后一个元素)。
    expect(await root.locator('.dsh-invest-home-discover-cards > :last-child')
      .evaluate((element) => element.className)).toContain('dsh-invest-home-discover-customize');

    // ── 10 张真卡:外框可用、客户端组件真的挂上、至少一张取到数据 ──────
    /*
     * 东财三个 `clist` 榜单(热门股票/热门板块/主力资金)在某些网络里会被上游拒绝,
     * 而涨停池(`push2ex`)、财经日历(华尔街见闻)、并购重组(东财数据中心报表)与
     * 成交趋势(腾讯日线)、全球机会(新浪全球快照)仍可用;所以十张卡
     * 都断言「组件挂上了」,但只要求**至少一张**
     * 真的画出数据列 —— 具体哪一张由上游决定,故事不该绑死某一个端点。
     */
    for (const id of REAL) {
      const card = slot(page, id).locator('.dsh-invest-home-card');
      await expect(card).toHaveAttribute('data-available', 'true');
      await expect(card.locator('.dsh-invest-home-card-title')).toBeVisible();
      await expect(slot(page, id).locator(CARD_MARKERS[id] ?? DEFAULT_CARD_MARKER))
        .toBeVisible({ timeout: 15_000 });
    }
    await expect.poll(async () => page.locator('.dsh-invest-home-masonry-item[data-card-state="ready"]').count(), {
      timeout: 60_000,
    }).toBeGreaterThan(0);
    /*
     * 第一张 ready 卡现在通常是「今天炒什么」(默认布局的第 1 位,上游是东财要闻),
     * 所以词表里既有东财榜单的列名,也有社区动态的热度;这样无论哪张先就绪都能判。
     */
    await expect(page.locator('.dsh-invest-home-masonry-item[data-card-state="ready"]').first())
      .toContainText(/赞|likes|涨跌幅|Change|首封|First seal|涨停数|Limits|重要度|High|Medium|Low|实际|Previous|Forecast|进展|Progress|成交额|Turnover|stories|Latest|要闻/);

    /*
     * ── 今天炒什么:首页内建卡,数据订阅 home:today(东财要闻主源)──────────
     * 上游是东财公开接口,标题随时间变化;这里只断言结构(6 条要闻)与详情入口,
     * 不绑定某一刻的新闻内容。
     */
    const today = slot(page, 'today');
    await expect(today).toHaveAttribute('data-card-state', 'ready', { timeout: 30_000 });
    await expect(today.locator('[data-home-card="today"]')).toBeVisible();
    await expect.poll(async () => today.locator('[data-today-index]').count(), { timeout: 30_000 })
      .toBeGreaterThan(0);
    /*
     * 缓存真的写进了浏览器 IndexedDB(`dsh-invest:datasets`):卡片的数据由核心
     * 批量落盘,下一轮页面启动用同一份先出数据。这里只断言这条 dataset 在表里,
     * 不绑定载荷内容。
     */
    await expect.poll(async () => page.evaluate(async () => {
      const open = new Promise<IDBDatabase>((resolve, reject) => {
        const request = indexedDB.open('dsh-invest:datasets');
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      const db = await open;
      if (!db.objectStoreNames.contains('records')) {
        db.close();
        return 0;
      }
      const rows = await new Promise<unknown[]>((resolve, reject) => {
        const request = db.transaction('records', 'readonly').objectStore('records').getAll();
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      db.close();
      // 卡片订阅的是场景 `home:today`；落到盘上的身份也是它，`source` 才是主源 id。
      return rows.some((row) => (row as { dataset?: string }).dataset === 'home:today') ? 1 : 0;
    }), { timeout: 20_000 }).toBe(1);
    await expect(today).toHaveAttribute('data-card-state', 'ready');
    /*
     * 标题本身就是原文链接:点标题直接开新标签页,不压开详情栈。上游每条要闻都带
     * `url_unique`,所以「标题里有链接」可以断言,但同样不绑定具体新闻。
     */
    const leadLink = today.locator('[data-today-index] .dsh-invest-home-today-title a').first();
    await expect(leadLink).toHaveAttribute('href', /^https?:\/\//);
    await expect(leadLink).toHaveAttribute('target', '_blank');
    const [article] = await Promise.all([
      page.waitForEvent('popup', { timeout: 15_000 }),
      leadLink.click(),
    ]);
    await expect(page.locator(`.dsh-invest-home-detail[data-card-id="${fullOf('today')}"]`)).toBeHidden();
    await article.close();
    await today.scrollIntoViewIfNeeded();
    await page.waitForTimeout(400);
    await shot(page, testInfo, 'us2-today');

    /*
     * 详情是同一份数据的完整列表,并多出原文入口。点标题进栈、Esc 回网格。
     */
    await today.locator('.dsh-invest-home-card-title').click();
    const todayDetail = page.locator(`.dsh-invest-home-detail[data-card-id="${fullOf('today')}"]`);
    await expect(todayDetail).toBeVisible({ timeout: 15_000 });
    await expect(todayDetail.locator('[data-home-card-detail="today"]')).toBeVisible();
    await expect.poll(async () => todayDetail.locator('[data-today-index]').count(), { timeout: 15_000 })
      .toBeGreaterThan(0);
    await expect(todayDetail).toContainText(/今日要闻|Today’s stories/);
    await shot(page, testInfo, 'us2-today-detail');
    await page.keyboard.press('Escape');
    await expect(todayDetail).toBeHidden({ timeout: 15_000 });

    /*
     * ── 热门板块:主源的行是按钮,直开板块详情(不是卡片详情栈)─────────
     * 板块没有目录/简况,header 的板块名只能由 `openInstrument` 第三段带入;这里同时
     * 验「点行进的是板块页、标题是行里的名字」。
     *
     * 卡片是场景订阅:东财被限流时由新浪顶上,而新浪的行业聚合没有 `BKxxxx` 板块
     * 身份 —— 那些行是静态行,点了不该假装能进详情。所以先看这一行有没有身份,
     * 没有就只断言静态排版,不点。
     */
    const sectors = slot(page, 'hot-sectors');
    if (await sectors.getAttribute('data-card-state') === 'ready') {
      const sectorRow = sectors.locator('[data-sector-code]').first();
      const boardName = await sectorRow.locator('.dsh-invest-home-cards-sector-name').getAttribute('title');
      if (await sectorRow.getAttribute('data-card-interactive') !== 'true') {
        await expect(sectorRow).toHaveAttribute('data-static', 'true');
        await expect(sectorRow.locator('.dsh-invest-home-cards-sector-code')).toHaveText(/.+/);
      } else {
        await sectorRow.click();
        const boardPage = page.locator('.dsh-invest-instrument-page');
        await expect(boardPage).toBeVisible({ timeout: 15_000 });
        await expect(boardPage.locator('.dsh-invest-instrument-name')).toHaveText(boardName ?? '');
        // 详情栈没有被顺带压开:板块行自己的动作优先。
        await expect(page.locator(`.dsh-invest-home-detail[data-card-id="${fullOf('hot-sectors')}"]`)).toBeHidden();
        await shot(page, testInfo, 'us2-board-detail');
        await boardPage.locator('[data-testid="instrument-detail-back"]').click();
        await expect(boardPage).toBeHidden({ timeout: 15_000 });
      }
    }

    // ── 成交趋势:真实腾讯日线,卡片就绪时画最新值与柱状走势 ─────────────
    /*
     * 上游是腾讯的公开日线(两个指数、60s 轮询),不绑定某一刻的成交额数字;这里只
     * 证明组件在真页面上挂上、截一张用户看得到的图,数据面失败时不在这里断言。
     */
    const turnover = slot(page, 'turnover');
    await settleCard(page, turnover);
    await shot(page, testInfo, 'us2-turnover', false);
    if (await turnover.getAttribute('data-card-state') === 'ready') {
      await expect(turnover).toContainText(/成交额|Turnover/);
      // 详情是同一份数据的放大图 + 逐日列表；点标题进栈、Esc 回网格。
      await turnover.locator('.dsh-invest-home-card-title').click();
      const turnoverDetail = page.locator(`.dsh-invest-home-detail[data-card-id="${fullOf('turnover')}"]`);
      await expect(turnoverDetail).toBeVisible({ timeout: 15_000 });
      await expect(turnoverDetail.locator('[data-home-card-detail="turnover"]')).toBeVisible();
      // 上游缺一根时是 29 行，不把「最近 30 个交易日」绑成固定行数。
      await expect.poll(async () => turnoverDetail.locator('[data-turnover-index]').count(), {
        timeout: 15_000,
      }).toBeGreaterThan(0);
      await expect(turnoverDetail).toContainText(/成交额|Turnover/);
      await shot(page, testInfo, 'us2-turnover-detail');
      await page.keyboard.press('Escape');
      await expect(turnoverDetail).toBeHidden({ timeout: 15_000 });
    }

    // ── 全球机会:数据来自新浪(sina:global),不是腾讯 ─────────────────
    /*
     * 卡片在腾讯包里,dataset 由注册元数据指向新浪的全球快照;上游是公网,卡片
     * 允许是 error/loading。就绪时断言「七个资产都在、来源是新浪」,数据面失败时
     * 只截图不进详情。
     */
    const global = slot(page, 'global');
    await settleCard(page, global);
    await shot(page, testInfo, 'us2-global', false);
    if (await global.getAttribute('data-card-state') === 'ready') {
      // 场景链路：market:global 在册时卡片走场景，实际数据源仍是 sina:global。
      const frame = global.locator('article.dsh-invest-home-card');
      await expect(frame).toHaveAttribute('data-via', 'scene');
      await expect(frame).toHaveAttribute('data-source', 'sina:global');
      await expect(global.locator('[data-global-asset]')).toHaveCount(7);
      await expect(global).toContainText(/数据来源：(新浪财经|腾讯行情)|Source: (Sina Finance|Tencent quotes)/);
      await global.locator('.dsh-invest-home-card-title').click();
      const globalDetail = page.locator(`.dsh-invest-home-detail[data-card-id="${fullOf('global')}"]`);
      await expect(globalDetail).toBeVisible({ timeout: 15_000 });
      await expect(globalDetail.locator('[data-home-card-detail="global"]')).toBeVisible();
      await expect(globalDetail.locator('[data-global-detail-index]')).toHaveCount(7);
      await expect(globalDetail).toContainText(/新浪财经|腾讯行情|Sina Finance|Tencent quotes/);
      await shot(page, testInfo, 'us2-global-detail');
      await page.keyboard.press('Escape');
      await expect(globalDetail).toBeHidden({ timeout: 15_000 });
    }

    // ── 财经日历:可直接进截图的用户可见证据 ──────────────────────────
    /*
     * 日历在上游可用时不是第一张 ready 卡,前面的截图看不到它。滚到它再截一张:
     * 底部必须写清数据来源(华尔街见闻),值带单位(`13.5%`)。上游临时不可用时
     * 卡片是 error,来源脚注不画 —— 那是数据面,不让故事在这里失败。
     */
    const calendar = slot(page, 'calendar');
    await settleCard(page, calendar);
    await shot(page, testInfo, 'us2-calendar');
    if (await calendar.getAttribute('data-card-state') === 'ready') {
      await expect(calendar).toContainText(/数据来源：华尔街见闻|Source: Wallstreetcn/);
      /*
       * 事件标题在上游给了原文页时就是链接:点它开新标签页,不压开卡片详情栈。
       * 上游有些条目没有 uri(前瞻/全天事件),所以按「有没有链接」决定是否点。
       */
      const eventLink = calendar.locator('[data-calendar-index] .dsh-invest-home-cards-calendar-event a').first();
      if (await eventLink.count() > 0) {
        await expect(eventLink).toHaveAttribute('href', /^https?:\/\//);
        const [source] = await Promise.all([
          page.waitForEvent('popup', { timeout: 15_000 }),
          eventLink.click(),
        ]);
        await expect(page.locator(`.dsh-invest-home-detail[data-card-id="${fullOf('calendar')}"]`)).toBeHidden();
        await source.close();
      }
    }

    // ── 并购重组:上市公司行内按钮 + 自有详情 ────────────────────────
    /*
     * 并购标的不一定是上市公司,所以行内只把事件所属的上市公司(标了「上市公司」)
     * 做成按钮;点它进标的详情。卡片标题仍进卡片自己的 `card-details` 栈。
     * 上游临时不可用时详情画错误态,不在这里断言数据面。
     */
    const ma = slot(page, 'ma');
    await settleCard(page, ma);
    await shot(page, testInfo, 'us2-ma');
    /*
     * 判据是**真画出了行**，不是 `data-card-state="ready"`：`{ rows: [] }` 也是 ready，
     * 但卡片画的是「暂无数据」，此时再去要求详情有一行就会因为数据面失败 —— 而这条
     * 故事不负责断言并购重组的上游有货。
     */
    const maHasRows = await ma.locator('[data-ma-index]').count() > 0;
    const maListed = ma.locator('[data-ma-listed]').first();
    if (await maListed.count() > 0) {
      const listedName = await maListed.locator('.dsh-invest-eastmoney-ma-listed-name').textContent();
      await maListed.click();
      const listedPage = page.locator('.dsh-invest-instrument-page');
      await expect(listedPage).toBeVisible({ timeout: 15_000 });
      await expect(listedPage.locator('.dsh-invest-instrument-name')).toHaveText(listedName ?? '');
      await shot(page, testInfo, 'us2-ma-listed');
      await listedPage.locator('[data-testid="instrument-detail-back"]').click();
      await expect(listedPage).toBeHidden({ timeout: 15_000 });
    }
    await ma.locator('.dsh-invest-home-card-title').click();
    const maDetail = page.locator(`.dsh-invest-home-detail[data-card-id="${fullOf('ma')}"]`);
    await expect(maDetail).toBeVisible({ timeout: 15_000 });
    await expect(maDetail.locator('[data-eastmoney-detail="ma"]')).toBeVisible();
    if (maHasRows) {
      await expect(maDetail.locator('[data-ma-index]').first()).toBeVisible();
      await shot(page, testInfo, 'us2-ma-detail');
    }
    await page.keyboard.press('Escape');
    await expect(maDetail).toBeHidden({ timeout: 15_000 });

    // ── 非真卡位置:0 个(全球机会已接真数据);保留断言防止回退 ────────
    for (const id of PLACEHOLDERS) {
      await expect(slot(page, id).locator('.dsh-invest-home-card-placeholder')).toContainText(/待安装数据源|Data source not installed/);
    }
    await expect(page.locator('.dsh-invest-home-card-placeholder')).toHaveCount(PLACEHOLDERS.length);

    /*
     * 上一段把页面留在并购卡的位置;先把网格滚回第一张卡再截,`us2-discover` 才是
     * 「发现页」首屏(整页截图只截滚动容器的当前视口)。等卡片高度落定再截。
     */
    await slot(page, REAL[0]).evaluate((element) => { element.scrollIntoView({ block: 'start' }); });
    await page.waitForTimeout(700);
    await shot(page, testInfo, 'us2-discover');

    // ── 详情:点标题进栈,同一内容区换成详情,Esc/返回回到网格 ─────────
    /*
     * 用「涨停聚焦」进详情:它的上游在本环境可用,详情会**立刻**拿到与卡片同一帧
     * 数据(验证「卡片有数据、详情空白」不会发生);两个 clist 榜单在部分网络里
     * 还在 loading,拿它们截图证明不了详情的数据面。
     */
    await expect(slot(page, 'limit-up'))
      .toHaveAttribute('data-card-state', 'ready', { timeout: 60_000 });
    const title = slot(page, 'limit-up').locator('.dsh-invest-home-card-title');
    await title.click();
    const detail = page.locator(`.dsh-invest-home-detail[data-card-id="${fullOf('limit-up')}"]`);
    await expect(detail).toBeVisible({ timeout: 15_000 });
    await expect(detail).toBeVisible();
    await expect(page.locator('[data-dsh-invest-page-stack]')).toBeVisible();
    await expect(detail.locator('[data-home-card-detail="limit-up"]')).toBeVisible();
    // 详情页会用自己的订阅再取一份数据(与卡片同一 dataset);上游慢时首帧晚到，
    // 这里等的是「详情画出表头」,不是某一刻的涨停名单。
    await expect(detail).toContainText(/首封|First seal/, { timeout: 30_000 });
    await shot(page, testInfo, 'us2-detail');

    await page.keyboard.press('Escape');
    await expect(detail).toBeHidden({ timeout: 15_000 });
    await expect(page.locator('[data-dsh-invest-page-stack]')).toHaveCount(0);
    await expect(title).toBeFocused();

    // ── 自定义:关掉涨停聚焦 + 热门股票下移,保存后网格立刻变 ───────────
    const dialog = await openCustomize(page);
    const limitSwitch = dialog.getByRole('switch', { name: /涨停聚焦|Limit-up focus/ });
    await expect(limitSwitch).toHaveAttribute('aria-checked', 'true');
    await limitSwitch.click();
    await expect(limitSwitch).toHaveAttribute('aria-checked', 'false');

    await dialog.getByRole('button', { name: /下移 热门股票|Move .*Hot stocks.* down/ }).click();
    // 宿主 Modal 有进入动画;等它落定再截,否则会截到半透明的一帧。
    await page.waitForTimeout(450);
    await shot(page, testInfo, 'us2-customize');

    await dialog.getByRole('button', { name: SAVE }).click();
    await expect(dialog).toBeHidden({ timeout: 15_000 });

    await expect(slot(page, 'limit-up')).toHaveCount(0);
    await expect.poll(async () => {
      const order = await visibleOrder(page);
      return order.indexOf('hot-sectors') < order.indexOf('hot-stocks');
    }, { timeout: 15_000 }).toBe(true);
    await expect(slot(page, 'hot-sectors')).toBeVisible();

    // ── 刷新后仍是新布局(布局落在工作区 SQLite,不是内存)─────────────
    await page.reload({ waitUntil: 'domcontentloaded' });
    await dismissStartupGates(page);
    await openDiscover(page);
    await expect(slot(page, 'limit-up')).toHaveCount(0);
    await expect.poll(async () => {
      const order = await visibleOrder(page);
      return order.indexOf('hot-sectors') < order.indexOf('hot-stocks');
    }, { timeout: 15_000 }).toBe(true);

    // ── 恢复默认,把工作区还给后面的故事 ─────────────────────────────
    const restore = await openCustomize(page);
    await restore.getByRole('button', { name: RESET }).click();
    await expect(restore).toBeHidden({ timeout: 15_000 });
    await expect(slot(page, 'limit-up')).toHaveCount(1, { timeout: 15_000 });
    await expect.poll(async () => {
      const order = await visibleOrder(page);
      return order.indexOf('hot-stocks') < order.indexOf('hot-sectors');
    }, { timeout: 15_000 }).toBe(true);

    await expect(root).toBeVisible();
  });

  test('数据中心:静态入口卡把整卡与入口都落到行情页', async ({ page }, testInfo) => {
    const root = await openDiscover(page);
    // 上一条失败了可能留下关掉的卡;静态入口没有 dataset,布局里必须先有它。
    if (await slot(page, 'data-center').count() === 0) {
      const reset = await openCustomize(page);
      await reset.getByRole('button', { name: RESET }).click();
      await expect(reset).toBeHidden({ timeout: 15_000 });
      await expect.poll(async () => {
        const next = await visibleOrder(page);
        return CORE.every((id) => next.includes(id));
      }, { timeout: 15_000 }).toBe(true);
    }

    const card = slot(page, 'data-center');
    /*
     * 截图取景:把数据中心卡滚到视口中央。别的卡会随数据晚到继续长高、把它往下推,
     * 所以不是滚一次就算 —— 每轮先滚再量可见比例,直到它真的完整可见(这不是数据
     * 断言,只是为了截图别把卡片裁掉)。
     */
    const visibleRatio = (): Promise<number> => card.evaluate((element) => {
      const rect = element.getBoundingClientRect();
      if (rect.height <= 0) return 0;
      const visible = Math.min(rect.bottom, window.innerHeight) - Math.max(rect.top, 0);
      return Math.max(0, Math.min(1, visible / rect.height));
    });
    await expect.poll(async () => {
      await card.evaluate((element) => { element.scrollIntoView({ block: 'center' }); });
      await page.waitForTimeout(250);
      return visibleRatio();
    }, { timeout: 30_000 }).toBeGreaterThan(0.9);
    /*
     * 先给整卡留一张证据(此时它刚被居中)。用整页截图 + clip,而不是
     * `locator.screenshot`:后者会为取景把卡片滚回视口下沿,正好被底部导航盖住。
     */
    const cardShot = testInfo.outputPath('us2-data-center-card.png');
    const box = await card.boundingBox();
    if (box !== null) {
      await page.screenshot({
        path: cardShot,
        clip: { x: box.x, y: box.y, width: box.width, height: box.height },
      });
      await testInfo.attach('us2-data-center-card', { path: cardShot, contentType: 'image/png' });
    }
    // 视口截图保留内部滚动位置;fullPage 会把高度撑回文档高度,看不到底部卡片。
    await shot(page, testInfo, 'us2-data-center', false);

    /*
     * 静态入口没有 dataset:卡片必须立刻可用、只画四个入口,不出现任何标的/榜单行,
     * 也不该有加载态 —— 那会说明有人给它挂上了数据订阅。
     */
    await expect(card.locator('.dsh-invest-home-card')).toHaveAttribute('data-available', 'true');
    await expect(card.locator('[data-eastmoney-card="data-center"]')).toBeVisible();
    await expect(card.locator('[data-data-center-entry]')).toHaveCount(4);
    // 行情页没有公告/研报分区,卡片底部必须说清它们实际在哪(否则 hint 在承诺不存在的分区)。
    await expect(card.locator('[data-data-center-note]')).toHaveText(
      /入口打开行情页；公告\/研报在标的详情查看|Opens the market page; announcements\/research live in instrument details/,
    );
    await expect(card.locator(
      '[data-stock-ticker], [data-limit-up-ticker], [data-capital-flow-ticker], [data-sector-code]',
    )).toHaveCount(0);

    // 入口 → 一级页(行情页);导航项标记当前页。
    await card.locator('[data-data-center-entry="announcements"]').click();
    const market = page.getByTestId('market-root').last();
    await expect(market).toBeVisible({ timeout: 20_000 });
    const nav = page.locator(`.dsh-invest-nav-item[data-nav-id="${DATA_CENTER_PAGE}"]`);
    await expect(nav).toHaveAttribute('aria-current', 'page');
    await shot(page, testInfo, 'us2-data-center-page');

    // 回首页:同一个 page target 也从整卡标题走通(没有详情组件,不该进详情栈)。
    await openDiscover(page);
    const again = slot(page, 'data-center');
    // 离开首页去行情页会把首页卸掉,所以「没进详情栈」必须在这里断言 —— 切页之后再断言是空的。
    await expect(root.locator('.dsh-invest-home-detail')).toHaveCount(0);
    await again.locator('.dsh-invest-home-card-title').click();
    await expect(market).toBeVisible({ timeout: 20_000 });
    await expect(nav).toHaveAttribute('aria-current', 'page');
  });

  test('symbol search 弹窗:打开、输入、落到可断言的状态、Esc 关闭', async ({ page }, testInfo) => {
    const root = await openDiscover(page);

    /*
     * 冷启动时目录索引是空的,搜索只会落到「没有找到」。先按需预热一个源
     * (`tencent` 的目录走公开端点),命中时才能把「点结果 → 打开标的详情」
     * 这条轨迹也证明掉。预热失败/太慢就退回空态分支 —— 那是环境前提,不是断言。
     */
    const catalogHit = await page.evaluate(async () => {
      try {
        await fetch('/dsh-invest/catalog/warm?venues=tencent', { method: 'POST' });
        for (let attempt = 0; attempt < 60; attempt += 1) {
          const response = await fetch('/dsh-invest/catalog/search?q=600519&limit=5');
          if (response.ok) {
            const body = await response.json();
            if (Array.isArray(body?.rows) && body.rows.length > 0) return true;
          }
          await new Promise((resolve) => setTimeout(resolve, 500));
        }
        return false;
      } catch {
        return false;
      }
    });

    await root.getByRole('button', { name: /^搜索$|^Search$/ }).click();
    const dialog = page.locator('.dsh-invest-watchlist-adddialog');
    await expect(dialog).toBeVisible({ timeout: 15_000 });
    const input = dialog.locator('[data-testid="batch-input"]');
    await input.click();
    await expect(input).toBeFocused();

    await input.fill('600519');
    const rows = dialog.locator('.dsh-invest-watchlist-add-row');
    const venues = dialog.locator('[data-instrument-id]');
    // 全市场目录可能还在翻页/预热;命中时等行,未命中时至少要有可读状态。
    if (catalogHit) {
      await expect(rows.first()).toBeVisible({ timeout: 90_000 });
    } else {
      await expect.poll(async () => (
        await rows.count() + await dialog.locator('.dsh-invest-watchlist-add-empty').count()
      ), { timeout: 90_000 }).toBeGreaterThan(0);
    }
    await shot(page, testInfo, 'us2-search');

    if (await venues.count() > 0) {
      await venues.first().click();
      await expect(dialog).toBeHidden({ timeout: 15_000 });
      /*
       * 点交易所这一行打开核心的标的详情**模态层**(`instrument-detail-dialog`,
       * aria-modal)。它和 symbol search 不是同一个对话框,关闭走它自己的语义。
       */
      // 详情页里的 K 线也有一个同 testid 的内层容器;模态的那份带 role="dialog"。
      const instrument = page.locator('[data-testid="instrument-detail-dialog"]').first();
      await expect(instrument).toBeVisible({ timeout: 15_000 });
      await expect(instrument.locator('[data-testid="instrument-detail-identity"]'))
        .toBeVisible({ timeout: 20_000 });
      await page.waitForTimeout(500);
      await shot(page, testInfo, 'us2-instrument');
      await page.keyboard.press('Escape');
      if (await instrument.isVisible().catch(() => false)) {
        await instrument.getByTestId('instrument-detail-back').click({ timeout: 5_000 }).catch(() => undefined);
      }
      await expect(instrument).toBeHidden({ timeout: 15_000 });
    } else {
      await expect(dialog.locator('.dsh-invest-watchlist-add-empty').first()).toBeVisible({ timeout: 15_000 });
      await page.keyboard.press('Escape');
      await expect(dialog).toBeHidden({ timeout: 15_000 });
    }

    // 再打开一次:Esc 关闭并把焦点还给头部触发按钮。
    await root.getByRole('button', { name: /^搜索$|^Search$/ }).click();
    await expect(dialog).toBeVisible({ timeout: 15_000 });
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden({ timeout: 15_000 });
    await expect(root.getByRole('button', { name: /^搜索$|^Search$/ })).toBeFocused();
  });

  test('空态、深色与窄容器', async ({ page }, testInfo) => {
    const root = await openDiscover(page);
    await ensureDefaultLayout(page);

    // ── 全部关掉 → 网格位置换成一句可断言的空态 ──────────────────────
    const dialog = await openCustomize(page);
    const rows = dialog.locator('.dsh-invest-home-customize-row');
    // 不锁卡数：默认布局会随已注册的数据源增长，但核心卡必须都在。
    await expect.poll(() => rows.count(), { timeout: 15_000 }).toBeGreaterThanOrEqual(CORE.length);
    for (let index = 0; index < await rows.count(); index += 1) {
      const toggle = rows.nth(index).getByRole('switch');
      if (await toggle.getAttribute('aria-checked') === 'true') await toggle.click();
    }
    await dialog.getByRole('button', { name: SAVE }).click();
    await expect(dialog).toBeHidden({ timeout: 15_000 });

    const empty = root.locator('.dsh-invest-home-discover-empty');
    await expect(empty).toBeVisible({ timeout: 15_000 });
    await expect(empty).toContainText(/首页卡片都关掉了|All home cards are turned off/);
    await shot(page, testInfo, 'us2-empty');

    // 空态里「自定义首页」仍然在,否则用户没有出路。
    await expect(root.locator('.dsh-invest-home-discover-customize')).toBeVisible();
    const restore = await openCustomize(page);
    await restore.getByRole('button', { name: RESET }).click();
    await expect(restore).toBeHidden({ timeout: 15_000 });
    await expect(empty).toBeHidden({ timeout: 15_000 });
    await expect.poll(async () => {
      const next = await visibleOrder(page);
      return CORE.every((id) => next.includes(id));
    }, { timeout: 15_000 }).toBe(true);

    // ── 深色:同一份 DOM 只换令牌,卡片仍可读 ─────────────────────────
    await page.evaluate(() => { document.body.setAttribute('data-ds-dark-theme', ''); });
    await page.waitForTimeout(400);
    // 深色只换令牌,卡片外框与标题必须还在(数据列由上游决定,不在这一步断言)。
    await expect(slot(page, 'limit-up').locator('.dsh-invest-home-card-title')).toBeVisible();
    await shot(page, testInfo, 'us2-dark');
    // 全球机会是这次改版里结构最复杂的一张:深色下单独看一眼分组台账与涨跌条。
    await slot(page, 'global').scrollIntoViewIfNeeded();
    await expect(slot(page, 'global').locator('[data-global-asset]')).toHaveCount(7, { timeout: 20_000 });
    await page.waitForTimeout(300);
    await shot(page, testInfo, 'us2-global-dark');
    await page.evaluate(() => { document.body.removeAttribute('data-ds-dark-theme'); });

    // ── 窄容器:单列(masonry 压成一列),不横向溢出 ──────────────────
    await page.setViewportSize({ width: 390, height: 820 });
    await page.waitForTimeout(500);
    const columns = await root.locator('.dsh-invest-home-masonry')
      .evaluate((element) => getComputedStyle(element).gridTemplateColumns.split(' ').length);
    expect(columns).toBe(1);
    const overflowX = await root.evaluate((element) => element.scrollWidth - element.clientWidth);
    expect(overflowX).toBeLessThanOrEqual(0);
    await shot(page, testInfo, 'us2-narrow');
    // 窄容器把条形与涨跌额依次收掉,但名称/价格/涨跌幅仍在;单独留一张证据。
    await slot(page, 'global').scrollIntoViewIfNeeded();
    await expect(slot(page, 'global').locator('[data-global-asset]')).toHaveCount(7, { timeout: 20_000 });
    await page.waitForTimeout(300);
    await shot(page, testInfo, 'us2-global-narrow');
    await page.setViewportSize({ width: 1440, height: 900 });

    await expect(root).toBeVisible();
  });
});
