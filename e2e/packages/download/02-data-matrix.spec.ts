/**
 * 用户故事：把「本地模拟执行器要用的数据」按真实用户会选的形状全部下一次 ——
 * 最近一年、从最早到现在、指定的六个月、多周期、多标的，以及它们的组合。
 *
 * 全部通过**真实页面**的执行器数据台账 →「补齐缺口」弹窗提交；数据由湖的调度器
 * 真的去 provider 取、落盘、结算，断言读的是 `/lake/intents/:id` 与
 * `/lake/series?intentId=` 的事实，不看状态文案。
 *
 * 默认只跑两个代表市场（CI 友好）；`DSH_E2E_DOWNLOAD_MARKETS` 用逗号分隔的
 * `venue:marketType` 覆盖，例如：
 *   DSH_E2E_DOWNLOAD_MARKETS=binance:spot,binance:inverse-btc,tencent:stock,sse:etf,ccxt.okx:spot
 *
 * @module e2e/packages/download/02-data-matrix
 */

import { expect, test, type Page } from '@playwright/test';
import {
  catalogSymbols,
  dayAgo,
  expectIntentDone,
  expectSeriesComplete,
  expectSeriesData,
  intentFacts,
  intentSeries,
  missingSegments,
  openLedger,
  openManager,
  pauseIntent,
  submitCase,
  symbolsMatching,
  waitForMarket,
  waitIntentsSettled,
  type DownloadCase,
  type LakeSeriesRow,
} from './helpers.ts';

/** 一个市场的矩阵配置。 */
interface MarketConfig {
  /** 管理页的 `venue:marketType`。 */
  readonly installation: string;
  /**
   * 「从最早到现在」的起点；`undefined` 表示这个市场不做长历史（事件型市场）。
   *
   * A 股/ETF 只能从 2024-01-01 起：providers 的休市日清单只覆盖 2024–2026，
   * 更早的工作日休市没有日历可判，湖会把它们当缺口（这是日历数据的边界，
   * 不是下载链路的错）。加密市场没有这个问题，仍从 2018/2019 起。
   */
  readonly allFrom?: string;
  /** 想用的标的；空数组表示从目录里取。 */
  readonly symbols: readonly string[];
  /** 是否跑「一年/全部/六个月」这三个长窗口。 */
  readonly longRange: boolean;
}

const ALL_MARKETS: readonly MarketConfig[] = [
  { installation: 'binance:spot', allFrom: '2018-01-01', symbols: ['BTCUSDT', 'ETHUSDT', 'BNBUSDT', 'SOLUSDT'], longRange: true, rank: 20 },
  { installation: 'binance:inverse-btc', allFrom: '2021-01-01', symbols: ['BTCUSD_PERP', 'ETHUSD_PERP', 'BNBUSD_PERP', 'XRPUSD_PERP'], longRange: true, rank: 20 },
  { installation: 'binance:linear-usdt', allFrom: '2021-01-01', symbols: ['BTCUSDT', 'ETHUSDT', 'BNBUSDT', 'SOLUSDT'], longRange: true, rank: 20 },
  { installation: 'tencent:stock', allFrom: '2024-01-01', symbols: ['000001', '000002', '600000', '000063'], longRange: true },
  { installation: 'sse:etf', allFrom: '2024-01-01', symbols: ['510300', '510500', '510050', '510180'], longRange: true },
  { installation: 'szse:etf', allFrom: '2024-01-01', symbols: ['159915', '159919', '159901', '159949'], longRange: true },
  { installation: 'eastmoney.sh.etf:etf', allFrom: '2024-01-01', symbols: ['510300', '510500', '510050', '510180'], longRange: true },
  { installation: 'ccxt.okx:spot', allFrom: '2019-01-01', symbols: [], longRange: true, rank: 20 },
  { installation: 'polymarket:prediction', symbols: [], longRange: false, sparse: true },
];

const DEFAULT_MARKETS = ['binance:spot', 'ccxt.okx:spot'] as const;

function selectedMarkets(): readonly MarketConfig[] {
  const raw = process.env['DSH_E2E_DOWNLOAD_MARKETS'];
  if (raw === undefined || raw.trim() === '') {
    return ALL_MARKETS.filter((one) => (DEFAULT_MARKETS as readonly string[]).includes(one.installation));
  }
  const wanted = raw.split(',').map((one) => one.trim()).filter((one) => one !== '');
  return wanted.map((installation) => {
    const found = ALL_MARKETS.find((one) => one.installation === installation);
    if (found === undefined) throw new Error(`未知市场 ${installation}；可用：${ALL_MARKETS.map((one) => one.installation).join(', ')}`);
    return found;
  });
}

/** 一个市场的湖元数据（timeframes）。 */
async function marketMeta(page: Page, installation: string): Promise<{
  readonly market: Record<string, unknown>;
  readonly timeframes: readonly string[];
}> {
  const market = await waitForMarket(page, installation);
  return { market, timeframes: (market['timeframes'] ?? []) as readonly string[] };
}

/**
 * 一个市场要跑的全部用例。
 *
 * 周期只取市场真的支持的；`combined`/`multiTf` 至少要两个周期。
 */
function buildCases(timeframes: readonly string[], config: MarketConfig, symbols: readonly string[]): DownloadCase[] {
  const has = (tf: string): boolean => timeframes.includes(tf);
  const primary = has('1d') ? '1d' : timeframes[0]!;
  const multi = ['1d', '4h', '1h'].filter(has);
  const cases: DownloadCase[] = [];

  if (config.longRange && config.allFrom !== undefined) {
    /*
     * 每个长窗口用不同标的：同一标的的窗口包含关系会被内容去重复用，矩阵就测不到
     * 那个窗口自己的 Intent 了（数据由包含它的任务覆盖，但用例名会骗人）。
     */
    const at = (index: number): readonly string[] => [symbols[Math.min(index, symbols.length - 1)]!];
    cases.push(
      { id: 'recent-year', action: 'static', from: dayAgo(365), to: dayAgo(2), tfs: [primary], symbols: at(0) },
      { id: 'all-history', action: 'static', from: config.allFrom, to: dayAgo(2), tfs: [primary], symbols: at(1) },
      { id: 'six-months', action: 'static', from: '2025-01-01', to: '2025-06-30', tfs: [primary], symbols: at(2) },
    );
  }
  /*
   * 事件型市场（Polymarket）没有连续多年的历史：长窗口会把「上市前」算成缺口，
   * 所以同一批 case 在它身上退到最近 30 天；长历史仍由加密/A 股/ETF 市场覆盖。
   */
  const mediumFrom = config.longRange ? dayAgo(90) : dayAgo(config.sparse === true ? 7 : 30);
  const longFrom = config.longRange ? dayAgo(365) : dayAgo(config.sparse === true ? 7 : 30);
  cases.push(
    { id: 'recent-90d', action: 'static', from: mediumFrom, to: dayAgo(2), tfs: [primary], symbols: [symbols[Math.min(3, symbols.length - 1)]!] },
  );
  if (multi.length >= 2) {
    cases.push({ id: 'multi-timeframe', action: 'static', from: mediumFrom, to: dayAgo(2), tfs: multi.slice(0, 3), symbols: symbols.slice(0, 1) });
  }
  if (symbols.length >= 3 && config.sparse !== true) {
    cases.push({ id: 'multi-symbol', action: 'static', from: longFrom, to: dayAgo(2), tfs: [primary], symbols: symbols.slice(0, 3) });
  }
  const pair = multi.slice(0, 2);
  if (pair.length === 2 && symbols.length >= 2 && config.sparse !== true) {
    cases.push({ id: 'combined', action: 'static', from: config.longRange ? dayAgo(180) : dayAgo(30), to: dayAgo(2), tfs: pair, symbols: symbols.slice(0, 2) });
  }
  if (has('1m')) {
    cases.push({ id: 'minute-day', action: 'static', from: dayAgo(1), to: dayAgo(1), tfs: ['1m'], symbols: symbols.slice(0, 1) });
  }
  if (config.rank !== undefined) {
    cases.push({ id: 'rank-volume', action: 'static', from: dayAgo(30), to: dayAgo(2), tfs: [primary], symbols: [], selector: 'rank', rank: config.rank });
  }
  cases.push(
    { id: 'latest', action: 'latest', from: dayAgo(config.sparse === true ? 7 : 30), tfs: [primary], symbols: symbols.slice(0, 1) },
    { id: 'follow', action: 'follow', from: dayAgo(config.sparse === true ? 3 : 7), tfs: [primary], symbols: symbols.slice(0, 1) },
  );
  return cases;
}

test.describe('US-DL2 执行器数据的全形状下载', () => {
  test('每个代表执行器的 1 年/全史/6 个月/多周期/多标的都真的下完', async ({ page }, testInfo) => {
    test.setTimeout(5_400_000);
    /*
     * 下载矩阵不测目录搜索；把 catalog 的请求截掉，避免宿主启动期把一百多个
     * provider 的目录串行 warm 一遍（futu/polygon/twelvedata 等慢源会把页面
     * 进入管理页拖到十分钟级）。标的仍走湖的 /markets/:venue/:mt/symbols。
     */
    await page.route('**/dsh-invest/catalog/**', (route) => route.abort());
    const configs = selectedMarkets();
    const manager = await openManager(page);

    interface Submitted {
      readonly market: string;
      readonly c: DownloadCase;
      readonly id: string;
      readonly symbols: readonly string[];
      readonly tfs: readonly string[];
    }
    const submitted: Submitted[] = [];

    for (const config of configs) {
      const [venue, marketType] = config.installation.split(':') as [string, string];
      const { market, timeframes } = await marketMeta(page, config.installation);
      /*
       * 标的以目录为准：目录空了（providers 的实时名录不可达）就跳过这个市场，
       * 否则标的弹窗里没有任何行，故事会假装在测下载。精选代码不在目录里时
       * （编码/口径差异）退回目录的前几只，而不是硬塞一个 host 解析不了的代码。
       */
      /*
       * 索引还没建的市场（深交所本机 502）目录多半是空的：给它一次短窗口就够，
       * 不必按「正在预热」的 3 分钟等完。
       */
      const budget = market['symbolsIndexed'] === false ? 60_000 : 180_000;
      const catalog = await catalogSymbols(page, venue, marketType, 4, config.sparse === true ? 'volume' : 'symbol', budget);
      if (catalog.length === 0) {
        console.info(`[dl2] skip ${config.installation}: catalog empty`);
        continue;
      }
      // 精选代码不一定落在目录第一页（BTCUSDT 排在 0GBNB 后面），按代码搜一遍。
      const curated: string[] = [];
      for (const symbol of config.symbols) {
        const matches = await symbolsMatching(page, venue, marketType, symbol, 5);
        if (matches.includes(symbol)) curated.push(symbol);
      }
      const symbols = curated.length > 0 ? curated : catalog.slice(0, 4);

      console.info(`[dl2] market ${config.installation} (${timeframes.join(',')}) symbols=${symbols.join(',')}`);
      await openLedger(page, manager, config.installation);
      console.info('[dl2] ledger open');
      const cases = buildCases(timeframes, config, symbols);
      for (const spec of cases) {
        const symbolsForCase = spec.symbols.filter((symbol) => symbols.includes(symbol));
        const useSymbols = symbolsForCase.length > 0 ? symbolsForCase : symbols.slice(0, 1);
        console.info(`[dl2] case ${spec.id}`);
        const id = await submitCase(page, `${venue}::${marketType}`, { ...spec, symbols: useSymbols });
        const facts = await intentFacts(page, id);
        // 立即核对「提交的就是我填的」：日期/周期/标的由 host 冻结在 Intent 里。
        expect(facts.tfs.length).toBeGreaterThan(0);
        // 提交的就是我选的那几只：少一只等于这条用例没测到「多标的」。
        // rank 解析到的数量取决于目录里可交易的标的数（每个市场不同）；这里只
        // 钉「非空且不超过请求数」。binance rank 100 的精确 100 由 03-rank-api 钉。
        if (spec.selector === 'rank') {
          expect(facts.selector.symbols.length).toBeGreaterThan(0);
          expect(facts.selector.symbols.length).toBeLessThanOrEqual(spec.rank ?? 20);
        } else {
          expect(facts.selector.symbols.length).toBe(useSymbols.length);
        }
        submitted.push({ market: config.installation, c: { ...spec, symbols: useSymbols }, id, symbols: facts.selector.symbols, tfs: facts.tfs });
        console.info(`[dl2] ${config.installation} ${spec.id} -> ${id} (${facts.selector.symbols.length} symbols × ${facts.tfs.join('+')})`);

        /*
         * 逐条等结算 + 行级校验：一条 Intent 在飞时 perIntentCap 是完整的
         * perTick（而不是 22 条均分的 3），下载快得多；用例也能一条条定位。
         */
        const started = Date.now();
        if (spec.action === 'follow') {
          const deadline = Date.now() + 180_000;
          let live = await intentFacts(page, id);
          while (live.state !== 'live' && live.state !== 'done' && Date.now() < deadline) {
            await page.waitForTimeout(2_000);
            live = await intentFacts(page, id);
          }
          expect(['live', 'done'], JSON.stringify(live.lastAttempt)).toContain(live.state);
          const rows = await intentSeries(page, id);
          const window = { from: live.target.from };
          expectSeriesComplete(rows, facts.selector.symbols.length, facts.tfs.length);
          for (const row of rows) await expectSeriesData(config.installation, row, window, market);
          await pauseIntent(page, id);
          expect((await intentFacts(page, id)).state).toBe('paused');
        } else {
          const settled = await waitIntentsSettled(page, [id]);
          const done = settled.get(id)!;
          expectIntentDone(done);
          const rows = await intentSeries(page, id);
          const window = {
            from: done.target.from,
            ...(done.target.to === undefined ? {} : { to: done.target.to }),
          };
          expectSeriesComplete(rows, facts.selector.symbols.length, facts.tfs.length);
          for (const row of rows) await expectSeriesData(config.installation, row, window, market);
          if (spec.action === 'latest') {
            // 覆盖到 100% 与写 completion 是同一拍的两步，resolvedTo 可能晚一个读取才出现。
            await expect.poll(async () => (await intentFacts(page, id)).resolvedTo, { timeout: 60_000 })
              .toBeGreaterThan(0);
          }
        }
        console.info(`[dl2] case verified ${spec.id} in ${String(Date.now() - started)}ms`);
      }
      await page.locator('[data-action="back"]').click();
      await expect(page.getByTestId('simulator-page')).toBeVisible({ timeout: 20_000 });
    }

    console.info(`[dl2] ${String(configs.length)} markets / ${String(submitted.length)} downloads 全部完成`);
    await page.screenshot({ path: testInfo.outputPath('dl2-data-matrix.png'), fullPage: true });
  });
});
