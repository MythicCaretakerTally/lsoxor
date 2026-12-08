// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
import type { ActionResult, EndpointRecord, InvestActionInfo } from 'dsh-invest';

/**
 * CLI 与会话宿主之间的 HTTP 客户端。
 *
 * 这一层只认识三件事：wire 路径、令牌头、`HostError` 的四种失败。业务失败是
 * 返回值（`ActionResult`），**不是**异常 —— 只有"根本没走完这一次 HTTP"才抛。
 *
 * 契约版本在这里重述成 `CLI_API_MAJOR` 而不是 import 核心的值：值 import 会把
 * 整个核心拖进 CLI 的运行期依赖。一致性由 `tests/contract.spec.ts` 钉住。
 */

/**
 * CLI 认识的宿主能力面主版本。主版本不同就拒绝连接：让一个只认识旧字段的客户端
 * 去调新宿主，失败会伪装成业务错误，实际原因却是契约。
 */
export const CLI_API_MAJOR = 1;

/** 插件路由前缀。端点记录里的 `origin` 是 webServer 的根，路由挂在它下面。 */
const ROUTE_PREFIX = '/dsh-invest';

/**
 * 单次请求的默认上限（毫秒）。
 *
 * `--timeout` 没给时用它：没有上限的话，一个卡住的宿主（进程还在、但永远不回
 * 响应）会把整条命令挂死 —— 而帮助里早就写着 `--timeout` 是「请求的超时」。
 * 动作自己要多久由动作声明的 `timeoutMs` 决定（见 {@link effectiveActionTimeout}）：
 * 一个 60s 的压实动作被 30s 的传输兜底掐断，会把"还在跑"说成"连不上"。这里只负责
 * 没有动作可问时的那个下限。
 */
export const DEFAULT_REQUEST_TIMEOUT_MS = 30_000;

/** 拿到宿主的三种方式 + CLI 自己起的那个。 */
export type HostMode = 'url' | 'env' | 'file' | 'spawned';

/** 一次连接的全部身份：地址、令牌、来源。`record` 只在从磁盘发现时存在。 */
export interface HostConnection {
  origin: string;
  token: string;
  mode: HostMode;
  record?: EndpointRecord;
}

/** `GET /actions` 的响应形状。`actions` 已经由宿主过滤成 host 侧。 */
export interface HostManifest {
  apiVersion: number;
  host: { version: string; build: string };
  actions: readonly InvestActionInfo[];
}

/** CLI 对宿主能力的全部要求。进程内后端以后可以换一个实现。 */
export interface HostClient {
  listActions(): Promise<HostManifest>;
  dispatch(
    name: string,
    args: Readonly<Record<string, unknown>>,
    ctx: { cwd: string; sessionId?: string },
    /** 本次调用的传输上限；省略时用连接级的那个。 */
    options?: { timeoutMs?: number },
  ): Promise<ActionResult>;
  health(): Promise<Record<string, unknown>>;
  close(): Promise<void>;
}

export type HostErrorKind = 'unreachable' | 'auth' | 'incompatible' | 'http';

/** 一次 HTTP 没能走完的四种原因。业务失败不走这里。 */
export class HostError extends Error {
  readonly kind: HostErrorKind;
  readonly status: number | undefined;

  constructor(
    kind: HostErrorKind,
    message: string,
    options: { status?: number; cause?: unknown } = {},
  ) {
    super(
      message,
      options.cause === undefined ? undefined : { cause: options.cause },
    );
    this.name = 'HostError';
    this.kind = kind;
    this.status = options.status;
  }
}

export interface HostClientOptions {
  /** 测试注入；生产路径用全局 fetch。 */
  fetchImpl?: typeof fetch;
  /**
   * 单次请求的上限（`--timeout`，毫秒）。缺省用 {@link DEFAULT_REQUEST_TIMEOUT_MS}。
   *
   * 每条请求各算各的预算:发现之后的一条 `list` 与一条 `dispatch` 不该共用一个
   * 总时限 —— 一个慢动作会把后面还没发的请求也饿死。
   */
  timeoutMs?: number;
  /**
   * 令牌换代：宿主重启后令牌变，遇到 401/403 时重新发现一次。返回 undefined
   * 表示重新发现也找不到，直接 auth 失败。
   */
  rediscover?: () => Promise<HostConnection | undefined>;
}

/**
 * 把 `origin` 与相对路径拼成完整 URL。
 *
 * 端点记录里的 origin 是**根**（`http://127.0.0.1:43120`），路由挂在 `/dsh-invest`
 * 下。`--url` 允许直接给到前缀（`.../dsh-invest`），两种都收：否则用户按浏览器
 * 地址栏复制一次就会得到一个 404，而那会被误读成"宿主太旧"。
 */
export function hostUrl(origin: string, path: string): string {
  const base = origin.replace(/\/+$/, '');
  const prefixed = base.endsWith(ROUTE_PREFIX) ? base : `${base}${ROUTE_PREFIX}`;
  return `${prefixed}${path.startsWith('/') ? path : `/${path}`}`;
}

/**
 * 连上一个宿主。不做发现、不 spawn —— 那两件事在 `discover.ts`。
 *
 * 401/403 的重试**每个请求各一次**（不是每个客户端一次）：一个长命客户端在
 * 宿主重启后会有很多请求，令牌换代必须对它们都成立。
 */
export function connect(connection: HostConnection, options: HostClientOptions = {}): HostClient {
  const fetchImpl = options.fetchImpl ?? globalThis.fetch;
  const timeoutMs = options.timeoutMs ?? DEFAULT_REQUEST_TIMEOUT_MS;
  let current = connection;

  /**
   * 给一次 fetch 加**硬上限**。
   *
   * 只挂 `AbortSignal` 不够:一个自定义的/行为不对的 fetch 可以完全无视 signal,
   * 于是请求永远不落地。所以计时器那条腿必须自己 reject(超时是「没走完这次
   * HTTP」,按 `unreachable` 报)。abort 是第二道保险,让真 fetch 尽早释放连接。
   */
  async function fetchWithDeadline(
    url: string,
    init: RequestInit,
    overrideMs?: number,
  ): Promise<Response> {
    const limitMs = overrideMs ?? timeoutMs;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const expired = new Promise<never>((_resolve, reject) => {
      timer = setTimeout(() => {
        controller.abort();
        reject(new HostError('unreachable', `请求宿主超时（${limitMs}ms）：${url}`));
      }, limitMs);
    });
    try {
      return await Promise.race([
        fetchImpl(url, { ...init, signal: controller.signal }),
        expired,
      ]);
    } finally {
      if (timer !== undefined) clearTimeout(timer);
    }
  }

  async function send(
    path: string,
    init: RequestInit,
    retried: boolean,
    overrideMs?: number,
  ): Promise<Response> {
    let response: Response;
    try {
      response = await fetchWithDeadline(
        hostUrl(current.origin, path),
        {
          ...init,
          headers: {
            'x-dsh-invest-token': current.token,
            'content-type': 'application/json',
          },
        },
        overrideMs,
      );
    } catch (error) {
      // 超时已经是 HostError:别再包一层「连不上宿主」把它自己的话盖掉。
      if (error instanceof HostError) throw error;
      throw new HostError('unreachable', `连不上宿主 ${current.origin}：${describeError(error)}`, {
        cause: error,
      });
    }

    if (response.status === 401 || response.status === 403) {
      if (retried) {
        throw new HostError('auth', '重新发现宿主后令牌仍被拒（宿主可能刚重启过）', {
          status: response.status,
        });
      }
      const next = options.rediscover === undefined ? undefined : await options.rediscover();
      if (next === undefined) {
        throw new HostError('auth', '宿主要求令牌，但重新发现也没有找到可用令牌', {
          status: response.status,
        });
      }
      current = next;
      return send(path, init, true, overrideMs);
    }

    // 404 在套契约里只表示"宿主太旧"：拼错的动作名由宿主回 200 + action-unknown，
    // 所以这里可以放心地把它读成版本不兼容。
    if (response.status === 404) {
      throw new HostError('incompatible', `宿主没有 ${path} 这条路由（版本太旧，升级 dsh-invest）`, {
        status: 404,
      });
    }
    if (!response.ok) {
      throw new HostError('http', `宿主返回 HTTP ${response.status}`, {
        status: response.status,
      });
    }
    return response;
  }

  async function jsonOf(response: Response, what: string): Promise<unknown> {
    try {
      return await response.json();
    } catch (error) {
      throw new HostError('incompatible', `${what} 的响应不是 JSON：${describeError(error)}`, {
        status: response.status,
        cause: error,
      });
    }
  }

  return {
    async listActions(): Promise<HostManifest> {
      const response = await send('/actions', { method: 'GET' }, false);
      return manifestOf(await jsonOf(response, 'GET /actions'));
    },

    async dispatch(name, args, ctx, callOptions): Promise<ActionResult> {
      const body: Record<string, unknown> = { args, cwd: ctx.cwd };
      // 缺失时整个键不出现：宿主把"没有会话线索"与"会话是空串"当两件事。
      if (ctx.sessionId !== undefined) body['sessionId'] = ctx.sessionId;
      const path = `/actions/${encodeURIComponent(name)}`;
      const response = await send(
        path,
        { method: 'POST', body: JSON.stringify(body) },
        false,
        callOptions?.timeoutMs,
      );
      const payload = await jsonOf(response, `POST ${path}`);
      if (!isActionResult(payload)) {
        throw new HostError('incompatible', `POST ${path} 的响应不是 ActionResult 信封`);
      }
      return payload;
    },

    async health(): Promise<Record<string, unknown>> {
      const response = await send('/health', { method: 'GET' }, false);
      const payload = await jsonOf(response, 'GET /health');
      if (!isRecord(payload)) {
        throw new HostError('incompatible', 'GET /health 的响应不是 JSON 对象');
      }
      return payload;
    },

    async close(): Promise<void> {
      // HTTP 客户端没有常驻连接可关：每次 fetch 自带它的连接池。留这个方法是为了
      // `HostClient` 的第二个实现（spawn 的宿主进程要在这里停掉）。
    },
  };
}

function manifestOf(value: unknown): HostManifest {
  if (!isRecord(value)) {
    throw new HostError('incompatible', 'GET /actions 的响应不是 JSON 对象');
  }
  const apiVersion = value['apiVersion'];
  if (typeof apiVersion !== 'number') {
    throw new HostError('incompatible', 'GET /actions 没有 apiVersion');
  }
  if (Math.trunc(apiVersion) !== CLI_API_MAJOR) {
    throw new HostError(
      'incompatible',
      `宿主契约版本 ${apiVersion} 与 CLI 的 ${CLI_API_MAJOR} 不兼容（升级 dsh-invest）`,
    );
  }
  const host = isRecord(value['host']) ? value['host'] : {};
  const actions = (Array.isArray(value['actions']) ? value['actions'] : []).filter(
    (action): action is InvestActionInfo =>
      isRecord(action) && typeof action['name'] === 'string' && typeof action['title'] === 'string',
  );
  return {
    apiVersion,
    host: {
      version: typeof host['version'] === 'string' ? host['version'] : '',
      build: typeof host['build'] === 'string' ? host['build'] : '',
    },
    actions,
  };
}

/**
 * 只验信封的形状。`code` 刻意不对比封闭集合：更新的宿主可以发来一个新码，
 * 而 CLI 侧已经有"未知码 → internal"的兜底（见 `exit.ts`）。
 */
function isActionResult(value: unknown): value is ActionResult {
  if (!isRecord(value)) return false;
  if (value['ok'] === true) return true;
  return (
    value['ok'] === false &&
    typeof value['code'] === 'string' &&
    typeof value['message'] === 'string' &&
    typeof value['retryable'] === 'boolean'
  );
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function describeError(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * 一次动作调用的传输上限。
 *
 * `--timeout` 显式给了就用它（用户说了算）；否则动作自己声明了多久就给它多久，
 * 再加 5s 收尾余量 —— 请求超时比动作超时先到，会把"动作还在跑"误报成"连不上宿主"，
 * 而 200 之后的结果本来就已经不在了。没有动作可问时返回 undefined，交给连接级默认值。
 * @param explicit - `--timeout`（毫秒）。
 * @param actionTimeoutMs - 动作在 `list` 里声明的 `timeoutMs`。
 * @returns 本次请求的上限，或 undefined（用默认值）。
 */
export function effectiveActionTimeout(
  explicit: number | undefined,
  actionTimeoutMs: number | undefined,
): number | undefined {
  if (explicit !== undefined) return explicit;
  if (actionTimeoutMs === undefined) return undefined;
  return actionTimeoutMs + 5_000;
}
