/**
 * 一次性迁移脚本：旧 `chart.json` 补结构化 `instrument`，并升到 schema 2。
 *
 * 这条用例跑**真进程**：脚本是用户在新版本启动前手动执行的，它自己的参数解析、
 * 幂等与备份行为不能只靠读代码相信。
 *
 * @module tests/host/charts/migrate
 */

import { execFile } from 'node:child_process';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { afterEach, describe, expect, test } from 'vitest';

const run = promisify(execFile);
const SCRIPT = fileURLToPath(new URL('../../../scripts/migrate-chart-instrument.mjs', import.meta.url));

/** 一个旧格式文档（没有 instrument）。 */
const LEGACY = {
  schemaVersion: 1,
  revision: 3,
  symbol: 'TENCENT:stock:000002',
  timeframe: 'D',
  view: { from: 0, to: 0 },
  studies: [],
  drawings: [],
  reports: [],
};

let root: string | undefined;

afterEach(async () => {
  if (root !== undefined) await rm(root, { recursive: true, force: true });
  root = undefined;
});

/** 在工作区里放一份旧文档。 */
async function seed(slug: string, document: unknown): Promise<string> {
  root ??= await mkdtemp(join(tmpdir(), 'dsh-invest-migrate-'));
  const dir = join(root, '.dsh', 'invest', 'charts', slug);
  await mkdir(dir, { recursive: true });
  const file = join(dir, 'chart.json');
  await writeFile(file, JSON.stringify(document, null, 2));
  return file;
}

describe('migrate-chart-instrument', () => {
  test('补 instrument、升到 schema 2 并丢掉 symbol，留一份备份；第二次跑跳过', async () => {
    const file = await seed('000002', LEGACY);
    const first = await run(process.execPath, [SCRIPT, root!], { encoding: 'utf8' });
    expect(first.stdout).toContain('迁移 1，跳过 0');

    const migrated = JSON.parse(await readFile(file, 'utf8'));
    expect(migrated.schemaVersion).toBe(2);
    expect(migrated.instrument).toEqual({ venue: 'tencent', market: 'stock', ticker: '000002' });
    expect(migrated).not.toHaveProperty('symbol');
    // 布局字段原样保留。
    expect(migrated.timeframe).toBe('D');
    expect(JSON.parse(await readFile(`${file}.pre-instrument.bak`, 'utf8'))).toEqual(LEGACY);

    const second = await run(process.execPath, [SCRIPT, root!], { encoding: 'utf8' });
    expect(second.stdout).toContain('迁移 0，跳过 1');
  });

  test('也接受单个文件；认不出的 symbol 计入失败且不改文件', async () => {
    const file = await seed('broken', { ...LEGACY, symbol: 'btcusdt' });
    const result = await run(process.execPath, [SCRIPT, file], { encoding: 'utf8' });
    expect(result.stdout).toContain('迁移 0，跳过 0，失败 1');
    expect(JSON.parse(await readFile(file, 'utf8'))).toEqual({ ...LEGACY, symbol: 'btcusdt' });
  });
});
