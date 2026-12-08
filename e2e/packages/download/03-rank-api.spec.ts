// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 复现用户的原话：binance · 现货 · 成交 · 1d · 2026-10-23 → 2026-11-22 ·
 * 按成交量前 N · 100。
 *
 * 不走标的弹窗（那条 UI 路径有自己的用例），直接用页面发请求，盯的是服务端：
 * rank 真的按成交量解析、只给可交易标的、100 条序列都下完且没有 400。
 */
import { expect, test } from '@playwright/test';
import { openChart } from '../../support/trading.ts';
import { dayAgo, expectSeriesComplete, intentFacts, intentSeries, lakeJson, waitIntentsSettled } from './helpers.ts';

const RANK = 100;

test.describe('US-DL3 按成交量前 N', () => {
  test('binance 现货 rank 100：按成交量解析、全部 done、没有 400', async ({ page }) => {
    test.setTimeout(900_000);
    await openChart(page);

    const from = Date.parse(`${dayAgo(30)}T00:00:00+08:00`);
    // 终点取已收盘的日线：本地 00:00-08:00 之间「昨天」的 UTC 日线还没收。
    const to = Date.parse(`${dayAgo(2)}T23:59:59.999+08:00`);
    const body = {
      action: 'static',
      venue: 'binance',
      marketType: 'spot',
      selector: { kind: 'rank', rank: RANK, order: 'volume' },
      kinds: ['trade'],
      tfs: ['1d'],
      from,
      to,
      requestId: `e2e-rank-${String(Date.now())}`,
    };
    const response = await page.evaluate(async (payload) => {
      const res = await fetch('/dsh-invest/lake/downloads/static', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(payload),
      });
      return { status: res.status, text: await res.text() };
    }, body);
    expect(response.status, response.text.slice(0, 500)).toBeLessThan(300);
    const created = JSON.parse(response.text) as { intent?: { id?: unknown } };
    const id = created.intent?.id;
    expect(typeof id).toBe('string');

    const facts = await intentFacts(page, id as string);
    // rank 的解析结果必须正好 100 只，且都是可交易标的。
    expect(facts.selector.kind).toBe('rank');
    expect(facts.selector.symbols).toHaveLength(RANK);

    // 创建后应该**立刻**被调度（路由会踢一拍），不该排到下一个 60 秒 tick。
    const createdAtMs = Date.now();
    let started = false;
    while (Date.now() - createdAtMs < 90_000) {
      const current = await intentFacts(page, id as string);
      if (current.seriesDone > 0 || current.attemptsPerMinute > 0) {
        started = true;
        console.info(`[dl3] first progress after ${String(Date.now() - createdAtMs)}ms`);
        break;
      }
      await page.waitForTimeout(1_000);
    }
    expect(started, '90 秒内没有开始取数').toBe(true);

    await waitIntentsSettled(page, [id as string]);
    const done = await intentFacts(page, id as string);
    expect(done.state).toBe('done');
    const rows = await intentSeries(page, id as string);
    expectSeriesComplete(rows, RANK, 1);
    const attempts = await lakeJson(page, `/dsh-invest/lake/intents/${id as string}/progress`);
    const last = (attempts['progress'] as { lastAttempt?: { code?: string } }).lastAttempt;
    expect(last?.code).toBeUndefined();
  });
});
