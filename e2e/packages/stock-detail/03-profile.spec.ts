/**
 * US-3：简况 15 段、默认展开前 3 段、全部展开/收起、warning + 重试。
 */
import { expect, test } from '@playwright/test';
import { clickTab, envelope, mockDetail, openDetail, seedTencentSymbol, shot } from '../../support/detail.ts';

test.describe('US 标的详情 · 简况', () => {
  test('15 段、折叠、全部展开、warning', async ({ page }, testInfo) => {
    test.setTimeout(240_000);
    await seedTencentSymbol(page, '600519');
    const sections = Array.from({ length: 15 }, (_, index) => ({
      id: `s${index + 1}`,
      title: `第${index + 1}段`,
      kind: 'facts',
      facts: [{ label: '字段', value: `值${index + 1}` }],
    }));
    sections[1] = {
      id: 'financials',
      title: '主要财务指标',
      kind: 'table',
      columns: ['报告期', '营业收入', '营收同比', '归母净利润', '净利同比', '扣非净利', 'EPS', 'ROE', '毛利率', '净利率', '资产负债率', '每股经营现金流'],
      rows: [
        ['2026三季报', '1000.00亿', '10%', '500.00亿', '12%', '490.00亿', '10', '20%', '90%', '50%', '10%', '5'],
        ['2025年报', '800.00亿', '8%', '400.00亿', '9%', '390.00亿', '8', '18%', '89%', '49%', '11%', '4'],
      ],
    };
    sections[2] = {
      id: 'business',
      title: '主营构成',
      kind: 'table',
      columns: ['类型', '项目', '收入', '占比', '毛利率'],
      rows: [['产品', '茅台酒', '900.00亿', '90.00%', '94.00%'], ['产品', '其他', '100.00亿', '10.00%', '80.00%']],
    };
    await mockDetail(page, 'news', envelope('news', { items: [] }));
    await mockDetail(page, 'profile', envelope('profile', {
      title: '贵州茅台',
      subtitle: '600519 · 白酒',
      sections,
      warnings: ['财务暂时读取失败'],
    }));
    await openDetail(page);
    await clickTab(page, 'profile');
    await expect(page.locator('[data-testid="stock-detail-profile"]')).toBeVisible({ timeout: 20_000 });
    await expect(page.locator('section[data-testid^="stock-detail-section-"]')).toHaveCount(15);
    await expect(page.locator('[data-testid="stock-detail-profile-kpis"]')).toBeVisible();
    await expect(page.locator('[data-testid="stock-detail-financial-chart"]')).toBeVisible();
    await expect(page.locator('[data-testid="stock-detail-business-chart"]')).toBeVisible();
    await expect(page.locator('[data-testid="stock-detail-section-s1"]')).toHaveAttribute('data-open', '1');
    await expect(page.locator('[data-testid="stock-detail-section-s4"]')).toHaveAttribute('data-open', '0');
    await expect(page.locator('[data-testid="stock-detail-warning"]')).toContainText('财务暂时读取失败');
    await shot(page, testInfo, 's3-profile');
    await page.locator('[data-testid="stock-detail-expand-all"]').click();
    await expect(page.locator('[data-testid="stock-detail-section-s15"]')).toHaveAttribute('data-open', '1');
    await shot(page, testInfo, 's3-profile-expanded');
    await page.locator('[data-testid="stock-detail-warning"] [data-testid="stock-detail-retry"]').click();
    await expect(page.locator('[data-testid="stock-detail-profile"]')).toBeVisible({ timeout: 20_000 });
    await shot(page, testInfo, 's3-profile-warning');
  });
});
