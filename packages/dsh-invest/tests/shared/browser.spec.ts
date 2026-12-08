// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 应用内浏览器页的纯策略：地址准入、沙箱 token、内嵌判定。
 *
 * 这些函数是 host 探测路由与 client 浏览器页的**同一份判据** —— 这里红了，
 * 两边就会各自为政（探一个、判一个）。
 * @module tests/shared/browser
 */

import { describe, expect, it } from 'vitest';
import {
  BROWSER_PAGE_SANDBOX,
  browserUrlOf,
  embeddabilityOf,
  isLoopbackHostname,
  isPrivateHostname,
  parseFrameAncestors,
} from '../../src/shared/browser.ts';

describe('isLoopbackHostname', () => {
  it('认本机地址', () => {
    for (const host of ['localhost', 'LOCALHOST', 'app.localhost', '127.0.0.1', '127.10.0.9', '0.0.0.0', '::1', '[::1]']) {
      expect(isLoopbackHostname(host), host).toBe(true);
    }
  });

  it('别的地址不是本机', () => {
    for (const host of ['example.com', '192.168.1.1', '10.0.0.1', '127.example.com', '128.0.0.1', '::2']) {
      expect(isLoopbackHostname(host), host).toBe(false);
    }
  });
});

describe('isPrivateHostname', () => {
  it('认私网、链路本地、组播与 IPv4 映射地址', () => {
    for (const host of [
      '10.0.0.1', '172.16.0.1', '172.31.255.255', '192.168.1.1', '169.254.169.254',
      '100.64.0.1', '224.0.0.1', '255.255.255.255', '[fd00::1]', '[fe80::1]',
      '[::]', '[::ffff:127.0.0.1]', '[::ffff:10.0.0.1]',
    ]) {
      expect(isPrivateHostname(host), host).toBe(true);
    }
  });

  it('公网地址与普通域名不受影响', () => {
    for (const host of ['example.com', '8.8.8.8', '172.32.0.1', '100.128.0.1', '[2001:4860:4860::8888]']) {
      expect(isPrivateHostname(host), host).toBe(false);
    }
  });
});

describe('browserUrlOf', () => {
  const selfOrigin = 'http://127.0.0.1:54847';

  it('放行普通 http(s) 地址，并规范化成绝对地址', () => {
    expect(browserUrlOf('https://example.com/a?b=1')).toEqual({ kind: 'ok', url: 'https://example.com/a?b=1' });
    expect(browserUrlOf('  http://example.com  ')).toEqual({ kind: 'ok', url: 'http://example.com/' });
    const withHash = browserUrlOf('https://example.com/a#h');
    expect(withHash.kind === 'ok' && withHash.url.endsWith('#h')).toBe(true);
  });

  it('非 http(s)、空串、解析不了的地址拒掉', () => {
    expect(browserUrlOf('')).toEqual({ kind: 'blocked', reason: 'invalid' });
    expect(browserUrlOf('not a url')).toEqual({ kind: 'blocked', reason: 'invalid' });
    for (const url of ['javascript:alert(1)', 'data:text/html,hi', 'file:///etc/passwd', 'blob:https://x/y', 'ftp://example.com']) {
      expect(browserUrlOf(url), url).toEqual({ kind: 'blocked', reason: 'scheme' });
    }
  });

  it('带用户名/密码的地址拒掉（不进地址栏与日志）', () => {
    expect(browserUrlOf('https://user:pass@example.com/')).toEqual({ kind: 'blocked', reason: 'credentials' });
  });

  it('本机地址拒掉', () => {
    expect(browserUrlOf('http://localhost:3000/')).toEqual({ kind: 'blocked', reason: 'loopback' });
    expect(browserUrlOf('http://127.0.0.1:54847/')).toEqual({ kind: 'blocked', reason: 'loopback' });
    expect(browserUrlOf('http://10.0.0.1/')).toEqual({ kind: 'blocked', reason: 'private' });
    expect(browserUrlOf('http://192.168.1.1/')).toEqual({ kind: 'blocked', reason: 'private' });
  });

  it('本应用自己的 origin 拒掉（host 侧没有 selfOrigin 时不判这条）', () => {
    expect(browserUrlOf(`${selfOrigin}/chat`, selfOrigin)).toEqual({ kind: 'blocked', reason: 'self-origin' });
    // 不给 selfOrigin：只按地址规则走（host 的探测路由就是这么用的）。
    expect(browserUrlOf('http://127.0.0.1:54847/chat').kind).toBe('blocked');
  });

  it('坏 selfOrigin 不会让判断抛错', () => {
    expect(browserUrlOf('https://example.com/', 'not an origin').kind).toBe('ok');
    expect(browserUrlOf('https://example.com/', 'null').kind).toBe('ok');
  });
});

describe('parseFrameAncestors', () => {
  it('只认 frame-ancestors 指令', () => {
    expect(parseFrameAncestors(null)).toBeUndefined();
    expect(parseFrameAncestors("default-src 'self'")).toBeUndefined();
    expect(parseFrameAncestors("default-src 'self'; frame-ancestors 'none'")).toEqual(["'none'"]);
    expect(parseFrameAncestors("frame-ancestors 'self' https://a.example *; script-src 'none'")).toEqual(["'self'", 'https://a.example', '*']);
    expect(parseFrameAncestors('FRAME-ANCESTORS *')).toEqual(['*']);
    // 指令存在但源列表为空：等同没这条（浏览器按 default-src 走，我们不下结论）。
    expect(parseFrameAncestors('frame-ancestors')).toBeUndefined();
  });
});

describe('embeddabilityOf', () => {
  it('不可达 = 不下结论', () => {
    expect(embeddabilityOf({ reachable: false })).toBe('unknown');
  });

  it('x-frame-options 的 DENY / SAMEORIGIN 判死', () => {
    expect(embeddabilityOf({ reachable: true, xFrameOptions: 'DENY' })).toBe('blocked');
    expect(embeddabilityOf({ reachable: true, xFrameOptions: 'sameorigin' })).toBe('blocked');
    expect(embeddabilityOf({ reachable: true, xFrameOptions: 'SAMEORIGIN, SAMEORIGIN' })).toBe('blocked');
  });

  it('frame-ancestors 不含 * 判死（self 指的是站点自己）', () => {
    expect(embeddabilityOf({ reachable: true, frameAncestors: ["'none'"] })).toBe('blocked');
    expect(embeddabilityOf({ reachable: true, frameAncestors: ["'self'", 'https://a.example'] })).toBe('blocked');
    expect(embeddabilityOf({ reachable: true, frameAncestors: ['*'] })).toBe('embeddable');
  });

  it('没有信号 = 可内嵌', () => {
    expect(embeddabilityOf({ reachable: true, status: 200 })).toBe('embeddable');
    expect(embeddabilityOf({ reachable: true, xFrameOptions: 'ALLOW-FROM https://x' })).toBe('embeddable');
  });
});

describe('沙箱 token', () => {
  it('不给 allow-same-origin，也不给 allow-top-navigation', () => {
    const tokens = BROWSER_PAGE_SANDBOX.split(' ');
    expect(tokens).not.toContain('allow-same-origin');
    expect(tokens).not.toContain('allow-top-navigation');
    expect(tokens).toContain('allow-scripts');
    expect(tokens).toContain('allow-popups-to-escape-sandbox');
  });
});
