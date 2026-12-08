// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * `/datasets*` 的诊断路由：列目录、按 id 读一份。
 *
 * 这一层只做 HTTP 形状：解析查询串、过本机门、把读结果折成状态码。业务判断全在
 * reader（缓存/单飞/超时/载荷上限）与 hub 里，所以这里用纯替身就能测全部分支。
 *
 * 两条判据：
 *
 * 1. **本机门在这里也必须过一遍。** 调用方（`src/index.ts` 的前缀处理器）已经在最
 *    前面挡过一次；但直接调用这个函数的地方（测试、脚本、将来的另一个入口）不该
 *    因为「调用方替我挡了」就变成一条对外开放的读口。读不到 `remoteAddress` 时
 *    拒绝 —— 与 `isLoopback` 同一条纪律，不做「读不到就放行」的降级。
 * 2. **参数校验归 `canonicalParams`。** 路由与读路径看同一份判据，否则同一组参数
 *    会在两层得到不同结论（路由放行、reader 回 bad-request）。
 *
 * 路径（调用方已剥掉 `/dsh-invest`）：
 *  - `GET|HEAD /datasets` → `{ ok: true, data: DatasetInfo[] }`
 *  - `GET|HEAD /datasets/:id?params=<json>` → reader 的结果信封（`{ ok, data, asOf }`
 *    或 `{ ok: false, error }`）；`params` 缺省 `{}`。
 *
 * @module dsh-invest/host/invest/datasets/routes
 */

import { canonicalParams, type DatasetInfo, type DatasetProvider } from '../../../shared/invest/dataset.ts';
import { dataError, type DataErrorCode } from '../../../shared/market/result.ts';
import type { DatasetReadResult, DatasetReader } from './read.ts';

/** 请求的最小面（宿主 handler 的入参兼容）。 */
export interface DatasetRouteRequest {
  readonly method?: string;
  readonly url?: string;
  /** 本机门的判据；读不到时按「不是本机」处理。 */
  readonly socket?: { readonly remoteAddress?: string };
}

/** 响应的最小面。 */
export interface DatasetRouteResponse {
  statusCode: number;
  setHeader(name: string, value: string): void;
  end(body?: string): void;
}

/** 这一层要的依赖；全部由装配侧注入，路由自己不建 reader。 */
export interface DatasetRouteDeps {
  /** 当前注册的 dataset（出站形状）。 */
  readonly datasets: () => readonly DatasetInfo[];
  /** 按 id 取 provider；撤销后返回 undefined。 */
  readonly providerOf: (id: string) => DatasetProvider | undefined;
  /** 读路径（缓存/单飞/超时/载荷上限都在它里面）。 */
  readonly reader: Pick<DatasetReader, 'read'>;
}

/** 路径前缀（不含 `/dsh-invest`）。 */
const PREFIX = '/datasets';

/** 只接受 GET/HEAD；HEAD 只是不写 body。 */
const METHODS = new Set(['GET', 'HEAD']);

/** 失败码 → HTTP 状态。未列出的按上游错误处理。 */
const STATUS: Readonly<Partial<Record<DataErrorCode, number>>> = Object.freeze({
  'bad-request': 400,
  'no-provider': 404,
  'not-covered': 404,
  'unconfigured': 503,
  'rate-limited': 429,
  'upstream-error': 502,
});

/**
 * 本机判据（与 `src/index.ts` 的 `isLoopback` 同一份取值）。
 *
 * 刻意复制而不是从入口 import：入口依赖这个模块，反向 import 会成环。改判据时
 * 两处一起改 —— 这也是它被写在测试里的原因。
 * @param req - 请求面。
 * @returns 来自本机时为 true。
 */
function isLoopback(req: DatasetRouteRequest): boolean {
  const address = req.socket?.remoteAddress ?? '';
  return address === '127.0.0.1'
    || address === '::1'
    || address === '::ffff:127.0.0.1'
    || address === '::ffff:7f00:1';
}

/** 写一个 JSON 响应；HEAD 不写 body。 */
function write(req: DatasetRouteRequest, res: DatasetRouteResponse, status: number, payload: unknown): void {
  res.statusCode = status;
  res.setHeader('content-type', 'application/json; charset=utf-8');
  // 诊断口：dataset 是活数据，缓存一份旧响应比没有更糟。
  res.setHeader('cache-control', 'no-store');
  if ((req.method ?? 'GET').toUpperCase() === 'HEAD') {
    res.end();
    return;
  }
  res.end(JSON.stringify(payload));
}

/** 路由层的失败信封；与读路径同一个形状，调用方只按 `error.code` 分支。 */
function fail(
  req: DatasetRouteRequest,
  res: DatasetRouteResponse,
  status: number,
  code: string,
  message: string,
): void {
  write(req, res, status, { ok: false, error: { code, message } });
}

/** 读路径的失败码 → HTTP。 */
function statusOf(code: DataErrorCode): number {
  return STATUS[code] ?? 502;
}

/**
 * 解析可选的 `params` 查询参数。
 *
 * 缺省/空串 = `{}`：诊断口手敲 curl 时不该被迫写 `params=%7B%7D`。给了值就必须是
 * 普通 JSON 对象，且过一遍 `canonicalParams`（深度/字节/值类型三条判据都在那里）。
 * @param url - 已解析的请求 url。
 * @returns 参数值，或一句给人看的原因。
 */
function paramsOf(url: URL): { ok: true; value: unknown } | { ok: false; message: string } {
  const raw = url.searchParams.get('params');
  if (raw === null || raw.trim() === '') return { ok: true, value: {} };
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return { ok: false, message: 'params 不是合法 JSON' };
  }
  if (canonicalParams(parsed) === undefined) {
    return {
      ok: false,
      message: 'params 必须是最多 8 层的 JSON 对象（不含 undefined/函数/非有限数）',
    };
  }
  return { ok: true, value: parsed };
}

/**
 * 处理 `/datasets*`。
 * @param req - 请求（`url` 可含查询串）。
 * @param res - 响应。
 * @param route - 已归一化、已剥掉 `/dsh-invest` 的路径（不含查询串）。
 * @param deps - 注册表投影与读路径。
 * @returns 是否已处理；不是这条路径时 `false`，且不写响应。
 */
export async function handleDatasetRoute(
  req: DatasetRouteRequest,
  res: DatasetRouteResponse,
  route: string,
  deps: DatasetRouteDeps,
): Promise<boolean> {
  if (route !== PREFIX && !route.startsWith(`${PREFIX}/`)) return false;
  // 本机门在最前面：连「你问的 id 在不在」都不该告诉非本机调用方。
  if (!isLoopback(req)) {
    fail(req, res, 403, 'forbidden', 'dsh-invest 路由只允许本机访问。');
    return true;
  }
  if (!METHODS.has((req.method ?? 'GET').toUpperCase())) {
    fail(req, res, 405, 'method-not-allowed', '只支持 GET / HEAD。');
    return true;
  }

  const url = new URL(req.url ?? route, 'http://dataset.local');

  // 目录：注册顺序即页面目录顺序。
  if (route === PREFIX) {
    write(req, res, 200, { ok: true, data: deps.datasets() });
    return true;
  }

  const rawId = route.slice(PREFIX.length + 1);
  // id 里不可能有 `/`；多出来的段不是 dataset 路径，交回上层走 404。
  if (rawId === '' || rawId.includes('/')) return false;
  let id: string;
  try {
    id = decodeURIComponent(rawId);
  } catch {
    fail(req, res, 400, 'bad-request', 'dataset id 不是合法的 URL 片段');
    return true;
  }

  const params = paramsOf(url);
  if (!params.ok) {
    fail(req, res, 400, 'bad-request', params.message);
    return true;
  }

  const provider = deps.providerOf(id);
  if (provider === undefined) {
    // 未注册不是上游故障：可重试的语义属于「稍后插件会装上」，所以走 not-covered。
    write(req, res, 404, { ok: false, error: dataError('not-covered', `dataset '${id}' 没有注册`) });
    return true;
  }

  const result: DatasetReadResult = await deps.reader.read(provider, params.value);
  write(req, res, result.ok ? 200 : statusOf(result.error.code), result);
  return true;
}
