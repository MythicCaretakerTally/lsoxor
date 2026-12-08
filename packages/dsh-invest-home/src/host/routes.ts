/**
 * `/dsh-invest-home/*` 的 HTTP 面:一次性的**写**、健康面与只给诊断的读。
 *
 * 页面读布局走的是 `dsh-invest-home:layout` 控制 dataset(WS),**不**轮询这里;所以
 * 这里只有四条:
 *
 *  · `PUT  /layout`       ← UI 保存 / curl;`{baseRevision?,order?,cards?}` → 快照
 *  · `POST /reset`        ← 恢复默认(兼容 Spec A.1 的 `/layout/reset`)
 *  · `GET  /health`       ← Spec §8.9:`{db, exists, revision, cards, controlDataset, unavailable?}`
 *  · `GET  /layout`       ← 只给诊断/curl,返回整份快照(布局行 + joined 目录)
 *
 * 前缀路由**必须答满**:webServer 的 prefix handler 不看返回值,谁都不写响应就是挂住
 * 连接。所以前缀下不认识的路径在这里回 404(而不是 `false`);`false` 只留给前缀之外
 * 的路径 —— 而载体把前缀剥掉之后交给我们的相对路径,由 `src/index.ts` 的包装器兜底 404。
 *
 * ## 门与上限
 *
 * 本机判据**复制**核心的取值而不是 import:核心的入口依赖本包(反向 import 会成环),
 * 而「本机」这件事只有一个定义。读不到 `remoteAddress` 时拒绝 —— 不做「读不到就放行」
 * 的降级。请求体上限 64 KiB:一份布局只有几十个 id,超过它的请求不可能是布局。
 *
 * ## 失败码
 *
 * `bad-args`→400、`stale-revision`→409(带当前 revision)、存储不可用/未知写失败→503、
 * 超限→413。505/404 这类「路径或方法不是我的」不走这里:前者由宿主兜,后者回 405。
 *
 * @module dsh-invest-home/host/routes
 */

import { existsSync } from 'node:fs';
import { layoutPatchOf, layoutResetArgsOf } from './actions.ts';
import type { HomeBoard } from '../shared/boards.ts';
import { DEFAULT_HOME_BOARD, HOME_BOARDS, homeBoardOf } from '../shared/boards.ts';
import type { HomeLayoutSnapshot, InvestHomeCardsService } from './registry.ts';

/** 本插件在宿主路由表里的前缀(与 `src/index.ts` 的 `name` 一致,改它等于换接口)。 */
export const HOME_ROUTE_PREFIX = '/dsh-invest-home';

/** 请求体硬上限。布局是几十个 id,64 KiB 已经远超真实需要。 */
export const HOME_BODY_LIMIT = 64 * 1024;

/**
 * 卡片缓存写回的请求体上限。
 *
 * 单条载荷上限 256 KiB、一次最多 8 条,理论上限 2 MiB;这里给同样的硬顶,既不放任
 * 客户端把整页数据无限塞进来,也不因为一份多卡快照就回 413。
 */
export const HOME_CACHE_BODY_LIMIT = 2 * 1024 * 1024;

/** 请求的最小面(宿主 handler 的入参兼容)。 */
export interface HomeRouteRequest {
  readonly method?: string;
  readonly url?: string;
  readonly headers?: Readonly<Record<string, string | readonly string[] | undefined>>;
  /** 本机门的判据;读不到时按「不是本机」处理。 */
  readonly socket?: { readonly remoteAddress?: string };
  on?(event: string, listener: (...args: unknown[]) => void): unknown;
  destroy?(): void;
}

/** 响应的最小面。 */
export interface HomeRouteResponse {
  statusCode: number;
  setHeader(name: string, value: string): void;
  end(body?: string): void;
}

/** 这条路由要的依赖;路由自己不建服务。 */
export interface HomeRouteDeps {
  /** 宿主卡片服务。 */
  readonly service: InvestHomeCardsService;
  /** 布局库文件的绝对路径(健康面要如实报它在哪、在不在)。 */
  readonly dbFile: string;
  /** 布局控制 dataset 是否已经注册成功(`invest.provideDataset` 的那一次)。 */
  readonly controlDataset: boolean;
  /** 诊断出口(目前只用于请求体读取失败这类不该静默的事);缺省静默。 */
  readonly warn?: (message: string) => void;
}

/** 认领的路径。别的路径一律返回 `false`,不写响应。 */
const KNOWN_PATHS = new Set(['/layout', '/layout/reset', '/reset', '/health']);

/** 请求体读取的四种结论。`none` = 这条请求根本没有流(测试替身/无体 GET)。 */
type BodyResult =
  | { readonly status: 'ok'; readonly text: string }
  | { readonly status: 'none' }
  | { readonly status: 'too-large' }
  | { readonly status: 'unreadable' };

/**
 * 本机判据(与核心 `src/index.ts` 的 `isLoopback` 同一份取值)。
 * @param req - 请求面。
 * @returns 来自本机时为 true。
 */
function isLoopback(req: HomeRouteRequest): boolean {
  const address = req.socket?.remoteAddress ?? '';
  return address === '127.0.0.1'
    || address === '::1'
    || address === '::ffff:127.0.0.1'
    || address === '::ffff:7f00:1';
}

/** 请求 url 的路径部分(不含 query)。 */
function pathOf(raw: string | undefined): string {
  const path = (raw ?? '/').split('?')[0] ?? '';
  return path === '' ? '/' : path;
}

/**
 * 这条请求是不是落在本插件的前缀下。
 *
 * 前缀用整段比较:`/dsh-invest-home-other` 不会被误认成我们的路径。
 * @param raw - `req.url`。
 * @returns 严格等于前缀或以 `前缀/` 开头时为 true。
 */
function isUnderPrefix(raw: string | undefined): boolean {
  const path = pathOf(raw);
  return path === HOME_ROUTE_PREFIX || path.startsWith(`${HOME_ROUTE_PREFIX}/`);
}

/**
 * 把请求 url 归一到本插件前缀之后的路径。
 *
 * 载体两种形态都给过:相对路径(`/layout`,宿主已按前缀派发)与含前缀的全路径(带
 * query)。两者都要认,否则「有的宿主能保存、有的 404」。
 * @param raw - `req.url`。
 * @returns 归一后的路径(不含 query);空路径是 `/`。
 */
function routeOf(raw: string | undefined): string {
  const path = pathOf(raw);
  const relative = path === HOME_ROUTE_PREFIX
    ? ''
    : path.startsWith(`${HOME_ROUTE_PREFIX}/`)
      ? path.slice(HOME_ROUTE_PREFIX.length)
      : path;
  return relative === '' ? '/' : relative;
}

/** 写一个 JSON 响应。HEAD 回同样的头、不写 body。 */
function write(req: HomeRouteRequest, res: HomeRouteResponse, status: number, payload: unknown): void {
  res.statusCode = status;
  res.setHeader('content-type', 'application/json; charset=utf-8');
  // 布局是活偏好:中间层缓存一份旧布局,表现就是「保存了没生效」。
  res.setHeader('cache-control', 'no-store');
  if ((req.method ?? 'GET').toUpperCase() === 'HEAD') {
    res.end();
    return;
  }
  res.end(JSON.stringify(payload));
}

/** 失败信封:与 Spec A.1 一致,调用方只按 `code` 分支。 */
function fail(
  req: HomeRouteRequest,
  res: HomeRouteResponse,
  status: number,
  code: string,
  message: string,
  revision?: number,
): void {
  write(req, res, status, {
    ok: false,
    code,
    message,
    ...(revision === undefined ? {} : { revision }),
  });
}

/**
 * 回一条 404 —— 前缀下不认识的路径、以及包装器兜底都走这里,JSON/头的形状只有一份。
 * @param req - 请求(决定 HEAD 是否写 body)。
 * @param res - 响应。
 */
export function writeHomeNotFound(req: HomeRouteRequest, res: HomeRouteResponse): void {
  write(req, res, 404, { ok: false, code: 'not-found', message: '没有这条 dsh-invest-home 路由。' });
}

/** 服务/DB 抛的东西 → HTTP 状态与码。 */
function failureOf(error: unknown): { readonly status: number; readonly code: string; readonly revision?: number } {
  const coded = error as { code?: unknown; revision?: unknown } | null | undefined;
  const revision = coded?.revision;
  if (coded?.code === 'stale-revision') {
    return {
      status: 409,
      code: 'stale-revision',
      ...(typeof revision === 'number' ? { revision } : {}),
    };
  }
  if (coded?.code === 'bad-args') return { status: 400, code: 'bad-args' };
  return { status: 503, code: 'storage-unavailable' };
}

/** 读请求体,带硬上限。 */
function readBody(req: HomeRouteRequest, limit: number = HOME_BODY_LIMIT): Promise<BodyResult> {
  if (typeof req.on !== 'function') return Promise.resolve({ status: 'none' });
  const on = req.on.bind(req);
  return new Promise((resolve) => {
    const chunks: Uint8Array[] = [];
    let size = 0;
    let settled = false;
    const settle = (result: BodyResult): void => {
      if (settled) return;
      settled = true;
      resolve(result);
    };
    on('data', (chunk: unknown) => {
      // 判过超限以后不再攒内存:剩下的块照收(让连接能结束)但直接丢掉。
      if (settled) return;
      const bytes = chunk instanceof Uint8Array
        ? chunk
        : new TextEncoder().encode(typeof chunk === 'string' ? chunk : String(chunk));
      size += bytes.byteLength;
      if (size > limit) {
        // 已经超了就别再攒内存;余下的块照收但丢弃(settled 之后不再进 chunks)。
        settle({ status: 'too-large' });
        return;
      }
      chunks.push(bytes);
    });
    on('end', () => {
      const merged = new Uint8Array(size);
      let offset = 0;
      for (const chunk of chunks) {
        merged.set(chunk, offset);
        offset += chunk.byteLength;
      }
      settle({ status: 'ok', text: new TextDecoder().decode(merged) });
    });
    on('error', () => { settle({ status: 'unreadable' }); });
    on('aborted', () => { settle({ status: 'unreadable' }); });
  });
}

/** 解析一个 JSON 对象请求体;空体在容许时给 `undefined`。 */
function parseBody(
  body: Extract<BodyResult, { status: 'ok' }>,
  allowEmpty: boolean,
): { readonly ok: true; readonly value: unknown } | { readonly ok: false } {
  const text = body.text.trim();
  if (text === '') return allowEmpty ? { ok: true, value: {} } : { ok: false };
  try {
    return { ok: true, value: JSON.parse(text) as unknown };
  } catch {
    return { ok: false };
  }
}

/** 快照 → 诊断载荷(与 Spec A.1 同形,多一个 `board`)。 */
function diagnosticOf(snapshot: HomeLayoutSnapshot): unknown {
  return {
    board: snapshot.board,
    revision: snapshot.revision,
    persisted: snapshot.persisted,
    status: snapshot.status,
    cards: snapshot.cards,
    catalog: snapshot.catalog,
  };
}

/**
 * 从查询串读 `board`(GET / 恢复默认用;写路径优先读请求体)。
 *
 * 缺省返回 `undefined`(按发现页)。给了但认不出是 `bad-args`,不静默当缺省 ——
 * 拼错一个 board 却看到「保存成功」比 400 糟得多。
 * @param raw - `req.url`。
 * @returns 合法面/缺省,或 `null` 表示参数非法。
 */
function boardOfQuery(raw: string | undefined): HomeBoard | undefined | null {
  const query = (raw ?? '').split('?')[1] ?? '';
  const value = new URLSearchParams(query).get('board');
  if (value === null || value === '') return undefined;
  return homeBoardOf(value) ?? null;
}

/**
 * 处理 `/dsh-invest-home/*`。
 * @param req - 请求。
 * @param res - 响应。
 * @param deps - 卡片服务。
 * @returns 是否已处理;不是本插件的路径时 `false`,且不写响应。
 */
export async function handleHomeRoute(
  req: HomeRouteRequest,
  res: HomeRouteResponse,
  deps: HomeRouteDeps,
): Promise<boolean> {
  const route = routeOf(req.url);
  const known = KNOWN_PATHS.has(route);
  // 前缀之外的路径不认领(宿主还有别的插件);前缀之下一律答满,见文件头。
  if (!known && !isUnderPrefix(req.url)) return false;

  // 门在最前面:连「这个方法支不支持」「这个路径在不在」都不该告诉非本机调用方。
  if (!isLoopback(req)) {
    fail(req, res, 403, 'forbidden', 'dsh-invest-home 路由只允许本机访问。');
    return true;
  }
  if (!known) {
    writeHomeNotFound(req, res);
    return true;
  }
  const method = (req.method ?? 'GET').toUpperCase();
  if ((method === 'POST' || method === 'PUT' || method === 'PATCH') && !isJsonRequest(req)) {
    fail(req, res, 415, 'unsupported-media-type', '只接受 application/json。');
    return true;
  }
  const allow = (methods: readonly string[]): void => {
    res.setHeader('allow', methods.join(', '));
  };

  if (route === '/health') {
    if (method !== 'GET' && method !== 'HEAD') {
      allow(['GET', 'HEAD']);
      fail(req, res, 405, 'method-not-allowed', '只支持 GET / HEAD。');
      return true;
    }
    try {
      const snapshots = await Promise.all(HOME_BOARDS.map(async (board) => ({
        board,
        snapshot: await deps.service.readLayout(board),
      })));
      /*
       * 坏库是**健康面要如实报出来的状态**,不是 503:读路径本身没抛,服务给了默认视图 +
       * `status: 'unavailable'`。503 只留给「读都读不了」(库已释放这类)。
       */
      const discover = snapshots.find((one) => one.board === DEFAULT_HOME_BOARD)?.snapshot;
      const unavailable = snapshots.find((one) => one.snapshot.status === 'unavailable')
        ?.snapshot.detail ?? undefined;
      write(req, res, 200, {
        ok: true,
        data: {
          db: deps.dbFile,
          exists: existsSync(deps.dbFile),
          // 旧字段 = 发现页;多面版本另给 `boards`,旧读法不会因为多了热榜而变。
          revision: discover?.revision ?? 0,
          // 行本身在 `GET /layout` 里;健康面只要一个低基数计数。
          cards: discover?.cards.length ?? 0,
          boards: snapshots.map(({ board, snapshot }) => ({
            board,
            revision: snapshot.revision,
            cards: snapshot.cards.length,
            status: snapshot.status,
          })),
          controlDataset: deps.controlDataset,
          ...(unavailable === undefined ? {} : { unavailable }),
        },
      });
    } catch (error) {
      const failure = failureOf(error);
      fail(req, res, failure.status, failure.code, '读不到布局状态。');
    }
    return true;
  }

  if (route === '/layout') {
    const board = boardOfQuery(req.url);
    if (board === null) {
      fail(req, res, 400, 'bad-args', "board 只允许 'discover'。");
      return true;
    }
    if (method === 'GET' || method === 'HEAD') {
      try {
        write(req, res, 200, { ok: true, data: diagnosticOf(await deps.service.readLayout(board)) });
      } catch (error) {
        const failure = failureOf(error);
        fail(req, res, failure.status, failure.code, '读不到布局。');
      }
      return true;
    }
    if (method !== 'PUT') {
      allow(['GET', 'HEAD', 'PUT']);
      fail(req, res, 405, 'method-not-allowed', '读用 GET/HEAD,写用 PUT。');
      return true;
    }
    const body = await readBody(req);
    if (body.status === 'too-large') {
      fail(req, res, 413, 'payload-too-large', '请求体超过 64 KiB。');
      return true;
    }
    if (body.status !== 'ok') {
      deps.warn?.('home routes: PUT /layout 的请求体读不出来(连接中断,或没有 body)');
      fail(req, res, 400, 'bad-args', '请求体读不出来(连接中断,或没有 body)。');
      return true;
    }
    const parsed = parseBody(body, false);
    if (!parsed.ok) {
      fail(req, res, 400, 'bad-args', '请求体必须是一个 JSON 对象。');
      return true;
    }
    try {
      const parsedPatch = layoutPatchOf(parsed.value);
      const patch = board !== undefined && parsedPatch.board === undefined
        ? { ...parsedPatch, board }
        : parsedPatch;
      const snapshot = await deps.service.setLayout(patch);
      write(req, res, 200, { ok: true, data: diagnosticOf(snapshot) });
    } catch (error) {
      const failure = failureOf(error);
      fail(req, res, failure.status, failure.code, errorMessage(error), failure.revision);
    }
    return true;
  }

  // `/reset` 与 `/layout/reset`:同一个处理,两条路径(Spec A.1 与计划各写了一种)。
  if (method !== 'POST') {
    allow(['POST']);
    fail(req, res, 405, 'method-not-allowed', '只接受 POST。');
    return true;
  }
  const body = await readBody(req);
  if (body.status === 'too-large') {
    fail(req, res, 413, 'payload-too-large', '请求体超过 64 KiB。');
    return true;
  }
  if (body.status === 'unreadable') {
    deps.warn?.('home routes: POST reset 的请求体读不出来(连接中断)');
    fail(req, res, 400, 'bad-args', '请求体读不出来(连接中断)。');
    return true;
  }
  const parsed = body.status === 'none'
    ? { ok: true as const, value: {} }
    : parseBody(body, true);
  if (!parsed.ok) {
    fail(req, res, 400, 'bad-args', '请求体必须是 JSON 对象 { baseRevision? }。');
    return true;
  }
  try {
    const { baseRevision, board: bodyBoard } = layoutResetArgsOf(parsed.value);
    const queryBoard = boardOfQuery(req.url);
    if (queryBoard === null) {
      fail(req, res, 400, 'bad-args', "board 只允许 'discover'。");
      return true;
    }
    const snapshot = await deps.service.resetLayout(baseRevision, bodyBoard ?? queryBoard);
    write(req, res, 200, { ok: true, data: diagnosticOf(snapshot) });
  } catch (error) {
    const failure = failureOf(error);
    fail(req, res, failure.status, failure.code, errorMessage(error), failure.revision);
  }
  return true;
}

function isJsonRequest(req: HomeRouteRequest): boolean {
  const raw = req.headers?.['content-type'];
  const value = Array.isArray(raw) ? raw[0] : raw;
  if (value === undefined || value.trim() === '') return true;
  return /^application\/json(?:\s*;|$)/iu.test(value.trim());
}

/** 人话消息:带上原错误,诊断时不必再去翻日志。 */
function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
