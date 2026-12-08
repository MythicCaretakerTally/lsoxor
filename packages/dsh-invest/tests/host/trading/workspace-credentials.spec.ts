// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 工作区凭据层：只读工作区 `.env`，不产生任何工作区凭据文件。
 */

import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createWorkspaceCredentials } from '../../../src/host/trading/workspace-credentials.ts';

let root = '';

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'dsh-invest-workspace-credentials-'));
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

describe('createWorkspaceCredentials', () => {
  it('只从工作区 .env 读，支持 export/引号/注释', async () => {
    await writeFile(join(root, '.env'), [
      '# comment',
      'DEMO_TOKEN=from-env',
      'export QUOTED="quoted value"',
      'EMPTY=',
    ].join('\n'), 'utf8');
    const layer = createWorkspaceCredentials(() => root);
    expect(await layer.resolve('DEMO_TOKEN')).toEqual({ value: 'from-env', source: 'workspace-env' });
    expect(await layer.resolve('QUOTED')).toEqual({ value: 'quoted value', source: 'workspace-env' });
    expect(await layer.resolve('EMPTY')).toBeUndefined();
    expect(await layer.resolve('MISSING')).toBeUndefined();
  });

  it('显式给根时不用构造时的默认根', async () => {
    await writeFile(join(root, '.env'), 'DEMO_TOKEN=from-explicit\n', 'utf8');
    const layer = createWorkspaceCredentials(() => '/nonexistent-workspace');
    expect(await layer.resolve('DEMO_TOKEN', root)).toEqual({ value: 'from-explicit', source: 'workspace-env' });
    expect(await layer.resolve('DEMO_TOKEN')).toBeUndefined();
  });

  it('没有工作区或没有 .env 时什么都不读', async () => {
    expect(await createWorkspaceCredentials(() => undefined).resolve('DEMO_TOKEN')).toBeUndefined();
    expect(await createWorkspaceCredentials(() => root).resolve('DEMO_TOKEN')).toBeUndefined();
  });

  it('写路径不会落地任何文件', async () => {
    await createWorkspaceCredentials(() => root).resolve('DEMO_TOKEN');
    await expect(readFile(join(root, '.dsh', 'invest', 'provider-credentials.json'), 'utf8'))
      .rejects.toMatchObject({ code: 'ENOENT' });
  });
});
