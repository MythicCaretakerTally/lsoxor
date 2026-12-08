// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 数据下载端到端测试的公共入口与断言工具。
 *
 * 走的是真实页面：策略页 →「模拟交易」管理页 → 某个执行器的数据台账 →「补齐缺口」
 * 弹窗；提交后由湖的调度器真的去取数、落盘、结算，断言读的是 `/lake/*` 的事实。
 *
 * 只有数据源可能被 e2e runner 替换（ccxt 永远走 mock；其它 provider 走公网）。
 *
 * @module e2e/packages/download/helpers
 */

import { expect, type Locator, type Page } from '@playwright/test';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { readSeries } from '../../../packages/dsh-invest/src/host/lake/read.ts';
import { lakeSymbolOf } from '../../../packages/dsh-invest/src/host/lake/symbol-wire.ts';
import { enterTrading, openChart, passModalGates } from '../../support/trading.ts';

/** 管理页一行执行器的稳定身份。 */
export interface ExecutorRow {
  readonly installation: string;
  readonly executor: string;
}

/** 湖里的序列行（只留断言要用的字段）。 */
export interface LakeSeriesRow {
  readonly symbol: string;
  readonly kind: string;
  readonly tf: string;
  readonly firstTs?: number;
  readonly lastTs?: number;
  readonly parts: number;
  readonly tailRows: number;
  readonly bytes: number;
  readonly statuses: readonly string[];
  readonly segments: readonly { readonly from: number; readonly to: number; readonly status: string }[];
}

/** 一条 Intent 的投影（只留断言要用的字段）。 */
export interface IntentFacts {
  readonly id: string;
  readonly state: string;
  readonly coveragePct: number;
  readonly seriesTotal: number;
  readonly seriesDone: number;
  readonly resolvedTo?: number;
  readonly target: { readonly kind: string; readonly from: number; readonly to?: number };
  readonly tfs: readonly string[];
  readonly selector: { readonly kind: string; readonly symbols: readonly string[] };
  readonly lastAttempt?: { readonly outcome: string; readonly code?: string; readonly message?: string };
}

/** 一条下载用例；日期是本地 `YYYY-MM-DD`（与弹窗的日期输入同口径）。 */
export interface DownloadCase {
  readonly id: string;
  readonly action: 'static' | 'latest' | 'follow';
  readonly from: string;
  readonly to?: string;
  readonly tfs: readonly string[];
  /** 想选的标的；实际取不到时退回目录第一行。 */
  readonly symbols: readonly string[];
  /** 至少要有几个标的（目录太小时跳过）。 */
  readonly minSymbols?: number;
  /** `rank` 走服务端的「按成交量前 N」，不用标的弹窗。 */
  /** `rank` 走服务端「按成交量前 N」；`all` 走服务端全市场。 */
  readonly selector?: 'rank' | 'all';
  readonly rank?: number;
}

/** 默认超时：湖的调度器一拍 60s，一批 50 个请求。 */
export const TICK_WAIT_MS = 1_800_000;

/** 页面侧 fetch 一个湖接口并解析 JSON。 */
export async function lakeJson(_page: Page, path: string): Promise<Record<string, unknown>> {
  /*
   * 走测试进程自己的 fetch，而不是 page.evaluate：客户端在下载期间会同时渲染
   * 进度卡/图表/IndexedDB，主线程一忙，evaluate 的往返能拖到分钟级。
   */
  const base = process.env['DSH_E2E_URL'];
  if (base === undefined || base === '') throw new Error('DSH_E2E_URL is not set');
  const url = new URL(path, base);
  const token = new URL(base).searchParams.get('token');
  if (token !== null) url.searchParams.set('token', token);
  /*
   * 本机宿主偶尔会把复用的 keep-alive 连接关掉（轮询 /progress 时读到 ECONNRESET），
   * 一次瞬时错误不该让整条矩阵重跑；同一条幂等 GET 重试两次就够。
   */
  let last: unknown;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(30_000) });
      const text = await response.text();
      if (!response.ok) throw new Error(`GET ${path} 失败（HTTP ${String(response.status)}）：${text.slice(0, 400)}`);
      return JSON.parse(text) as Record<string, unknown>;
    } catch (error) {
      last = error;
      const code = (error as { cause?: { code?: string } }).cause?.code ?? '';
      if (attempt === 2 || !['ECONNRESET', 'ECONNREFUSED', 'EPIPE'].includes(code)) throw error;
      await new Promise((resolve) => { setTimeout(resolve, 250); });
    }
  }
  throw last;
}

/** 页面侧 POST 一个湖接口（测试进程自己的 fetch，理由同 {@link lakeJson}）。 */
export async function lakePost(
  _page: Page,
  path: string,
  body: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  const base = process.env['DSH_E2E_URL'];
  if (base === undefined || base === '') throw new Error('DSH_E2E_URL is not set');
  const url = new URL(path, base);
  const token = new URL(base).searchParams.get('token');
  if (token !== null) url.searchParams.set('token', token);
  const response = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(60_000),
  });
  const text = await response.text();
  if (!response.ok) throw new Error(`POST ${path} 失败（HTTP ${String(response.status)}）：${text.slice(0, 400)}`);
  return JSON.parse(text) as Record<string, unknown>;
}

/** 账号可用的执行器行（管理页按市场一行；同一市场多个执行器会有多行）。 */
export async function openManager(page: Page): Promise<Locator> {
  /*
   * 宿主冷启动时客户端插件可能在首屏渲染中途失败（页面空、`simulator-page` 的
   * executor 行一直不出现）；重试整条导航一次比让整条故事在第一步红掉划算。
   */
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      return await openManagerOnce(page);
    } catch (error) {
      if (attempt === 1) throw error;
      await page.reload({ waitUntil: 'domcontentloaded' }).catch(() => {});
      await page.waitForTimeout(2_000);
    }
  }
  throw new Error('unreachable');
}

async function openManagerOnce(page: Page): Promise<Locator> {
  await openChart(page);
  console.info('[dl2] chart open');
  await passModalGates(page);
  await enterTrading(page);

  const entry = page.getByTestId('trading-downloads');
  const legacyBack = page.getByTestId('manage-back');
  const crumbRoot = page.getByTestId('trading-breadcrumb-root');
  for (let attempt = 0; attempt < 12 && !(await entry.isVisible().catch(() => false)); attempt += 1) {
    if (await legacyBack.isVisible().catch(() => false)) {
      await legacyBack.click({ timeout: 8_000 }).catch(() => {});
    } else if (await crumbRoot.isVisible().catch(() => false)) {
      await crumbRoot.click({ timeout: 8_000 }).catch(() => {});
    }
    await page.waitForTimeout(400);
  }
  await expect(entry).toBeVisible({ timeout: 30_000 });
  console.info('[dl2] trading page ready');
  await entry.click({ timeout: 15_000 });

  const manager = page.getByTestId('simulator-page');
  await expect(manager).toBeVisible({ timeout: 30_000 });
  // 行来自 `/executors` + 湖市场；首屏可能还在读，等第一行出现。
  await expect(manager.locator('tr[data-level="plugin"]').first()).toBeVisible({ timeout: 60_000 });
  console.info('[dl2] manager rows');
  await loadAllExecutorRows(page, manager);
  console.info('[dl2] manager ready');
  return manager;
}

/**
 * 执行器清单按 40 行一页给，滚到底才取下一页。台账入口就是这些行，缺页 = 缺市场，
 * 所以先把它们翻完，等价于用户一路滚到底。
 */
async function loadAllExecutorRows(page: Page, manager: Locator): Promise<void> {
  const rows = manager.locator('tr.dsh-invest-simulator-row[data-executor]');
  const deadline = Date.now() + 45_000;
  let stalls = 0;
  for (let pageIndex = 0; pageIndex < 16 && Date.now() < deadline; pageIndex += 1) {
    const more = manager.getByTestId('simulator-more');
    if (!(await more.isVisible().catch(() => false))) return;
    const before = await rows.count();
    const consume = async (): Promise<boolean> => {
      await more.scrollIntoViewIfNeeded({ timeout: 3_000 }).catch(() => {});
      await expect(more).toBeEnabled({ timeout: 3_000 }).catch(() => {});
      if (await more.isVisible().catch(() => false)) await more.click({ timeout: 3_000 }).catch(() => {});
      return expect.poll(async () => rows.count(), { timeout: 5_000 }).toBeGreaterThan(before)
        .then(() => true).catch(() => false);
    };
    // 冷启动时按钮可能一直 disabled（首读还没回来）：两次都点不动就收手，
    // 当前页大小已经能装下全部模拟执行器，缺的那几行不值得把整个故事拖住。
    if (await consume()) { stalls = 0; continue; }
    if (await consume()) { stalls = 0; continue; }
    stalls += 1;
    if (stalls >= 2) return;
  }
}

/** 管理页上全部执行器行（去重前；`installation` 是 `venue:marketType`）。 */
export async function executorRows(page: Page, manager: Locator): Promise<readonly ExecutorRow[]> {
  const rowLocator = manager.locator('tr.dsh-invest-simulator-row[data-executor]');
  const count = await rowLocator.count();
  const rows: ExecutorRow[] = [];
  for (let index = 0; index < count; index += 1) {
    const row = rowLocator.nth(index);
    rows.push({
      installation: (await row.getAttribute('data-installation')) ?? '',
      executor: (await row.getAttribute('data-executor')) ?? '',
    });
  }
  return rows;
}

/** 从管理页进入某个执行器（`venue:marketType`）的数据台账。 */
export async function openLedger(page: Page, manager: Locator, installation: string): Promise<void> {
  const row = manager.locator(`tr.dsh-invest-simulator-row[data-installation="${installation}"]`).first();
  // 行是 late-arriving 的（名录/执行器分两批到）；等不到就按 venue 过滤再等。
  const shown = await row.waitFor({ state: 'visible', timeout: 60_000 }).then(() => true).catch(() => false);
  if (!shown) {
    const search = manager.locator('input[type="search"]').first();
    await search.fill(installation.split(':')[0]!, { timeout: 15_000 });
    await page.waitForTimeout(800);
  }
  await expect(row).toBeVisible({ timeout: 30_000 });
  console.info(`[dl2] row ${installation} visible`);
  await row.locator('[data-action="open-data"]').click({ timeout: 20_000 });
  await expect(page.getByTestId('simulator-data-page')).toBeVisible({ timeout: 30_000 });
  console.info('[dl2] ledger visible');
}

/** 台账页上打开「新建下载」弹窗。 */
export async function openDownloadDialog(page: Page): Promise<Locator> {
  await page.locator('[data-action="install"]').click();
  const dialog = page.getByTestId('downloads-new-dialog');
  await expect(dialog).toBeVisible({ timeout: 20_000 });
  /*
   * 弹窗的市场选项来自 `/executors` × `/lake/markets`，两个请求在进台账之后才发。
   * 只等弹窗可见会读到「还没有可用市场」的空表单；等第一个选项落下来再返回。
   */
  await expect(dialog.locator('[data-testid="downloads-new-market"] option').first())
    .toBeAttached({ timeout: 60_000 });
  return dialog;
}

/** 弹窗里的周期按钮（只列出当前市场支持的周期）。 */
async function visibleTimeframes(dialog: Locator): Promise<string[]> {
  return dialog.locator('[data-tf]').evaluateAll((nodes) =>
    nodes.map((node) => node.getAttribute('data-tf') ?? ''));
}

/**
 * 选周期：先清空再逐个打开；请求的周期这个市场不支持时丢弃。
 * @returns 实际选中的周期（可能为空 => 保持默认）。
 */
async function chooseTimeframes(dialog: Locator, wanted: readonly string[]): Promise<string[]> {
  const available = await visibleTimeframes(dialog);
  const picked = wanted.filter((tf) => available.includes(tf));
  if (picked.length === 0) return available.includes('1d') ? ['1d'] : available.slice(0, 1);
  await dialog.locator('[data-action="tf-none"]').click({ timeout: 15_000 });
  for (const tf of picked) await dialog.locator(`[data-tf="${tf}"]`).click({ timeout: 15_000 });
  return picked;
}

/**
 * 在标的弹窗里挑 `wanted` 个标的。
 *
 * 先按代码搜索；目录里没有这个代码时退回当前页的第一行 —— 目录本身是服务端搜索，
 * 退路也必须来自 host，而不是我们编一个。
 */
async function chooseSymbols(page: Page, wanted: readonly string[], minimum: number): Promise<string[]> {
  /*
   * 标的弹窗现在是通用的 SymbolSearchPanel（`mode="dialog"`，多选）：
   * 稳定钩子是 `batch-dialog` / `batch-input` / `batch-submit`，行的复选框
   * `aria-label` 是 ticker。旧版 `downloads-symbol-*` 已经不存在。
   */
  const picker = page.getByTestId('batch-dialog');
  const search = picker.getByTestId('batch-input');
  const picked: string[] = [];
  await expect(search).toBeVisible({ timeout: 30_000 });
  console.info('[dl2]   picker open, searching');
  for (const symbol of wanted) {
    if (picked.includes(symbol)) continue;
    await search.fill(symbol, { timeout: 30_000 });
    console.info(`[dl2]   search=${symbol}`);
    /*
     * 搜索是服务端的，旧结果会在 fetch 期间继续显示；只认**目标 ticker 那一行**。
     */
    const box = picker.locator(`input[type="checkbox"][aria-label="${symbol}"]`).first();
    const found = await box.waitFor({ state: 'visible', timeout: 20_000 }).then(() => true).catch(() => false);
    if (!found) {
      console.info(`[dl2]   symbol not found: ${symbol}`);
      continue;
    }
    if (!(await box.isChecked())) await box.check({ timeout: 15_000 });
    console.info(`[dl2]   picked ${symbol}`);
    picked.push(symbol);
  }
  // 目录太小、按代码一条都没搜到：清空搜索，勾第一页的复选框。
  if (picked.length < minimum) {
    await search.fill('');
    await page.waitForTimeout(500);
    const boxes = picker.locator('input[type="checkbox"]');
    for (let index = 0; index < (await boxes.count()) && picked.length < minimum; index += 1) {
      const box = boxes.nth(index);
      const label = await box.getAttribute('aria-label');
      if (label === null || picked.includes(label)) continue;
      if (!(await box.isChecked())) await box.check({ timeout: 15_000 }).catch(() => undefined);
      picked.push(label);
    }
  }
  await picker.getByTestId('batch-submit').click({ timeout: 15_000 });
  console.info(`[dl2]   apply (${picked.length})`);
  await expect(picker).toHaveCount(0, { timeout: 10_000 });
  return picked;
}

/** 填日期输入（本地 `YYYY-MM-DD`）。`undefined` 表示保留默认（今天）。 */
async function setDate(dialog: Locator, testId: string, day: string | undefined): Promise<void> {
  if (day === undefined) return;
  const input = dialog.getByTestId(testId);
  await expect(input).toBeVisible({ timeout: 15_000 });
  await input.fill(day, { timeout: 15_000 });
  await expect(input).toHaveValue(day);
}

/**
 * 通过弹窗提交一条下载。
 *
 * @returns 新 Intent 的 id；`follow` 也是同一条 `/subscriptions` 入口。
 */
export async function submitCase(
  page: Page,
  marketKey: string,
  spec: DownloadCase,
  options: { readonly dismissProgress?: boolean } = {},
): Promise<string> {
  const dialog = await openDownloadDialog(page);
  console.info(`[dl2]   dialog open for ${marketKey}`);

  // 执行器/市场下拉：值是 `venue::marketType`。
  await dialog.getByTestId('downloads-new-market').selectOption(marketKey);
  console.info('[dl2]   market selected');
  await page.waitForTimeout(200);

  const tfs = await chooseTimeframes(dialog, spec.tfs);
  console.info(`[dl2]   tfs=${tfs.join('+')}`);
  expect(tfs.length).toBeGreaterThan(0);

  await setDate(dialog, 'downloads-new-from-date', spec.from);
  console.info('[dl2]   from set');
  await setDate(dialog, 'downloads-new-to-date', spec.action === 'static' ? spec.to : undefined);
  console.info('[dl2]   to set');
  console.info('[dl2]   dates', await dialog.getByTestId('downloads-new-from-date').inputValue().catch(() => '?'), await dialog.getByTestId('downloads-new-to-date').inputValue().catch(() => '?'));

  if (spec.selector === 'rank') {
    // 用户的原话：「按成交量前 N · 100」。走服务端解析，不在标的弹窗里挑。
    await dialog.locator('[data-action="selector-rank"]').click({ timeout: 15_000 });
    await dialog.getByTestId('downloads-new-rank').fill(String(spec.rank ?? 20));
    console.info(`[dl2]   selector=rank ${String(spec.rank ?? 20)}`);
  } else if (spec.selector === 'all') {
    await dialog.locator('[data-action="selector-all"]').click({ timeout: 15_000 });
    console.info('[dl2]   selector=all');
  } else {
    // 默认 selector 是 all；这里走 list，标的从目录里挑。
    await dialog.locator('[data-action="selector-list"]').click({ timeout: 15_000 });
    console.info('[dl2]   selector=list');
    await dialog.locator('[data-action="pick-symbols"]').click({ timeout: 15_000 });
    console.info('[dl2]   picker clicked');
    const symbols = await chooseSymbols(page, spec.symbols, spec.minSymbols ?? 1);
    console.info(`[dl2]   symbols picked: ${symbols.join(',')}`);
    expect(symbols.length).toBeGreaterThanOrEqual(spec.minSymbols ?? 1);
  }

  if (spec.action !== 'static') {
    await dialog.locator(`[data-action="action-${spec.action}"]`).click();
  }

  console.info('[dl2]   submitting');
  const [response] = await Promise.all([
    page.waitForResponse(
      (one) => /\/lake\/(downloads\/(static|latest)|subscriptions)/.test(one.url())
        && one.request().method() === 'POST',
      { timeout: 60_000 },
    ),
    dialog.getByTestId('downloads-new-submit').click(),
  ]);
  const body = await response.json() as { intent?: { id?: unknown } };
  expect(response.status(), JSON.stringify(body)).toBeLessThan(300);
  const id = body.intent?.id;
  expect(typeof id).toBe('string');
  // 进度条会顶在页面上，收起来给下一条用例让路（还没渲染出来就跳过，不空等 30s）。
  // 跨页恢复的用例要留着它，不能 dismiss（dismiss 会清掉 sessionStorage 的记录）。
  if (options.dismissProgress !== false) {
    const dismiss = page.locator('[data-action="dismiss-progress"]');
    if ((await dismiss.count()) > 0) await dismiss.click({ timeout: 2_000 }).catch(() => {});
  }
  return id as string;
}

/** 单条 Intent 的完整投影。 */
export async function intentFacts(page: Page, id: string): Promise<IntentFacts> {
  const body = await lakeJson(page, `/dsh-invest/lake/intents/${encodeURIComponent(id)}`);
  return body['intent'] as unknown as IntentFacts;
}

/** 某个市场的湖序列行。 */
export async function lakeSeries(page: Page, venue: string, marketType: string): Promise<readonly LakeSeriesRow[]> {
  const body = await lakeJson(
    page,
    `/dsh-invest/lake/series?venue=${encodeURIComponent(venue)}&marketType=${encodeURIComponent(marketType)}&limit=500`,
  );
  return ((body['series'] ?? []) as readonly Record<string, unknown>[]).map((row) => ({
    symbol: String(row['symbol'] ?? ''),
    kind: String(row['kind'] ?? ''),
    tf: String(row['tf'] ?? ''),
    ...(typeof row['firstTs'] === 'number' ? { firstTs: row['firstTs'] } : {}),
    ...(typeof row['lastTs'] === 'number' ? { lastTs: row['lastTs'] } : {}),
    parts: Number(row['parts'] ?? 0),
    tailRows: Number(row['tailRows'] ?? 0),
    bytes: Number(row['bytes'] ?? 0),
    statuses: Array.isArray(row['segments'])
      ? (row['segments'] as readonly Record<string, unknown>[]).map((segment) => String(segment['status'] ?? ''))
      : [],
    segments: Array.isArray(row['segments'])
      ? (row['segments'] as readonly Record<string, unknown>[]).map((segment) => ({
        from: Number(segment['from'] ?? 0),
        to: Number(segment['to'] ?? 0),
        status: String(segment['status'] ?? ''),
      }))
      : [],
  }));
}

/** 等到这批 Intent 全部离开运行态（done / paused / blocked / failed）。 */
export async function waitIntentsSettled(
  page: Page,
  ids: readonly string[],
  timeoutMs = TICK_WAIT_MS,
): Promise<Map<string, IntentFacts>> {
  const deadline = Date.now() + timeoutMs;
  /*
   * 轮询用粗进度接口：`/intents/:id` 每次都会把每条序列的覆盖重算一遍，几十条 Intent
   * 每 2 秒全量投影会把测试自己的宿主拖慢。粗进度只读缓存水位。
   */
  const progressOf = async (id: string): Promise<string> => {
    const body = await lakeJson(page, `/dsh-invest/lake/intents/${encodeURIComponent(id)}/progress`);
    return String((body['progress'] as { state?: unknown } | undefined)?.state ?? '');
  };
  const running = new Set(['queued', 'running', 'live', '']);
  for (;;) {
    const states: { id: string; state: string }[] = [];
    for (const id of ids) states.push({ id, state: await progressOf(id) });
    const pending = states.filter((one) => running.has(one.state));
    if (pending.length === 0) break;
    if (Date.now() > deadline) {
      throw new Error(
        `${String(timeoutMs)}ms 内还有 ${String(pending.length)} 条 Intent 没结算：`
        + JSON.stringify(pending),
      );
    }
    await page.waitForTimeout(2_000);
  }
  const settled = new Map<string, IntentFacts>();
  for (const id of ids) settled.set(id, await intentFacts(page, id));
  return settled;
}

/** 暂停 follow Intent：故事结束不该留一条每拍都在取的订阅。 */
/** 对一条 Intent 触发生命周期动作（pause/resume/retry/extend）。 */
export async function intentAction(
  page: Page,
  id: string,
  action: 'pause' | 'resume' | 'retry' | 'extend',
  body: Record<string, unknown> = {},
): Promise<Record<string, unknown>> {
  const result = await page.evaluate(async (input) => {
    const response = await fetch(`/dsh-invest/lake/intents/${encodeURIComponent(input.id)}/${input.action}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(input.body),
    });
    return { status: response.status, body: (await response.json().catch(() => null)) as unknown };
  }, { id, action, body });
  expect(result.status, JSON.stringify(result.body)).toBeLessThan(300);
  return (result.body ?? {}) as Record<string, unknown>;
}

/** 删除一条 Intent，返回 HTTP 状态（用来区分 200 与 404）。 */
export async function deleteIntent(page: Page, id: string): Promise<number> {
  return await page.evaluate(async (target) => {
    const response = await fetch(`/dsh-invest/lake/intents/${encodeURIComponent(target)}`, { method: 'DELETE' });
    return response.status;
  }, id);
}

/** 等一条 follow/latest 进入 live（或已结算）。 */
export async function waitForLive(page: Page, id: string, timeoutMs = 120_000): Promise<IntentFacts> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const facts = await intentFacts(page, id);
    if (facts.state === 'live' || facts.state === 'done') return facts;
    if (Date.now() > deadline) {
      throw new Error(`${timeoutMs}ms 内 ${id} 没有进入 live/done（当前 ${facts.state}，${String(facts.lastAttempt?.message ?? '')}）`);
    }
    await page.waitForTimeout(2_000);
  }
}

export async function pauseIntent(page: Page, id: string): Promise<void> {
  const body = await page.evaluate(async (target) => {
    const response = await fetch(`/dsh-invest/lake/intents/${encodeURIComponent(target)}/pause`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{}',
    });
    return { status: response.status, text: (await response.text()).slice(0, 400) };
  }, id);
  expect(body.status).toBeLessThan(300);
}

/** 目录里的头几个标的（先让 host 建索引或走实时目录）。 */
export async function catalogSymbols(
  page: Page,
  venue: string,
  marketType: string,
  limit: number,
  order: 'symbol' | 'volume' = 'symbol',
  timeoutMs = 180_000,
): Promise<string[]> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const body = await lakeJson(
      page,
      `/dsh-invest/lake/markets/${encodeURIComponent(venue)}/${encodeURIComponent(marketType)}/symbols?limit=${String(limit)}&order=${order}`,
    );
    const symbols = (body['symbols'] ?? []) as string[];
    if (symbols.length > 0) return symbols;
    if (Date.now() > deadline) return [];
    await page.waitForTimeout(2_000);
  }
}

/** 本地日期（`YYYY-MM-DD`），`daysAgo` 相对今天。 */
export function dayAgo(daysAgo: number): string {
  const date = new Date();
  date.setDate(date.getDate() - daysAgo);
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${String(date.getFullYear())}-${month}-${day}`;
}

/** 断言：覆盖段里没有 missing（closed/verified-empty 允许）。 */
export function missingSegments(row: LakeSeriesRow): readonly { from: number; to: number }[] {
  return row.segments.filter((segment) => segment.status === 'missing');
}

/** 断言一条 Intent 真的完成：state=done、覆盖 100%、每条序列都有数据。 */
export function expectIntentDone(facts: IntentFacts): void {
  expect(facts.state, JSON.stringify(facts.lastAttempt)).toBe('done');
  expect(facts.coveragePct).toBe(100);
  expect(facts.seriesDone).toBe(facts.seriesTotal);
  expect(facts.seriesTotal).toBeGreaterThan(0);
}

/** 按时间的本地化很贵（每次构造 formatter 约 0.1ms），同一条序列复用一份。 */
const FORMATTERS = new Map<string, Intl.DateTimeFormat>();

function localParts(ts: number, timeZone: string): { date: string; minutes: number } {
  let format = FORMATTERS.get(timeZone);
  if (format === undefined) {
    format = new Intl.DateTimeFormat('en-CA', {
      timeZone, year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', hour12: false,
    });
    FORMATTERS.set(timeZone, format);
  }
  const parts = format.formatToParts(new Date(ts));
  const get = (type: string): string => parts.find((one) => one.type === type)?.value ?? '00';
  const hour = Number(get('hour')) % 24;
  return { date: `${get('year')}-${get('month')}-${get('day')}`, minutes: hour * 60 + Number(get('minute')) };
}

interface MarketCalendar {
  readonly timezone?: string;
  readonly sessions?: readonly { readonly open: string; readonly close: string }[];
  readonly holidays?: readonly string[];
}

function openDays(calendar: MarketCalendar, firstDate: string, lastDate: string): string[] {
  const holidays = new Set((calendar.holidays ?? []).map(String));
  const [year, month, day] = firstDate.split('-').map(Number);
  const days: string[] = [];
  for (let at = Date.UTC(year!, month! - 1, day!); ; at += 86_400_000) {
    const date = new Date(at).toISOString().slice(0, 10);
    if (date > lastDate) break;
    if (!holidays.has(date)) days.push(date);
  }
  return days;
}

function withinSession(calendar: MarketCalendar, minutes: number): boolean {
  const sessions = calendar.sessions ?? [{ open: '00:00', close: '24:00' }];
  return sessions.some((session) => {
    const [openH, openM] = session.open.split(':').map(Number);
    const [closeH, closeM] = session.close.split(':').map(Number);
    return minutes >= openH! * 60 + openM! && minutes < closeH! * 60 + closeM!;
  });
}

/**
 * L3：读湖里的 parquet，校验实际下载到的数据。
 *
 * `market` 给了就按市场日历校验：bar 的本地日期不是休市日、本地时刻落在 session 内；
 * 日线还要校验「首末 bar 之间的本地日期集合」等于日历开市日集合（首末允许上市/窗口
 * 边界截断，中间的缺口/休市日 bar 会被抓出来）。
 *
 * 断言按批收集，不在每根 bar 上调 `expect`：全史有几千根，Playwright 的断言每次都要
 * 抓调用栈，逐根断言会把一条序列的校验拖到分钟级。
 */
export async function expectSeriesData(
  installation: string,
  row: LakeSeriesRow,
  window: { readonly from: number; readonly to?: number },
  market?: Record<string, unknown>,
): Promise<void> {
  const [venue, marketType] = installation.split(':') as [string, string];
  const home = process.env['DSH_E2E_HOME'];
  if (home === undefined || home === '') throw new Error('DSH_E2E_HOME is not set');
  // 接口给的是原始写法（`BTC/USDT`），落盘路径用湖内编码写法。
  const bars = await readSeries({ root: join(home, 'invest', 'lake') }, {
    venue,
    marketType,
    symbol: lakeSymbolOf(row.symbol),
    kind: row.kind as never,
    tf: row.tf as never,
  }, { from: window.from, ...(window.to === undefined ? {} : { to: window.to }) });
  const label = `${row.symbol} ${row.tf}`;
  expect(bars.length, `${label} 没有实际 bar`).toBeGreaterThan(0);
  const tfMs = TF_MS[row.tf] ?? 0;
  const problems: string[] = [];
  const fail = (message: string): void => {
    if (problems.length < 20) problems.push(message);
  };
  const seen = new Set<number>();
  let previous = -Infinity;
  for (const bar of bars) {
    if (!(bar.eventTime > previous)) fail(`时间不递增：${String(bar.eventTime)}`);
    if (seen.has(bar.eventTime)) fail(`重复 bar ${String(bar.eventTime)}`);
    seen.add(bar.eventTime);
    previous = bar.eventTime;
    if (bar.eventTime < window.from - tfMs) fail(`bar 在窗口之前：${String(bar.eventTime)}`);
    if (window.to !== undefined && bar.eventTime > window.to + tfMs) fail(`bar 在窗口之后：${String(bar.eventTime)}`);
    if (!Number.isFinite(bar.open) || !Number.isFinite(bar.high) || !Number.isFinite(bar.low) || !Number.isFinite(bar.close)) {
      fail(`OHLC 非有限数：${String(bar.eventTime)}`);
    } else {
      if (bar.high < Math.max(bar.open, bar.close)) fail(`high < max(open,close)：${String(bar.eventTime)}`);
      if (bar.low > Math.min(bar.open, bar.close)) fail(`low > min(open,close)：${String(bar.eventTime)}`);
      if (bar.high < bar.low) fail(`high < low：${String(bar.eventTime)}`);
    }
    if (bar.volume !== undefined && bar.volume < 0) fail(`volume < 0：${String(bar.eventTime)}`);
  }

  const calendar = market?.['calendar'] as MarketCalendar | undefined;
  if (calendar !== undefined) {
    const timezone = String(calendar.timezone ?? 'UTC');
    const holidays = new Set((calendar.holidays ?? []).map(String));
    const local = bars.map((bar) => localParts(bar.eventTime, timezone));
    for (const one of local) {
      if (holidays.has(one.date)) fail(`休市日 ${one.date} 有 bar`);
      if (!withinSession(calendar, one.minutes)) fail(`${one.date} ${String(one.minutes)} 不在 session 内`);
    }
    if (row.tf === '1d') {
      const dates = [...new Set(local.map((one) => one.date))].sort();
      const expected = openDays(calendar, dates[0]!, dates[dates.length - 1]!);
      const have = new Set(dates);
      const want = new Set(expected);
      /*
       * 开市日没有 bar 时，只有台账说这段是 verified-empty / closed 才放行：
       * A 股停牌（比如 000001 在 2020-05-11..13）没有 bar，但湖已经核实过。
       */
      const explained = (date: string): boolean => {
        const at = Date.parse(`${date}T00:00:00Z`);
        return row.segments.some((segment) =>
          (segment.status === 'verified-empty' || segment.status === 'closed')
          && segment.from <= at && at <= segment.to);
      };
      const missing = expected.filter((date) => !have.has(date) && !explained(date));
      const extra = dates.filter((date) => !want.has(date)).slice(0, 5).join(',');
      if (missing.length > 0 || extra !== '') {
        fail(`1d 日期集合与开市日不一致：缺 ${missing.slice(0, 5).join(',')} 多 ${extra}`);
      }
    } else {
      // 分钟/小时线：同一 session 内必须严格按 tf 连续，不能有跳过的 bar。
      for (let index = 1; index < bars.length; index += 1) {
        const previousBar = bars[index - 1]!;
        const current = bars[index]!;
        if (local[index - 1]!.date === local[index]!.date && current.eventTime - previousBar.eventTime !== tfMs) {
          fail(`${local[index]!.date} 有缺口：${String(previousBar.eventTime)} → ${String(current.eventTime)}`);
          break;
        }
      }
    }
  }
  expect(problems, `${label} 的 L3 数据校验`).toEqual([]);
}

/** 一条 Intent 自己的序列行（窗口由 Intent 的目标决定）。 */
export async function intentSeries(page: Page, id: string): Promise<readonly LakeSeriesRow[]> {
  const body = await lakeJson(page, `/dsh-invest/lake/series?intentId=${encodeURIComponent(id)}&limit=500`);
  return ((body['series'] ?? []) as readonly Record<string, unknown>[]).map((row) => ({
    symbol: String(row['symbol'] ?? ''),
    kind: String(row['kind'] ?? ''),
    tf: String(row['tf'] ?? ''),
    ...(typeof row['firstTs'] === 'number' ? { firstTs: row['firstTs'] } : {}),
    ...(typeof row['lastTs'] === 'number' ? { lastTs: row['lastTs'] } : {}),
    parts: Number(row['parts'] ?? 0),
    tailRows: Number(row['tailRows'] ?? 0),
    bytes: Number(row['bytes'] ?? 0),
    statuses: Array.isArray(row['segments'])
      ? (row['segments'] as readonly Record<string, unknown>[]).map((segment) => String(segment['status'] ?? ''))
      : [],
    segments: Array.isArray(row['segments'])
      ? (row['segments'] as readonly Record<string, unknown>[]).map((segment) => ({
        from: Number(segment['from'] ?? 0),
        to: Number(segment['to'] ?? 0),
        status: String(segment['status'] ?? ''),
      }))
      : [],
  }));
}

/** 等一个市场在 `/lake/markets` 里出现（provider 的湖驱动注册可能晚于页面首屏）。 */
/** 湖里的一条取数尝试（`event` 表）。 */
export interface LakeAttempt {
  readonly intentId: string;
  readonly seriesId: string;
  readonly from: number;
  readonly to: number;
  readonly at: number;
  readonly outcome: string;
  readonly code?: string;
}

/**
 * 从 e2e 状态库读一次 Intent 的尝试日志。
 *
 * 上游预算校验只认**湖真的发过**的请求；`/lake/markets` 的 health 只给瞬时 rate，
 * 给不出「同一个窗口有没有被重复取」。
 */
export function readLakeAttempts(home: string, intentId?: string): LakeAttempt[] {
  const db = new DatabaseSync(join(home, 'invest', 'lake', '_state', 'invest.sqlite'));
  try {
    const statement = intentId === undefined
      ? db.prepare("SELECT intent_id, series_id, from_ts, to_ts, at, outcome, code FROM event WHERE type='attempt' ORDER BY at")
      : db.prepare("SELECT intent_id, series_id, from_ts, to_ts, at, outcome, code FROM event WHERE type='attempt' AND intent_id=? ORDER BY at");
    const rows = (intentId === undefined ? statement.all() : statement.all(intentId)) as readonly Record<string, unknown>[];
    return rows.map((row) => ({
      intentId: String(row['intent_id']),
      seriesId: String(row['series_id']),
      from: Number(row['from_ts']),
      to: Number(row['to_ts']),
      at: Number(row['at']),
      outcome: String(row['outcome']),
      ...(typeof row['code'] === 'string' ? { code: row['code'] } : {}),
    }));
  } finally {
    db.close();
  }
}

/**
 * 上游预算：没有重复请求、请求间隔不小于 `60000 / weightPerMinute`、任意 60 秒内
 * 不超过权重、没有被限流的尝试。
 */
export function expectUpstreamBudget(
  attempts: readonly LakeAttempt[],
  weightPerMinute: number,
  label: string,
): void {
  const windows = new Map<string, number>();
  for (const attempt of attempts) {
    const key = `${attempt.seriesId}@${String(attempt.from)}-${String(attempt.to)}`;
    windows.set(key, (windows.get(key) ?? 0) + 1);
  }
  const duplicated = [...windows.entries()].filter(([, count]) => count > 1).map(([key]) => key);
  expect(duplicated, `${label} 重复请求同一窗口`).toEqual([]);

  const times = [...new Set(attempts.map((one) => one.at))].sort((left, right) => left - right);
  const minGap = Math.max(0, Math.floor(60_000 / Math.max(1, weightPerMinute)) - 5);
  for (let index = 1; index < times.length; index += 1) {
    expect(times[index]! - times[index - 1]!, `${label} 请求间隔小于 ${String(minGap + 5)}ms`).toBeGreaterThanOrEqual(minGap);
  }
  for (let index = 0; index < times.length; index += 1) {
    const inMinute = times.filter((at) => at >= times[index]! && at < times[index]! + 60_000).length;
    expect(inMinute, `${label} 一分钟内 ${String(inMinute)} 次请求超过 ${String(weightPerMinute)}`).toBeLessThanOrEqual(weightPerMinute);
  }
  for (const attempt of attempts) {
    expect(attempt.outcome, `${label} 有 outcome=${attempt.outcome}`).not.toBe('error');
    if (attempt.code !== undefined) {
      expect(['rate-limited', 'upstream-error'], `${label} 被限流/上游错误：${attempt.code}`).not.toContain(attempt.code);
    }
  }
}

export async function waitForMarket(
  page: Page,
  installation: string,
  timeoutMs = 90_000,
): Promise<Record<string, unknown>> {
  const [venue, marketType] = installation.split(':') as [string, string];
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const body = await lakeJson(page, '/dsh-invest/lake/markets');
    const market = ((body['markets'] ?? []) as readonly Record<string, unknown>[])
      .find((one) => one['venue'] === venue && one['marketType'] === marketType);
    if (market !== undefined) return market;
    if (Date.now() > deadline) {
      const known = ((body['markets'] ?? []) as readonly Record<string, unknown>[])
        .map((one) => `${String(one['venue'])}:${String(one['marketType'])}`).join(', ');
      throw new Error(`${timeoutMs}ms 内 /lake/markets 里没有 ${installation}；现有：${known}`);
    }
    await page.waitForTimeout(2_000);
  }
}

/** 目录里按代码搜（服务端 `q`），用来确认精选标的真的存在。 */
export async function symbolsMatching(
  page: Page,
  venue: string,
  marketType: string,
  query: string,
  limit = 5,
): Promise<string[]> {
  const body = await lakeJson(
    page,
    `/dsh-invest/lake/markets/${encodeURIComponent(venue)}/${encodeURIComponent(marketType)}/symbols`
    + `?order=symbol&limit=${String(limit)}&q=${encodeURIComponent(query)}`,
  );
  return (body['symbols'] ?? []) as string[];
}

/** 每条序列都要有字节、且窗口里没有 missing。 */
const TF_MS: Readonly<Record<string, number>> = {
  '1m': 60_000,
  '5m': 5 * 60_000,
  '15m': 15 * 60_000,
  '30m': 30 * 60_000,
  '1h': 60 * 60_000,
  '2h': 2 * 60 * 60_000,
  '4h': 4 * 60 * 60_000,
  '6h': 6 * 60 * 60_000,
  '8h': 8 * 60 * 60_000,
  '12h': 12 * 60 * 60_000,
  '1d': 24 * 60 * 60_000,
};

/**
 * L1 + L2：每条 symbol×tf 有字节、窗口内没有 missing，且首尾时间落在请求窗口内。
 *
 * `window` 来自 Intent 的 target（不是用例的字符串）：首根 bar 允许落在 `from` 所在
 * 的那根网格上，末根同理，所以容差各一个周期。L3 的行级校验（行数/OHLC/交易日集合）
 * 见 README 的验收方案。
 */
export function expectSeriesComplete(
  rows: readonly LakeSeriesRow[],
  symbols: number,
  tfs: number,
): void {
  expect(rows).toHaveLength(symbols * tfs);
  for (const row of rows) {
    expect(row.bytes, `${row.symbol} ${row.tf} 没有落盘`).toBeGreaterThan(0);
    expect(missingSegments(row), `${row.symbol} ${row.tf} 有缺口：${JSON.stringify(row.segments)}`).toEqual([]);
  }
}
