// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { finnhubDownloadAction } from '../src/host/actions.ts';
import { envAuth } from './helpers.ts';

let dir: string | undefined;
afterEach(async () => {
  if (dir !== undefined) await rm(dir, { recursive: true, force: true });
  dir = undefined;
});

describe('finnhub.download_filing', () => {
  it('文档 id 必填、形状受限', async () => {
    const action = finnhubDownloadAction({ auth: envAuth('k'), fetchBytes: async () => ({ status: 200, bytes: new Uint8Array([1]) }) });
    await expect(action.run({}, { cwd: '/tmp' } as never)).rejects.toMatchObject({ code: 'bad-args' });
    await expect(action.run({ documentId: '../x' }, { cwd: '/tmp' } as never)).rejects.toMatchObject({ code: 'bad-args' });
  });

  it('没有 fetchBytes 时 not-implemented', async () => {
    const action = finnhubDownloadAction({ auth: envAuth('k') });
    await expect(action.run({ documentId: 'abc' }, { cwd: '/tmp' } as never)).rejects.toMatchObject({ code: 'not-implemented' });
  });

  it('缺工作区时 bad-args', async () => {
    const action = finnhubDownloadAction({ auth: envAuth('k'), fetchBytes: async () => ({ status: 200, bytes: new Uint8Array([1]) }) });
    await expect(action.run({ documentId: 'abc' }, {} as never)).rejects.toMatchObject({ code: 'bad-args' });
  });

  it('写到工作区 .dsh/invest/filings', async () => {
    dir = await mkdtemp(join(tmpdir(), 'finnhub-'));
    const action = finnhubDownloadAction({
      auth: envAuth('k'),
      fetchBytes: async (url, init) => {
        expect(url).toContain('/global-filings/download?documentId=doc-1');
        expect(init?.headers?.['X-Finnhub-Token']).toBe('k');
        return { status: 200, bytes: new TextEncoder().encode('%PDF-1.7 body') };
      },
    });
    const result = await action.run({ documentId: 'doc-1' }, { cwd: dir } as never) as { path: string };
    expect(await readFile(result.path, 'utf8')).toBe('%PDF-1.7 body');
  });
});
