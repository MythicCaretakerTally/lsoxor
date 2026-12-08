// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 标的目录切面:一次 `GET /common/basic/symbols?type=<TYPE>`,拿到整个市场。
 *
 * ## 为什么要缓存
 *
 * 目录是**按市场全量**的(美股一万多行、A 股五千多行)。宿主已经有 1 小时缓存 +
 * 一份落盘副本,但本包还会被 `/data/:venue/symbols` 之外的路径问到,而且九个
 * venue 共用同一个每秒 1 次的额度 —— 所以这里再留一份 6 小时的内存缓存。
 * 缓存的是**原始行**,再按市场过滤/映射,于是 crypto 的一份 CRYPTO 列表能同时
 * 服务现货与两种永续。
 *
 * ## 失败时
 *
 * - 有旧缓存:返回旧缓存 + 一条诊断(搜索框比空白好);
 * - 没有旧缓存:抛错(目录坏了就是坏了,静默返回空目录最糟 —— 界面会显示
 *   「搜不到任何标的」而没有告警)。
 *
 * @module dsh-invest-provider-infoway/host/catalog
 */

import type { CatalogFacet, EgressPort, SymbolRow } from 'dsh-invest';
import { marketKey } from 'dsh-invest/identity';
import { CATALOG_TTL_MS } from '../shared/descriptor.ts';
import type { VenueSpec } from '../shared/markets.ts';
import { resolveKey, type KeySourceOptions } from './auth.ts';
import { InfowayError, missingKeyError } from './errors.ts';
import { createInfowayClient, type InfowayClient } from './http.ts';
import { isRecord, textOf } from './parse.ts';
import { symbolRowOf } from './symbol.ts';

/** 一份产品列表的原始行。 */
type RawRow = Readonly<Record<string, unknown>>;

/** 目录的可注入面。 */
export interface CatalogOptions extends KeySourceOptions {
  /** 源站;测试/镜像可换。 */
  readonly origin?: string;
  /** 上游客户端;测试注入一个带假端口的实例。 */
  readonly client?: InfowayClient;
  /** 时钟;测试注入固定值。 */
  readonly now?: () => number;
  /** 缓存时长,缺省 6 小时。可以是 getter(插件设置在线改下一次就生效)。 */
  readonly ttlMs?: number | (() => number);
  /** 诊断出口:`/basic/symbols` 只对 `common` 业务段开放。 */
  readonly warn?: (message: string) => void;
}

/** 缓存条目。 */
interface CacheEntry {
  readonly rows: readonly RawRow[];
  readonly at: number;
}

/**
 * 目录切面。
 * @param spec - 这个 venue 的声明(市场、产品列表 type)。
 * @param options - 凭据、源站、客户端、时钟与缓存时长。
 * @returns `catalog` 切面。
 */
export function createInfowayCatalog(spec: VenueSpec, options: CatalogOptions = {}): CatalogFacet {
  const client = options.client ?? createInfowayClient(
    options.origin === undefined ? {} : { origin: options.origin },
  );
  const now = options.now ?? (() => Date.now());
  const ttlOf = (): number => {
    const raw = typeof options.ttlMs === 'function' ? options.ttlMs() : options.ttlMs;
    return Number.isFinite(raw) ? Math.max(0, raw as number) : CATALOG_TTL_MS;
  };
  const cache = new Map<string, CacheEntry>();
  const pending = new Map<string, Promise<readonly RawRow[]>>();

  const load = async (listType: string, port: EgressPort): Promise<readonly RawRow[]> => {
    const cached = cache.get(listType);
    if (cached !== undefined && now() - cached.at < ttlOf()) return cached.rows;

    const inFlight = pending.get(listType);
    if (inFlight !== undefined) return inFlight;

    const task = (async (): Promise<readonly RawRow[]> => {
      try {
        const key = await resolveKey(options);
        if (key === undefined) throw missingKeyError();
        const data = await client.call(port, {
          // 产品列表只挂在 `common` 业务段上,与市场无关。
          business: 'common',
          path: 'basic/symbols',
          query: { type: listType },
          key,
          what: `目录 ${listType}`,
        });
        if (data === null || data === undefined) return [];
        if (!Array.isArray(data)) {
          throw new InfowayError('upstream-error', `Infoway 目录 ${listType} 的 data 不是数组`);
        }
        const rows = data.filter(isRecord);
        cache.set(listType, { rows, at: now() });
        return rows;
      } catch (error) {
        if (cached !== undefined) {
          const minutes = Math.max(0, Math.round((now() - cached.at) / 60_000));
          options.warn?.(
            `Infoway 目录 ${listType} 刷新失败,沿用 ${String(minutes)} 分钟前的缓存:` +
            `${error instanceof Error ? error.message : String(error)}`,
          );
          return cached.rows;
        }
        throw error;
      } finally {
        pending.delete(listType);
      }
    })();

    pending.set(listType, task);
    return task;
  };

  return {
    // `names: true`:目录行带展示名。宿主的选择器与详情页读它。
    caps: { markets: spec.markets.map((market) => marketKey(market.family, market.contract)), names: true },
    async list(marketKeyArg, port: EgressPort): Promise<readonly SymbolRow[]> {
      const declared = spec.markets.find(
        (market) => marketKey(market.family, market.contract) === marketKeyArg,
      );
      if (declared === undefined) {
        throw new InfowayError('not-covered', `${spec.id} 没有市场 ${String(marketKeyArg)}`);
      }

      const out: SymbolRow[] = [];
      const seen = new Set<string>();
      // 一个市场可能来自多份列表(外汇 + 贵金属),也可能一份列表服务多个市场
      // (现货 / 两种永续):先按市场过滤再映射,最后按 ticker 去重。
      for (const listType of declared.listTypes) {
        const rows = await load(listType, port);
        for (const row of rows) {
          const ticker = textOf(row['symbol']);
          if (ticker === undefined) continue;
          if (declared.listFilter !== undefined && !declared.listFilter(ticker)) continue;
          if (!declared.matches(ticker)) continue;
          const mapped = symbolRowOf(row, declared.rowType);
          if (mapped === undefined || seen.has(mapped.ticker)) continue;
          seen.add(mapped.ticker);
          out.push(mapped);
        }
      }
      return out;
    },
  };
}
