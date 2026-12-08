// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 用户故事 24：申请交易所 API Key 时，卡片直接给出宿主的出口 IP。
 *
 * 轨迹：设置 → 提供商配置 → 「添加交易所 API Key」→ 看到当前出口 IP → 复制 →
 * 换成「不使用代理」→ 换成「专用代理」并填地址 → 地址填好后自动重探。
 *
 * 出口 IP 端点用确定性响应替换：这条故事验证**界面拿这个地址做对了什么**，
 * 不是公网回显服务通不通（那会随网络与代理抖动，失败态由组件用例覆盖）。
 */

import { expect, test } from '@playwright/test';
import { openExchangeTab } from '../../support/trading.ts';

test.describe('US-24 添加交易所 API Key 时的出口 IP', () => {
  test('显示并复制出口 IP，跟随出站代理重探', async ({ page }, testInfo) => {
    /** 每次探测的请求体；GET（全局代理）没有 body。 */
    const probes: Array<Record<string, unknown> | undefined> = [];
    await page.route('**/dsh-invest/trading/egress-ip', async (route) => {
      const request = route.request();
      probes.push(request.method() === 'POST'
        ? request.postDataJSON() as Record<string, unknown>
        : undefined);
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          ip: '203.0.113.42',
          ipv4: '203.0.113.42',
          ipv6: '2401:db8::42',
          source: 'e2e',
          at: 1_700_000_000_000,
        }),
      });
    });
    await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);

    const panel = await openExchangeTab(page);
    const row = panel.getByTestId('egress-ip');
    await expect(row).toBeVisible({ timeout: 20_000 });
    await expect(row).toHaveAttribute('data-state', 'done');
    // 双栈主机有两族地址：分开列、分开复制，不拿一个「当前 IP」替用户猜。
    await expect(row.getByTestId('egress-ip-ipv4')).toHaveText('203.0.113.42');
    await expect(row.getByTestId('egress-ip-ipv6')).toHaveText('2401:db8::42');
    await expect(row).toContainText(/填进白名单|allowlist/i);
    // 默认跟随全局代理：GET，没有 proxy 体。
    await expect.poll(() => probes.length).toBeGreaterThan(0);
    expect(probes[0]).toBeUndefined();

    // 复制 IPv6：按钮给「已复制」，剪贴板里真的是这一族的地址。
    const copyIpv6 = row.getByRole('button', { name: /IPv6/ });
    await copyIpv6.click();
    await expect(copyIpv6).toContainText(/已复制|Copied/);
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe('2401:db8::42');
    await page.screenshot({ path: testInfo.outputPath('us24-egress-ip.png'), fullPage: true });

    // 不使用代理 → 这次是 POST + none；地址重新探测后仍然显示。
    await panel.getByTestId('exchange-proxy-mode').selectOption('none');
    await expect.poll(() => probes.at(-1)).toEqual({ proxy: { mode: 'none' } });
    await expect(row.getByTestId('egress-ip-ipv4')).toHaveText('203.0.113.42');
    await page.screenshot({ path: testInfo.outputPath('us24-egress-direct.png'), fullPage: true });

    // 专用代理 → 地址没填之前不探、不给假 IP；填好停手后自动重探。
    await panel.getByTestId('exchange-proxy-mode').selectOption('custom');
    await expect(row).toHaveAttribute('data-state', 'pending');
    await expect(row).toContainText(/填好专用代理地址|Enter the custom proxy/i);
    await panel.getByTestId('exchange-proxy-url').fill('http://127.0.0.1:7890');
    await expect.poll(() => probes.at(-1)).toEqual({ proxy: { mode: 'custom', url: 'http://127.0.0.1:7890' } });
    await expect(row).toHaveAttribute('data-state', 'done');
    await expect(row.getByTestId('egress-ip-ipv4')).toHaveText('203.0.113.42');
    await expect(row.getByTestId('egress-ip-ipv6')).toHaveText('2401:db8::42');
    await page.screenshot({ path: testInfo.outputPath('us24-egress-custom.png'), fullPage: true });
  });
});
