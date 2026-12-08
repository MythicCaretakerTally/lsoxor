// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 投资面板、图表与交易页的跨套件点击动作（support）。
 *
 * 账户的创建/编辑/测试连接/密钥已经搬到「设置 → 交易账户」，所以真实用户的
 * 轨迹比过去多一步：打开图表 → 设置 → 交易账户 → 建账户 → 关设置 → 钱包进交易。
 * 这里只放这条轨迹上“人真的会做的那几步”；断言留在各故事文件里，读故事时应能
 * 直接看到用户看到了什么。
 *
 * @module e2e/support/trading
 */

import { readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, type Locator, type Page } from '@playwright/test';
import { appUrl, unique, workspaceDir } from './env.ts';
import { clickThroughGates, passModalGates } from './gates.ts';
import { suppressOnboarding } from './onboarding.ts';

export { appUrl, clickThroughGates, passModalGates, suppressOnboarding, unique };

/**
 * 宽档竖栏自动收起：把指针移到左缘热区，等它滑出来。
 *
 * 收起状态下按钮仍在 DOM 里（键盘可聚焦），但坐标在屏幕外；点击前必须走这一步。
 * @param page - Playwright 页面。
 */
export async function revealRailNav(page: Page): Promise<void> {
  const app = page.locator('.dsh-invest-app');
  const box = await app.boundingBox();
  if (box === null) throw new Error('找不到 .dsh-invest-app');
  await page.mouse.move(box.x + 4, box.y + box.height / 2);
  await expect(app).toHaveAttribute('data-nav-revealed', 'true', { timeout: 10_000 });
  // 等 240ms 的滑入结束再量/点，免得拿到动画中途的包围盒。
  await page.waitForTimeout(300);
}

/**
 * 只有宽档收起时才滑出竖栏；已经是可见的就不动（避免把指针从按钮上拽走）。
 * @param page - Playwright 页面。
 */
export async function ensureRailNav(page: Page): Promise<void> {
  const app = page.locator('.dsh-invest-app');
  const autoHide = await app.getAttribute('data-nav-autohide').catch(() => null);
  if (autoHide !== 'true') return;
  const revealed = await app.getAttribute('data-nav-revealed').catch(() => null);
  if (revealed === 'true') return;
  await revealRailNav(page);
}

/** 打开右侧栏，并从指南里点「投资」；标签跟随界面语言（投资 / Invest）。 */
async function openInvestTab(page: Page): Promise<void> {
  // API-key 引导可能在首屏之后才挂到 DOM 上,遮罩会拦住右侧栏点击。重试几次,
  // 每次先把已经出现的启动门关掉。
  for (let attempt = 0; attempt < 4; attempt += 1) {
    await passModalGates(page);
    const openSidebar = page.getByRole('button', { name: /打开右侧边栏|Open right sidebar/i }).first();
    if (!(await openSidebar.isVisible().catch(() => false))) {
      await page.waitForTimeout(1000);
      continue;
    }
    const clicked = await openSidebar.click({ timeout: 8000 }).then(() => true).catch(() => false);
    if (clicked) break;
    await page.waitForTimeout(1000);
  }
  await page.waitForTimeout(900);
  await passModalGates(page);

  /*
   * 宿主会恢复上次打开的 tab,首屏就可能已经停在图表上:这时右侧栏里没有
   * 指南入口,再等「投资」按钮会一直等到超时。先等「图表或指南」出现,
   * 已经在图表上就直接返回。
   */
  await page.locator('.dsh-invest-chart-root, [data-sidebar-right-guide]').first()
    .waitFor({ state: 'visible', timeout: 10_000 }).catch(() => {});
  if (await page.locator('.dsh-invest-chart-root').isVisible().catch(() => false)) {
    await ensureRailNav(page);
    return;
  }

  // 指南里的入口按钮名字是「标题 + 描述」，所以不能按精确名匹配。
  const guide = page.locator('[data-sidebar-right-guide]');
  // 右侧栏只有一个「投资」tab；图表/自选/策略是它内部的一级页面。
  const chartTab = /投资|Invest/i;
  let invest = guide.getByRole('button', { name: chartTab }).first();
  if (await invest.count() === 0) {
    invest = page.getByRole('button', { name: chartTab }).first();
  }
  await expect(invest).toBeVisible({ timeout: 20_000 });
  await invest.click();
  /*
   * 投资 tab 的默认落点现在是「首页」(order 0)。这个 helper 的所有调用方都要
   * 图表,所以打开 tab 之后再切一次一级导航 —— 否则每个故事都会停在首页上等
   * `.dsh-invest-chart-root` 等到超时。
   */
  await page.waitForTimeout(600);
  const chartNav = page.locator('.dsh-invest-nav-item[data-nav-id="chart"]');
  if (await chartNav.isVisible().catch(() => false)) {
    await ensureRailNav(page);
    await chartNav.click({ timeout: 8_000 }).catch(() => {});
  }
}

/** `openChart` 的入口选项。 */
export interface OpenChartOptions {
  /**
   * 默认 true：导航前就把首启引导标成本浏览器已处理，别让它拦住后面的点击。
   *
   * 测引导本身的故事必须传 `false` —— 那是被测对象，不是要清掉的障碍。
   */
  readonly suppressOnboarding?: boolean;
}

/**
 * 打开 DSH → 新会话 → 右侧栏「投资」→ 图表。
 *
 * 页面可能停在交易页（DSH 会恢复上次的 tab），所以先走「返回图表」，不再重复
 * 新会话；只有两种面都不在时才走首次进入的那条路。
 * @param page - Playwright 页面。
 * @param options - 见 {@link OpenChartOptions}。
 * @returns 图表根节点。
 */
export async function openChart(page: Page, options: OpenChartOptions = {}): Promise<Locator> {
  if (options.suppressOnboarding !== false) await suppressOnboarding(page);
  const chart = page.locator('.dsh-invest-chart-root');
  if (await chart.isVisible().catch(() => false)) return chart;

  // 已经进过交易页时，用户是点「返回图表」回来的。
  const back = page.getByRole('button', { name: /返回图表|Back to chart/i }).first();
  if (await back.isVisible().catch(() => false)) {
    await back.click({ timeout: 8000 });
    await expect(chart).toBeVisible({ timeout: 20_000 });
    return chart;
  }

  /*
   * 投资 tab 可能停在策略页：先点一级导航的「图表」切回来。这一步不能省 ——
   * 三个页面共用一个 tab，点 tab 只会把它提到前台，不会切页。
   */
  const chartNav = page.locator('.dsh-invest-nav-item[data-nav-id="chart"]');
  if (await chartNav.isVisible().catch(() => false)) {
    await chartNav.click({ timeout: 8000 }).catch(() => {});
    if (await chart.isVisible().catch(() => false)) return chart;
  }

  /*
   * 还没有投资 tab 时，点 tab 条上的「投资」把它打开（旧行为保留）。
   */
  const strip = page.locator('[data-dockkit-strip]').first();
  const chartTab = strip.getByRole('tab', { name: /投资|Invest/i }).first();
  if (await chartTab.count() > 0) {
    await chartTab.click({ timeout: 8000 }).catch(() => {});
    if (await chart.isVisible().catch(() => false)) return chart;
  }

  await page.goto(appUrl(), { waitUntil: 'domcontentloaded' });
  await expect(page.locator('body')).toContainText(/探索|DeepSeek|Harness|Into the Unknown|Invest/, { timeout: 20_000 });
  await page.waitForTimeout(1200);
  await passModalGates(page);

  if (await chart.isVisible().catch(() => false)) return chart;
  if (await back.isVisible().catch(() => false)) {
    await back.click({ timeout: 8000 });
    await expect(chart).toBeVisible({ timeout: 20_000 });
    return chart;
  }

  // 有默认工作区时直接就有会话；没有时先按「新会话」建一个再开右栏。
  const hasSidebar = await page.getByRole('button', { name: /打开右侧边栏|Open right sidebar/i }).count() > 0;
  if (!hasSidebar) {
    const newSession = page.getByRole('button', { name: /^(new session|新建会话|新会话)$/i }).first();
    if (await newSession.isVisible().catch(() => false)) {
      await newSession.click({ timeout: 8000 }).catch(() => {});
      await page.waitForTimeout(2500);
    }
  }

  await openInvestTab(page);
  if (!(await chart.isVisible().catch(() => false))) {
    /*
     * 宿主会恢复上次打开的 tab;如果恢复发生在正文席位注册之前,tab 会先显示
     * 「Nothing here can view this kind of content yet」。刷新一次让类型与正文
     * 在同一轮启动里重新注册,再走同一条入口。
     */
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(1200);
    await passModalGates(page);
    await openInvestTab(page);
  }
  await expect(chart).toBeVisible({ timeout: 20_000 });
  return chart;
}

/**
 * 打开「设置 → 交易账户」并停在交易所连接面板上。
 * @param page - Playwright 页面。
 * @returns 交易所连接面板。
 */
export async function openExchangeTab(page: Page): Promise<Locator> {
  const panel = page.locator('.dsh-invest-exchange');
  if (await panel.isVisible().catch(() => false)) return panel;

  await openChart(page);
  /* 同上：单独跑这条故事时，先关掉首进投资 tab 的欢迎模态。 */
  await passModalGates(page);
  const dialog = page.locator('.dsh-invest-dialog');
  if (!(await dialog.isVisible().catch(() => false))) {
    await page.locator('.dsh-invest-chart-settings').click({ timeout: 8000 });
    await expect(dialog).toBeVisible({ timeout: 20_000 });
  }
  // 交易所连接在「交易账户」页；行情 / 数据 Key 才在「提供商配置」。
  const tab = dialog.getByRole('tab', { name: /交易账户|Trading accounts/i }).first();
  await expect(tab).toBeVisible({ timeout: 20_000 });
  await tab.click();
  await expect(panel).toBeVisible({ timeout: 20_000 });
  /*
   * 真实 ccxt 的发现是异步的(104 个构造函数 + 适配器)。页面可能在注册完成前就
   * 打开了交易所页,此时只有「No exchange is registered」和 Retry。等表单出现;
   * 出现错误态就点一次 Retry。
   */
  const form = panel.getByTestId('exchange-id');
  for (let attempt = 0; attempt < 5; attempt += 1) {
    if (await form.isVisible().catch(() => false)) break;
    const retry = panel.getByTestId('exchanges-retry');
    if (await retry.count()) await retry.first().click().catch(() => {});
    await page.waitForTimeout(2_000);
  }
  await expect(form).toBeVisible({ timeout: 30_000 });
  return panel;
}

/**
 * 打开「设置 → 提供商配置」。
 *
 * provider 配置是异步从宿主读的（`/dsh-invest/provider-config`），所以等的是列表
 * 出现，而不是点完 tab 就断言。
 * @param page - Playwright 页面。
 * @returns 配置列表容器。
 */
export async function openProviderSettings(page: Page): Promise<Locator> {
  const list = page.getByTestId('provider-config');
  if (await list.isVisible().catch(() => false)) return list;

  await openChart(page);
  const dialog = page.locator('.dsh-invest-dialog');
  /*
   * 欢迎模态在图表挂载后才出现；先关一轮再点，遮罩拦住就重试 —— 单独跑这条
   * 故事时没有前面的故事替我们关门。
   */
  for (let attempt = 0; attempt < 6; attempt += 1) {
    await passModalGates(page);
    if (await dialog.isVisible().catch(() => false)) break;
    try {
      await page.locator('.dsh-invest-chart-settings').click({ timeout: 2_000 });
    } catch {
      await page.waitForTimeout(500);
    }
  }
  if (!(await dialog.isVisible().catch(() => false))) {
    await page.locator('.dsh-invest-chart-settings').click({ timeout: 8_000 });
  }
  await expect(dialog).toBeVisible({ timeout: 20_000 });
  const tab = dialog.getByRole('tab', { name: /提供商配置|Provider settings|Providers/i }).first();
  await expect(tab).toBeVisible({ timeout: 20_000 });
  await tab.click();
  await expect(list).toBeVisible({ timeout: 20_000 });
  return list;
}

/** 关闭设置对话框，回到图表。 */
export async function closeSettings(page: Page): Promise<void> {
  const dialog = page.locator('.dsh-invest-dialog');
  if (!(await dialog.isVisible().catch(() => false))) return;
  const connectModal = page.locator('.dsh-invest-connect-modal');
  if (await connectModal.isVisible().catch(() => false)) {
    await connectModal.locator('.dsh-invest-connect-later').click({ timeout: 8000 });
    await expect(connectModal).toBeHidden({ timeout: 8000 });
  }
  await dialog.getByRole('button', { name: /^(关闭|Close)$/i }).first().click({ timeout: 8000 });
  await expect(dialog).toBeHidden({ timeout: 15_000 });
  await expect(page.locator('.dsh-invest-chart-root')).toBeVisible({ timeout: 15_000 });
}

/** 从一级导航进交易页（导航组在左/底，图表页仍在同一个投资 tab 里）。 */
export async function enterTrading(page: Page): Promise<Locator> {
  const root = page.locator('.dsh-invest-trade-root');
  if (!(await root.isVisible().catch(() => false))) {
    // 故事可能忘了先关设置；覆盖层留着会挡住导航组。
    await closeSettings(page);
    await openChart(page);
    await page.locator('.dsh-invest-nav-item[data-nav-id="strategy"]').click({ timeout: 8000 });
    await expect(root).toBeVisible({ timeout: 20_000 });
  }
  // 新工作区默认是策略列表；旧平铺页收在工具条的「更多」菜单里。
  const manage = page.getByTestId('trading-manage-workspace');
  if (await manage.isVisible().catch(() => false)) {
    await manage.click();
    await expect(page.getByTestId('manage-page')).toBeVisible({ timeout: 15_000 });
  } else {
    const more = page.getByTestId('trading-more');
    if (await more.isVisible().catch(() => false)) {
      await more.click();
      await expect(manage).toBeVisible({ timeout: 8_000 });
      await manage.click();
      await expect(page.getByTestId('manage-page')).toBeVisible({ timeout: 15_000 });
    }
  }
  return root;
}

/** `openTrading` 的落点选项。 */
export interface OpenTradingOptions {
  /**
   * true 时先打开「设置 → 交易账户」并停在交易所连接面板上；
   * 默认直接进交易页，返回交易页根节点。
   */
  readonly accounts?: boolean;
}

/**
 * 真实轨迹：打开 DSH → 右侧栏 → 投资 → 图表；按选项停在交易账户或交易页。
 * @param page - Playwright 页面。
 * @param options - 见 {@link OpenTradingOptions}。
 * @returns 当前落点（账户面板或交易页根节点）。
 */
export async function openTrading(page: Page, options: OpenTradingOptions = {}): Promise<Locator> {
  await openChart(page);
  // 干净工作区首进投资 tab 会弹欢迎模态；它的遮罩会挡住导航组。
  await passModalGates(page);
  return options.accounts === true ? openExchangeTab(page) : enterTrading(page);
}

/** 关掉创建策略前的免责确认；确认后会打开向导，由调用方决定是否关它。 */
async function passStrategyDisclaimer(page: Page): Promise<void> {
  const dialog = page.getByRole('dialog')
    .filter({ hasText: /Confirm before creating a trading strategy|创建交易策略前请先确认/ });
  if (!(await dialog.isVisible().catch(() => false))) return;
  await page.getByTestId('disclaimer-ack').click();
  await page.getByTestId('disclaimer-confirm').click();
  await expect(dialog).toBeHidden({ timeout: 10_000 });
}

/** 打开「管理工作区」页（策略列表 → 更多 → 管理工作区）。 */
export async function openManageWorkspace(page: Page): Promise<void> {
  const manage = page.getByTestId('manage-page');
  if (await manage.isVisible().catch(() => false)) return;
  await passStrategyDisclaimer(page);
  const wizard = page.getByTestId('strategy-wizard');
  if (await wizard.isVisible().catch(() => false)) {
    await page.getByTestId('wizard-close').click();
    await expect(wizard).toBeHidden({ timeout: 10_000 });
  }
  // 详情与执行会话视图没有列表工具条；先回到列表。
  if (!(await page.getByTestId('trading-more').isVisible().catch(() => false))) {
    const root = page.getByTestId('trading-breadcrumb-root');
    if (await root.isVisible().catch(() => false)) await root.click();
  }
  const more = page.getByTestId('trading-more');
  await expect(more).toBeVisible({ timeout: 20_000 });
  await more.click();
  const entry = page.getByTestId('trading-manage-workspace');
  await expect(entry).toBeVisible({ timeout: 10_000 });
  await entry.click();
  await expect(manage).toBeVisible({ timeout: 15_000 });
  await expect(page.getByTestId('manage-refresh')).toBeVisible({ timeout: 15_000 });
}

/**
 * 创建一个 Strategy。
 *
 * 策略的创建入口是列表上的「新建策略」向导；故事只关心拿到一条可交易的策略时，直接写
 * `/trading/strategies`（与 {@link seedJsonlSession} 同一份种子），省掉向导里与本故事
 * 无关的几步。结束时停在管理工作区，调用方可以接着建执行会话。
 *
 * @param allowlist - 逗号分隔的 ticker；它们都属于 `venue`（缺省 binance）。
 * @param venue - 白名单的 venue，A 股故事要显式传 tencent。
 */
export async function createStrategy(
  page: Page,
  id = unique('e2e-pf'),
  name = 'E2E Strategy',
  allowlist = 'BTC/USDT',
  maxOrder = '100000',
  venue = 'binance',
): Promise<string> {
  await openManageWorkspace(page);
  const token = await readCliToken();
  if (token === undefined) throw new Error('缺少 CLI token，无法 seed 策略');
  const tickers = allowlist.split(',').map((ticker) => ticker.trim()).filter((ticker) => ticker !== '');
  // 单笔上限要容得下故事里的市价单（默认 100 会把 0.01 BTC 挡掉）；故事共享同一个
  // 工作区，所以用面板随手单同款的 100_000。
  await page.evaluate(async ({ id, name, token, tickers, maxOrder, venue }) => {
    const prefix = 'dsh-invest:session-workspace:';
    const key = Object.keys(localStorage).find((entry) => entry.startsWith(prefix));
    const agentSessionId = key === undefined ? '' : key.slice(prefix.length);
    const headers = {
      'content-type': 'application/json',
      ...(agentSessionId === '' ? {} : { 'x-dsh-invest-session': agentSessionId }),
      'x-dsh-invest-token': token,
    };
    const state = await (await fetch('/dsh-invest/trading/state', { headers })).json() as { strategies: { revision: number } };
    const created = await fetch('/dsh-invest/trading/strategies', {
      method: 'POST', headers,
      body: JSON.stringify({
        id,
        slug: id,
        name,
        createdAt: Date.now(),
        updatedAt: Date.now(),
        riskRuleId: 'full-access',
        riskRuleConfig: {
          limits: {
            maxOrderNotional: Number(maxOrder),
            symbolAllowlist: tickers.map((ticker) => ({ venue, ticker })),
          },
        },
        baseRevision: state.strategies.revision,
      }),
    });
    if (!created.ok) throw new Error(`strategy ${created.status}: ${await created.text()}`);
  }, { id, name, token, tickers, maxOrder, venue });
  await page.getByTestId('manage-refresh').click();
  await expect(page.getByTestId('session-strategy').locator(`option[value="${id}"]`)).toHaveCount(1, { timeout: 20_000 });
  // 与旧的页内建策略一致：新建的这条留在「新建执行会话」的下拉里，调用方可以直接建会话。
  await page.getByTestId('session-strategy').selectOption(id);
  return id;
}

/** 创建一个 Executor Session；返回会话 id 与 paper 账户 id。 */
export async function createExecutorSession(
  page: Page,
  _name = 'E2E Executor Session',
  riskRuleId: 'full-access' | 'human-approval' = 'full-access',
  paper?: { readonly executorId: string; readonly cash?: string },
  strategyId?: string,
): Promise<{ readonly executorSessionId: string; readonly accountId?: string }> {
  if (strategyId !== undefined) await page.getByTestId('session-strategy').selectOption(strategyId);
  if (paper !== undefined) {
    await page.locator('#manage-target-paper').click();
    await page.getByTestId(`session-paper-executor-${paper.executorId}`).check();
    await page.getByTestId('session-paper-cash').fill(paper.cash ?? '10000');
  }
  await page.getByTestId('session-risk').selectOption(riskRuleId);
  const created = page.waitForResponse((response) => response.request().method() === 'POST'
    && response.url().includes('/dsh-invest/executor-sessions'));
  await page.getByTestId('session-create').click();
  const body = await (await created).json() as {
    executorSessionId?: string;
    accounts?: Array<{ accountId?: string }>;
  };
  if (body.executorSessionId === undefined) throw new Error('executor session create returned no id');
  await expect(page.locator('.dsh-invest-session-page')).toBeVisible({ timeout: 20_000 });
  const accountId = body.accounts?.[0]?.accountId;
  return { executorSessionId: body.executorSessionId, ...(accountId === undefined ? {} : { accountId }) };
}

/**
 * 创建时 loop 已经 attach，页面也已经打开；这里只读回当前会话 id。
 * @param page - Playwright 页面。
 * @returns 当前 Executor Session id。
 */
export async function startExecutorSession(page: Page): Promise<string> {
  const root = page.locator('[data-executor-session-id]');
  await expect(root).toBeVisible({ timeout: 20_000 });
  return await root.getAttribute('data-executor-session-id') ?? '';
}

/**
 * 手动下单统一在执行会话底部 dock 的票据里。
 * @param page - Playwright 页面。
 * @returns ticket 根节点。
 */
export async function openManualOrder(page: Page): Promise<Locator> {
  await expect(page.locator('[data-session-shell]')).toBeVisible({ timeout: 20_000 });
  return openDockTicket(page);
}

/**
 * 迁移后的执行会话把下单收进底部 dock:展开 dock、切到「下单」、返回 ticket。
 * 旧抽屉与新 dock 的字段名不同,调用方按返回节点的 data 属性分支。
 * @param page - Playwright 页面。
 * @returns ticket 根节点。
 */
export async function openDockTicket(page: Page): Promise<Locator> {
  const dock = page.locator('[data-dock]');
  if ((await dock.getAttribute('data-collapsed')) === 'true') {
    await page.locator('[data-dock-fold]').click();
  }
  await page.locator('[data-dock-tab="order"]').click();
  const ticket = page.locator('[data-ticket]');
  await expect(ticket).toBeVisible({ timeout: 15_000 });
  return ticket;
}

/** 在 dock 的 ticket 里下一笔 paper 单。 */
export async function placePaperOrder(page: Page, qty = '0.001', price = '10000'): Promise<void> {
  await openManualOrder(page);
  await page.locator('[data-ticket-qty]').fill(qty);
  await page.locator('[data-ticket-price]').fill(price);
  const submit = page.locator('[data-ticket-submit]');
  await expect(submit).toBeEnabled({ timeout: 15_000 });
  await submit.click();
}

/**
 * 切到 Executor Session 右侧 panel 的「日志」页签,返回它的列表。
 *
 * 日志是 **Executor Session 级** 的证据面:交易记录 + 事件 + Executor Session 审计,按时间倒序。它和决策
 * 构成右栏仅有的两档(输入 39),没有独立的「活动」页签。要求调用方已经停在某个
 * Executor Session 的详情页(只有那里有这个 panel)。
 * @param page - Playwright 页面。
 * @returns 日志列表(`decision-feed` 那个 ul)。
 */
export async function openExecutorSessionLogTab(page: Page): Promise<Locator> {
  await page.getByTestId('feed-tab-log').click({ timeout: 8000 });
  const feed = page.getByTestId('decision-feed');
  await expect(feed).toBeVisible({ timeout: 8_000 });
  return feed;
}

/** 从 e2e 的隔离 home 读 CLI token；读不到时返回 undefined，由调用方决定 skip。 */
export async function readCliToken(): Promise<string | undefined> {
  const home = process.env['DSH_E2E_HOME'];
  if (home === undefined || home === '') return undefined;
  const dir = join(home, 'invest', 'hosts');
  const file = (await readdir(dir).catch(() => [])).find((entry) => entry.endsWith('.json'));
  if (file === undefined) return undefined;
  try {
    return (JSON.parse(await readFile(join(dir, file), 'utf8')) as { token?: string }).token;
  } catch {
    return undefined;
  }
}

export interface SeedJsonlSessionOptions {
  /**
   * 直接写一份 `created` 状态的日志，不启动会话。
   *
   * 用来 seed 历史/折叠故事：append 事件必须发生在没有活跃 writer 的时候，
   * 否则主机自己的 tick/stop 会和夹具抢同一个 seq。
   */
  readonly synthetic?: boolean;
}

/**
 * 用 `/executor-sessions` 建一条会写会话日志的执行会话。
 */
export async function seedJsonlSession(
  page: Page,
  name: string,
  slugPrefix: string,
  options: SeedJsonlSessionOptions = {},
): Promise<{ strategyId: string; executorSessionId: string; agentSessionId: string }> {
  const token = await readCliToken();
  if (token === undefined) throw new Error('缺少 CLI token，无法 seed JSONL 会话');
  const seeded = await page.evaluate(async ({ name, slugPrefix, token, synthetic }) => {
    const prefix = 'dsh-invest:session-workspace:';
    const key = Object.keys(localStorage).find((entry) => entry.startsWith(prefix));
    const agentSessionId = key === undefined ? '' : key.slice(prefix.length);
    const headers = {
      'content-type': 'application/json',
      ...(agentSessionId === '' ? {} : { 'x-dsh-invest-session': agentSessionId }),
      'x-dsh-invest-token': token,
    };
    const state = await (await fetch('/dsh-invest/trading/state', { headers })).json() as { strategies: { revision: number } };
    const suffix = Math.random().toString(36).slice(2, 8);
    const strategyId = `${slugPrefix}-${suffix}`;
    const created = await fetch('/dsh-invest/trading/strategies', {
      method: 'POST', headers,
      body: JSON.stringify({ id: strategyId, slug: strategyId, name, createdAt: Date.now(), updatedAt: Date.now(), riskRuleId: 'full-access', baseRevision: state.strategies.revision }),
    });
    if (!created.ok) throw new Error(`strategy ${created.status}: ${await created.text()}`);
    if (synthetic) return { strategyId, executorSessionId: '', agentSessionId };
    const session = await fetch('/dsh-invest/executor-sessions', {
      method: 'POST', headers,
      body: JSON.stringify({
        strategyId,
        ...(agentSessionId === '' ? {} : { agentSessionId }),
        scheduler: { kind: 'every', everyMs: 300_000 },
        riskMode: 'full-access',
        accounts: [{
          accountId: `paper:${strategyId}:binance:spot`,
          accountRef: 'paper:binance:spot',
          instruments: [],
          executorId: 'paper:binance:spot',
          pluginId: 'binance',
          kind: 'spot',
          mode: 'paper',
          venue: 'binance',
          initialCash: 10000,
        }],
      }),
    });
    if (!session.ok) throw new Error(`session ${session.status}: ${await session.text()}`);
    const body = await session.json() as { executorSessionId?: string };
    if (typeof body.executorSessionId !== 'string' || body.executorSessionId === '') {
      throw new Error('executor-sessions 没有返回 id');
    }
    return { strategyId, executorSessionId: body.executorSessionId, agentSessionId };
  }, { name, slugPrefix, token, synthetic: options.synthetic === true });
  if (options.synthetic !== true) return seeded;

  const workspace = workspaceDir();
  const { mkdir, writeFile } = await import('node:fs/promises');
  const { join } = await import('node:path');
  const { randomUUID } = await import('node:crypto');
  const executorSessionId = `es_${randomUUID().replaceAll('-', '').slice(0, 12)}`;
  const now = Date.now();
  const accountId = `paper:${executorSessionId}:paper-binance-spot`;
  const header = {
    v: 2, kind: 'header', sessionId: executorSessionId, seq: 0, createdAt: now,
    by: 'agent', timezone: 'UTC', restore: 'auto',
    agents: seeded.agentSessionId === '' ? [] : [seeded.agentSessionId],
    accounts: [{
      executorId: 'paper:binance:spot', pluginId: 'binance', kind: 'spot', mode: 'paper', venue: 'binance',
      accountId, accountRef: `paper:${executorSessionId}:paper:binance:spot`, instruments: [], initialCash: 10000,
    }],
    strategy: { strategyId: seeded.strategyId, revision: 1, digest: 'runtime' },
    policies: {
      risk: { version: 1, value: { mode: 'full-access', ruleId: 'full-access' } },
      approval: { version: 1, value: {} },
      reconcile: { version: 1, value: {} },
      retention: { version: 1, value: {} },
      scheduler: { version: 1, value: { kind: 'every', everyMs: 300_000 } },
    },
    generation: 1,
  };
  const events = [
    { v: 2, seq: 1, at: now, type: 'session/created', data: { by: 'agent' } },
    { v: 2, seq: 2, at: now, type: 'title/title', data: { title: name } },
  ];
  const directory = join(workspace, '.dsh', 'invest', 'executor-sessions', executorSessionId);
  await mkdir(directory, { recursive: true });
  await writeFile(join(directory, 'session.jsonl'), [header, ...events].map((line) => JSON.stringify(line)).join('\n') + '\n');
  return { strategyId: seeded.strategyId, executorSessionId, agentSessionId: seeded.agentSessionId };
}

/** 这条会话当前的 JSONL 文件（`<工作区>/.dsh/invest/executor-sessions/<id>/session.jsonl`）。 */
async function jsonlSessionFile(workspace: string, executorSessionId: string): Promise<string> {
  const { readdirSync, statSync } = await import('node:fs');
  const { join } = await import('node:path');
  const root = join(workspace, '.dsh', 'invest', 'executor-sessions');
  const walk = (dir: string, found: string[] = []): string[] => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) walk(path, found);
      else if (entry.isFile() && entry.name === 'session.jsonl' && path.includes(executorSessionId)) found.push(path);
    }
    return found;
  };
  const file = walk(root).sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs)[0];
  if (file === undefined) throw new Error(`no session.jsonl for ${executorSessionId}`);
  return file;
}

/**
 * Append events to an executor session log for history-paging stories.
 * The host reads the file on the next snapshot; call this before navigating to
 * the session page.
 */
export async function appendJsonlSessionEvents(
  executorSessionId: string,
  events: readonly { readonly type: string; readonly data: Record<string, unknown>; readonly at?: number }[],
): Promise<void> {
  const workspace = workspaceDir();
  const { appendFileSync, readFileSync } = await import('node:fs');
  const file = await jsonlSessionFile(workspace, executorSessionId);
  const lines = readFileSync(file, 'utf8').trim().split('\n');
  const last = JSON.parse(lines.at(-1) ?? '{}') as { seq?: number };
  const seq = typeof last.seq === 'number' ? last.seq : 0;
  const now = Date.now();
  appendFileSync(file, events.map((event, index) => JSON.stringify({
    v: 2,
    seq: seq + index + 1,
    at: event.at ?? now + index,
    type: event.type,
    data: event.data,
  })).join('\n') + '\n');
}

/** Read the seeded JSONL session header so history fixtures can use real executor ids. */
export async function readJsonlSessionHeader(executorSessionId: string): Promise<{
  readonly executorId: string;
  readonly accountId: string;
  readonly mode: string;
  readonly instrument: string;
}> {
  const workspace = workspaceDir();
  const { readFileSync } = await import('node:fs');
  const file = await jsonlSessionFile(workspace, executorSessionId);
  const header = JSON.parse(readFileSync(file, 'utf8').split('\n')[0] ?? '{}') as {
    accounts?: { executorId?: string; accountId?: string; mode?: string; kind?: string; instruments?: readonly string[] }[];
  };
  const account = header.accounts?.[0];
  if (account?.executorId === undefined || account.accountId === undefined) throw new Error('seeded session has no account');
  return {
    executorId: account.executorId,
    accountId: account.accountId,
    mode: account.mode ?? 'paper',
    instrument: account.instruments?.[0]
      ?? (account.kind === 'spot' || account.kind === 'perp' ? 'BTCUSDT' : '0700.HK'),
  };
}

/** 强制回到策略列表；reload 可能恢复到 session 页，此时 openTrading 不会再点导航。 */
export async function openStrategyList(page: Page): Promise<void> {
  await openTrading(page);
  if (await page.locator('.dsh-invest-strategy-list').isVisible().catch(() => false)) return;
  // 会话页 → 策略详情 → 列表：底部一级导航只会停在详情，必须走面包屑根节点。
  const sessionBack = page.locator('[data-session-back]');
  if (await sessionBack.isVisible().catch(() => false)) {
    await sessionBack.click().catch(() => undefined);
  }
  const crumb = page.getByTestId('trading-breadcrumb-root');
  if (await crumb.isVisible().catch(() => false)) {
    await crumb.click().catch(() => undefined);
  }
  if (!(await page.locator('.dsh-invest-strategy-list').isVisible().catch(() => false))) {
    const back = page.getByRole('button', { name: /Back to strategies|返回策略/i }).first();
    if (await back.isVisible().catch(() => false)) {
      await back.click();
    } else {
      await page.locator('.dsh-invest-nav-item[data-nav-id="strategy"]').click({ timeout: 8_000 }).catch(() => undefined);
    }
  }
  await expect(page.locator('.dsh-invest-strategy-list')).toBeVisible({ timeout: 20_000 });
}

/**
 * 把「上次停在哪个策略/执行会话」写进浏览器存储。
 *
 * 键是工作区 + agent session（与核心的路径记忆一致）：执行会话只属于一个工作区，
 * 只按 session 记的旧键会在切工作区时把整页恢复成一条 404 会话。
 * @param page - Playwright 页面。
 * @param seeded - `seedJsonlSession` 的返回值。
 */
export async function persistWorkspaceView(
  page: Page,
  seeded: { readonly agentSessionId: string; readonly strategyId: string; readonly executorSessionId: string },
): Promise<void> {
  await page.evaluate(({ agentSessionId, strategyId, executorSessionId }) => {
    const workspace = localStorage.getItem(`dsh-invest:session-workspace:${agentSessionId}`) ?? '';
    if (workspace === '') throw new Error('这个 agent session 还没记住工作区');
    localStorage.setItem(
      `dsh-invest:workspace-view:${workspace}\u0000${agentSessionId}`,
      JSON.stringify({ kind: 'session', strategyId, executorSessionId }),
    );
  }, seeded);
}

/**
 * 打开 seed 出来的 JSONL executor session。seed 后列表刷新偶尔晚一拍，点击
 * `session-open-*` 会一直等不到元素；这里按「刷新 → 展开 strategy → 打开 session」
 * 重试，避免把列表刷新竞态误判成会话页失败。
 */
export async function openSeededExecutorSession(
  page: Page,
  seeded: { readonly executorSessionId: string; readonly strategyId: string },
): Promise<void> {
  const opened = page.locator(`[data-executor-session-page][data-executor-session-id="${seeded.executorSessionId}"]`);
  for (let attempt = 0; attempt < 3; attempt += 1) {
    await page.reload({ waitUntil: 'domcontentloaded' });
    // 上一次点击已经打开这条会话时，reload 会直接恢复到会话页，不再回策略列表。
    if (await opened.isVisible({ timeout: 5_000 }).catch(() => false)) return;
    await openStrategyList(page);
    const legacyBack = page.getByTestId('manage-back');
    if (await legacyBack.isVisible().catch(() => false)) await legacyBack.click();
    await expect(page.locator('.dsh-invest-strategy-list')).toBeVisible({ timeout: 20_000 });
    const row = page.locator(`[data-testid="strategy-row-${seeded.strategyId}"]`);
    await expect(row).toBeVisible({ timeout: 20_000 });
    await row.locator('.dsh-invest-strategy-expand').click();
    const open = page.getByTestId(`session-open-${seeded.executorSessionId}`);
    if (await open.isVisible({ timeout: 10_000 }).catch(() => false)) {
      await open.click();
      if (await opened.isVisible({ timeout: 20_000 }).catch(() => false)) return;
    }
  }
  throw new Error(`seeded executor session ${seeded.executorSessionId} did not open`);
}
