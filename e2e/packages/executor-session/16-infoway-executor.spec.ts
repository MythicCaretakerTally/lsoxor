// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 用户故事：Infoway 的模拟盘执行器注册进了真实宿主。
 *
 * Infoway 是数据源，没有下单 API —— 所以它只提供 `paper`。这条故事钉的是
 * **注册面**：插件装进宿主后，`/dsh-invest/trading/executors` 里必须有九个
 * `paper:infoway.*` 执行器，且都没有凭据字段、`modes: ['paper']`、按 `1d` 撮合；
 * 而加密的永续市场**不**注册(这里没有保证金/资金费/强平模型)。
 *
 * 不依赖图表/导航：执行器列表是宿主路由，页面刚起来就能读；不要求 API Key
 * (撮合时才读行情)。
 */
import { expect, test } from '@playwright/test';
import { appUrl } from '../../support/trading.ts';

/** 应该出现的九个执行器(一个现金市场一个)。 */
const IDS = [
  'paper:infoway.us:stock',
  'paper:infoway.hk:stock',
  'paper:infoway.cn:stock',
  'paper:infoway.jp:stock',
  'paper:infoway.in:stock',
  'paper:infoway.kr:stock',
  'paper:infoway.tw:stock',
  'paper:infoway.crypto:spot',
  'paper:infoway.fx:fx',
] as const;

interface ExecutorRow {
  readonly id: string;
  readonly venue?: string;
  readonly marketType?: string;
  readonly modes?: readonly string[];
  readonly timeframe?: string;
  readonly settleCurrency?: string;
  readonly accountKind?: string;
  readonly supportsShort?: boolean;
  readonly credentialFields?: unknown;
}

test('Infoway 的九个模拟盘执行器都注册进了宿主', async ({ page }) => {
  await page.goto(appUrl(), { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(2_000);

  const rows = await page.evaluate(async () => {
    const response = await fetch('/dsh-invest/trading/executors');
    const body = (await response.json()) as { executors?: unknown };
    return Array.isArray(body.executors) ? body.executors : [];
  }) as ExecutorRow[];

  const ids = rows.map((row) => row.id);
  for (const id of IDS) expect(ids, `${id} 应该出现在 /trading/executors`).toContain(id);

  const us = rows.find((row) => row.id === 'paper:infoway.us:stock');
  expect(us).toMatchObject({
    venue: 'infoway.us',
    marketType: 'stock',
    modes: ['paper'],
    timeframe: '1d',
    settleCurrency: 'USD',
    accountKind: 'cash',
    supportsShort: false,
  });
  // 模拟盘不需要凭据(没有交易所连接可连)。
  expect(us?.credentialFields === undefined || (us.credentialFields as unknown[]).length === 0).toBe(true);

  // 永续没有执行器:不假装有保证金/资金费/强平(其它 provider 的 linear-* 无关)。
  const ours = ids.filter((id) => id.startsWith('paper:infoway.'));
  expect(ours.some((id) => id.includes('linear-'))).toBe(false);
  expect(ours).toHaveLength(IDS.length);
});
