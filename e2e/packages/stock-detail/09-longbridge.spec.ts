// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * US-11：美股标的详情的长桥 provider（opt-in）。
 *
 * 数据用 `page.route` 注入固定信封，所以故事本身不碰公网；但**需要凭据**——
 * 没有 `LONGBRIDGE_*` 时整条 skip 并写清原因：既没有 token 又要断言「长桥
 * provider 在真实 DSH 里接上了」，两者只能一起有。
 *
 * 运行：
 * ```bash
 * LONGBRIDGE_APP_KEY=… LONGBRIDGE_APP_SECRET=… LONGBRIDGE_ACCESS_TOKEN=…
 * DSH_E2E_PATH=e2e/packages/stock-detail/09-longbridge.spec.ts node scripts/e2e.mjs
 * ```
 */
import { expect, test } from '@playwright/test';
import { clickTab, envelope, mockDetail, openDetail, seedChartSymbol, shot } from '../../support/detail.ts';

/** 有任意一种长桥凭据才算 opt-in（OAuth 或 Legacy 都认）。 */
function hasCredentials(): boolean {
  const env = process.env;
  const filled = (name: string): boolean => (env[name] ?? '').trim() !== '';
  const oauth = filled('LONGBRIDGE_OAUTH_TOKEN') || filled('LONGPORT_OAUTH_TOKEN');
  const legacy = (filled('LONGBRIDGE_APP_KEY') || filled('LONGPORT_APP_KEY'))
    && (filled('LONGBRIDGE_ACCESS_TOKEN') || filled('LONGPORT_ACCESS_TOKEN'));
  return oauth || legacy;
}

const SKIP_REASON = '需要长桥 OpenAPI 凭据(LONGBRIDGE_APP_KEY / APP_SECRET / ACCESS_TOKEN,或 OAuth 的 LONGBRIDGE_OAUTH_TOKEN + LONGBRIDGE_CLIENT_ID)';

test.describe('US 标的详情 · 长桥 美股', () => {
  test.beforeEach(() => {
    test.skip(!hasCredentials(), SKIP_REASON);
  });

  test('美股简况 ready 并截图', async ({ page }, testInfo) => {
    test.setTimeout(240_000);
    await mockDetail(page, 'profile', envelope('profile', {
      title: 'Apple Inc.',
      subtitle: 'AAPL.US · NASDAQ',
      sections: [{
        id: 'company',
        title: '公司概况',
        kind: 'facts',
        facts: [
          { label: '公司全称', value: 'Apple Inc.' },
          { label: '上市日期', value: '1980-12-12' },
          { label: '公司网址', value: 'https://www.apple.com' },
        ],
      }],
    }), 200, 'AAPL.US');
    await mockDetail(page, 'news', envelope('news', { items: [] }), 200, 'AAPL.US');

    await seedChartSymbol(page, 'LONGBRIDGE:AAPL.US');
    await openDetail(page);
    await expect(page.locator('[data-testid="stock-detail-panel"]')).toHaveAttribute('data-venue', 'longbridge');
    await clickTab(page, 'profile');
    await expect(page.locator('[data-testid="stock-detail-profile"]')).toBeVisible({ timeout: 20_000 });
    await expect(page.locator('[data-testid="stock-detail-profile"]')).toContainText('Apple Inc.');
    await expect(page.locator('[data-testid="stock-detail-profile"]')).toContainText('1980-12-12');
    await shot(page, testInfo, 's11-us');
  });
});
