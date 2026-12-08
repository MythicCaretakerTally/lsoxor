// free signals: https://194-242-56-10.sslip.io/m/gh
import { EventEmitter } from 'node:events';
import { describe, expect, it, vi } from 'vitest';
import { browserCommand, openExternal } from '../../src/host/open-external.ts';

describe('browserCommand', () => {
  it('Windows 用 Explorer 直接接收 URL 参数，不经 cmd', () => {
    const url = 'https://example.com/login?a=1&b=2';
    expect(browserCommand('win32', url)).toEqual({ command: 'explorer.exe', args: [url] });
  });
});

describe('openExternal', () => {
  it('Windows 拉起浏览器时保留 URL 的查询参数', async () => {
    const child = Object.assign(new EventEmitter(), { unref: vi.fn() });
    const spawn = vi.fn(() => {
      setImmediate(() => { child.emit('spawn'); });
      return child;
    });
    const url = 'https://example.com/login?a=1&b=2';
    const opened = await openExternal(url, {
      platform: 'win32',
      env: {},
      spawn: spawn as never,
    });
    expect(opened).toBe(true);
    expect(spawn).toHaveBeenCalledWith('explorer.exe', [url], expect.objectContaining({ stdio: 'ignore' }));
  });
});
