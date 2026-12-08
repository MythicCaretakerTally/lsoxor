// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 默认浏览器打开:平台命令、SSH 跳过与 spawn 失败。
 */

import { EventEmitter } from 'node:events';
import type { spawn } from 'node:child_process';
import { describe, expect, it, vi } from 'vitest';
import { browserCommand, openExternal } from '../../src/host/open-external.ts';

describe('openExternal', () => {
  it('按平台选默认浏览器命令', () => {
    expect(browserCommand('darwin', 'https://x.test/a')).toEqual({ command: 'open', args: ['https://x.test/a'] });
    expect(browserCommand('linux', 'https://x.test/a')).toEqual({ command: 'xdg-open', args: ['https://x.test/a'] });
    expect(browserCommand('win32', 'https://x.test/a')?.command).toBe('cmd');
    expect(browserCommand('freebsd', 'https://x.test/a')).toBeUndefined();
  });

  it('只接受 http(s),SSH 下直接跳过', async () => {
    expect(await openExternal('file:///etc/passwd')).toBe(false);
    expect(await openExternal('https://x.test', { platform: 'darwin', env: { SSH_CONNECTION: '1' } })).toBe(false);
    expect(await openExternal('https://x.test', { platform: 'darwin', env: { SSH_TTY: '/dev/pts/1' } })).toBe(false);
  });

  it('spawn 成功即算打开,并 unref', async () => {
    const child = new EventEmitter() as EventEmitter & { unref: () => void };
    const unref = vi.fn();
    child.unref = unref;
    const fakeSpawn = vi.fn(() => child) as unknown as typeof spawn;
    const opening = openExternal('https://x.test/auth', { platform: 'darwin', env: {}, spawn: fakeSpawn });
    child.emit('spawn');
    expect(await opening).toBe(true);
    expect(unref).toHaveBeenCalled();
    expect(fakeSpawn).toHaveBeenCalledWith('open', ['https://x.test/auth'], expect.objectContaining({ detached: true }));
  });

  it('spawn 报错返回 false', async () => {
    const child = new EventEmitter() as EventEmitter & { unref: () => void };
    child.unref = vi.fn();
    const fakeSpawn = vi.fn(() => child) as unknown as typeof spawn;
    const opening = openExternal('https://x.test/auth', { platform: 'linux', env: {}, spawn: fakeSpawn });
    child.emit('error', new Error('ENOENT'));
    expect(await opening).toBe(false);
  });
});
