// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 用户故事 LB-2：长桥账户在真实设置页里探针成功，账户卡与组合快照都读得到。
 *
 * 这条故事**需要含账户/交易 scope 的 OpenAPI 凭据**（行情 scope 的 token 在
 * `/v1/asset/account` 上会回 403308）。启动时用 `LONGBRIDGE_E2E_ACCOUNT=1` 显式
 * 打开；没有就跳过，避免把「scope 不够」误报成插件缺陷。
 *
 * 行为轨迹：设置 → 交易所连接 → 选 longbridge → 填凭据 → 探针 → 派生一张账户卡
 * → 关闭设置 → 交易账户页看到受管账户 → `/trading/portfolios` 读到现金/权益。
 *
 * @module e2e/integrations/dsh-invest-provider-longbridge/02-account
 */

import { expect, test } from '@playwright/test';
import { closeSettings, openExchangeTab } from '../../../support/trading.ts';

/** OAuth 优先;否则用 Legacy 三项。 */
function credentials(): { clientId: string; secret: string; token: string } | undefined {
  const clientId = process.env.LONGBRIDGE_CLIENT_ID ?? process.env.LONGBRIDGE_APP_KEY ?? '';
  const oauth = process.env.LONGBRIDGE_OAUTH_TOKEN ?? '';
  const legacy = process.env.LONGBRIDGE_ACCESS_TOKEN ?? '';
  const secret = process.env.LONGBRIDGE_APP_SECRET ?? '';
  if (clientId === '') return undefined;
  if (oauth !== '') return { clientId, secret: '', token: `Bearer ${oauth}` };
  if (legacy !== '') return { clientId, secret, token: legacy };
  return undefined;
}

test.describe('LB-2 长桥账户', () => {
  test.skip(
    process.env.LONGBRIDGE_E2E_ACCOUNT !== '1',
    '需要 LONGBRIDGE_E2E_ACCOUNT=1 与含账户/交易 scope 的 OpenAPI 凭据',
  );

  test('探针成功 → 派生账户卡 → 组合快照读到现金/权益', async ({ page }, testInfo) => {
    test.setTimeout(180_000);
    const input = credentials();
    if (input === undefined) throw new Error('LONGBRIDGE_CLIENT_ID / LONGBRIDGE_OAUTH_TOKEN 未设置');

    const panel = await openExchangeTab(page);
    await expect(panel.getByTestId('exchange-id')).toBeVisible({ timeout: 20_000 });
    const options = await panel.getByTestId('exchange-id').locator('option').allTextContents();
    expect(options.join(' ')).toMatch(/longbridge|长桥/i);

    await panel.getByTestId('exchange-id').selectOption('longbridge');
    await panel.getByTestId('exchange-label').fill(`E2E Longbridge ${Date.now().toString(36)}`);
    await panel.getByTestId('exchange-credential-appKey').fill(input.clientId);
    if (input.secret !== '') {
      await panel.getByTestId('exchange-credential-appSecret').fill(input.secret);
    }
    await panel.getByTestId('exchange-credential-accessToken').fill(input.token);
    await panel.getByTestId('exchange-probe').click();

    const probe = panel.locator('.dsh-invest-exchange-probe');
    await expect(probe).toHaveAttribute('data-kind', 'done', { timeout: 30_000 });
    const capabilities = probe.locator('.dsh-invest-exchange-capability');
    await expect(capabilities).toHaveCount(1, { timeout: 20_000 });
    await expect(capabilities.first()).toHaveAttribute('data-available', 'true');
    await page.screenshot({ path: testInfo.outputPath('longbridge-probe.png'), fullPage: true });

    const card = panel.locator('.dsh-invest-exchange-card').first();
    await expect(card).toBeVisible({ timeout: 20_000 });
    await expect(card).toContainText(/港股|US|Longbridge/i);
    await card.scrollIntoViewIfNeeded();
    await page.screenshot({ path: testInfo.outputPath('longbridge-connected.png'), fullPage: true });

    // 连接 id 与派生的账户 id 都从宿主状态里读,不猜。
    const connections = await page.evaluate(async () => (await fetch('/dsh-invest/trading/exchanges')).json()) as {
      connections?: Array<{ id?: string; exchangeId?: string; createdAt?: number }>;
    };
    const latest = [...(connections.connections ?? [])]
      .filter((one) => one.exchangeId === 'longbridge')
      .sort((a, b) => (b.createdAt ?? 0) - (a.createdAt ?? 0))[0];
    expect(latest?.id).toBeTruthy();

    const state = await page.evaluate(async () => (await fetch('/dsh-invest/trading/state')).json()) as {
      accounts?: { items?: Array<{ id?: string; executorId?: string; connectionId?: string }> };
    };
    const derived = (state.accounts?.items ?? []).filter((one) => one.connectionId === latest?.id);
    expect(derived).toHaveLength(1);
    expect(derived[0]?.executorId).toBe('live:longbridge:stock');
    const accountId = derived[0]?.id;
    expect(accountId).toBeTruthy();
    if (accountId === undefined) return;

    // 组合快照:现金/权益是执行器 snapshot() 的真实输出(账户端点)。
    const portfolios = await page.evaluate(async () => (await fetch('/dsh-invest/trading/portfolios')).json()) as {
      portfolios?: Array<{ scope?: { kind?: string; accountId?: string }; cash?: number; equity?: number }>;
      failures?: unknown[];
    };
    const portfolio = (portfolios.portfolios ?? []).find((one) => one.scope?.accountId === accountId);
    expect(portfolio).toBeTruthy();
    expect(typeof portfolio?.cash).toBe('number');
    expect(typeof portfolio?.equity).toBe('number');
    expect(portfolios.failures ?? []).toEqual([]);
    await page.screenshot({ path: testInfo.outputPath('longbridge-portfolio.png'), fullPage: true });

    const accounts = panel.locator('.dsh-invest-exchange-derived[data-kind="account"]');
    await expect(accounts).toHaveCount(1, { timeout: 20_000 });
    await page.screenshot({ path: testInfo.outputPath('longbridge-accounts.png'), fullPage: true });

    await closeSettings(page);
  });
});
