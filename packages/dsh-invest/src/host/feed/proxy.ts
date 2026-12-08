// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * HTTP 代理(只做 CONNECT 隧道)。
 *
 * ## 为什么不是 `https-proxy-agent`
 *
 * 这里的传输面只有「GET 一个 JSON」与「建一条 WebSocket」两种请求。一个依赖换来
 * 的是一条供应链与一个只在宿主侧生效的 `agent` 类型;而真正需要的部分(CONNECT
 * 之后把裸 socket 交给 Node 的 `http` 客户端/`ws`)是两个内置模块的组合。所以自己
 * 实现,并且把所有状态机交给 `node:http` —— 我们只负责「建立到目标的隧道」这一步。
 *
 * ## 只支持 `http://`
 *
 * HTTPS 代理(到代理本身是 TLS)与 SOCKS 都不在范围内:前者需要再叠一层信任配置,
 * 后者要另写协议。设置里填了非 `http://` 的值会解析失败,调用方据此回退到直连并
 * 告警 —— 而不是悄悄地把流量发去一个我们没实现的协议。
 *
 * ## 为什么请求也走 `http.request` 而不是自己拼 HTTP
 *
 * CONNECT 用一个 `http.request({ method: 'CONNECT' })` 发:Node 会把隧道里**多读**
 * 出来的字节交给我们(`'connect'` 事件的 `head`),这里面可能已经是目标服务器的
 * 第一段响应(代理与目标在同一台机器时很常见)。自己解析 CONNECT 响应就得自己
 * 处理那段残留,而处理错的表现是「偶尔第一次请求失败」。
 *
 * 之后的请求走 `http.request` + 一个只认这一条 socket 的 agent:即便目标是 https,
 * 此时 socket 已经是 TLS 层,明文 HTTP 写在上面即可。
 *
 * @module dsh-invest/host/feed/proxy
 */

import { Agent, request as httpRequest } from 'node:http';
import { gunzipSync, inflateSync } from 'node:zlib';
import { Agent as HttpsAgent } from 'node:https';
import { connect as netConnect, isIP, type Socket } from 'node:net';
import { connect as tlsConnect } from 'node:tls';
import type { FetchImpl, FetchJsonInit } from './index.ts';

/** 解析后的 HTTP 代理。 */
export interface ProxyEndpoint {
  readonly host: string;
  readonly port: number;
  /** 形如 `Basic base64(user:pass)`;没有凭据时缺席。 */
  readonly authorization?: string;
}

/**
 * 解析代理 URL。
 *
 * 只认 `http://`;SOCKS 与 https 代理返回 undefined(范围声明见文件头)。端口缺省
 * 80,与 `http://` 的语义一致。用户名/密码会编成 `Proxy-Authorization` 的值。
 * @param raw - 用户填的地址。
 * @returns 解析结果;不合规时 undefined(调用方回退直连,不抛错)。
 */
export function parseProxyUrl(raw: string): ProxyEndpoint | undefined {
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    return undefined;
  }
  if (url.protocol !== 'http:') return undefined;
  // IPv6 字面量在 URL 里带方括号,而 `net.connect` 要的是裸地址。
  const host = url.hostname.replace(/^\[/, '').replace(/\]$/, '');
  if (host === '') return undefined;
  const port = url.port === '' ? 80 : Number(url.port);
  if (!Number.isInteger(port) || port < 1 || port > 65_535) return undefined;
  if (url.username === '' && url.password === '') return { host, port };
  const credentials = `${decodeURIComponent(url.username)}:${decodeURIComponent(url.password)}`;
  return { host, port, authorization: `Basic ${btoa(credentials)}` };
}

/** 与 `openTunnel` 同形的取消错误:调用方按 `name` 区分中止与上游故障。 */
function abortError(message: string): Error {
  const error = new Error(message);
  error.name = 'AbortError';
  return error;
}

/**
 * 把 CONNECT 之后拿到的 socket 包成 TLS 客户端。
 *
 * `signal` 必须覆盖这一步：代理收了 CONNECT、却不转发目标时，握手会一直等；
 * 没有信号的话，调用方的超时只能盖住 CONNECT 与请求两段，整个读永远不返回。
 * @param socket - 已连通的隧道。
 * @param servername - 目标主机(IP 不发 SNI)。
 * @param signal - 中止信号；触发时销毁隧道并 reject。
 * @returns TLS 层 socket。
 */
function secureSocket(socket: Socket, servername: string, signal?: AbortSignal): Promise<Socket> {
  return new Promise((resolve, reject) => {
    const cleanup = (): void => { signal?.removeEventListener('abort', onAbort); };
    const onAbort = (): void => {
      cleanup();
      socket.destroy();
      reject(abortError('代理 TLS 握手被取消。'));
    };
    if (signal?.aborted === true) {
      onAbort();
      return;
    }
    signal?.addEventListener('abort', onAbort, { once: true });
    // 目标是 IP 时不能发 SNI(RFC 6066),Node 会警告并忽略 —— 这里直接不发。
    const options = isIP(servername) === 0 ? { socket, servername } : { socket };
    const secure = tlsConnect(options, () => {
      cleanup();
      resolve(secure);
    });
    secure.once('error', (error) => {
      cleanup();
      reject(error);
    });
  });
}

/**
 * 经代理建立到 `host:port` 的隧道。
 * @param proxy - 代理。
 * @param host - 目标主机。
 * @param port - 目标端口。
 * @param signal - 中止信号(超时用);由 `createFetchJson` 注入。
 * @returns 已连通的裸 socket。
 */
function openTunnel(
  proxy: ProxyEndpoint,
  host: string,
  port: number,
  signal?: AbortSignal,
): Promise<Socket> {
  /*
   * 不能走 `http.request`：宿主/环境可能设置 `NODE_USE_ENV_PROXY`，那会把「到
   * 配置代理的 CONNECT」再代理一次，真实代理永远收不到请求。直接 TCP 连代理，
   * 自己写 CONNECT。
   */
  return new Promise((resolve, reject) => {
    const authority = `${host}:${port}`;
    const socket = netConnect({ host: proxy.host, port: proxy.port });
    let buffer = Buffer.alloc(0);
    let settled = false;
    const fail = (error: Error): void => {
      if (settled) return;
      settled = true;
      socket.destroy();
      reject(error);
    };
    const onAbort = (): void => {
      const error = new Error('代理 CONNECT 被取消。');
      error.name = 'AbortError';
      fail(error);
    };
    signal?.addEventListener('abort', onAbort, { once: true });
    socket.once('error', fail);
    socket.once('close', () => { if (!settled) fail(new Error('代理连接提前关闭。')); });
    const onData = (chunk: Buffer): void => {
      buffer = Buffer.concat([buffer, chunk]);
      const end = buffer.indexOf('\r\n\r\n');
      if (end < 0) return;
      socket.off('data', onData);
      const head = buffer.subarray(0, end).toString('latin1');
      const status = Number(/^HTTP\/1\.[01] (\d{3})/i.exec(head)?.[1] ?? 0);
      if (status !== 200) {
        fail(new Error(`代理拒绝 CONNECT(HTTP ${String(status)})。`));
        return;
      }
      settled = true;
      signal?.removeEventListener('abort', onAbort);
      const rest = buffer.subarray(end + 4);
      if (rest.length > 0) socket.unshift(rest);
      resolve(socket);
    };
    socket.on('data', onData);
    socket.once('connect', () => {
      socket.write([
        `CONNECT ${authority} HTTP/1.1`,
        `Host: ${authority}`,
        ...(proxy.authorization === undefined ? [] : [`Proxy-Authorization: ${proxy.authorization}`]),
        '', '',
      ].join('\r\n'));
    });
  });
}

/** 只认一条已连通的 socket 的 agent:`http` 客户端因此不会另拨一条连接。 */
function oneShotAgent(socket: Socket): Agent {
  const agent = new Agent({ keepAlive: false, maxSockets: 1 });
  (agent as unknown as {
    createConnection: (
      options: unknown,
      callback: (error: Error | null, socket?: Socket) => void,
    ) => void;
  }).createConnection = (_options, callback) => { callback(null, socket); };
  return agent;
}

/**
 * 请求头里没有 `accept-encoding` 时补上 `gzip`。
 * @param headers - 调用方给的头。
 * @returns 原头或补过的新头。
 */
function withAcceptEncoding(headers: Record<string, string>): Record<string, string> {
  const has = Object.keys(headers).some((name) => name.toLowerCase() === 'accept-encoding');
  return has ? headers : { ...headers, 'accept-encoding': 'gzip' };
}

/**
 * 按 `content-encoding` 解出**原始字节**。
 *
 * **只认头,不猜体**:头说 gzip 就 gunzip,不说就原样返回。头与实际不符(中间层
 * 改写、半截响应)时抛一句可重试的说明 —— zlib 的 `Z_DATA_ERROR` 对调用方毫无意义。
 * 二进制(官方 xls)必须走这条:先按 utf8 解码再编码会把字节毁掉。
 * @param encoding - 响应头里的 `content-encoding`。
 * @param payload - 原始字节。
 * @returns 解压后的字节。
 */
export function decodeBytes(encoding: string | undefined, payload: Buffer): Buffer {
  /*
   * 空体不是错误:204/304 本来没有 body,中间层也可能把 gzip 头留在一条空响应上。
   * 在这里抛「解压失败」会把一次成功的读变成错误。
   */
  if (payload.length === 0) return Buffer.alloc(0);
  // 多值编码(`gzip, br`)取第一个:我们请求的只有 gzip,剩下的不是我们谈下来的。
  const value = ((encoding ?? '').trim().toLowerCase().split(',')[0] ?? '').trim();
  if (value === '' || value === 'identity') return payload;
  try {
    if (value === 'gzip' || value === 'x-gzip') return gunzipSync(payload);
    if (value === 'deflate') return inflateSync(payload);
  } catch {
    throw new Error(`上游响应解压失败(${value}),已丢弃这次读取,请稍后重试。`);
  }
  // 没要过的编码(例如 br):如实说不知道,而不是把二进制当文本喂给 JSON.parse。
  throw new Error(`上游响应用了不支持的压缩编码(${value})。`);
}

/**
 * 按 `content-encoding` 解出文本。
 *
 * **只认头,不猜体**:头说 gzip 就 gunzip,不说就原样当文本。头与实际不符(中间层
 * 改写、半截响应)时抛一句可重试的说明 —— zlib 的 `Z_DATA_ERROR` 对调用方毫无意义。
 * @param encoding - 响应头里的 `content-encoding`。
 * @param payload - 原始字节。
 * @returns 解码后的文本。
 */
export function decodeBody(encoding: string | undefined, payload: Buffer): string {
  return decodeBytes(encoding, payload).toString('utf8');
}

/**
 * 在已连通的 socket 上发一次 HTTP 请求。
 * @param socket - 隧道(https 目标时已是 TLS)。
 * @param target - 目标 URL。
 * @param init - 方法/头/体。
 * @returns 与 `fetch` 同形的响应。
 */
function requestOver(
  socket: Socket,
  target: URL,
  init: FetchJsonInit & { signal?: AbortSignal },
): Promise<ProxyResponse> {
  return new Promise((resolve, reject) => {
    const agent = oneShotAgent(socket);
    const secure = target.protocol === 'https:';
    const request = httpRequest({
      method: init.method ?? 'GET',
      host: target.hostname,
      port: target.port === '' ? (secure ? 443 : 80) : Number(target.port),
      path: `${target.pathname}${target.search}`,
      /*
       * 主动要 gzip。直连时 undici 的 `fetch` 自己带这个头并自己解压,而这条隧道
       * 是我们自己拿 `http.request` 写的 —— 不给头,上游就回**未压缩**实体。
       * 实测:`/fapi/v1/exchangeInfo` 不压缩是 1.17 MB / 67 秒,压缩后 52 KB / 2.9 秒
       * (同一代理节点)。调用方显式给了就尊重它,不覆盖。
       */
      headers: withAcceptEncoding({ ...init.headers, host: target.host }),
      agent,
      ...(init.signal === undefined ? {} : { signal: init.signal }),
    }, (response) => {
      const chunks: Buffer[] = [];
      // 不设 encoding:gzip 是二进制,按 utf8 解码会在解压前就把字节毁掉。
      response.on('data', (chunk: Buffer) => { chunks.push(chunk); });
      response.on('end', () => {
        agent.destroy();
        const status = response.statusCode ?? 0;
        const encoding = response.headers['content-encoding'];
        const payload = Buffer.concat(chunks);
        resolve({
          ok: status >= 200 && status < 300,
          status,
          text: async () => decodeBody(encoding, payload),
          /*
           * 二进制体(xls/xlsx/GBK HTML)必须给原始字节:先 utf8 解码再编码会把字节
           * 毁掉,provider 拿到的是能解析但内容全错的文件。
           */
          arrayBuffer: async () => {
            const bytes = decodeBytes(encoding, payload);
            return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
          },
          // 解析失败由调用方(createFetchJson)折成「读不出 body」,与直连时的语义一致。
          json: async () => JSON.parse(decodeBody(encoding, payload)),
        });
      });
      response.on('error', (error) => {
        agent.destroy();
        reject(error);
      });
    });
    request.on('error', (error) => {
      agent.destroy();
      reject(error);
    });
    if (init.body !== undefined) request.write(init.body);
    request.end();
  });
}

/**
 * 经代理的一次响应。
 *
 * 比 `fetch` 少的只是流式 body 与 header:这里的消费者要么读 JSON(行情),要么
 * 读一小段纯文本(出口 IP),两种都装得下。`ok` 是给出口 IP 探测这类「按状态码
 * 分流」的调用方用的 —— 只给 `status` 会让每个调用方各写一遍 `>= 200 && < 300`。
 */
export interface ProxyResponse {
  readonly ok: boolean;
  readonly status: number;
  text(): Promise<string>;
  /** 解压后的原始字节；二进制文件(xls/xlsx)必须走它。 */
  arrayBuffer(): Promise<ArrayBuffer>;
  json(): Promise<unknown>;
}

/**
 * 造一个经 HTTP 代理建 WebSocket 连接的 agent。
 *
 * `ws` 把 `agent` 原样交给 `http.request` / `https.request`,所以只要把
 * `createConnection` 换成「先 CONNECT 隧道、再(必要时代理侧 TLS)」,WebSocket
 * 就走与行情 HTTP **同一条**代理规则(含 `Proxy-Authorization`),不需要第二个
 * 代理配置、也不需要 `https-proxy-agent`。
 *
 * 回调式而不是返回 socket:CONNECT 与 TLS 都是异步的,而 Node 的 Agent 允许
 * `createConnection(options, callback)` 这种写法;返回一个还没连通的 socket 会
 * 让 `ws` 在错误的时机发握手。
 * @param proxy - 已解析的代理。
 * @param secure - 目标是 `wss:`(需要再叠一层 TLS)。
 * @returns 给 `ws` 的 `agent` 选项。
 */
/**
 * 建一条到目标的代理隧道；`secure` 时在隧道上再做 TLS。
 * 供 `ws` 的 `createConnection` 使用（ws 8 不经过自定义 Agent 的 createConnection）。
 */
export function openProxiedTunnel(
  proxy: ProxyEndpoint,
  host: string,
  port: number,
  secure: boolean,
  servername?: string,
): Promise<Socket> {
  return openTunnel(proxy, host, port).then((socket) => secure
    ? secureSocket(socket, servername ?? host)
    : socket);
}

export function createWebSocketAgent(proxy: ProxyEndpoint, secure: boolean): Agent {
  const agent = secure ? new HttpsAgent({ keepAlive: false }) : new Agent({ keepAlive: false });
  (agent as unknown as {
    createConnection: (
      options: {
        readonly host?: string;
        readonly hostname?: string;
        readonly port?: number | string;
        readonly servername?: string;
      },
      callback: (error: Error | null, socket?: Socket) => void,
    ) => void;
  }).createConnection = (options, callback) => {
    const host = options.host ?? options.hostname ?? '';
    const port = Number(options.port ?? (secure ? 443 : 80));
    if (host === '') {
      callback(new Error('代理 WebSocket 缺少目标主机。'));
      return;
    }
    void openTunnel(proxy, host, port).then(
      (socket) => {
        if (!secure) {
          callback(null, socket);
          return;
        }
        void secureSocket(socket, options.servername ?? host).then(
          (tls) => callback(null, tls),
          (error: unknown) => {
            socket.destroy();
            callback(error instanceof Error ? error : new Error(String(error)));
          },
        );
      },
      (error: unknown) => {
        callback(error instanceof Error ? error : new Error(String(error)));
      },
    );
  };
  return agent;
}

/**
 * 造一个经 HTTP 代理出站的 `fetch` 替身。
 *
 * 契约与全局 `fetch` 对齐到这里需要的部分:`ok` / `status` / `text()` / `json()`。
 * 失败以 reject 表达(网络、代理拒绝、TLS),由 `createFetchJson` 统一折成一句
 * 可读的话。
 * @param proxy - 已解析的代理。
 * @returns 可注入 `createFetchJson` 或出口 IP 探测的读取面。
 */
export function createProxyFetch(proxy: ProxyEndpoint): (url: string, init?: FetchJsonInit & { signal?: AbortSignal }) => Promise<ProxyResponse> {
  return async (url: string, init: (FetchJsonInit & { signal?: AbortSignal }) = {}) => {
    const target = new URL(url);
    const port = target.port === ''
      ? (target.protocol === 'https:' ? 443 : 80)
      : Number(target.port);
    const raw = await openTunnel(proxy, target.hostname, port, init.signal);
    const socket = target.protocol === 'https:' ? await secureSocket(raw, target.hostname, init.signal) : raw;
    try {
      return await requestOver(socket, target, init);
    } finally {
      // 隧道只服务这一次请求:连接池在这里没有收益,留着只会让代理侧挂住。
      socket.destroy();
    }
  };
}
