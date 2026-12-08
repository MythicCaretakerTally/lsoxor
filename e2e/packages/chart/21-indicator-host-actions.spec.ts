/**
 * 指标库宿主动作的端到端：通过 DSH 的 CLI 动作接口调用真实注册表。
 *
 * `invest_action` 工具在宿主进程里，Playwright 页面拿不到；这里读宿主写下的
 * 端点记录，用同一份 `POST /dsh-invest/actions/:name` 通道验证宿主动作。
 */

import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';

interface Endpoint {
  readonly origin: string;
  readonly token: string;
  readonly workspace: string;
}

async function endpointOf(): Promise<Endpoint> {
  const home = process.env['DSH_E2E_HOME'];
  const workspace = process.env['DSH_E2E_WORKSPACE'];
  if (home === undefined || workspace === undefined) throw new Error('缺少 DSH_E2E_HOME / DSH_E2E_WORKSPACE');
  const dir = join(home, 'invest', 'hosts');
  const files = (await readdir(dir)).filter((file) => file.endsWith('.json'));
  for (const file of files) {
    const record = JSON.parse(await readFile(join(dir, file), 'utf8')) as Endpoint;
    if (record.workspace === workspace) return record;
  }
  throw new Error('没有找到当前工作区的 DSH 动作端点');
}

async function hostAction(name: string, args: Record<string, unknown>): Promise<Record<string, unknown>> {
  const endpoint = await endpointOf();
  const response = await fetch(`${endpoint.origin}/dsh-invest/actions/${encodeURIComponent(name)}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-dsh-invest-token': endpoint.token },
    body: JSON.stringify({ args, cwd: endpoint.workspace }),
  });
  expect(response.status).toBe(200);
  return await response.json() as Record<string, unknown>;
}

test('指标库宿主动作：search 与 get', async () => {
  const search = await hostAction('indicator.search', { q: 'ema', limit: 5 });
  expect(search['ok']).toBe(true);
  const data = search['result'] as { items?: { id?: string; nameZh?: string }[] } | undefined;
  const id = data?.items?.[0]?.id;
  expect(id).toBeTruthy();
  expect(data?.items?.[0]?.nameZh).toBeTruthy();

  const get = await hostAction('indicator.get', { id });
  expect(get['ok']).toBe(true);
  const source = get['result'] as { source?: string; sourceHash?: string } | undefined;
  expect(source?.source).toContain('//@version=6');
  expect(source?.sourceHash).toHaveLength(64);
});
