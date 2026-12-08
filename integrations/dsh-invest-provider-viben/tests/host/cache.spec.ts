// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 本地缓存:响应与会话在重开数据库后还在。
 */

import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createVibenCache, type VibenCache } from '../../src/host/cache.ts';
import { createSessionStore } from '../../src/host/session.ts';

let dir: string | undefined;

afterEach(() => {
  if (dir !== undefined) rmSync(dir, { recursive: true, force: true });
  dir = undefined;
});

function open(): { cache: VibenCache; file: string } {
  dir = mkdtempSync(join(tmpdir(), 'viben-cache-'));
  const file = join(dir, 'viben.sqlite');
  const cache = createVibenCache({ file });
  expect(cache).toBeDefined();
  return { cache: cache!, file };
}

describe('本地缓存', () => {
  it('HTTP 响应与会话都能跨实例读回', () => {
    const { cache, file } = open();
    cache.writeHttp('feed:latest', { items: [{ id: 'm1' }] }, 1234);
    cache.writeSession('jwe-token', { id: 'u1', name: '兮尘', handle: 'xichen' });
    cache.close();

    const reopened = createVibenCache({ file });
    expect(reopened).toBeDefined();
    expect(reopened?.readHttp('feed:latest')).toEqual({
      body: { items: [{ id: 'm1' }] },
      fetchedAt: 1234,
    });
    expect(reopened?.readSession()).toEqual({
      token: 'jwe-token',
      user: { id: 'u1', name: '兮尘', handle: 'xichen' },
    });
    reopened?.clearSession();
    expect(reopened?.readSession()).toBeUndefined();
    reopened?.close();
    cache.close();
  });

  it('会话存储重开后还能恢复 bearer 会话', () => {
    const { cache, file } = open();
    const store = createSessionStore({ cache });
    store.set({
      auth: { kind: 'bearer', token: 'jwe-token' },
      user: { id: 'u1', name: '兮尘', handle: 'xichen' },
    });
    cache.close();

    const reopened = createVibenCache({ file });
    const restored = createSessionStore({ cache: reopened });
    expect(restored.get()).toEqual({
      auth: { kind: 'bearer', token: 'jwe-token' },
      user: { id: 'u1', name: '兮尘', handle: 'xichen' },
    });
    restored.clear();
    expect(restored.get()).toBeUndefined();
    reopened?.close();
  });

  it('坏文件不会让缓存构造抛错,而是退化成没有缓存', () => {
    dir = mkdtempSync(join(tmpdir(), 'viben-cache-'));
    const file = join(dir, 'viben.sqlite');
    writeFileSync(file, 'this is not a sqlite database');
    const warnings: string[] = [];
    const cache = createVibenCache({ file, warn: (message) => { warnings.push(message); } });
    expect(cache).toBeUndefined();
    expect(warnings.length).toBeGreaterThan(0);
  });
});
