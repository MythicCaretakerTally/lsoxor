/**
 * 动态分组 web 工具：真实模型缺字段时先用 web_search，再用搜索结果里的代码查 catalog。
 *
 *   DSH_E2E_REAL_MODEL=1 DSH_E2E_REUSE_CREDENTIALS=1 \
 *   DSH_E2E_PATH=e2e/packages/watchlist/14-dynamic-web-tools.spec.ts pnpm run e2e:run
 */

import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { appUrl } from '../../support/env.ts';

interface CreateBody {
  ok?: boolean;
  groupId?: string;
  error?: string;
  message?: string;
  document?: {
    groups?: Array<{ id: string; name: string; dynamic?: { sql?: string; rationale?: string } }>;
    items?: Array<{ groupId: string }>;
  };
}

test.describe('动态分组 web 工具', () => {
  test.skip(process.env.DSH_E2E_REAL_MODEL !== '1', '需要真实模型与 web 凭据;设置 DSH_E2E_REAL_MODEL=1');
  test.setTimeout(300_000);

  test('市盈率缺字段时用 web_search 找代码再查 catalog', async ({ page }) => {
    await page.goto(appUrl(), { waitUntil: 'domcontentloaded' });
    await expect.poll(async () => page.evaluate(async () => {
      const response = await fetch('/dsh-invest/catalog/slots');
      const body = await response.json() as { slots?: Array<{ id?: string; rows?: number }> };
      return body.slots?.find((slot) => slot.id === 'tencent:stock')?.rows ?? 0;
    }), { timeout: 180_000, intervals: [1_000] }).toBeGreaterThan(0);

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

    const response = await page.evaluate(async (input) => {
      const res = await fetch('/dsh-invest-watchlist/dynamic/create?scope=global', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(input),
      });
      return { status: res.status, body: await res.json() as CreateBody };
    }, {
      prompt: '市盈率最低的 20 只 A 股',
      provider: model!.provider,
      model: model!.id,
    });
    const group = response.body.document?.groups?.find((one) => one.id === response.body.groupId);
    const itemCount = response.body.document?.items?.filter((item) => item.groupId === response.body.groupId).length;
    const result = {
      status: response.status,
      ok: response.body.ok,
      groupId: response.body.groupId,
      name: group?.name,
      sql: group?.dynamic?.sql,
      rationale: group?.dynamic?.rationale,
      itemCount,
      error: response.body.error,
      message: response.body.message,
    };
    console.log(`[web probe] ${JSON.stringify(result)}`);
    mkdirSync(join(process.cwd(), 'artifacts'), { recursive: true });
    writeFileSync(join(process.cwd(), 'artifacts', 'dynamic-web-probe.json'), `${JSON.stringify(result, null, 2)}\n`);

    expect(response.status).toBe(200);
    expect(group).toBeDefined();
    expect(group?.dynamic?.rationale ?? '').toMatch(/https?:\/\//u);
    expect(group?.dynamic?.sql ?? '').toMatch(/\b(?:ticker|name)\s+IN\s*\(/iu);
    expect(itemCount ?? 0).toBeGreaterThan(0);
  });
});
