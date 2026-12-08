// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
import { defineConfig } from '@playwright/test';

/**
 * 只跑“真实 DSH 页面点击”的 E2E。单元/产物验证在 CI 的另一条 workflow 里，
 * 这里不重复。
 */
export default defineConfig({
  testDir: './e2e',
  // DSH 是单进程、单工作区；故事顺序共享同一份 profile/布局，必须串行。
  fullyParallel: false,
  workers: 1,
  // DSH 是单进程共享工作区：少数故事会受前一故事残留状态影响，重跑一次是既有 CI 约定。
  retries: 1,
  timeout: 180_000,
  expect: { timeout: 15_000 },
  /*
   * ccxt / longbridge 套件挂在 e2e/integrations/dsh-invest-provider-* 下，各有自己的
   * project：它们要按套件单独跑（CI 用 `--project` 收窄），ccxt 还必须**最后**跑 ——
   * 它会建交易所连接/账户/策略并留在共享工作区，后面依赖「干净工作区」的故事会看到
   * 残留卡片。
   */
  projects: [
    /*
     * 下载故事要求空湖且不被其它故事的运行中 Run 占用，放在最前。
     * 流故事会替换工作区代理；它跑在下载之后，结束时恢复环境代理并停掉 Run。
     */
    { name: 'stream', testMatch: 'packages/core/stream/**/*.spec.ts' },
    { name: 'stock-detail', testMatch: 'packages/stock-detail/**/*.spec.ts', testIgnore: '**/08-etf.spec.ts' },
    { name: 'stock-etf', testMatch: '**/08-etf.spec.ts' },
    { name: 'download', testMatch: 'packages/download/**/*.spec.ts' },
    { name: 'main', testIgnore: ['integrations/dsh-invest-provider-ccxt/**', 'integrations/dsh-invest-provider-longbridge/**', 'packages/core/stream/**', 'packages/stock-detail/**', 'packages/download/**'] },
    { name: 'longbridge', testMatch: 'integrations/dsh-invest-provider-longbridge/**/*.spec.ts' },
    { name: 'ccxt', testMatch: 'integrations/dsh-invest-provider-ccxt/**/*.spec.ts' },
  ],
  reporter: [
    ['list'],
    ['html', { outputFolder: 'artifacts/e2e/html', open: 'never' }],
  ],
  outputDir: `artifacts/e2e/results${process.env.DSH_E2E_RUN_ID ? `-${process.env.DSH_E2E_RUN_ID}` : ''}`,
  use: {
    // 用 runner 自带 Chrome，不下载 Playwright 浏览器。
    channel: 'chrome',
    headless: true,
    viewport: { width: 1440, height: 900 },
    screenshot: 'only-on-failure',
    trace: 'retain-on-failure',
    video: 'off',
  },
});
