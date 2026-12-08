// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 标的目录：**这一个交易所**的上市 A 股，一次 `stock_basic` 拉完。
 *
 * 每个 venue 只问自己那一家（`exchange=SSE|SZSE|BSE`），所以单次行数在一两千，
 * 远低于上游 6000 行的上限 —— 不需要分页，也不会因为 A 股数量增长而静默截断。
 * 三家合并的活由选择器做（三条目录行各自出现），本包不替它合并。
 *
 * ## 失败语义
 *
 * 目录是**搜索用的**：它坏了不影响 K 线（手写 `tushare.sh.stock:600519` 照样能画，
 * 见 `host/invest/directory.ts`）。所以目录失败就是一条可重试的错误 —— 不要返回空数组：
 * 空目录会显示成「搜不到任何标的」，而没有任何告警。
 *
 * @module dsh-invest-provider-tushare/host/catalog
 */

import type { CatalogFacet, EgressPort, SymbolRow } from 'dsh-invest';
import { MARKET_KEY, type ExchangeVenue } from '../shared/descriptor.ts';
import { resolveToken, type TokenSourceOptions } from './auth.ts';
import { missingTokenError, TushareError } from './errors.ts';
import { createTushareClient, type TushareClient } from './http.ts';
import { symbolRowOf } from './symbol.ts';

/** 目录要的列（比全字段少一大半：`cnspell`/`fullname`/`act_name` 用不上）。 */
const CATALOG_FIELDS = [
  'ts_code', 'symbol', 'name', 'area', 'industry', 'market', 'exchange', 'list_date',
] as const;

/** 目录的可注入面。 */
export interface CatalogOptions extends TokenSourceOptions {
  /** 这个 venue 的交易所声明（venue id、上游 exchange 参数都在里面）。 */
  readonly venue: ExchangeVenue;
  /** 源站；测试/镜像可换。 */
  readonly origin?: string;
  /** 上游客户端；测试注入一个带假端口的实例。 */
  readonly client?: TushareClient;
}

/**
 * 目录切面。
 * @param options - 交易所、凭据、源站与客户端。
 * @returns `catalog` 切面。
 */
export function createTushareCatalog(options: CatalogOptions): CatalogFacet {
  const client = options.client ?? createTushareClient(
    options.origin === undefined ? {} : { origin: options.origin },
  );
  const { venue } = options;

  return {
    // `names: true`：目录行带中文名。宿主的规则是「有湖的源先读湖，湖里只有代码时
    // 再回头问目录」；本包没有湖，这个声明只影响投影里的能力位。
    caps: { markets: [MARKET_KEY], names: true },
    async list(market, port: EgressPort): Promise<readonly SymbolRow[]> {
      if (market !== MARKET_KEY) {
        throw new TushareError('not-covered', `${venue.venue} 只有一个市场（${MARKET_KEY}），没有 ${String(market)}`);
      }
      const token = await resolveToken(options);
      if (token === undefined) throw missingTokenError();

      const table = await client.call(port, {
        api: 'stock_basic',
        params: { exchange: venue.upstream, list_status: 'L' },
        fields: CATALOG_FIELDS,
        token,
      });
      const rows = new Map<string, SymbolRow>();
      for (const row of table.rows) {
        // 号段不一致的行按坏行丢掉：上游不该串号，串了也不能让它在错误的 venue 里出现。
        const symbol = symbolRowOf(row, venue.exchange);
        if (symbol !== undefined && !rows.has(symbol.ticker)) rows.set(symbol.ticker, symbol);
      }
      return [...rows.values()];
    },
  };
}
