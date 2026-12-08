// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * US-EXEC-INVENTORY：每个 provider 的每个 executor 都必须真正注册进宿主。
 *
 * 这是 UI 故事之前的注册面：`/dsh-invest/trading/executors` 的行就是模拟盘/
 * 测试网/实盘执行器的唯一事实源。逐个 provider 列出它的全部 id，少一个就失败；
 * CCXT 的 curated venue 走前缀（长尾由运行时发现，数量不稳定，但每个 curated
 * venue 至少要有自己的执行器）。
 *
 * UI 解析与卡片由 `34` 之前的组件测试 + Binance dock 故事覆盖；这条故事只钉
 * “provider -> executor” 这一层，不依赖凭据或行情。
 */
import { expect, test } from '@playwright/test';
import { appUrl } from '../../support/trading.ts';

interface ExecutorRow {
  readonly id: string;
  readonly venue?: string;
  readonly marketType?: string;
  readonly modes?: readonly string[];
}

interface Group {
  readonly provider: string;
  readonly ids?: readonly string[];
  readonly prefixes?: readonly string[];
}

const GROUPS: readonly Group[] = [
  { provider: 'Binance', ids: ['paper:binance:spot', 'paper:binance:linear-usdt', 'paper:binance:inverse-btc'] },
  { provider: 'Longbridge', ids: ['testnet:longbridge:stock', 'live:longbridge:stock'] },
  {
    provider: 'CCXT',
    prefixes: ['ccxt.coinbase', 'ccxt.hyperliquid', 'ccxt.polymarket', 'ccxt.okx', 'ccxt.bybit', 'ccxt.kraken'],
  },
  {
    provider: 'Eastmoney',
    ids: [
      'paper:eastmoney.sh.etf:etf',
      'paper:eastmoney.sh.stock:stock',
      'paper:eastmoney.sz.etf:etf',
      'paper:eastmoney.sz.stock:stock',
      'paper:eastmoney.bj.stock:stock',
    ],
  },
  {
    provider: 'Infoway',
    ids: [
      'paper:infoway.us:stock',
      'paper:infoway.hk:stock',
      'paper:infoway.cn:stock',
      'paper:infoway.jp:stock',
      'paper:infoway.in:stock',
      'paper:infoway.kr:stock',
      'paper:infoway.tw:stock',
      'paper:infoway.crypto:spot',
      'paper:infoway.fx:fx',
    ],
  },
  { provider: 'FMP', ids: ['paper:fmp:us-stock', 'paper:fmp:us-stock:1d'] },
  { provider: 'SSE', ids: ['paper:sse:etf'] },
  { provider: 'SZSE', ids: ['paper:szse:etf'] },
  {
    provider: 'Tencent',
    ids: [
      'paper:tencent:stock',
      'paper:tencent:etf',
      'paper:tencent.sh:stock',
      'paper:tencent.sz:stock',
      'paper:tencent.bj:stock',
      'paper:tencent.hk:stock',
      'paper:tencent:stock:1d',
    ],
  },
  { provider: 'Polymarket', ids: ['paper:polymarket:prediction'] },
];

for (const group of GROUPS) {
  test(`US-EXEC-INVENTORY · ${group.provider} 的 executor 都注册进了宿主`, async ({ page }) => {
    test.setTimeout(60_000);
    await page.goto(appUrl(), { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(1_500);

    const rows = await page.evaluate(async () => {
      const response = await fetch('/dsh-invest/trading/executors');
      const body = (await response.json()) as { executors?: unknown };
      return Array.isArray(body.executors) ? body.executors : [];
    }) as ExecutorRow[];
    expect(rows.length).toBeGreaterThan(0);
    const ids = new Set(rows.map((row) => row.id));
    for (const id of group.ids ?? []) {
      expect(ids, `${group.provider} 缺少 ${id}`).toContain(id);
    }
    for (const prefix of group.prefixes ?? []) {
      const matched = rows.filter((row) => (row.venue ?? row.id).startsWith(prefix) || row.id.includes(`:${prefix}:`));
      expect(matched.length, `${group.provider} 至少要有 ${prefix} 的执行器`).toBeGreaterThan(0);
    }
  });
}
