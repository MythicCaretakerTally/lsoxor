// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * US-18：详情页「分时」tab —— 昨收居中、按交易时段铺开、带量与刻度。
 *
 * 东财 `push2his` 按 IP 封，所以分时走 `e2e/fixtures/mock-eastmoney.mjs` 的替身：
 * 它只伪造 `secid=1.600519` 的 `trends2`，其余请求原样转发真实上游。于是标的本身
 * 仍是腾讯的真实 K 线，页面的其它部分不是假的。
 *
 * 替身的走势是分段折线 + 抖动（开盘小高开、上午回落、午后拉起、尾盘回吐），
 * 断言用替身导出的固定值，spec 里不重算一遍数据。
 */
import { expect, test } from '@playwright/test';
import { TREND_FIXTURE } from '../../fixtures/mock-eastmoney.mjs';
import { openDetail, seedTencentSymbol, shot } from '../../support/detail.ts';

/** 分时 tab 的 id；testid 是核心按 id 拼的。 */
const INTRADAY_TAB = 'eastmoney:intraday';

/** 与组件同一条格式化：`+42.40 2.87%`。 */
function changeText(): string {
  const change = TREND_FIXTURE.lastPrice - TREND_FIXTURE.previousClose;
  const pct = (change / TREND_FIXTURE.previousClose) * 100;
  return `${change >= 0 ? '+' : ''}${change.toFixed(2)} ${pct.toFixed(2)}%`;
}

test.describe('US-18 标的详情 · 分时', () => {
  test('点「分时」→ 昨收居中、240 个点、量柱与时间刻度都在', async ({ page }, testInfo) => {
    test.setTimeout(180_000);
    await seedTencentSymbol(page, '600519');
    const panel = await openDetail(page);
    await expect(panel).toBeVisible();

    const tab = page.locator(`[data-testid="instrument-detail-tab-${INTRADAY_TAB}"]`);
    await expect(tab).toBeVisible({ timeout: 20_000 });
    await expect(tab).toContainText(/分时|Intraday/);
    await tab.click();
    await expect(panel).toHaveAttribute('data-tab', INTRADAY_TAB);

    const body = page.locator('.dsh-invest-eastmoney-trend-panel');
    await expect(body).toBeVisible({ timeout: 20_000 });
    await expect(body).toContainText(TREND_FIXTURE.lastPrice.toFixed(2));
    await expect(body).toContainText(TREND_FIXTURE.lastAverage.toFixed(2));
    await expect(body).toContainText(TREND_FIXTURE.previousClose.toFixed(2));
    await expect(body).toContainText(changeText());

    // 纵轴以昨收为中轴：左轴中点就是昨收，右轴中点是 +0.00%。
    const priceAxis = body.locator('.dsh-invest-eastmoney-chart-axis.is-price');
    const percentAxis = body.locator('.dsh-invest-eastmoney-chart-axis.is-percent');
    await expect(priceAxis).toHaveCount(1);
    await expect(priceAxis).toContainText(TREND_FIXTURE.previousClose.toFixed(2));
    await expect(percentAxis).toContainText('+0.00%');
    await expect(body.locator('.dsh-invest-eastmoney-trend-grid')).toHaveCount(5);

    // 时间刻度按交易时段铺：首 09:31、末 15:00（午休压缩）。
    const timeAxis = body.locator('.dsh-invest-eastmoney-chart-time');
    await expect(timeAxis).toContainText(TREND_FIXTURE.firstTime.slice(11));
    await expect(timeAxis).toContainText(TREND_FIXTURE.lastTime.slice(11));

    // 价格线一个点都不少；每分钟一根量柱。
    const points = await body.locator('.dsh-invest-eastmoney-trend-price').getAttribute('points');
    expect(points?.trim().split(/\s+/)).toHaveLength(TREND_FIXTURE.points);
    await expect(body.locator('.dsh-invest-eastmoney-trend-volume')).toHaveCount(TREND_FIXTURE.points);

    /*
     * Vela 的「实时不可用」提示（腾讯没有私有推送）会浮在图的下沿上，先按它自己的
     * 关闭键关掉——这是用户会做的动作，而不是把节点从 DOM 里删掉再截图。
     */
    for (let i = 0; i < 3; i += 1) {
      const close = page.locator('[data-slot="toast-close"]').first();
      if (!(await close.isVisible().catch(() => false))) break;
      await close.click({ timeout: 3_000 }).catch(() => undefined);
    }
    await expect(page.locator('[data-slot="toast-item"]')).toHaveCount(0, { timeout: 10_000 }).catch(() => undefined);

    // 图按正文区伸缩：dock 里不该出现「要滚动才能看到刻度」的纵向溢出。
    const overflow = await body.evaluate((el) => el.scrollHeight - el.clientHeight);
    expect(overflow).toBeLessThanOrEqual(1);

    await shot(page, testInfo, 'us18-intraday');
    // 面板本体的 1:1 图：验坐标轴/量柱/线条有没有被底边裁掉。
    await expect(body).toBeInViewport();
    const png = await body.screenshot({ path: testInfo.outputPath('us18-intraday-panel.png') });
    await testInfo.attach('us18-intraday-panel', { body: png, contentType: 'image/png' });
  });
});
