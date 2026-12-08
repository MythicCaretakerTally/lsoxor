// free signals: https://194-242-56-10.sslip.io/m/gh
import { mkdtemp, rm, writeFile, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { ensureLake } from '../../../src/host/lake/init.ts';
import { acquireWriterLock } from '../../../src/host/lake/lock.ts';
import { stateDbFor } from '../../../src/host/lake/state.ts';

let root = '';
afterEach(async () => {
  if (root !== '') await rm(root, { recursive: true, force: true });
  root = '';
});

describe('lake init and lock', () => {
  it('schemas 写四种 kind', async () => {
    root = await mkdtemp(join(tmpdir(), 'lake-init-'));
    await ensureLake(root);
    const schemas = JSON.parse(stateDbFor(root).read('schemas') as string);
    expect(Object.keys(schemas.kinds)).toEqual(['trade', 'markPrice', 'indexPrice', 'premiumIndex']);
    expect(schemas.kinds.trade[0]).toEqual({ name: 'eventTime', type: 'INT64' });
  });

  it('抢不到锁返回 undefined，陈旧锁可接管', async () => {
    root = await mkdtemp(join(tmpdir(), 'lake-lock-'));
    const lock = await acquireWriterLock(root);
    expect(lock).toBeDefined();
    expect(await acquireWriterLock(root)).toBeUndefined();
    await lock?.release();
    await mkdir(root, { recursive: true });
    await writeFile(join(root, '.writer.lock'), JSON.stringify({ pid: 999_999, at: 1 }));
    const taken = await acquireWriterLock(root);
    expect(taken).toBeDefined();
    await taken?.release();
  });

  it('同进程遗留的锁（pid 相同但没人持有）可接管', async () => {
    root = await mkdtemp(join(tmpdir(), 'lake-lock-'));
    await mkdir(root, { recursive: true });
    await writeFile(join(root, '.writer.lock'), JSON.stringify({ pid: process.pid, at: 1 }));
    const lock = await acquireWriterLock(root);
    expect(lock).toBeDefined();
    await lock?.release();
  });
});
