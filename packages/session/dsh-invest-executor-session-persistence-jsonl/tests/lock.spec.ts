// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { hostname, tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, test } from 'vitest';
import { acquireSessionLock, isSessionLockedByOther, readSessionLockOwner } from '../src/lock.ts';

const STALE_PID = 2_147_483_647;
const dirs: string[] = [];
afterEach(async () => {
  await Promise.all(dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

test('one lock per directory; release allows reacquisition', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'executor-lock-'));
  dirs.push(dir);
  const lock = await acquireSessionLock(dir);
  expect(lock.path).toBe(join(dir, 'session.lock'));
  await expect(acquireSessionLock(dir)).rejects.toMatchObject({ code: 'duplicate' });
  await lock.release();
  const again = await acquireSessionLock(dir);
  await again.release();
});

test('release is idempotent and never deletes a replaced lock', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'executor-lock-'));
  dirs.push(dir);
  const lock = await acquireSessionLock(dir);
  await writeFile(lock.path, JSON.stringify({ token: 'other', pid: process.pid, host: hostname() }));
  await lock.release();
  await lock.release();
  expect(await readFile(lock.path, 'utf8')).toContain('other');
});

test('reclaims a lock whose recorded process is gone', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'executor-lock-'));
  dirs.push(dir);
  await writeFile(
    join(dir, 'session.lock'),
    JSON.stringify({ token: 'dead', pid: STALE_PID, host: hostname(), createdAt: 1 }),
  );
  const lock = await acquireSessionLock(dir);
  await lock.release();
});

test('does not reclaim a lock recorded on another host', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'executor-lock-'));
  dirs.push(dir);
  await writeFile(
    join(dir, 'session.lock'),
    JSON.stringify({ token: 'remote', pid: STALE_PID, host: 'another-host', createdAt: 1 }),
  );
  await expect(acquireSessionLock(dir)).rejects.toMatchObject({ code: 'duplicate' });
});

test('readSessionLockOwner reports who holds the lock', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'executor-lock-'));
  dirs.push(dir);
  expect(await readSessionLockOwner(dir)).toBeUndefined();
  const lock = await acquireSessionLock(dir);
  expect(await readSessionLockOwner(dir)).toEqual({ pid: process.pid, host: hostname() });
  await lock.release();
  expect(await readSessionLockOwner(dir)).toBeUndefined();
});

test('readSessionLockOwner ignores a malformed record', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'executor-lock-'));
  dirs.push(dir);
  await writeFile(join(dir, 'session.lock'), '{not json');
  expect(await readSessionLockOwner(dir)).toBeUndefined();
  await writeFile(join(dir, 'session.lock'), JSON.stringify({ token: 'x', pid: 'nope', host: '' }));
  expect(await readSessionLockOwner(dir)).toBeUndefined();
});

test('isSessionLockedByOther only matches a held lock', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'executor-lock-'));
  dirs.push(dir);
  const lock = await acquireSessionLock(dir);
  const held = await acquireSessionLock(dir).catch((error: unknown) => error);
  expect(isSessionLockedByOther(held)).toBe(true);
  expect(isSessionLockedByOther(new Error('session is locked by x:1'))).toBe(false);
  await lock.release();
  expect(isSessionLockedByOther(undefined)).toBe(false);
});
