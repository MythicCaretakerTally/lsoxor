// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 每个 provider 一条「点得开」的故事:在真实的 DSH 里搜到它的一只标的、点进去、
 * 图上真的画出 K 线,并在每一步留一张截图。
 *
 * 它回答单元测试回答不了的三个连在一起的问题:
 *   1. 这个源的**目录**真的进了选择器(`/data/<venue>/symbols` 拿到行);
 *   2. 目录里那一行**点得中**(`data-ticker` 命中);
 *   3. 点完之后**取数成功**(`/data/<venue>/bars` 200)。
 * 任何一段断了,截图会停在断的那一步。
 *
 * @module e2e/support/provider-story
 */

import { expect, test, type Page, type TestInfo } from '@playwright/test';
import { openChartTabs } from './chart.ts';

/** 一条 provider 故事。 */
export interface ProviderStory {
  /** venue id,同时也是 `/data/:venue/*` 的路径段。 */
  readonly id: string;
  /** 故事标题里显示的人话。 */
  readonly name: string;
  /** 选择器里输入的检索词;`discover` 的故事可以不写(用目录第一行反查)。 */
  readonly query?: string;
  /** 结果行的 `data-ticker`;`discover` 的故事可以不写。 */
  readonly ticker?: string;
  /**
   * 目录会变的故事(预测市场的榜单每天都不一样):先读一次
   * `/data/<venue>/symbols`,用第一行的 ticker 当检索词。
   *
   * 不写死某个标的,是因为写死的那个会随市场结算而消失,故事就变成一条
   * 「昨天还过、今天挂了」的假红灯。
   */
  readonly discover?: 'first';
  /** 关掉「一页 K 线必须多于 1 根」的断言(只有确实只有一根的源才该关)。 */
  readonly assertBarCount?: false;
  /** 返回非空字符串就 skip(缺凭据这类环境前提)。 */
  readonly skip?: () => string | undefined;
  /**
   * 允许从哪些 venue 拿到 bars,缺省只有 `id`。
   *
   * 东财 / 上交所 / 深交所三家共用同一批 ETF 代码(510050、159915 …),选择器里
   * 同一个 ticker 会出现多行、且**看不到它属于哪一家** —— 点哪一行取决于登记顺序。
   * 所以这三条故事各自证明「目录在、点得中、图出得来」,具体哪家供的数据由第 1 段的
   * 目录探测(`/data/<venue>/symbols` 200 且非空)来钉。
   */
  readonly acceptBarsFrom?: readonly string[];
}

/** 一条 `/data/:venue/symbols` 的探测结果。 */
interface CatalogProbe {
  readonly status: number;
  readonly count: number;
  /** 第一行的 ticker(大盘目录也只需要一条来验证「点得中」)。 */
  readonly first?: string;
}

/**
 * 从页面里探测某个 venue 的目录。
 *
 * 目录取不到多半是网络/地域(交易所端点对境外 IP 不友好),那不是界面的错;
 * 但目录取到了、选择器里却没有那一行,就是**我们**的错 —— 两种情况要分开。
 * @param page - 页面。
 * @param venue - venue id。
 * @returns 状态码与条数;请求本身失败时为 undefined。
 */
async function probeCatalog(page: Page, venue: string): Promise<CatalogProbe | undefined> {
  try {
    return await page.evaluate(async (id: string) => {
      // 只要一行:这条探测回答的是「目录取不取得到」,不是「有多全」。
      const response = await fetch(`/dsh-invest/data/${encodeURIComponent(id)}/symbols?limit=1`);
      const body = await response.json().catch(() => ({})) as { symbols?: unknown; total?: unknown };
      const rows = Array.isArray(body.symbols) ? body.symbols : [];
      const first = rows.find((one: unknown) => typeof (one as { ticker?: unknown })?.ticker === 'string');
      return {
        status: response.status,
        count: typeof body.total === 'number' ? body.total : rows.length,
        ...(first === undefined ? {} : { first: (first as { ticker: string }).ticker }),
      };
    }, venue);
  } catch {
    return undefined;
  }
}

/**
 * 跑一条 provider 故事:搜到 → 点中 → 画出 K 线,每步截图。
 * @param page - 页面。
 * @param testInfo - 当前用例信息(截图落盘用)。
 * @param story - 故事定义。
 */
export async function runProviderStory(page: Page, testInfo: TestInfo, story: ProviderStory): Promise<void> {
  const reason = story.skip?.();
  if (reason !== undefined) {
    // eslint-disable-next-line no-console
    console.log(`[e2e] skip provider/${story.id}: ${reason}`);
    test.skip(true, reason);
    return;
  }

  /** 这个源发出的数据请求(状态码 + URL),用来证明"真的取到了"。 */
  const responses: string[] = [];
  page.on('response', (response) => {
    if (response.url().includes('/dsh-invest/data/') || response.url().includes('/dsh-invest/router/history')) {
      responses.push(`${response.status()} ${response.url()}`);
    }
  });

  await openChartTabs(page);
  await page.screenshot({ path: testInfo.outputPath(`01-open-${story.id}.png`), fullPage: true });

  // 先证明目录本身取得到:取不到就 skip 并说明,而不是让下面那 60s 猜不出原因。
  /*
   * 重试三次:页面刚起来时宿主的 `/data/:venue/symbols` 可能还没接好(第一次
   * 拿到 404/空)。目录本身大,单次请求也可能超时。
   */
  let catalog = await probeCatalog(page, story.id);
  for (let attempt = 0; attempt < 2; attempt += 1) {
    if (catalog !== undefined && catalog.status === 200 && catalog.count > 0) break;
    await page.waitForTimeout(2_000);
    catalog = await probeCatalog(page, story.id);
  }
  if (catalog === undefined || catalog.status !== 200 || catalog.count === 0) {
    // eslint-disable-next-line no-console
    console.log(`[e2e] skip provider/${story.id}: 目录 HTTP ${catalog?.status ?? '—'},${catalog?.count ?? 0} 条`);
    test.skip(true, `${story.name} 的目录取不到(HTTP ${catalog?.status ?? '—'},${catalog?.count ?? 0} 条):多半是网络/地域问题,不是界面`);
    return;
  }

  // 目录会变的故事:用第一行反查检索词与 ticker(写死的标的会随市场结算消失)。
  const first = story.discover === 'first' ? catalog.first : undefined;
  const query = story.query ?? first;
  const ticker = story.ticker ?? first;
  if (query === undefined || ticker === undefined) {
    throw new Error(`provider/${story.id} 的故事既没有写 query/ticker,目录里也没有第一行`);
  }

  /*
   * 每条故事**建一张新图**再开始:新图的默认标的是 `BTCUSDT`,与上一条故事切到
   * 哪只无关(同一份工作区里,图会记住上次的标的)。不这么做,按名字找入口的第二
   * 条就会落空。
   */
  const newTab = page.locator('.dsh-invest-chart-tabs-new');
  if (await newTab.count() > 0) {
    await newTab.click();
    await page.waitForTimeout(1_500);
  }
  // 顶栏标的按钮的文案随「默认标的」变（现在是 `spot:BTC/USDT`）：按 Vela 的
  // 类名定位，不写死某个 ticker 的字面量。
  const symbolButton = page.locator('.vela-widget-symbol').first();
  await expect(symbolButton).toBeVisible({ timeout: 20_000 });
  await symbolButton.click();

  const input = page.locator('.vela-sp-input');
  await expect(input).toBeVisible({ timeout: 10_000 });
  await input.fill(query);
  await page.screenshot({ path: testInfo.outputPath(`02-search-${story.id}.png`), fullPage: true });

  const row = page.locator(`.vela-sp-row[data-ticker="${ticker}"]`).first();
  await expect(row).toBeVisible({ timeout: 60_000 });
  await page.screenshot({ path: testInfo.outputPath(`03-hit-${story.id}.png`), fullPage: true });

  await row.click();

  /*
   * 取数真的发生过 —— 这是"图切过去了"和"只是标签变了"的分界。
   *
   * 三种结局要分开:
   *   · 拿到 200                     → 通过;
   *   · 有请求但上游非 200           → skip,并写明状态码(多半是这个源在这里取不到数,
   *                                     与界面无关);
   *   · 压根没有这个源的 bars 请求   → **失败**:点中了却没切过去,是我们的 bug。
   */
  const venues = story.acceptBarsFrom ?? [story.id];
  /*
   * 同一个源可能有子 venue：搜索会解析成 `tencent.sh:600519`、`eastmoney.sh.stock:600519`。
   * 只认 `venue:` 前缀会把子 venue 的请求当成「没发请求」，于是把「源取不到数」误报成
   * 「点中没切过去」。这里按 instrument 段做前缀匹配（`tencent` 也收 `tencent.sh`）。
   */
  const matchesVenue = (url: string, venue: string): boolean => {
    const instrument = new URL(url).searchParams.get('instrument') ?? '';
    const owner = instrument.split(':')[0] ?? '';
    return owner === venue || owner.startsWith(`${venue}.`);
  };
  const barsOf = (): string[] => responses.filter((one) => {
    const url = one.slice(4);
    if (url.includes('/router/history')) return venues.some((venue) => matchesVenue(url, venue));
    return venues.some((venue) => url.includes(`/data/${venue}/bars`) || url.includes(`/data/${venue}.`));
  });
  const deadline = Date.now() + 60_000;
  while (Date.now() < deadline && barsOf().length === 0) await page.waitForTimeout(500);
  const bars = barsOf();
  if (bars.length === 0) {
    // eslint-disable-next-line no-console
    console.log(`[e2e] provider/${story.id} 点击后没有发出 bars 请求;最近的 /data/ 响应:`, responses.slice(-5));
    throw new Error(`点中 ${story.name} 的 ${ticker} 之后没有发出 K 线请求（/router/history 或 /data/{${venues.join('|')}}/bars）`);
  }
  if (!bars.some((one) => one.startsWith('200 '))) {
    const status = bars[bars.length - 1]?.slice(0, 3) ?? '—';
    // eslint-disable-next-line no-console
    console.log(`[e2e] skip provider/${story.id}: bars HTTP ${status}`, bars);
    test.skip(true, `${story.name} 的 K 线取数失败(HTTP ${status}):是这个源在这里取不到数,不是界面`);
    return;
  }

  // 顶栏标的换成了它。
  await expect(page.getByRole('button', { name: ticker, exact: true }).first())
    .toBeVisible({ timeout: 20_000 });
  /*
   * 顶栏比画布早：标的按钮换了不等于图已经画出来。等图表自报 ready（有数据落盘），
   * 04 这张截图才是「画出来了」的证据 —— 只等卡片消失是不够的：卡片在控制器挂上
   * 画布时就撤了，那时一根 K 线都还没到。
   */
  await expect(page.locator('.dsh-invest-chart-root[data-chart-state="ready"]')).toHaveCount(1, { timeout: 45_000 });
  await page.screenshot({ path: testInfo.outputPath(`04-chart-${story.id}.png`), fullPage: true });

  /*
   * 一页日线必须**多于 1 根**。
   *
   * 只断言 200 会放过「一页只回 1 根」—— 那正是回溯分页断掉的样子(2026-11-14
   * 腾讯 688836 的日线只剩 1 根):图能画出来,往左拖却没有历史,而 HTTP 一直是 200。
   */
  if (story.assertBarCount !== false) {
    const instrument = `${story.acceptBarsFrom?.[0] ?? story.id}:${ticker}`;
    const probe = await page.evaluate(async (value: string) => {
      const response = await fetch(`/dsh-invest/router/history?instrument=${encodeURIComponent(value)}&timeframe=1d&limit=100`);
      // `/router/history` 的成功信封是 `{ ok: true, data: { bars, venue, … } }`。
      const body = await response.json().catch(() => ({})) as { data?: { bars?: unknown } };
      const bars = body.data?.bars;
      return { status: response.status, bars: Array.isArray(bars) ? bars.length : -1 };
    }, instrument);
    if (probe.status !== 200) {
      // 与上面 bars 那段同一取舍:上游取不到数不是界面的错,skip 并写明状态码。
      // eslint-disable-next-line no-console
      console.log(`[e2e] skip provider/${story.id}: 日线 HTTP ${probe.status}(${instrument})`);
      test.skip(true, `${story.name} 的日线取数失败(HTTP ${probe.status}):多半是网络/上游,不是界面`);
      return;
    }
    // 只断言 200 会放过「一页只回 1 根」—— 那正是回溯分页断掉的样子。
    expect(probe.bars, `${instrument} 的日线少于 2 根`).toBeGreaterThan(1);
  }
}
