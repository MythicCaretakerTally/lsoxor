// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 内嵌探测（host 侧）：HEAD/GET 的两处回退、响应体释放与不可达降级。
 *
 * 真打过才知道的坑都在这里钉住：HEAD 405、HEAD 不带策略头、GET 的体必须 cancel。
 * @module tests/host/browser-probe
 */

import { describe, expect, it, vi } from 'vitest';
import { createBrowserProbe, type BrowserProbeOptions, type ProbeResponseLike } from '../../src/host/browser/probe.ts';

const PUBLIC_DNS = async (): Promise<readonly string[]> => ['93.184.216.34'];

function probeWithPublicDns(options: BrowserProbeOptions = {}) {
  return createBrowserProbe({ resolve: PUBLIC_DNS, ...options });
}

/** 一次响应替身。 */
function response(input: {
  status?: number;
  url?: string;
  headers?: Record<string, string>;
  body?: { cancel(): void } | null;
}): ProbeResponseLike {
  const headers = new Map(Object.entries(input.headers ?? {}).map(([key, value]) => [key.toLowerCase(), value]));
  return {
    status: input.status ?? 200,
    url: input.url ?? 'https://example.com/final',
    headers: { get: (name: string) => headers.get(name.toLowerCase()) ?? null },
    body: input.body ?? null,
  };
}

describe('createBrowserProbe', () => {
  it('HEAD 带 x-frame-options 就直接判，不再补 GET', async () => {
    const fetchImpl = vi.fn(async (_url: string, _init: { method: string }) => response({ headers: { 'x-frame-options': 'DENY' } }));
    const probe = probeWithPublicDns({ fetchImpl });
    const result = await probe('https://example.com/a');
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(fetchImpl.mock.calls[0]?.[1]?.method).toBe('HEAD');
    expect(result).toMatchObject({ reachable: true, xFrameOptions: 'DENY' });
  });

  it('HEAD 回 405 时换 GET 再读', async () => {
    const bodies: Array<{ cancel: ReturnType<typeof vi.fn> }> = [];
    const fetchImpl = vi.fn(async (_url: string, init: { method: string }) => {
      if (init.method === 'HEAD') return response({ status: 405 });
      const body = { cancel: vi.fn() };
      bodies.push(body);
      return response({ headers: { 'content-security-policy': "frame-ancestors 'none'" }, body });
    });
    const probe = probeWithPublicDns({ fetchImpl });
    const result = await probe('https://example.com/a');
    expect(fetchImpl.mock.calls.map((call) => call[1]?.method)).toEqual(['HEAD', 'GET']);
    expect(result.frameAncestors).toEqual(["'none'"]);
    // GET 只为了读头：响应体必须释放，否则大文件会一直占着连接。
    expect(bodies[0]?.cancel).toHaveBeenCalledTimes(1);
  });

  it('HEAD 没带策略头时补一次 GET（有些站点只在 GET 上给）', async () => {
    const fetchImpl = vi.fn(async (_url: string, init: { method: string }) => {
      if (init.method === 'HEAD') return response({ status: 200 });
      return response({ status: 200, headers: { 'x-frame-options': 'SAMEORIGIN' } });
    });
    const probe = probeWithPublicDns({ fetchImpl });
    const result = await probe('https://example.com/a');
    expect(fetchImpl.mock.calls.map((call) => call[1]?.method)).toEqual(['HEAD', 'GET']);
    expect(result).toMatchObject({ reachable: true, xFrameOptions: 'SAMEORIGIN', status: 200 });
  });

  it('不可达/超时折成 reachable:false，不让页面等', async () => {
    const thrown = probeWithPublicDns({
      fetchImpl: async () => { throw new Error('ENOTFOUND'); },
      warn: () => {},
    });
    expect(await thrown('https://example.com/a')).toEqual({ reachable: false });

    // 探测时限到了就 abort：读取面监听 signal 并以拒约回应。
    const hanging = probeWithPublicDns({
      timeoutMs: 5,
      warn: () => {},
      fetchImpl: (_url, init) => new Promise((_resolve, reject) => {
        init.signal.addEventListener('abort', () => reject(new Error('aborted')), { once: true });
      }),
    });
    expect(await hanging('https://example.com/a')).toEqual({ reachable: false });
  });

  it('重定向自己跟：公网跳公网照跟，跳本机就整次判不可达（不然探测成了本机端口扫）', async () => {
    const seen: string[] = [];
    const follow = probeWithPublicDns({
      fetchImpl: async (url) => {
        seen.push(url);
        if (url === 'https://example.com/start') {
          return response({ status: 302, headers: { location: 'https://example.net/final' } });
        }
        return response({ status: 200, url, headers: { 'x-frame-options': 'DENY' } });
      },
    });
    const followed = await follow('https://example.com/start');
    expect(seen).toEqual(['https://example.com/start', 'https://example.net/final']);
    expect(followed).toMatchObject({ reachable: true, xFrameOptions: 'DENY' });

    seen.length = 0;
    const blocked = await probeWithPublicDns({
      warn: () => {},
      fetchImpl: async (url) => {
        seen.push(url);
        return response({ status: 302, headers: { location: 'http://127.0.0.1:8080/admin' } });
      },
    })('https://example.com/start');
    expect(blocked).toEqual({ reachable: false });
    expect(seen).toEqual(['https://example.com/start']);
  });

  it('重定向成环时判不可达', async () => {
    const loop = probeWithPublicDns({
      warn: () => {},
      fetchImpl: async (url) => response({
        status: 302,
        headers: { location: url.endsWith('/a') ? 'https://example.com/b' : 'https://example.com/a' },
      }),
    });
    expect(await loop('https://example.com/a')).toEqual({ reachable: false });
  });

  it('loopback / 非 http(s) 一律不探（与页面共用同一套地址准入）', async () => {
    const fetchImpl = vi.fn(async () => response({}));
    const probe = probeWithPublicDns({ fetchImpl });
    for (const url of ['http://127.0.0.1:3000/', 'http://localhost/', 'http://10.0.0.1/', 'file:///etc/passwd', 'mailto:a@b.c']) {
      expect(await probe(url), url).toEqual({ reachable: false });
    }
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('域名解析到私网地址时不发请求', async () => {
    const fetchImpl = vi.fn(async () => response({}));
    const probe = probeWithPublicDns({
      fetchImpl,
      resolve: async () => ['10.0.0.5'],
      warn: () => {},
    });
    expect(await probe('https://example.com/a')).toEqual({ reachable: false });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('重定向到解析为私网的域名也不跟', async () => {
    const seen: string[] = [];
    const probe = probeWithPublicDns({
      warn: () => {},
      resolve: async (hostname) => hostname === 'example.com' ? ['93.184.216.34'] : ['10.0.0.5'],
      fetchImpl: async (url) => {
        seen.push(url);
        return response({ status: 302, headers: { location: 'https://internal.example/admin' } });
      },
    });
    expect(await probe('https://example.com/start')).toEqual({ reachable: false });
    expect(seen).toEqual(['https://example.com/start']);
  });
});
