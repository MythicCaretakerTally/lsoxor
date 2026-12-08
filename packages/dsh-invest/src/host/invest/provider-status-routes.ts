// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * `/dsh-invest/provider-status` 的 HTTP 面。
 *
 * 只读、GET/HEAD；数据由 {@link projectProviderStatus} 现算。缺席依赖时调用方
 * 回 503 —— 与 `/provider-config` 同一条降级纪律。
 *
 * @module dsh-invest/host/invest/provider-status-routes
 */

import type { ProviderConfigBackend } from '../../shared/provider-config.ts';
import type { ProviderUsageCounts } from '../../shared/provider-status.ts';
import type { DatasetInfo } from '../../shared/invest/dataset.ts';
import type { VenueInfo } from '../../shared/invest/projection.ts';
import type { ConfigRequest, ConfigResponse } from './provider-config-routes.ts';
import { projectProviderStatus } from './provider-status.ts';
import type { VenueHealthRecord } from './venue-health.ts';

/** 路由依赖：都是「现在读一次」的函数，不在注册期抓值。 */
export interface ProviderStatusDeps {
  venues(): readonly VenueInfo[];
  backends(): readonly ProviderConfigBackend[];
  revision(): number;
  /** 图库/自选的引用计数；缺席时 `inUse` 全 0。 */
  usage?(): Promise<ProviderUsageCounts>;
  /** 按 venue 的最近成败；缺席时没有 `health` 段。 */
  health?(): Readonly<Record<string, VenueHealthRecord>>;
  /** 当前注册的 dataset；缺席时不算 dataset 归属。 */
  datasets?(): readonly DatasetInfo[];
}

/** 写 JSON。与 provider-config 保持同一组响应头。 */
function send(res: ConfigResponse, status: number, body: unknown): void {
  res.statusCode = status;
  res.setHeader('content-type', 'application/json; charset=utf-8');
  res.setHeader('cache-control', 'no-store');
  res.end(JSON.stringify(body, null, 2));
}

/**
 * 处理 `/provider-status`。
 * @param req - 请求最小面（本路由不读 body）。
 * @param res - 响应最小面。
 * @param path - 已去掉前缀的路径。
 * @param method - HTTP 方法。
 * @param deps - 当前 venue 与配置后端。
 * @returns 是否处理了这条路由。
 */
export async function handleProviderStatusRoute(
  req: ConfigRequest,
  res: ConfigResponse,
  path: string,
  method: string,
  deps: ProviderStatusDeps,
): Promise<boolean> {
  if (path !== '/provider-status') return false;
  void req;
  if (method !== 'GET' && method !== 'HEAD') {
    send(res, 405, { code: 'method-not-allowed', message: `不支持 ${method}。` });
    return true;
  }
  const usage = deps.usage === undefined ? undefined : await deps.usage();
  send(res, 200, await projectProviderStatus({
    venues: deps.venues(),
    backends: deps.backends(),
    revision: deps.revision(),
    ...(usage === undefined ? {} : { usage }),
    ...(deps.health === undefined ? {} : { health: deps.health() }),
    ...(deps.datasets === undefined ? {} : { datasets: deps.datasets() }),
  }));
  return true;
}
