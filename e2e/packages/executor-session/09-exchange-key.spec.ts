/**
 * 用户故事 15：一把 Binance API Key → 探针出能力与只读账户卡。
 *
 * 这条故事需要一把**真实**的 Binance Key（行情是公开的，但账户探针要签名）。CI
 * 没有凭据，所以没有 `DSH_E2E_BINANCE_KEY_FILE` 时整条跳过；本地用
 * 任意含 `apiKey` / `apiSecret` 的本地 JSON（旧的工作区凭据文件也可以）跑：
 *
 *   DSH_E2E_BINANCE_KEY_FILE=$PWD/keys.json \
 *   DSH_E2E_PATH=e2e/packages/executor-session/09-exchange-key.spec.ts pnpm e2e:executorSession
 *
 * 行为轨迹：设置 → 交易账户 → 填 Key/Secret → 探针并连接 → 看到四项能力与只读
 * 账户卡 → 重新探测 → 移除连接；卡片一起消失。
 */

import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { closeSettings, openExchangeTab } from '../../support/trading.ts';

/** 从本机凭据文件里读一把 Key。 */
async function localKey(): Promise<{ apiKey: string; apiSecret: string } | undefined> {
  const file = process.env.DSH_E2E_BINANCE_KEY_FILE;
  if (file === undefined || file === '') return undefined;
  try {
    const parsed = JSON.parse(await readFile(file, 'utf8')) as Record<string, unknown>;
    const direct = parsed['apiKey'];
    const secret = parsed['apiSecret'];
    if (typeof direct === 'string' && typeof secret === 'string') return { apiKey: direct, apiSecret: secret };
    const accounts = parsed['accounts'] as Record<string, unknown> | undefined;
    const keyOf = (id: string): { apiKey: string; apiSecret: string } | undefined => {
      const entry = accounts?.[id] as Record<string, unknown> | undefined;
      for (const mode of ['live', 'testnet']) {
        const values = entry?.[mode] as Record<string, unknown> | undefined;
        const key = values?.['apiKey'];
        const apiSecret = values?.['apiSecret'];
        if (typeof key === 'string' && typeof apiSecret === 'string') return { apiKey: key, apiSecret };
      }
      return undefined;
    };
    // 新版连接把连接密钥存在 `exchange:<id>`;旧版手工账户是 `binance`。
    for (const id of Object.keys(accounts ?? {})) {
      if (!id.startsWith('exchange:')) continue;
      const found = keyOf(id);
      if (found !== undefined) return found;
    }
    const legacy = keyOf('binance');
    if (legacy !== undefined) return legacy;
    return undefined;
  } catch {
    return undefined;
  }
}

test.describe('US-15 交易所 Key 派生卡片', () => {
  test('探针生成只读账户/数据源卡，移除连接时一起回收', async ({ page }, testInfo) => {
    // 探针 + 移除都要经真实交易所(可能还带代理);CI 慢机器上 90 秒不够。
    test.setTimeout(180_000);
    const key = await localKey();
    test.skip(key === undefined, 'set DSH_E2E_BINANCE_KEY_FILE to a Binance credentials json');
    if (key === undefined) return;

    const panel = await openExchangeTab(page);
    await page.screenshot({ path: testInfo.outputPath('us15-exchange-empty.png'), fullPage: true });
    const dialog = page.locator('.dsh-invest-dialog');

    /*
     * 代理段是 opt-in:它验证「代理页测试按钮」与「交易所探针真的走这个代理」。
     * 用运行环境自身的 HTTP(S)_PROXY 作为地址。默认不启用,让卡片故事只依赖
     * exec 环境的出网(全局 fetch 会在需要时使用宿主环境代理),避免公共代理的
     * 抖动把一条账户 UI 故事拖成网络故事。
     */
    const proxyUrl = process.env.HTTP_PROXY ?? process.env.http_proxy ?? process.env.HTTPS_PROXY ?? process.env.https_proxy;
    if (process.env.DSH_E2E_WITH_PROXY === '1' && proxyUrl !== undefined && proxyUrl !== '') {
      await dialog.getByRole('tab', { name: /^(代理|Proxy)$/i }).click();
      const proxySwitch = dialog.locator('.dsh-invest-dialog-panel input[type="checkbox"]').first();
      if (!(await proxySwitch.isChecked())) await proxySwitch.check();
      await dialog.getByTestId('proxy-url').fill(proxyUrl);
      await dialog.getByTestId('proxy-test').click();
      await expect(dialog.locator('.dsh-invest-proxy-test-status')).toHaveAttribute('data-kind', 'ok', { timeout: 30_000 });
      await dialog.locator('.dsh-invest-proxy-test-status').scrollIntoViewIfNeeded();
      await page.screenshot({ path: testInfo.outputPath('us15-proxy-test.png'), fullPage: true });
      // 保存会关闭对话框;重新打开并回到交易所页。
      await dialog.locator('.dsh-invest-dialog-primary').click();
      await expect(dialog).toBeHidden({ timeout: 20_000 });
      await openExchangeTab(page);
    }

    // 装上 ccxt 后适配器不再只有 Binance;必须显式选它,否则默认项可能是另一个交易所。
    await panel.getByTestId('exchange-id').selectOption('binance');
    await panel.getByTestId('exchange-label').fill(`E2E Exchange ${Date.now().toString(36)}`);
    await panel.getByTestId('exchange-api-key').fill(key.apiKey);
    await panel.getByTestId('exchange-api-secret').fill(key.apiSecret);
    // 明确跟随全局代理：与「设置里的代理是否真的作用于交易请求」一起被这条故事覆盖。
    await panel.getByTestId('exchange-proxy-mode').selectOption('global');

    await panel.getByTestId('exchange-probe').click();
    // 真实网络 + 签名探针：慢代理下 15 秒超时，这里给足时间。
    await expect(panel.locator('.dsh-invest-exchange-probe')).toBeVisible({ timeout: 60_000 });
    const probe = panel.locator('.dsh-invest-exchange-probe');
    await expect(probe).toHaveAttribute('data-kind', /done|failed/, { timeout: 60_000 });
    await probe.scrollIntoViewIfNeeded();
    await page.screenshot({ path: testInfo.outputPath('us15-probe-result.png'), fullPage: true });

    // 现货行情是公开端点，必须可用；账户能力取决于这把 Key 的权限。
    await expect(probe.locator('.dsh-invest-exchange-capability').filter({ hasText: /现货行情|Spot market data/ }))
      .toHaveAttribute('data-available', 'true', { timeout: 20_000 });
    await expect(probe).toHaveAttribute('data-kind', 'done');

    const card = panel.locator('.dsh-invest-exchange-card').first();
    await expect(card).toBeVisible({ timeout: 20_000 });
    await expect(card.locator('.dsh-invest-exchange-derived-group').first()).toBeVisible();
    await card.scrollIntoViewIfNeeded();
    await page.screenshot({ path: testInfo.outputPath('us15-exchange-connected.png'), fullPage: true });

    /*
     * 密钥由 provider 写进 DSH 官方凭据域：工作区里**不应该**再有 credentials.json，
     * 账户文件里也不能出现值。DSH_HOME 是本次运行的临时目录，这里只断言工作区侧。
     */
    const workspace = process.env.DSH_E2E_WORKSPACE;
    if (workspace === undefined || workspace === '') throw new Error('DSH_E2E_WORKSPACE is not set');
    const dataRoot = join(workspace, '.dsh', 'invest');
    const accountsText = await readFile(join(dataRoot, 'accounts.json'), 'utf8');
    expect(accountsText).not.toContain(key.apiSecret);
    await expect(readFile(join(dataRoot, 'credentials.json'), 'utf8')).rejects.toMatchObject({ code: 'ENOENT' });

    // 交易账户页：派生账户卡只读；连接本身可以重新探测。
    const accounts = dialog.locator('.dsh-invest-exchange-derived[data-kind="account"]');
    await expect(accounts.first()).toBeVisible({ timeout: 20_000 });
    await expect(accounts.first().locator('button')).toHaveCount(0);
    await page.screenshot({ path: testInfo.outputPath('us15-derived-account.png'), fullPage: true });

    /*
     * 重新探测：结论落在连接卡上。先挡住请求确认 loading，再放行看结论。
     */
    const cardForRefresh = dialog.locator('.dsh-invest-exchange-card').first();
    const refreshButton = cardForRefresh.getByRole('button', { name: /重新探测|Refresh/i }).first();
    await page.route('**/dsh-invest/trading/exchanges/*/refresh', async (route) => {
      await new Promise((resolve) => { setTimeout(resolve, 1500); });
      await route.continue();
    });
    await refreshButton.click();
    await expect(refreshButton).toContainText(/探测中|Refreshing/i);
    await page.screenshot({ path: testInfo.outputPath('us15-account-testing.png'), fullPage: true });
    await expect(page.locator('.dsh-invest-trade-notice')).toContainText(/已重新探测|Refreshed/i, { timeout: 30_000 });
    await page.unroute('**/dsh-invest/trading/exchanges/*/refresh');
    await page.screenshot({ path: testInfo.outputPath('us15-account-test.png'), fullPage: true });

    /*
     * 回到交易所页，两步确认移除连接。
     *
     * 真实账户可能还有持仓:宿主的 `position-open` 守卫会拒绝移除,这是正确行为。
     * 所以这里接受两种**有证据的**结局:卡片被回收,或界面给出 position-open。
     */
    const cardAgain = page.locator('.dsh-invest-exchange-card').first();
    await cardAgain.getByRole('button', { name: /移除连接|Remove connection/i }).click();
    await cardAgain.getByRole('button', { name: /确认移除连接|Confirm removal/i }).click();
    let outcome = 'pending';
    await expect.poll(async () => {
      if (await page.locator('.dsh-invest-exchange-card').count() === 0) { outcome = 'removed'; return outcome; }
      const alert = page.locator('.dsh-invest-trade-error');
      if (await alert.count() === 0) { outcome = 'pending'; return outcome; }
      const text = await alert.first().textContent() ?? '';
      outcome = /持仓|positions/i.test(text) ? 'position-open'
        : /运行|running/i.test(text) ? 'session-active'
          : 'failed';
      return outcome;
    }, { timeout: 120_000 }).not.toBe('pending');
    if (outcome === 'position-open' || outcome === 'session-active') {
      // 有仓位/运行中的 Executor Session 时宿主拒绝移除;这是正确行为,不是测试失败。
      await expect(page.locator('.dsh-invest-trade-error').first())
        .toContainText(/持仓|positions|运行|running/i);
      await page.screenshot({ path: testInfo.outputPath('us15-remove-refused.png'), fullPage: true });
    } else {
      expect(outcome).toBe('removed');
      await expect(page.locator('.dsh-invest-trade-notice')).toContainText(/已移除|Removed/i, { timeout: 20_000 });
      await page.screenshot({ path: testInfo.outputPath('us15-exchange-removed.png'), fullPage: true });
    }

    await closeSettings(page);
  });
});
