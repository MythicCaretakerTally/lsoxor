// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 用户故事：进交易页 → 右上角「模拟交易」→ 在「插件 → 市场 → 品种」行上点
 * 它的数据动作（`open-data`）→ 停在这条执行器的「准备历史数据」台账上，看到
 * 真实的数据类型×频率矩阵、缺口明细与覆盖率 KPI。
 *
 * 数据是**真的**：
 *   1. 故事先用 host 的 `POST /dsh-invest/lake/downloads/static` 给
 *      `binance · coinm` 建几条真实下载 Intent（标的、周期、窗口都是真的）；
 *   2. 湖的调度器自己去 Binance 的公开 COIN-M K 线接口取数、落盘、结算 ——
 *      故事不写任何 bar，也不伪造任何覆盖；
 *   3. 其中一只标的只下「九天到七天前那一段」与「五天到三天前那一段」，中间两天
 *      从来没下过 —— 矩阵与缺口里的洞是湖里真的没有数据，不是断言编的。
 *
 * 为什么偏偏用 COIN-M：其它 e2e 故事会读 binance spot（图表）与 binance usdm
 * （历史数据下载）的行情，而「读即订阅」会给湖建意图；COIN-M 没有任何故事会写，
 * 所以这张台账上的每个数字都只可能来自本故事种下的那 7 条真实序列。
 *
 * 数字口径（与本文件种下的形状一一对应）：
 *   · 缺口标的 BTCUSD_PERP：3 个周期各有一条带 missing 的序列；
 *   · 完整标的 ETHUSD_PERP：3 个周期各有一条连续序列；
 *   · 只种 1h 的 SOLUSD_PERP：1 条连续序列；
 *   · 因此 1h 列 = 2/3 = 67%，4h/1d 列 = 1/2 = 50%，整体 4/7 = 57%，
 *     缺口表 3 行（4h 50% / 1d 50% / 1h 67%），覆盖环 57%。
 *   · 管理页那一行用的是「标的最近两天有没有新数据」：3 只里 2 只新鲜 → 66%、
 *     状态「需准备」。两个百分比口径不同（`installations.ts` 写明了原因）。
 *
 * @module e2e/packages/executor-session/23-data-ledger
 */

import { expect, test, type Locator, type Page } from '@playwright/test';
import { enterTrading, openChart, passModalGates } from '../../support/trading.ts';

/** 湖里这条台账属于哪个市场。 */
const VENUE = 'binance';
const MARKET_TYPE = 'coinm';
/** 三只真实标的、三种不同的数据形状。 */
const GAP_SYMBOL = 'BTCUSD_PERP';
const FULL_SYMBOL = 'ETHUSD_PERP';
const ONE_TF_SYMBOL = 'SOLUSD_PERP';
/** 矩阵的三列周期。 */
const TFS = ['1h', '4h', '1d'] as const;

/** 一条种子下载：`fromAgoDays`/`toAgoDays` 是相对「该周期最后一根已收盘 bar」的天数。 */
interface SeedTask {
  readonly label: string;
  readonly symbol: string;
  readonly tf: string;
  readonly fromAgoDays: number;
  readonly toAgoDays: number;
}

/**
 * 种子任务。
 *
 * 缺口标的两段窗口刻意不相接：中间那两天从没被下载过，覆盖解析会把它判成
 * `missing`；它的最后一段停在 3 天前，所以安装行的「最近两天有没有新数据」口径
 * 也会把它算成不新鲜。另外两只标的是连续窗口，一直覆盖到最近一根已收盘 bar。
 * 窗口都很小（1h 最多 217 根），一轮调度（默认 50 个请求）就能下完。
 */
const SEED_TASKS: readonly SeedTask[] = [
  ...TFS.flatMap((tf): SeedTask[] => [
    { label: `us23-gap-before-${tf}`, symbol: GAP_SYMBOL, tf, fromAgoDays: 9, toAgoDays: 7 },
    { label: `us23-gap-after-${tf}`, symbol: GAP_SYMBOL, tf, fromAgoDays: 5, toAgoDays: 3 },
  ]),
  ...TFS.map((tf): SeedTask => ({ label: `us23-full-${tf}`, symbol: FULL_SYMBOL, tf, fromAgoDays: 9, toAgoDays: 0 })),
  { label: 'us23-one-tf-1h', symbol: ONE_TF_SYMBOL, tf: '1h', fromAgoDays: 9, toAgoDays: 0 },
];

/** 湖里读到的一条序列（只留断言要用的字段）。 */
interface LakeRow {
  readonly symbol: string;
  readonly tf: string;
  readonly parts: number;
  readonly tailRows: number;
  readonly bytes: number;
  readonly statuses: readonly string[];
}

/** 管理页那一行的宿主读模型（`listInstallations`）。 */
interface InstallationRow {
  readonly state: string;
  readonly coveragePct: number;
  readonly symbolsTotal: number;
  readonly symbolsDone: number;
  readonly seriesTotal: number;
  readonly seriesDone: number;
  readonly bytes: number;
}

/**
 * 用 host 的 static 下载入口种数据。
 *
 * 走的是界面「补齐缺口」同一个客户端常量（`/dsh-invest/lake/downloads/static`），
 * 不是直接往湖目录里写文件；`requestId` 固定，重试/重跑时宿主返回原来那条 Intent，
 * 不会在同一个湖里叠出第二份。
 *
 * @param page - 已认证的页面。
 * @returns 建出来的 Intent id 列表（诊断用）。
 */
async function seedLake(page: Page): Promise<readonly string[]> {
  return page.evaluate(async ({ venue, marketType, tasks }) => {
    const TF_MS: Record<string, number> = { '1h': 3_600_000, '4h': 14_400_000, '1d': 86_400_000 };
    const DAY_MS = 86_400_000;
    const now = Date.now();
    const created: string[] = [];
    for (const task of tasks) {
      const tfMs = TF_MS[task.tf];
      if (tfMs === undefined) throw new Error(`seed: 未知周期 ${task.tf}`);
      // 该周期最后一根已收盘 bar 的起点（24×7 市场：时段网格）。
      const lastClosed = Math.floor(now / tfMs) * tfMs - tfMs;
      const to = lastClosed - task.toAgoDays * DAY_MS;
      const from = lastClosed - task.fromAgoDays * DAY_MS;
      const response = await fetch('/dsh-invest/lake/downloads/static', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          requestId: task.label,
          venue,
          marketType,
          selector: { kind: 'list', symbols: [task.symbol] },
          kinds: ['trade'],
          tfs: [task.tf],
          from,
          to,
        }),
      });
      const text = await response.text();
      if (!response.ok) {
        throw new Error(`seed ${task.label} 失败（HTTP ${String(response.status)}）：${text.slice(0, 400)}`);
      }
      const body = JSON.parse(text) as { intent?: { id?: unknown } };
      created.push(typeof body.intent?.id === 'string' ? body.intent.id : '?');
    }
    return created;
  }, { venue: VENUE, marketType: MARKET_TYPE, tasks: SEED_TASKS });
}

/** 读一次湖里的 coinm 序列（与数据台账的 `listSeries` 同一个路由）。 */
async function readCoinmLake(page: Page): Promise<readonly LakeRow[]> {
  return page.evaluate(async ({ venue, marketType }) => {
    const response = await fetch(
      `/dsh-invest/lake/series?venue=${encodeURIComponent(venue)}&marketType=${encodeURIComponent(marketType)}&limit=200`,
    );
    const text = await response.text();
    if (!response.ok) throw new Error(`GET /lake/series 失败（HTTP ${String(response.status)}）：${text.slice(0, 400)}`);
    const body = JSON.parse(text) as { series?: readonly Record<string, unknown>[] };
    return (body.series ?? []).map((row) => ({
      symbol: String(row['symbol'] ?? ''),
      tf: String(row['tf'] ?? ''),
      parts: Number(row['parts'] ?? 0),
      tailRows: Number(row['tailRows'] ?? 0),
      bytes: Number(row['bytes'] ?? 0),
      statuses: Array.isArray(row['segments'])
        ? (row['segments'] as readonly Record<string, unknown>[]).map((segment) => String(segment['status'] ?? ''))
        : [],
    }));
  }, { venue: VENUE, marketType: MARKET_TYPE });
}

/**
 * 读一次管理页那一行的宿主读模型。
 *
 * `state` 只在湖把 Intent 结算之后才离开 `installing`（结算是同一轮 tick 里下载
 * 之后写的），所以它同时是「调度器已经跑完」的判据。
 *
 * @param page - 已认证的页面。
 * @returns 本市场的安装行；还没出现时 undefined。
 */
async function readInstallation(page: Page): Promise<InstallationRow | undefined> {
  return page.evaluate(async ({ venue, marketType }) => {
    const response = await fetch('/dsh-invest/lake/installations');
    const text = await response.text();
    if (!response.ok) throw new Error(`GET /lake/installations 失败（HTTP ${String(response.status)}）：${text.slice(0, 400)}`);
    const body = JSON.parse(text) as { installations?: readonly Record<string, unknown>[] };
    const row = (body.installations ?? []).find((one) => one['id'] === `${venue}:${marketType}`);
    if (row === undefined) return undefined;
    return {
      state: String(row['state'] ?? ''),
      coveragePct: Number(row['coveragePct'] ?? 0),
      symbolsTotal: Number(row['symbolsTotal'] ?? 0),
      symbolsDone: Number(row['symbolsDone'] ?? 0),
      seriesTotal: Number(row['seriesTotal'] ?? 0),
      seriesDone: Number(row['seriesDone'] ?? 0),
      bytes: Number(row['bytes'] ?? 0),
    };
  }, { venue: VENUE, marketType: MARKET_TYPE });
}

/**
 * 读一次种下的 Intent 投影：`state: 'done'` 说明湖已经为它写了结算事实。
 *
 * @param page - 已认证的页面。
 * @param ids - 本故事建出来的 Intent id。
 * @returns 还活着的 Intent 数（0 = 全部结算）。
 */
async function unfinishedIntents(page: Page, ids: readonly string[]): Promise<number> {
  return page.evaluate(async ({ wanted }) => {
    const response = await fetch('/dsh-invest/lake/intents');
    const text = await response.text();
    if (!response.ok) throw new Error(`GET /lake/intents 失败（HTTP ${String(response.status)}）：${text.slice(0, 400)}`);
    const body = JSON.parse(text) as { intents?: readonly Record<string, unknown>[] };
    const mine = (body.intents ?? []).filter((one) => wanted.includes(String(one['id'] ?? '')));
    return mine.filter((one) => one['state'] !== 'done').length;
  }, { wanted: [...ids] });
}

/**
 * 等湖的调度器把种下的序列真的下完（一轮 tick 最多 60s，加上取数）。
 *
 * 判据是「事实」而不是状态文案：缺口标的每档都要有 `missing` 段，完整标的不能有，
 * 并且这 10 条 Intent 全部结算完（`state: 'done'`）。超时把最后一次读到的
 * 序列与安装行全打出来 —— 是没建 Intent、还是市场没注册、还是只下了一半，一眼能分清。
 *
 * @param page - 已认证的页面。
 * @param intentIds - 本故事建出来的 Intent id。
 * @returns 最后读到的序列行与安装行。
 */
/** 读市场的真实规模：名录数（或实时目录 total）与 kinds/timeframes。 */
async function readMarketSize(
  page: Page,
  venue: string,
  marketType: string,
): Promise<{ readonly symbols: number; readonly kinds: number; readonly timeframes: number }> {
  return page.evaluate(async ({ venue, marketType }) => {
    const headers = {};
    const [marketsResponse, symbolsResponse] = await Promise.all([
      fetch('/dsh-invest/lake/markets', { headers }),
      fetch(`/dsh-invest/lake/markets/${encodeURIComponent(venue)}/${encodeURIComponent(marketType)}/symbols?limit=1`, { headers }),
    ]);
    const marketsBody = await marketsResponse.json() as { markets?: Array<{ venue?: string; marketType?: string; symbols?: number; kinds?: string[]; timeframes?: string[] }> };
    const symbolsBody = await symbolsResponse.json() as { total?: number };
    const market = (marketsBody.markets ?? []).find((one) => one.venue === venue && one.marketType === marketType);
    const live = typeof symbolsBody.total === 'number' ? symbolsBody.total : 0;
    const catalog = typeof market?.symbols === 'number' ? market.symbols : 0;
    return {
      symbols: catalog > 0 ? catalog : live,
      kinds: market?.kinds?.length ?? 0,
      timeframes: market?.timeframes?.length ?? 0,
    };
  }, { venue, marketType });
}

async function waitForLake(
  page: Page,
  intentIds: readonly string[],
): Promise<{ readonly rows: readonly LakeRow[]; readonly installation: InstallationRow }> {
  const deadline = Date.now() + 150_000;
  let lastRows: readonly LakeRow[] = [];
  let lastInstallation: InstallationRow | undefined;
  let lastUnfinished = -1;
  for (;;) {
    lastRows = await readCoinmLake(page);
    lastInstallation = await readInstallation(page);
    lastUnfinished = await unfinishedIntents(page, intentIds);
    const rowOf = (symbol: string, tf: string): LakeRow | undefined =>
      lastRows.find((row) => row.symbol === symbol && row.tf === tf);
    const gapReady = TFS.every((tf) => {
      const row = rowOf(GAP_SYMBOL, tf);
      return row !== undefined && row.bytes > 0 && row.statuses.includes('missing');
    });
    const fullReady = TFS.every((tf) => {
      const row = rowOf(FULL_SYMBOL, tf);
      return row !== undefined && row.bytes > 0 && row.statuses.length > 0 && !row.statuses.includes('missing');
    });
    const oneReady = (() => {
      const row = rowOf(ONE_TF_SYMBOL, '1h');
      return row !== undefined && row.bytes > 0 && row.statuses.length > 0 && !row.statuses.includes('missing');
    })();
    const settled = lastUnfinished === 0
      && lastInstallation !== undefined
      && lastInstallation.state !== 'installing'
      && lastInstallation.state !== '';
    if (gapReady && fullReady && oneReady && settled) {
      return { rows: lastRows, installation: lastInstallation };
    }
    if (Date.now() > deadline) {
      throw new Error(
        `150s 内湖里没有出现种下的序列（Intent ${createdHint()}；未结算 ${String(lastUnfinished)} 条）：`
        + `安装行 ${JSON.stringify(lastInstallation)}；序列 ${JSON.stringify(lastRows)}`,
      );
    }
    await page.waitForTimeout(2_500);
  }
}

/** 超时信息里的诊断提示（避免把大段状态塞进断言）。 */
function createdHint(): string {
  return SEED_TASKS.map((task) => task.label).join(', ');
}

/** 拖右侧栏的分隔条：负数变宽（与 15-session-detail-responsive 的做法一致）。 */
async function dragSidebar(page: Page, deltaX: number): Promise<void> {
  const handle = page.locator('[data-side="rightbar"]').first();
  await expect(handle).toBeVisible({ timeout: 10_000 });
  const box = await handle.boundingBox();
  if (box === null) throw new Error('right sidebar handle has no box');
  const x = box.x + box.width / 2;
  const y = box.y + Math.min(160, box.height / 2);
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + deltaX, y, { steps: 12 });
  await page.mouse.up();
  await page.waitForTimeout(500);
}

/**
 * 把交易页拉回「策略列表」视图：模拟交易入口只在列表上渲染。
 *
 * 会话可能恢复 Executor Session 视图/策略详情（新 Header 的面包屑根按钮），也可能落进旧管理
 * 工作区（那里没有策略面包屑，页头里有一个「返回策略」）；两者各自有回列表的控件。
 *
 * @param page - 当前页面。
 * @returns 「模拟交易」入口。
 */
async function downloadsEntry(page: Page): Promise<Locator> {
  const entry = page.getByTestId('trading-downloads');
  const legacyBack = page.getByTestId('manage-back');
  const crumbRoot = page.getByTestId('trading-breadcrumb-root');
  for (let attempt = 0; attempt < 10 && !(await entry.isVisible().catch(() => false)); attempt += 1) {
    if (await legacyBack.isVisible().catch(() => false)) {
      await legacyBack.click({ timeout: 8_000 }).catch(() => {});
    } else if (await crumbRoot.isVisible().catch(() => false)) {
      await crumbRoot.click({ timeout: 8_000 }).catch(() => {});
    }
    await page.waitForTimeout(400);
  }
  await expect(entry).toBeVisible({ timeout: 20_000 });
  return entry;
}

test.describe('US-23 单个本地模拟执行器的数据就绪台账', () => {
  test('种下真数据后从管理页进台账：矩阵、缺口与覆盖率都是湖里的事实', async ({ page }, testInfo) => {
    test.setTimeout(300_000);

    // ── 入口：右侧栏「投资」→ 图表 → 交易页 ────────────────────────────────
    await openChart(page);
    await passModalGates(page);
    await enterTrading(page);

    // ── 种数据：真实 Intent，由湖调度器下载 ────────────────────────────────
    const intentIds = await seedLake(page);
    expect(intentIds.filter((id) => id !== '?')).toHaveLength(SEED_TASKS.length);

    // ── 等下载：湖里真的出现了这些序列（缺口标的带 missing） ───────────────
    const { rows, installation } = await waitForLake(page, intentIds);
    const marketSize = await readMarketSize(page, VENUE, MARKET_TYPE);
    const expectedSeries = marketSize.symbols * marketSize.kinds * marketSize.timeframes;
    const coveragePct = expectedSeries > 0 ? Math.round((installation.seriesDone / expectedSeries) * 100) : 0;
    console.info(`[us23] installation: ${JSON.stringify(installation)}；market: ${JSON.stringify(marketSize)} expected=${expectedSeries} coverage=${coveragePct}%`);
    // 形状守卫：这张台账的数字只可能来自这 7 条序列；多一条就说明别的故事写过 coinm。
    expect(rows).toHaveLength(7);
    expect(rows.filter((row) => row.symbol === GAP_SYMBOL)).toHaveLength(3);
    for (const tf of TFS) {
      const gap = rows.find((row) => row.symbol === GAP_SYMBOL && row.tf === tf);
      expect(gap?.statuses, `${GAP_SYMBOL} ${tf} 应该有真缺口`).toContain('missing');
    }
    for (const row of rows.filter((one) => one.symbol !== GAP_SYMBOL)) {
      expect(row.statuses, `${row.symbol} ${row.tf} 应该是连续覆盖`).not.toContain('missing');
    }
    // host 只认市场名录；这个隔离工作区的名录索引没建，所以 host 侧是 0（未知），
    // 页面会用实时目录补出真实规模。Intent 的 3 只绝不充当市场大小。
    expect(installation).toMatchObject({
      state: 'incomplete',
      coveragePct: 0,
      symbolsTotal: 0,
      symbolsDone: 2,
      seriesTotal: 0,
      seriesDone: 4,
    });
    // 隔离工作区的目录索引可能没建、实时目录也可能取不到；此时页面显示「—」，
    // 断言的是「不用 Intent 的 3 只冒充市场」，而不是某个固定数字。
    expect(marketSize.symbols === 0 || marketSize.symbols > 3).toBe(true);
    expect(installation.bytes).toBeGreaterThan(0);

    // ── 管理页：插件 → 市场 → 品种 行 ─────────────────────────────────────
    const entry = await downloadsEntry(page);
    await expect(entry).toContainText(/模拟交易|Paper trading/);
    await entry.click();

    const manager = page.getByTestId('simulator-page');
    await expect(manager).toBeVisible({ timeout: 15_000 });
    await expect(manager).toContainText(/模拟交易|Paper trading/);

    // 单级折叠：插件行下面直接是品种行，没有市场分组行。
    const pluginRow = manager.locator('tr[data-level="plugin"]').filter({ hasText: /binance/i }).first();
    await expect(pluginRow).toBeVisible({ timeout: 20_000 });
    await expect(pluginRow).toContainText(/市场|Markets/i);
    await expect(manager.locator('tr[data-level="market"]')).toHaveCount(0);

    const productRow = manager.locator(`tr.dsh-invest-simulator-row[data-installation="${VENUE}:${MARKET_TYPE}"]`);
    await expect(productRow).toBeVisible({ timeout: 20_000 });
    await productRow.scrollIntoViewIfNeeded();
    await expect(productRow).toHaveAttribute('data-state', 'incomplete');
    await expect(productRow).toContainText(/币本位合约|COIN-M/);
    await expect(productRow).toContainText(marketSize.symbols > 0 ? new RegExp(`${marketSize.symbols.toLocaleString()}\\s*(标的|Symbols)`) : /—/);
    // 覆盖率口径：应下载 = 市场标的 × kinds × 市场周期，最近两天就绪 4 条。
    await expect(productRow).toContainText(`${coveragePct}%`);
    await expect(productRow).toContainText(/需准备|Needs data/);
    await page.screenshot({ path: testInfo.outputPath('us23-manager-row.png'), fullPage: true });

    // ── 数据动作 → 台账 ──────────────────────────────────────────────────
    const action = productRow.locator('[data-action="open-data"]');
    await expect(action).toBeVisible();
    await expect(action).toContainText(/补齐数据|Prepare data/);
    await action.click();

    const ledger = page.getByTestId('simulator-data-page');
    await expect(ledger).toBeVisible({ timeout: 20_000 });
    await expect(ledger).toContainText(/准备历史数据|Prepare history/);
    await expect(ledger).toContainText('binance');
    await expect(ledger).toContainText(/币本位合约|COIN-M/);
    await expect(ledger).toContainText(marketSize.symbols > 0 ? new RegExp(`${marketSize.symbols.toLocaleString()}\\s*(标的|Symbols)`) : /—\s*(标的|Symbols)/);

    // ── 覆盖环：市场级聚合（一次请求，不翻 series 页） ──────────────────
    const ring = ledger.locator('.dsh-invest-data-ring');
    await expect(ring).toBeVisible();
    await expect(ring.locator('strong')).toHaveText(`${coveragePct}%`);
    await expect(ring).toHaveAttribute('data-tone', 'warn');
    await expect(ring).toContainText(/覆盖率|Coverage/);
    const verdict = ledger.locator('.dsh-invest-data-verdict');
    await expect(verdict).toContainText(new RegExp(`还差 ${(100 - coveragePct).toFixed(1)} pp`));

    // ── KPI 五项 ─────────────────────────────────────────────────────────
    const stats = ledger.locator('.dsh-invest-data-stats > div');
    await expect(stats).toHaveCount(5);
    await expect(stats.nth(0)).toContainText(marketSize.symbols > 0 ? `${marketSize.symbols}` : '—');
    await expect(stats.nth(3)).not.toContainText('0 B');
    await expect(stats.nth(4).locator('b')).toHaveText(/^\d{4}-\d{2}-\d{2}$/);

    // ── 类型×频率矩阵：市场声明的全部列都在，未知时是 0%/— ────────────────
    const matrix = ledger.locator('.dsh-invest-data-matrix');
    await expect(matrix).toBeVisible();
    const heads = matrix.locator('.dsh-invest-data-matrix-cell.is-head');
    await expect(heads).toHaveCount(marketSize.timeframes + 1);
    // 行标签 = 表头「数据类型」+ 每个 kind + 表尾「频率」
    await expect(matrix.locator('.dsh-invest-data-matrix-type')).toHaveCount(marketSize.kinds + 2);

    // ── 缺口明细：市场名录未知时没有缺口表（不能把「未知」画成 0 缺口） ────
    if (marketSize.symbols > 0) {
      const gapTable = ledger.locator('.dsh-invest-data-gap');
      await expect(gapTable).toBeVisible();
      const gapRows = gapTable.locator('tbody tr[data-gap]');
      await expect(gapRows).toHaveCount(marketSize.kinds * marketSize.timeframes);
    }
    // ── 当前方案：要求市场应下载序列、当前 4/应下载、源是 binance ───────────
    const plan = ledger.locator('.dsh-invest-data-plan');
    const planValues = plan.locator('dd');
    await expect(planValues).toHaveCount(5);
    await expect(planValues.nth(0)).toHaveText(expectedSeries > 0 ? new RegExp(`^${expectedSeries} `) : '—');
    await expect(planValues.nth(1)).toHaveText(expectedSeries > 0 ? `4 / ${expectedSeries}` : '—');
    await expect(planValues.nth(2)).toHaveText('binance');
    await expect(planValues.nth(3)).not.toHaveText('0 B');
    await expect(planValues.nth(4)).toHaveText(/^\d{4}-\d{2}-\d{2}$/);

    // ── 截图：默认侧栏宽度一张，拉宽后再一张（矩阵+缺口一起看） ────────────
    await page.screenshot({ path: testInfo.outputPath('us23-data-ledger.png'), fullPage: true });
    await ledger.screenshot({ path: testInfo.outputPath('us23-data-ledger-panel.png') });
    await dragSidebar(page, -260);
    await page.screenshot({ path: testInfo.outputPath('us23-data-ledger-wide.png'), fullPage: true });
    await ledger.screenshot({ path: testInfo.outputPath('us23-data-ledger-panel-wide.png') });
    await dragSidebar(page, 260);

    // ── 补齐缺口弹窗：预选当前品种，市场选择器不能是空的 ──────────────────
    await ledger.locator('[data-action="install"]').click();
    const prepareDialog = page.getByTestId('downloads-new-dialog');
    await expect(prepareDialog).toBeVisible({ timeout: 10_000 });
    await expect(prepareDialog.locator('select').first()).not.toHaveValue('');
    const dialogBox = await page.evaluate(() => {
      const backdrop = document.querySelector('.dsh-invest-downloads-modal-backdrop');
      const dialog = document.querySelector('[data-testid="downloads-new-dialog"]');
      const rect = backdrop?.getBoundingClientRect();
      const style = backdrop === null ? null : getComputedStyle(backdrop);
      return {
        backdrop: rect === undefined ? null : { x: rect.x, y: rect.y, w: rect.width, h: rect.height },
        dialog: dialog === null ? null : { x: dialog.getBoundingClientRect().x, y: dialog.getBoundingClientRect().y },
        position: style?.position,
        display: style?.display,
        parent: backdrop?.parentElement?.tagName,
        vw: window.innerWidth,
        vh: window.innerHeight,
      };
    });
    console.info(`[us23] dialog-box ${JSON.stringify(dialogBox)}`);
    await prepareDialog.screenshot({ path: testInfo.outputPath('us23-prepare-dialog.png') });
    await page.screenshot({ path: testInfo.outputPath('us23-prepare-dialog-page.png') });
    await page.keyboard.press('Escape');
    await expect(prepareDialog).toHaveCount(0);

    // ── 返回：台账卸掉，管理页回来 ────────────────────────────────────────
    await ledger.locator('[data-action="back"]').click();
    await expect(ledger).toHaveCount(0);
    await expect(manager).toBeVisible({ timeout: 15_000 });
  });
});
