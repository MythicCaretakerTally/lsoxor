/**
 * e2e 用的是**真文件**：朋友发来的一份 chart.json。
 *
 * 它自带一个别人的 `origin`（没有我们的 `importedAt`/`appliedRevision`）。
 * 这条用例钉住「这种文件必须能被导入」—— 先校验原件、再合并的写法会把真实世界里
 * 最常见的分享文件整类拒掉，而单元测试里的假文档恰好不会触发。
 * @module tests/host/charts/fixture
 */

import { readFile } from 'node:fs/promises';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from 'vitest';
import { createChartsStore } from '../../../src/host/charts/index.ts';

test('e2e fixture imports', async () => {
  const raw = JSON.parse(await readFile(join(process.cwd(), '..', '..', 'e2e', 'packages', 'chart', 'fixtures', 'friend-chart.json'), 'utf8'));
  const dir = await mkdtemp(join(tmpdir(), 'fixture-'));
  const store = createChartsStore({ root: dir });
  const created = await store.create({ document: raw, origin: { kind: 'file', sourceName: 'friend-chart.json', importedAt: 1, appliedRevision: 0 } });
  expect(created.slug).toBe('friend-chart');
  const loaded = await (await store.open(created.slug))!.load();
  expect(loaded.ok && loaded.doc.name).toBe('friend chart');
  // 本次导入写自己的 origin；别人的那份由调用方放进 upstream（这里只看它没被拒绝）。
  expect(loaded.ok && loaded.doc.origin).toMatchObject({ kind: 'file', sourceName: 'friend-chart.json' });
});
