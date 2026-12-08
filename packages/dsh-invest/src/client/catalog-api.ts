/**
 * `/dsh-invest/catalog/symbol` 的客户端面。
 *
 * 详情模板判定只需要「这一只票是什么类别 / 哪个市场」；目录冷、没有这条路由、
 * 上游失败都返回 undefined，让判定继续落到 venue 投影或 default。这个面**不**
 * 触发预热，也不打上游。
 *
 * @module dsh-invest/client/catalog-api
 */

import { isAssetClass } from '../shared/market/ids.ts';
import type { CatalogPort, CatalogSymbolInfo } from './instrument/types.ts';
import { withSessionHeader } from './session.ts';

/** 可注入的 fetch（测试与宿主自带网络层）。 */
export type CatalogFetch = (input: string, init?: RequestInit) => Promise<Response>;

/** 构造参数。 */
export interface CatalogApiOptions {
  /** 覆盖 fetch。 */
  readonly fetch?: CatalogFetch;
  /** 路由前缀；缺省同源 `/dsh-invest`。 */
  readonly prefix?: string;
}

function recordOf(value: unknown): Record<string, unknown> | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : undefined;
}

/**
 * 造 catalog 端口。
 * @param options - 网络与路由覆盖。
 * @returns `CatalogPort`。
 */
export function createCatalogApi(options: CatalogApiOptions = {}): CatalogPort {
  const doFetch = options.fetch ?? ((input, init) => fetch(input, init));
  const prefix = options.prefix ?? '/dsh-invest';
  return {
    async symbol(venue, ticker, market): Promise<CatalogSymbolInfo | undefined> {
      const query = new URLSearchParams({ venue, ticker });
      if (market !== undefined && market !== '') query.set('market', market);
      let response: Response;
      try {
        response = await doFetch(`${prefix}/catalog/symbol?${query.toString()}`, {
          headers: withSessionHeader(),
        });
      } catch {
        return undefined;
      }
      if (response.status === 404 || !response.ok) return undefined;
      let body: unknown;
      try {
        body = await response.json();
      } catch {
        return undefined;
      }
      const record = recordOf(body);
      if (record === undefined) return undefined;
      const assetClass = record['assetClass'];
      const catalogMarket = record['market'];
      const name = record['name'];
      return {
        ...(isAssetClass(assetClass) ? { assetClass } : {}),
        ...(typeof catalogMarket === 'string' && catalogMarket !== '' ? { market: catalogMarket } : {}),
        ...(typeof name === 'string' && name.trim() !== '' ? { name: name.trim() } : {}),
      };
    },
  };
}
