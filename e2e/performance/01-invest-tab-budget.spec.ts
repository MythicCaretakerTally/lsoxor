// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 资源账单：从启动 harness 到打开「投资」tab，这个 tab 一共吃了多少资源。
 *
 * 全部数字来自真实页面的 CDP，不读构建产物、不做静态估算：
 *   · CPU —— V8 采样剖面，按「函数所在行」回填到插件包。启动期的客户端产物是
 *     若干组合 bundle（`/plugins/??a/client.js,b/client.js&rev=…`），所以组合里
 *     的每个包靠源码里的 loader 行号切开，不能按 URL 一刀切；
 *   · 内存 —— 每次取快照前强制 GC，取 JSHeapUsedSize 与 DOM 节点数的阶段差值；
 *   · 网络 —— CDP 的 encodedDataLength 按阶段累计；包的体积按源码切片算解码后大小。
 *
 * 阶段划分就是用户轨迹：启动（导航 → 外壳挂上）、拉开右侧栏、点「投资」→
 * 正文根可见（首帧）、→ 800ms 没有新请求（数据到齐）。
 *
 * @module e2e/performance/invest-tab-budget
 */

import { writeFile } from 'node:fs/promises';
import { expect, test, type Page } from '@playwright/test';
import { appUrl } from '../support/env.ts';
import { dismissHostGates } from '../support/gates.ts';
import { suppressOnboarding } from '../support/onboarding.ts';
import {
  NetworkLedger,
  installLongTasks,
  longTaskStats,
  metricDelta,
  openCdp,
  readLongTasks,
  snapshot,
  topRequests,
  type Cdp,
  type MetricDelta,
  type Metrics,
} from './harness.ts';

/** 采样间隔（微秒）。500µs 能分辨到单个插件包，又不至于让采样本身成为主要负载。 */
const SAMPLE_INTERVAL_US = 500;

interface ProfileNode {
  readonly callFrame: { readonly functionName: string; readonly url: string; readonly lineNumber: number };
  readonly hitCount?: number;
}

interface Profile {
  readonly nodes: ProfileNode[];
}

/** 组合 bundle 的 source map 分段：第 i 段从 starts[i] 行开始，属于 ids[i]。 */
interface ComboIndex {
  readonly ids: string[];
  readonly starts: number[];
  /** 每个包在这份组合里占的字节数（解码后）。 */
  readonly bytes: number[];
}

interface PhaseCost {
  readonly wallMs: number;
  readonly js: {
    readonly totalMs: number;
    readonly investMs: number;
    readonly share: number;
    readonly byPackage: { package: string; ms: number }[];
  };
  readonly metrics: MetricDelta;
  readonly heapAfter: { usedMb: number; nodes: number; listeners: number };
  readonly network: {
    readonly requests: number;
    readonly bytes: number;
    readonly investRequests: number;
    readonly investBytes: number;
    readonly top: { url: string; bytes: number; count: number }[];
  };
  readonly longTasks: { count: number; totalMs: number; longestMs: number };
}

/** 脚本 URL 对应的插件包；不是插件产物就返回 null。 */
function pluginOwnerOfPath(pathname: string): string | undefined {
  const match = /^\/plugins\/(@[^/]+\/[^/]+|[^/]+)\/client\.[^/]+$/u.exec(pathname);
  return match?.[1];
}

/**
 * 组合 bundle 的 URL 形状：`/plugins/??a/client.js,b/client.js&rev=…`。
 * 第一个 `?` 是查询串的开始，所以资源列表在 `search` 里，不在 `pathname` 里。
 */
function comboListOf(url: string, base = 'http://dsh.invalid'): string | undefined {
  let parsed: URL;
  try {
    parsed = new URL(url, base);
  } catch {
    return undefined;
  }
  if (parsed.pathname !== '/plugins/' && parsed.pathname !== '/plugins') return undefined;
  if (!parsed.search.startsWith('??')) return undefined;
  const list = parsed.search.slice(2).split('&rev=')[0];
  return list === '' ? undefined : list;
}

/**
 * 组合 bundle 由各包的 `client.js` 顺序拼接，每段都以
 * `window.__ModuleLoader__.load({ id: "<包名>"` 开头。把这份文本取回来数行，
 * 就得到「行号 → 包」的精确边界 —— 比再拼一次 source map URL 稳（URL 里的
 * `??`/`&rev=` 很容易拼错，拼错只会静默 404）。
 */
async function comboIndex(cdp: Cdp, frameId: string, url: string): Promise<ComboIndex | undefined> {
  try {
    // 用浏览器自己的资源缓存取源码：不再发一次请求（组合 URL 的 rev 可能已经换掉），
    // 也不用开 Debugger 把脚本执行拖慢。
    const result = await cdp.send('Page.getResourceContent', { frameId, url }) as {
      content: string;
      base64Encoded?: boolean;
    };
    const source = result.base64Encoded === true
      ? Buffer.from(result.content, 'base64').toString('utf8')
      : result.content;
    const lines = source.split('\n');
    const offsets: number[] = [];
    let cursor = 0;
    for (const line of lines) {
      offsets.push(cursor);
      cursor += line.length + 1;
    }
    const ids: string[] = [];
    const starts: number[] = [];
    for (let line = 0; line < lines.length; line += 1) {
      const match = /__ModuleLoader__\.load\(\{ id: "([^"]+)"/u.exec(lines[line]);
      if (match === null) continue;
      starts.push(line);
      ids.push(match[1]);
    }
    if (ids.length === 0) return undefined;
    const bytes = ids.map((_, index) => {
      const from = offsets[starts[index]] ?? 0;
      const to = starts[index + 1] === undefined ? source.length : offsets[starts[index + 1]];
      return Buffer.byteLength(source.slice(from, to));
    });
    return { ids, starts, bytes };
  } catch {
    return undefined;
  }
}

/**
 * 采样里的脚本 URL 会被截断到 1024 字符（组合 URL 很容易超），所以先查全等，
 * 再用「截断串是全串的前缀」兜底。
 */
function comboFor(url: string, combos: Map<string, ComboIndex>): ComboIndex | undefined {
  const exact = combos.get(url);
  if (exact !== undefined) return exact;
  for (const [key, value] of combos) {
    if (key.startsWith(url)) return value;
  }
  return undefined;
}

/** 二分找到行号所属的分段。 */
function sectionAt(index: ComboIndex, line: number): string | undefined {
  let low = 0;
  let high = index.starts.length - 1;
  while (low <= high) {
    const mid = (low + high) >> 1;
    if (index.starts[mid] <= line) low = mid + 1;
    else high = mid - 1;
  }
  return index.ids[Math.max(0, high)];
}

/**
 * 采样计时里的非 JS 帧：V8 的采样器在空转时也出样本，落进 `(idle)` / `(program)`
 * 这些合成帧；把它们算进来得到的就不再是 JS 时间。判据不靠帧名硬编码 ——
 * 有 url 的帧一定是真脚本，其余只在名字不是合成帧时保留（eval / new Function）。
 */
const SYNTHETIC_FRAMES = new Set(['(root)', '(program)', '(idle)', '(garbage collector)', '(shutdown)']);

/** 把一份采样剖面折成「总 JS 时间 + 每个包的自耗时」。 */
function foldProfile(profile: Profile, combos: Map<string, ComboIndex>): PhaseCost['js'] {
  let totalUs = 0;
  const byOwner = new Map<string, number>();
  for (const node of profile.nodes) {
    const us = (node.hitCount ?? 0) * SAMPLE_INTERVAL_US;
    if (us === 0) continue;
    const url = node.callFrame.url;
    if (url === '' && SYNTHETIC_FRAMES.has(node.callFrame.functionName)) continue;
    totalUs += us;
    if (url === '') continue;
    let owner: string | undefined;
    try {
      const parsed = new URL(url, 'http://dsh.invalid');
      owner = pluginOwnerOfPath(parsed.pathname);
      if (owner === undefined) {
        const combo = comboFor(url, combos);
        if (combo !== undefined) owner = sectionAt(combo, node.callFrame.lineNumber);
      }
    } catch {
      continue;
    }
    if (owner === undefined) continue;
    byOwner.set(owner, (byOwner.get(owner) ?? 0) + us);
  }
  const investUs = [...byOwner.entries()]
    .filter(([owner]) => owner.startsWith('dsh-invest'))
    .reduce((sum, [, us]) => sum + us, 0);
  return {
    totalMs: Math.round(totalUs / 1000),
    investMs: Math.round(investUs / 1000),
    share: totalUs === 0 ? 0 : Number((investUs / totalUs).toFixed(3)),
    byPackage: [...byOwner.entries()]
      .sort((left, right) => right[1] - left[1])
      .slice(0, 20)
      .map(([owner, us]) => ({ package: owner, ms: Math.round(us / 1000) })),
  };
}

/** 阶段账单。 */
function phaseCost(
  ledger: NetworkLedger,
  profile: Profile,
  combos: Map<string, ComboIndex>,
  since: number,
  phase: string,
  wallMs: number,
  before: Metrics,
  after: Metrics,
  marks: { from: number; to: number },
  tasks: { start: number; duration: number }[],
): PhaseCost {
  const records = ledger.slice(phase, since);
  const invest = records.filter((record) => record.url.includes('/dsh-invest/'));
  return {
    wallMs,
    js: foldProfile(profile, combos),
    metrics: metricDelta(before, after),
    heapAfter: {
      usedMb: Number(((after.JSHeapUsedSize ?? 0) / 1048576).toFixed(1)),
      nodes: after.Nodes ?? 0,
      listeners: after.JSEventListeners ?? 0,
    },
    network: {
      requests: records.length,
      bytes: records.reduce((sum, record) => sum + record.bytes, 0),
      investRequests: invest.length,
      investBytes: invest.reduce((sum, record) => sum + record.bytes, 0),
      top: topRequests(records),
    },
    longTasks: longTaskStats(tasks, marks.from, marks.to),
  };
}

test.describe.configure({ retries: 0 });

test('从启动到打开投资 tab 的资源账单', async ({ page }, testInfo) => {
  test.setTimeout(300_000);
  const url = appUrl();

  const cdp = await openCdp(page, SAMPLE_INTERVAL_US);

  await suppressOnboarding(page);
  await installLongTasks(page);

  const ledger = new NetworkLedger(cdp);

  // ── 启动：导航 → 宿主外壳挂上。客户端插件的 apply 都在 mount 之前跑完。
  const blank = await snapshot(cdp);
  ledger.phase('boot');
  await cdp.send('Profiler.start');
  const bootWallStart = Date.now();
  await page.goto(url, { waitUntil: 'domcontentloaded' });
  const shellToggle = page.getByRole('button', { name: /打开右侧边栏|Open right sidebar/i }).first();
  await expect(shellToggle).toBeVisible({ timeout: 60_000 });
  await page.waitForTimeout(500);
  const bootWallMs = Date.now() - bootWallStart;
  const bootProfile = (await cdp.send('Profiler.stop') as { profile: Profile }).profile;
  const bootMark = await page.evaluate(() => performance.now());
  const afterBoot = await snapshot(cdp);
  const bootRecordCount = ledger.records.length;

  // 宿主的 API key / 登录门会盖住右侧栏；它在启动期属于「过门」，不计入 tab 成本。
  await dismissHostGates(page);

  // ── 拉开右侧栏：这是宿主 chrome 的成本，单独记一笔做参照。
  ledger.phase('sidebar');
  const sidebarStart = Date.now();
  await shellToggle.click();
  const guide = page.locator('[data-sidebar-right-guide]');
  await expect(guide).toBeVisible({ timeout: 20_000 });
  const sidebarWallMs = Date.now() - sidebarStart;
  const sidebarMark = await page.evaluate(() => performance.now());
  const beforeOpen = await snapshot(cdp);
  const sidebarRecordCount = ledger.records.length;

  // ── 打开投资 tab：点击 → 正文根可见 → 请求静下来。
  ledger.phase('open');
  await cdp.send('Profiler.start');
  const openStart = Date.now();
  const openFrom = await page.evaluate(() => performance.now());
  const investButton = guide.getByRole('button', { name: /投资|Invest/i }).first();
  await expect(investButton).toBeVisible({ timeout: 20_000 });
  await investButton.click();
  const app = page.locator('.dsh-invest-app');
  await expect(app).toBeVisible({ timeout: 30_000 });
  const firstPaintMs = Date.now() - openStart;
  await ledger.settle();
  const openWallMs = Date.now() - openStart;
  const openTo = await page.evaluate(() => performance.now());
  const openProfile = (await cdp.send('Profiler.stop') as { profile: Profile }).profile;
  const afterOpen = await snapshot(cdp);

  // 账单快照要先取：后面读组合源码会产生新的 CPU，不能混进阶段成本。
  const tasks = await readLongTasks(page);

  // 组合 bundle 的行号 → 包：只对含投资插件的那几条建索引。
  ledger.phase('analysis');
  const { frameTree } = await cdp.send('Page.getFrameTree') as { frameTree: { frame: { id: string } } };
  const combos = new Map<string, ComboIndex>();
  const comboUrls = new Set(ledger.records
    .map((record) => record.url)
    .filter((scriptUrl) => scriptUrl.includes('/plugins/') && scriptUrl.includes('dsh-invest')
      && comboListOf(scriptUrl) !== undefined));
  for (const scriptUrl of comboUrls) {
    const index = await comboIndex(cdp, frameTree.frame.id, scriptUrl);
    if (index !== undefined) combos.set(scriptUrl, index);
  }

  const emptyProfile: Profile = { nodes: [] };
  const boot = phaseCost(ledger, bootProfile, combos, 0, 'boot', bootWallMs, blank, afterBoot,
    { from: 0, to: bootMark }, tasks);
  const sidebar = phaseCost(ledger, emptyProfile, combos, bootRecordCount, 'sidebar', sidebarWallMs, afterBoot, beforeOpen,
    { from: bootMark, to: sidebarMark }, tasks);
  const open = phaseCost(ledger, openProfile, combos, sidebarRecordCount, 'open', openWallMs,
    beforeOpen, afterOpen, { from: openFrom, to: openTo }, tasks);
  const bundleParts = [...combos.values()].flatMap((index) => index.ids.map((id, section) => ({
    package: id,
    bytes: index.bytes[section] ?? 0,
  })));
  const investBundleParts = bundleParts
    .filter((part) => part.package.startsWith('dsh-invest'))
    .sort((left, right) => right.bytes - left.bytes);

  const report = {
    run: { origin: new URL(url).origin, userAgent: await page.evaluate(() => navigator.userAgent) },
    phases: { boot, sidebar, open },
    totals: {
      wallMs: boot.wallMs + sidebar.wallMs + open.wallMs,
      jsTotalMs: boot.js.totalMs + sidebar.js.totalMs + open.js.totalMs,
      jsInvestMs: boot.js.investMs + sidebar.js.investMs + open.js.investMs,
      requestCount: boot.network.requests + sidebar.network.requests + open.network.requests,
      bytes: boot.network.bytes + sidebar.network.bytes + open.network.bytes,
      investBytes: boot.network.investBytes + sidebar.network.investBytes + open.network.investBytes,
      firstPaintMs,
      heapAfterOpenMb: open.heapAfter.usedMb,
      nodesAfterOpen: open.heapAfter.nodes,
      listenersAfterOpen: open.heapAfter.listeners,
    },
    bundle: {
      investBytes: investBundleParts.reduce((sum, part) => sum + part.bytes, 0),
      byPackage: investBundleParts.slice(0, 12),
    },
    longTasks: tasks.length,
  };

  const lines = [
    '',
    '──── invest tab 资源账单 ────',
    `阶段          墙钟      JS 总/投资     任务     脚本    布局   重算样式   堆增量   节点增量   请求    字节`,
    ...[
      ['启动', boot, bootWallMs],
      ['右侧栏', sidebar, sidebarWallMs],
      ['打开 tab', open, openWallMs],
    ].map(([label, cost, wall]) => {
      const phase = cost as PhaseCost;
      return `${String(label).padEnd(9)} ${String(wall).padStart(7)}ms ${String(phase.js.totalMs).padStart(6)}/${String(phase.js.investMs).padEnd(5)}ms `
        + `${String(phase.metrics.taskMs).padStart(6)}ms ${String(phase.metrics.scriptMs).padStart(6)}ms `
        + `${String(phase.metrics.layoutMs).padStart(5)}ms ${String(phase.metrics.recalcStyleMs).padStart(7)}ms `
        + `${String(phase.metrics.heapDeltaMb).padStart(7)}MB ${String(phase.metrics.nodesDelta).padStart(8)} `
        + `${String(phase.network.requests).padStart(5)} ${String(phase.network.bytes).padStart(9)}B`;
    }),
    '',
    `合计（到 tab 数据到齐）：${report.totals.wallMs}ms，JS ${report.totals.jsTotalMs}ms 其中投资 ${report.totals.jsInvestMs}ms，`
      + `网络 ${report.totals.requestCount} 请求 / ${report.totals.bytes}B（投资路径 ${report.totals.investBytes}B）`,
    `tab 首帧 ${firstPaintMs}ms，数据到齐 ${openWallMs}ms；打开后堆 ${report.totals.heapAfterOpenMb}MB / ${report.totals.nodesAfterOpen} 节点`,
    `启动期投资包 CPU：${boot.js.byPackage.filter((row) => row.package.startsWith('dsh-invest'))
      .slice(0, 12).map((row) => `${row.package}=${row.ms}ms`).join('  ')}`,
    `打开期投资包 CPU：${open.js.byPackage.filter((row) => row.package.startsWith('dsh-invest'))
      .slice(0, 12).map((row) => `${row.package}=${row.ms}ms`).join('  ')}`,
    `投资包自身体积：${(report.bundle.investBytes / 1048576).toFixed(2)}MB（解码后；最大的几个 `
      + `${report.bundle.byPackage.slice(0, 5).map((part) => `${part.package}=${Math.round(part.bytes / 1024)}KB`).join('  ')}）`,
    '',
  ];
  console.log(lines.join('\n'));

  await writeFile(testInfo.outputPath('invest-tab-budget.json'), JSON.stringify(report, null, 2), 'utf8');
  await page.screenshot({ path: testInfo.outputPath('invest-tab-open.png'), fullPage: false });
});
