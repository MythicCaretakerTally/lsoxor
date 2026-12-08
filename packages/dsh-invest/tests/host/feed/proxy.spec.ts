/**
 * HTTP 代理(CONNECT 隧道)的单测。
 *
 * 全部用**本机回环**:一个真实的 CONNECT 代理 + 真实的上游,经我们的实现走一遍。
 * 这比替身 socket 更能证明「隧道之后 Node 的 http 客户端真的能解析响应」—— 那正是
 * 自己实现这条链路时唯一说不准的地方。
 *
 * TLS 用一份自签证书夹具:`NODE_TLS_REJECT_UNAUTHORIZED=0` 只在这一条用例里打开
 * (为了走通「握手成功」),关掉之后的那条用例证明失败会以 reject 表达。
 * @module tests/host/feed/proxy
 */

import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import http from 'node:http';
import { createServer as createHttpsServer } from 'node:https';
import net from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { deflateSync, gzipSync } from 'node:zlib';
import { afterEach, describe, expect, it } from 'vitest';
import { WebSocket, WebSocketServer } from 'ws';
import { createProxyFetch, createWebSocketAgent, decodeBody, parseProxyUrl } from '../../../src/host/feed/proxy.ts';
import { openProxiedSocket } from '../../../src/host/feed/proxy-socket.ts';

/**
 * 自签证书在测试时现生成。仓库里不放私钥,免得 secret scanning 把夹具当成泄露。
 * 握手成功与失败两条用例都关了证书校验,所以证书里不需要 SAN。
 */
let tlsFixture: { readonly key: string; readonly cert: string } | undefined;
function selfSignedTls(): { readonly key: string; readonly cert: string } {
  if (tlsFixture !== undefined) return tlsFixture;
  const dir = mkdtempSync(join(tmpdir(), 'dsh-invest-tls-'));
  try {
    execFileSync('openssl', [
      'req', '-x509', '-newkey', 'rsa:2048', '-nodes',
      '-keyout', join(dir, 'key.pem'),
      '-out', join(dir, 'cert.pem'),
      '-days', '1', '-subj', '/CN=localhost',
    ], { stdio: 'ignore' });
    tlsFixture = {
      key: readFileSync(join(dir, 'key.pem'), 'utf8'),
      cert: readFileSync(join(dir, 'cert.pem'), 'utf8'),
    };
    return tlsFixture;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** 一个本机回环服务器。 */
interface Server {
  readonly port: number;
  close(): Promise<void>;
}

/** 起一个监听随机端口的 TCP/HTTP 服务器。 */
function listen(server: net.Server | http.Server): Promise<Server> {
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const address = server.address() as net.AddressInfo;
      resolve({
        port: address.port,
        close: async () => {
          await new Promise<void>((done) => { server.close(() => { done(); }); });
        },
      });
    });
  });
}

/** 一个记录 CONNECT 行并转发到目标的代理。 */
interface Proxy extends Server {
  readonly connects: string[];
  readonly authorizations: Array<string | undefined>;
}

/**
 * 起一个 CONNECT 代理。
 * @param options.mode - `tunnel` 正常转发;`deny` 回 407;`hang` 不回话(超时用)。
 * @param options.extraHead - 非空时在 CONNECT 200 之后紧跟一段字节(模拟隧道残留)。
 * @param options.sniff - 是否记录 `proxy-authorization`。
 */
async function proxyServer(options: {
  readonly mode?: 'tunnel' | 'deny' | 'hang';
  readonly extraHead?: string;
} = {}): Promise<Proxy> {
  const connects: string[] = [];
  const authorizations: Array<string | undefined> = [];
  const sockets = new Set<net.Socket>();
  const server = net.createServer((socket) => {
    sockets.add(socket);
    socket.on('close', () => { sockets.delete(socket); });
    socket.once('data', (chunk) => {
      const head = chunk.toString('utf8');
      const lines = head.split('\r\n');
      const [line = ''] = lines;
      connects.push(line);
      const authorization = lines
        .map((one) => /^proxy-authorization:\s*(.*)$/i.exec(one))
        .find((match) => match !== null);
      authorizations.push(authorization?.[1]);
      if (options.mode === 'hang') return;
      if (options.mode === 'deny') {
        socket.end('HTTP/1.1 407 Proxy Authentication Required\r\n\r\n');
        return;
      }
      const authority = line.split(' ')[1] ?? '';
      const separator = authority.lastIndexOf(':');
      const host = authority.slice(0, separator);
      const port = Number(authority.slice(separator + 1));
      const upstream = net.connect(port, host, () => {
        socket.write(`HTTP/1.1 200 Connection Established\r\n\r\n${options.extraHead ?? ''}`);
        upstream.pipe(socket);
        socket.pipe(upstream);
      });
      // 两条 socket 都跟踪:目标侧的连接没人关的话,`server.close()` 会一直等着。
      sockets.add(upstream);
      upstream.on('close', () => { sockets.delete(upstream); });
      upstream.on('error', () => { socket.destroy(); });
    });
  });
  const { port, close } = await listen(server);
  return {
    port,
    connects,
    authorizations,
    close: async () => {
      for (const socket of sockets) socket.destroy();
      await close();
    },
  };
}

/** 起一个返回固定 JSON 的上游。 */
async function jsonTarget(status = 200, body: unknown = { ok: true }): Promise<Server> {
  return listen(http.createServer((request, response) => {
    let received = '';
    request.on('data', (chunk) => { received += String(chunk); });
    request.on('end', () => {
      response.writeHead(status, { 'content-type': 'application/json' });
      response.end(JSON.stringify({ body, method: request.method, received }));
    });
  }));
}

/** 读一次响应体。 */
async function bodyOf(response: { json(): Promise<unknown> }): Promise<unknown> {
  return response.json();
}

afterEach(() => {
  delete process.env['NODE_TLS_REJECT_UNAUTHORIZED'];
});

describe('parseProxyUrl', () => {
  it('http:// 地址:主机 + 端口', () => {
    expect(parseProxyUrl('http://127.0.0.1:7890')).toEqual({ host: '127.0.0.1', port: 7890 });
    expect(parseProxyUrl('  http://proxy.local:3128  ')).toEqual({ host: 'proxy.local', port: 3128 });
  });

  it('缺省端口是 80', () => {
    expect(parseProxyUrl('http://proxy.local')).toEqual({ host: 'proxy.local', port: 80 });
  });

  it('用户名/密码编成 Proxy-Authorization', () => {
    expect(parseProxyUrl('http://user:pa%20ss@127.0.0.1:8080')).toEqual({
      host: '127.0.0.1',
      port: 8080,
      authorization: `Basic ${btoa('user:pa ss')}`,
    });
  });

  it('IPv6 字面量去掉方括号(net.connect 要裸地址)', () => {
    expect(parseProxyUrl('http://[::1]:8080')).toEqual({ host: '::1', port: 8080 });
  });

  it('非 http:// / 非法 / 端口越界 → undefined(调用方回退直连)', () => {
    for (const raw of [
      'socks5://127.0.0.1:1080',
      'https://127.0.0.1:443',
      'not a url',
      '',
      'http://127.0.0.1:0',
      'http://127.0.0.1:70000',
      'http://:8080',
    ]) {
      expect(parseProxyUrl(raw), raw).toBeUndefined();
    }
  });
});

describe('createProxyFetch:HTTP 目标', () => {
  it('经代理 CONNECT 到上游,方法/头/体都到位', async () => {
    const target = await jsonTarget();
    const proxy = await proxyServer();
    try {
      const fetch = createProxyFetch(parseProxyUrl(`http://127.0.0.1:${proxy.port}`)!);
      const response = await fetch(`http://127.0.0.1:${target.port}/bars?symbol=BTC`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-test': 'yes' },
        body: '{"a":1}',
      });
      expect(response.status).toBe(200);
      expect(await bodyOf(response)).toEqual({
        body: { ok: true },
        method: 'POST',
        received: '{"a":1}',
      });
      // CONNECT 行用的是目标的 authority,不是代理的。
      expect(proxy.connects).toEqual([`CONNECT 127.0.0.1:${target.port} HTTP/1.1`]);
    } finally {
      await proxy.close();
      await target.close();
    }
  });

  it('二进制响应给原始字节：gzip 解压后不被 utf8 往返毁掉', async () => {
    /*
     * 官方 xls 走 binary 端口；代理响应以前只实现 text()/json()，二进制会被
     * 按 utf8 解码再编码，provider 拿到一份能解析但内容全错的文件。
     */
    const bytes = Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0x00, 0xff, 0x01, 0x02]);
    const target = await listen(http.createServer((_request, response) => {
      response.writeHead(200, {
        'content-type': 'application/vnd.ms-excel',
        'content-encoding': 'gzip',
      });
      response.end(gzipSync(bytes));
    }));
    const proxy = await proxyServer();
    try {
      const fetch = createProxyFetch(parseProxyUrl(`http://127.0.0.1:${proxy.port}`)!);
      const response = await fetch(`http://127.0.0.1:${target.port}/000300indicator.xls`);
      expect(new Uint8Array(await response.arrayBuffer())).toEqual(new Uint8Array(bytes));
    } finally {
      await proxy.close();
      await target.close();
    }
  });

  it('代理凭据出现在 Proxy-Authorization 里', async () => {
    const target = await jsonTarget();
    const proxy = await proxyServer();
    try {
      const fetch = createProxyFetch(parseProxyUrl(`http://user:secret@127.0.0.1:${proxy.port}`)!);
      await fetch(`http://127.0.0.1:${target.port}/`);
      expect(proxy.authorizations).toEqual([`Basic ${btoa('user:secret')}`]);
    } finally {
      await proxy.close();
      await target.close();
    }
  });

  it('CONNECT 不是 200 → 一句可读的 reject', async () => {
    const proxy = await proxyServer({ mode: 'deny' });
    try {
      const fetch = createProxyFetch(parseProxyUrl(`http://127.0.0.1:${proxy.port}`)!);
      await expect(fetch('http://example.test/')).rejects.toThrow(/代理拒绝 CONNECT\(HTTP 407\)/);
    } finally {
      await proxy.close();
    }
  });

  it('代理不可达 → reject(不挂住)', async () => {
    const probe = await proxyServer();
    const port = probe.port;
    await probe.close();
    const fetch = createProxyFetch(parseProxyUrl(`http://127.0.0.1:${port}`)!);
    await expect(fetch('http://example.test/')).rejects.toThrow();
  });

  it('等 CONNECT 时超时 → AbortError(由 createFetchJson 折成「超时」)', async () => {
    const proxy = await proxyServer({ mode: 'hang' });
    try {
      const fetch = createProxyFetch(parseProxyUrl(`http://127.0.0.1:${proxy.port}`)!);
      await expect(fetch('http://example.test/', { signal: AbortSignal.timeout(50) }))
        .rejects.toMatchObject({ name: 'AbortError' });
    } finally {
      await proxy.close();
    }
  });

  it('隧道通了但 TLS 握手挂住 → 信号仍然中止（不能永远 pending）', async () => {
    // 代理接受 CONNECT、转发到一个只 accept 不回 TLS 的目标：握手会一直等。
    const accepted = new Set<net.Socket>();
    const target = await listen(net.createServer((socket) => {
      accepted.add(socket);
      socket.on('close', () => { accepted.delete(socket); });
      socket.on('error', () => {});
    }));
    const proxy = await proxyServer();
    try {
      const fetch = createProxyFetch(parseProxyUrl(`http://127.0.0.1:${proxy.port}`)!);
      const started = Date.now();
      await expect(fetch(`https://127.0.0.1:${target.port}/`, { signal: AbortSignal.timeout(60) }))
        .rejects.toMatchObject({ name: 'AbortError' });
      expect(Date.now() - started).toBeLessThan(2_000);
    } finally {
      for (const socket of accepted) socket.destroy();
      await proxy.close();
      await target.close();
    }
  });

  it('隧道通了但目标立刻断开 → reject(不能留下一个永远 pending 的请求)', async () => {
    const target = await listen(net.createServer((socket) => { socket.destroy(); }));
    const proxy = await proxyServer();
    try {
      const fetch = createProxyFetch(parseProxyUrl(`http://127.0.0.1:${proxy.port}`)!);
      await expect(fetch(`http://127.0.0.1:${target.port}/`)).rejects.toThrow();
    } finally {
      await proxy.close();
      await target.close();
    }
  });

  it('响应中途断开 → reject(半份 JSON 不是「空数据」)', async () => {
    const target = await listen(net.createServer((socket) => {
      socket.once('data', () => {
        socket.write('HTTP/1.1 200 OK\r\ncontent-length: 100\r\n\r\n{"partial":');
        setTimeout(() => { socket.destroy(); }, 10);
      });
    }));
    const proxy = await proxyServer();
    try {
      const fetch = createProxyFetch(parseProxyUrl(`http://127.0.0.1:${proxy.port}`)!);
      await expect(fetch(`http://127.0.0.1:${target.port}/`)).rejects.toThrow();
    } finally {
      await proxy.close();
      await target.close();
    }
  });

  it('响应不是 JSON → json() reject(与直连时的「读不出 body」同义)', async () => {
    const target = await listen(http.createServer((_request, response) => {
      response.writeHead(200, { 'content-type': 'text/plain' });
      response.end('not json');
    }));
    const proxy = await proxyServer();
    try {
      const fetch = createProxyFetch(parseProxyUrl(`http://127.0.0.1:${proxy.port}`)!);
      const response = await fetch(`http://127.0.0.1:${target.port}/`);
      await expect(response.json()).rejects.toThrow();
    } finally {
      await proxy.close();
      await target.close();
    }
  });

});

describe('createProxyFetch:HTTPS 目标', () => {
  /** 自签证书夹具(IP SAN + localhost)。 */
  async function tlsTarget(): Promise<Server> {
    const { key, cert } = selfSignedTls();
    const server = createHttpsServer({ key, cert }, (request, response) => {
      response.writeHead(200, { 'content-type': 'application/json' });
      response.end(JSON.stringify({ secure: true, path: request.url }));
    });
    server.on('tlsClientError', () => { /* 握手失败是下面那条用例的断言对象 */ });
    return listen(server);
  }

  it('IP 目标:CONNECT 之后再做 TLS(不发 SNI)', async () => {
    const target = await tlsTarget();
    const proxy = await proxyServer();
    process.env['NODE_TLS_REJECT_UNAUTHORIZED'] = '0';
    try {
      const fetch = createProxyFetch(parseProxyUrl(`http://127.0.0.1:${proxy.port}`)!);
      const response = await fetch(`https://127.0.0.1:${target.port}/secure`);
      expect(response.status).toBe(200);
      expect(await bodyOf(response)).toEqual({ secure: true, path: '/secure' });
    } finally {
      await proxy.close();
      await target.close();
    }
  });

  it('域名目标:带上 SNI(RFC 6066 允许的写法)', async () => {
    const target = await tlsTarget();
    const proxy = await proxyServer();
    process.env['NODE_TLS_REJECT_UNAUTHORIZED'] = '0';
    try {
      const fetch = createProxyFetch(parseProxyUrl(`http://127.0.0.1:${proxy.port}`)!);
      const response = await fetch(`https://localhost:${target.port}/`);
      expect(response.status).toBe(200);
      expect(await bodyOf(response)).toEqual({ secure: true, path: '/' });
    } finally {
      await proxy.close();
      await target.close();
    }
  });

  it('证书校验失败 → reject(失败不能被吞成空数据)', async () => {
    const target = await tlsTarget();
    const proxy = await proxyServer();
    try {
      const fetch = createProxyFetch(parseProxyUrl(`http://127.0.0.1:${proxy.port}`)!);
      await expect(fetch(`https://127.0.0.1:${target.port}/`)).rejects.toThrow();
    } finally {
      await proxy.close();
      await target.close();
    }
  });

  it('HTTPS URL 走 443 缺省端口(CONNECT 行里能看到)', async () => {
    const proxy = await proxyServer({ mode: 'deny' });
    try {
      const fetch = createProxyFetch(parseProxyUrl(`http://127.0.0.1:${proxy.port}`)!);
      await expect(fetch('https://example.test/')).rejects.toThrow();
      expect(proxy.connects).toEqual(['CONNECT example.test:443 HTTP/1.1']);
    } finally {
      await proxy.close();
    }
  });
});


/** 起一个 echo WebSocket 目标；`secure` 时用同一份自签证书走 wss。 */
async function wsTarget(secure = false): Promise<Server> {
  let server: http.Server;
  if (secure) {
    const { key, cert } = selfSignedTls();
    server = createHttpsServer({ key, cert });
  } else {
    server = http.createServer();
  }
  const wss = new WebSocketServer({ server });
  wss.on('connection', (socket) => {
    socket.on('message', (data) => { socket.send(`echo:${String(data)}`); });
  });
  const listening = await listen(server);
  return {
    port: listening.port,
    close: async () => {
      for (const client of wss.clients) client.terminate();
      await new Promise<void>((resolve) => { wss.close(() => { resolve(); }); });
      await listening.close();
    },
  };
}

/** 发一句话并等 echo；超时按时失败，免得挂住用例。 */
function echoOnce(client: WebSocket, text: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => { reject(new Error('WebSocket 用例超时')); }, 5_000);
    client.on('open', () => { client.send(text); });
    client.on('message', (data) => {
      clearTimeout(timer);
      resolve(String(data));
    });
    client.on('error', (error) => {
      clearTimeout(timer);
      reject(error);
    });
  });
}

describe('WebSocket 经 HTTP 代理', () => {
  it('ws:// 目标经 CONNECT 隧道连通', async () => {
    const target = await wsTarget();
    const proxy = await proxyServer();
    try {
      const client = new WebSocket(`ws://127.0.0.1:${target.port}`, {
        agent: createWebSocketAgent(parseProxyUrl(`http://127.0.0.1:${proxy.port}`)!, false),
      });
      expect(await echoOnce(client, 'hi')).toBe('echo:hi');
      expect(proxy.connects).toEqual([`CONNECT 127.0.0.1:${target.port} HTTP/1.1`]);
      client.close();
    } finally {
      await proxy.close();
      await target.close();
    }
  });

  it('wss:// 目标：CONNECT 之后再做 TLS（自签证书只在这一条里放行）', async () => {
    const target = await wsTarget(true);
    const proxy = await proxyServer();
    process.env['NODE_TLS_REJECT_UNAUTHORIZED'] = '0';
    try {
      const client = new WebSocket(`wss://localhost:${target.port}`, {
        agent: createWebSocketAgent(parseProxyUrl(`http://127.0.0.1:${proxy.port}`)!, true),
      });
      expect(await echoOnce(client, 'secure')).toBe('echo:secure');
      expect(proxy.connects).toEqual([`CONNECT localhost:${target.port} HTTP/1.1`]);
      client.close();
    } finally {
      await proxy.close();
      await target.close();
    }
  });

  it('openProxiedSocket 的 wss 路径真的经代理发出 CONNECT', async () => {
    const target = await wsTarget(true);
    const proxy = await proxyServer();
    process.env['NODE_TLS_REJECT_UNAUTHORIZED'] = '0';
    try {
      const socket = openProxiedSocket(
        `wss://localhost:${target.port}`,
        { enabled: true, url: `http://127.0.0.1:${proxy.port}` },
        () => { /* 代理不可用才告警 */ },
      );
      const echoed = await new Promise<string>((resolve, reject) => {
        socket.onopen = () => { socket.send('proxied'); };
        socket.onmessage = (event) => { resolve(String(event.data)); };
        socket.onerror = (error) => { reject(error); };
      });
      expect(echoed).toBe('echo:proxied');
      expect(proxy.connects).toContain(`CONNECT localhost:${target.port} HTTP/1.1`);
      socket.close();
    } finally {
      await proxy.close();
      await target.close();
    }
  });

  it('openProxiedSocket 支持透传握手 headers（Sina WS 需要 Referer/Origin）', async () => {
    const server = http.createServer();
    const wss = new WebSocketServer({ server });
    const seen: Array<Record<string, unknown>> = [];
    wss.on('connection', (socket, request) => {
      seen.push(request.headers as Record<string, unknown>);
      socket.on('message', (data) => { socket.send(`echo:${String(data)}`); });
    });
    const listening = await listen(server);
    try {
      const socket = openProxiedSocket(
        `ws://127.0.0.1:${listening.port}`,
        { enabled: false, url: '' },
        () => { /* 直连不告警 */ },
        { referer: 'https://finance.sina.com.cn/', origin: 'https://finance.sina.com.cn' },
      );
      const echoed = await new Promise<string>((resolve, reject) => {
        socket.onopen = () => { socket.send('h'); };
        socket.onmessage = (event) => { resolve(String(event.data)); };
        socket.onerror = (error) => { reject(error); };
      });
      expect(echoed).toBe('echo:h');
      expect(seen[0]?.['referer']).toBe('https://finance.sina.com.cn/');
      expect(seen[0]?.['origin']).toBe('https://finance.sina.com.cn');
      socket.close();
    } finally {
      for (const client of wss.clients) client.terminate();
      await new Promise<void>((resolve) => { wss.close(() => { resolve(); }); });
      await listening.close();
    }
  });

  it('代理凭据进 Proxy-Authorization，与行情 HTTP 同一套规则', async () => {
    const target = await wsTarget();
    const proxy = await proxyServer();
    try {
      const client = new WebSocket(`ws://127.0.0.1:${target.port}`, {
        agent: createWebSocketAgent(parseProxyUrl(`http://user:pa%20ss@127.0.0.1:${proxy.port}`)!, false),
      });
      await echoOnce(client, 'auth');
      expect(proxy.authorizations[0]).toBe(`Basic ${btoa('user:pa ss')}`);
      client.close();
    } finally {
      await proxy.close();
      await target.close();
    }
  });

  it('代理拒绝 CONNECT 时连接失败，不假装连上', async () => {
    const target = await wsTarget();
    const proxy = await proxyServer({ mode: 'deny' });
    try {
      const client = new WebSocket(`ws://127.0.0.1:${target.port}`, {
        agent: createWebSocketAgent(parseProxyUrl(`http://127.0.0.1:${proxy.port}`)!, false),
      });
      const outcome = await new Promise<string>((resolve) => {
        const timer = setTimeout(() => { resolve('timeout'); }, 5_000);
        client.on('open', () => { clearTimeout(timer); resolve('open'); });
        client.on('error', () => { clearTimeout(timer); resolve('error'); });
        client.on('close', () => { clearTimeout(timer); resolve('close'); });
      });
      expect(outcome).not.toBe('open');
      client.terminate();
    } finally {
      await proxy.close();
      await target.close();
    }
  });
});


describe('decodeBody', () => {
  it('gzip 头就 gunzip', () => {
    const payload = Buffer.from(JSON.stringify({ symbols: [{ symbol: 'BTCUSDT' }] }));
    expect(decodeBody('gzip', gzipSync(payload))).toBe(payload.toString('utf8'));
  });

  it('deflate 头就 inflate', () => {
    expect(decodeBody('deflate', deflateSync(Buffer.from('[1,2,3]')))).toBe('[1,2,3]');
  });

  it('缺头或 identity 原样返回', () => {
    expect(decodeBody(undefined, Buffer.from('{"a":1}'))).toBe('{"a":1}');
    expect(decodeBody('identity', Buffer.from('{"a":1}'))).toBe('{"a":1}');
  });

  it('头说 gzip 但体不是 gzip:折成一句可重试的说明,而不是把 zlib 的错误冒出去', () => {
    expect(() => decodeBody('gzip', Buffer.from('not-gzip'))).toThrow(/解压失败/);
  });
});

describe('createProxyFetch 的压缩', () => {
  it('请求带 accept-encoding: gzip,响应按头解压', async () => {
    const seen: string[] = [];
    const payload = JSON.stringify({ symbols: Array.from({ length: 50 }, () => ({ symbol: 'BTCUSDT' })) });
    const target = await listen(http.createServer((request, response) => {
      seen.push(String(request.headers['accept-encoding'] ?? ''));
      const compressed = gzipSync(Buffer.from(payload));
      response.writeHead(200, {
        'content-type': 'application/json',
        'content-encoding': 'gzip',
        'content-length': String(compressed.length),
      });
      response.end(compressed);
    }));
    const proxy = await proxyServer();
    try {
      const fetch = createProxyFetch(parseProxyUrl(`http://127.0.0.1:${proxy.port}`)!);
      const response = await fetch(`http://127.0.0.1:${target.port}/fapi/v1/exchangeInfo`);
      expect(await response.text()).toBe(payload);
      expect(seen[0]).toContain('gzip');
      // 计的是解压后的长度:调用方拿到的是完整 JSON。
      expect(await response.json()).toMatchObject({ symbols: expect.any(Array) });
    } finally {
      await proxy.close();
      await target.close();
    }
  });

  it('调用方自己给了 accept-encoding 就不覆盖', async () => {
    const seen: string[] = [];
    const target = await listen(http.createServer((request, response) => {
      seen.push(String(request.headers['accept-encoding'] ?? ''));
      response.writeHead(200, { 'content-type': 'application/json' });
      response.end(JSON.stringify({ ok: true }));
    }));
    const proxy = await proxyServer();
    try {
      const fetch = createProxyFetch(parseProxyUrl(`http://127.0.0.1:${proxy.port}`)!);
      await fetch(`http://127.0.0.1:${target.port}/x`, { headers: { 'accept-encoding': 'identity' } });
      expect(seen[0]).toBe('identity');
    } finally {
      await proxy.close();
      await target.close();
    }
  });
});

describe('decodeBody 的边界', () => {
  it('空体不报错(204/304 或中间层改写了头)', () => {
    expect(decodeBody('gzip', Buffer.alloc(0))).toBe('');
  });

  it('多值编码取第一个(我们只要 gzip)', () => {
    const payload = Buffer.from('{"a":1}');
    expect(decodeBody('gzip, br', gzipSync(payload))).toBe('{"a":1}');
  });
});
