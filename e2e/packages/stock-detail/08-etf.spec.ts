// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * US-10：场内 ETF 的「简况」是基金资料，不是公司 F10。
 *
 * 标的用 `SSE:510300`：K 线走上交所端点（可达），详情由 `eastmoney:stock`
 * 提供（它的 `accepts` 认 sse venue + ETF 代码）。详情响应用固定信封注入 ——
 * 东财 push2 在部分网络不可达（见包 README），但「面板能不能把基金资料/五档画出来」
 * 与那个端点今天通不通是两件事。
 */
import { expect, test } from '@playwright/test';
import {
  clickTab,
  envelope,
  mockDetail,
  openDetail,
  seedChartSymbol,
  shot,
} from '../../support/detail.ts';

const TICKER = '510300';

test.describe('US 标的详情 · ETF', () => {
  test('基金简况四段', async ({ page }, testInfo) => {
    test.setTimeout(240_000);
    await seedChartSymbol(page, `SSE:${TICKER}`);

    await mockDetail(page, 'news', envelope('news', { items: [] }), 200, TICKER);
    await mockDetail(page, 'profile', envelope('profile', {
      title: '沪深300ETF华泰柏瑞',
      subtitle: '510300 · 指数型-股票 · 上交所',
      sections: [
        {
          id: 'fund-overview',
          title: '基金概况',
          kind: 'facts',
          facts: [
            { label: '基金全称', value: '华泰柏瑞沪深300交易型开放式指数证券投资基金' },
            { label: '跟踪指数', value: '沪深300指数' },
            { label: '上市日期', value: '2012-05-28' },
            { label: '基金管理人', value: '华泰柏瑞基金' },
          ],
        },
        {
          id: 'fund-fees',
          title: '费率',
          kind: 'facts',
          facts: [
            { label: '管理费率', value: '0.15%' },
            { label: '托管费率', value: '0.05%' },
          ],
        },
        {
          id: 'fund-size',
          title: '规模',
          kind: 'facts',
          facts: [
            { label: '净资产规模', value: '1068.79亿' },
            { label: '份额规模', value: '241.20亿份' },
          ],
        },
        {
          id: 'fund-premium',
          title: '折溢价',
          kind: 'facts',
          facts: [
            { label: '最新价', value: '4.195' },
            { label: '最新净值', value: '4.1909' },
            { label: '折溢价（按最新净值）', value: '+0.10%' },
          ],
        },
      ],
    }), 200, TICKER);

    const panel = await openDetail(page);
    await expect(panel).toHaveAttribute('data-ticker', TICKER);
    await expect(panel).toHaveAttribute('data-venue', 'sse');

    await clickTab(page, 'profile');
    await expect(page.locator('[data-testid="stock-detail-profile"]')).toBeVisible({ timeout: 20_000 });
    await expect(page.locator('[data-testid="stock-detail-section-fund-overview"]')).toContainText('跟踪指数');
    await expect(page.locator('[data-testid="stock-detail-section-fund-overview"]')).toContainText('沪深300指数');
    await expect(page.locator('[data-testid="stock-detail-section-fund-fees"]')).toContainText('0.15%');
    await expect(page.locator('[data-testid="stock-detail-section-fund-size"]')).toContainText('1068.79亿');
    await expect(page.locator('[data-testid="stock-detail-section-fund-premium"]')).toContainText('折溢价');
    // 基金资料不该出现公司 F10 的字段。
    await expect(page.locator('[data-testid="stock-detail-profile"]')).not.toContainText('董事长');
    await shot(page, testInfo, 's10-etf-profile');
  });
});
