/**
 * 动态分组 prompt 诊断：跑一批真实问句，记录 SQL/行数/错误。
 *
 * 不满足于「创建成功」——这里要看模型第一版 SQL 的过滤与范围。
 *   DSH_E2E_REAL_MODEL=1 DSH_E2E_REUSE_CREDENTIALS=1 \
 *   DSH_E2E_PATH=e2e/packages/watchlist/13-dynamic-prompt-cases.spec.ts pnpm run e2e:run
 */

import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { appUrl } from '../../support/env.ts';

const CASES = [
  '成交额前 20 的 A 股',
  '成交额前 20 的 A 股，排除退市',
  'A 股成交额前 100',
  '全部 A 股，按成交额排序',
  'A 股市值前 20',
  'A 股涨幅前 20',
  '股价 10 到 50 元的 A 股',
  '名字含银行的 A 股',
  '创业板成交额前 20',
  'A 股 ETF 成交额前 20',
  '港股成交额前 20',
  '美股成交额前 20',
  '币安现货成交额前 20',
  '币安现货里代号含 BTC 的标的',
  '从 binance:spot 里选 20 个标的',
  'Polymarket 价格最高的 20 个市场',
  '外汇涨幅前 10',
  'A 股和港股各 10 个，按成交额',
  '市盈率最低的 20 只 A 股',
  '随机 10 只 A 股',
] as const;

interface CaseResult {
  readonly index: number;
  readonly prompt: string;
  readonly status: number;
  readonly ok: boolean;
  readonly groupId?: string;
  readonly name?: string;
  readonly sql?: string;
  readonly rationale?: string;
  readonly rowCount?: number;
  readonly itemCount?: number;
  readonly truncated?: boolean;
  readonly csvPath?: string;
  readonly error?: string;
  readonly message?: string;
  readonly ms: number;
}

interface CreateBody {
  ok?: boolean;
  groupId?: string;
  error?: string;
  message?: string;
  outcome?: { rowCount?: number; truncated?: boolean; csvPath?: string };
  document?: {
    groups?: Array<{ id: string; name: string; dynamic?: { sql?: string; rationale?: string } }>;
    items?: Array<{ groupId: string }>;
  };
}

test.describe('动态分组 prompt 诊断', () => {
  test.skip(process.env.DSH_E2E_REAL_MODEL !== '1', '需要真实模型凭据;设置 DSH_E2E_REAL_MODEL=1');
  test.setTimeout(1_800_000);

  test('20 个问句的第一版 SQL 与结果', async ({ page }) => {
    await page.goto(appUrl(), { waitUntil: 'domcontentloaded' });
    for (const slot of ['tencent:stock', 'binance:spot']) {
      await expect.poll(async () => page.evaluate(async (id) => {
        const response = await fetch('/dsh-invest/catalog/slots');
        const body = await response.json() as { slots?: Array<{ id?: string; rows?: number }> };
        return body.slots?.find((one) => one.id === id)?.rows ?? 0;
      }, slot), { timeout: 180_000, intervals: [1_000] }).toBeGreaterThan(0);
    }

    const models = await page.evaluate(async () => {
      const response = await fetch('/dsh-invest-watchlist/dynamic/models');
      return await response.json() as {
        models?: Array<{ provider: string; id: string; name: string }>;
        default?: { provider: string; id: string };
      };
    });
    const model = models.models?.find((one) => one.provider === 'deepseek-account')
      ?? models.default ?? models.models?.[0];
    expect(model).toBeDefined();

    const results: CaseResult[] = [];
    for (const [index, prompt] of CASES.entries()) {
      const started = Date.now();
      const response = await page.evaluate(async (input) => {
        const res = await fetch('/dsh-invest-watchlist/dynamic/create?scope=global', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(input),
        });
        return { status: res.status, body: await res.json() as CreateBody };
      }, {
        prompt,
        provider: model!.provider,
        model: model!.id,
      });
      const group = response.body.document?.groups?.find((one) => one.id === response.body.groupId);
      const itemCount = response.body.document?.items
        ?.filter((item) => item.groupId === response.body.groupId).length;
      const result: CaseResult = {
        index,
        prompt,
        status: response.status,
        ok: response.status === 200 && response.body.groupId !== undefined,
        ...(response.body.groupId === undefined ? {} : { groupId: response.body.groupId }),
        ...(group?.name === undefined ? {} : { name: group.name }),
        ...(group?.dynamic?.sql === undefined ? {} : { sql: group.dynamic.sql }),
        ...(group?.dynamic?.rationale === undefined ? {} : { rationale: group.dynamic.rationale }),
        ...(response.body.outcome?.rowCount === undefined ? {} : { rowCount: response.body.outcome.rowCount }),
        ...(itemCount === undefined ? {} : { itemCount }),
        ...(response.body.outcome?.truncated === undefined ? {} : { truncated: response.body.outcome.truncated }),
        ...(response.body.outcome?.csvPath === undefined ? {} : { csvPath: response.body.outcome.csvPath }),
        ...(response.body.error === undefined ? {} : { error: response.body.error }),
        ...(response.body.message === undefined ? {} : { message: response.body.message }),
        ms: Date.now() - started,
      };
      results.push(result);
      console.log(`[case ${String(index + 1)}] ${JSON.stringify(result)}`);
    }

    const file = join(process.cwd(), 'artifacts', 'dynamic-prompt-cases.json');
    mkdirSync(join(process.cwd(), 'artifacts'), { recursive: true });
    writeFileSync(file, `${JSON.stringify(results, null, 2)}\n`);
    expect(results).toHaveLength(CASES.length);
  });
});
