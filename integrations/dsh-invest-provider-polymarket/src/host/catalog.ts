// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 标的目录:全部活跃事件 → outcome 行。
 *
 * 走 `/events/keyset` 全量。每个事件自带它的 market 记录(含 token 与概率),
 * 一次遍历同时拿到「有哪些标的」与「它属于哪个事件」—— 事件标题进搜索匹配列,
 * 二元市场也能按事件聚合。`/markets` 那三页只服务快照(见 `fetchMarketRows`)。
 *
 * 失败语义:任何一页在重试后仍失败就抛错,由协调器保留上一代目录。返回「半份
 * 目录」看起来像「上游真的没有这些市场」,而搜索框里少一半标的比一条可重试的
 * 失败更难发现。
 *
 * @module dsh-invest-provider-polymarket/host/catalog
 */

import type { CatalogFacet, EgressPort, SymbolRow } from 'dsh-invest';
import {
  CATALOG_MAX_OUTCOMES,
  CATALOG_PAGE_SIZE,
  CATALOG_PAGES,
  GAMMA_BASE,
  MARKET_KEY,
} from '../shared/descriptor.ts';
import { errorOfStatus, messageOfBody, PolymarketError } from './errors.ts';
import {
  metadataOf,
  parseGammaMarket,
  parseGammaMarketList,
  rowsOfMarket,
  type OutcomeRow,
} from './parse.ts';
import type { TokenResolver } from './tokens.ts';
import { walkPredictionEvents, type PredictionEvent } from './events.ts';
import { marketListUrl } from './urls.ts';

/** 读目录的可注入面。 */
export interface CatalogOptions {
  /** Gamma origin(测试/镜像可换)。 */
  readonly base?: string;
  /** 读几页(缺省 {@link CATALOG_PAGES})。 */
  readonly pages?: number;
  /** 把回查结果记进缓存(历史面复用同一个)。 */
  readonly resolver?: TokenResolver;
  /** 诊断出口;某页返回空时不告警(空页是合法停止条件)。 */
  readonly warn?: (message: string) => void;
}

/**
 * 读目录用到的全部 outcome 行。
 *
 * @param port - 宿主唯一出站面(代理 / 并发闸 / 计量都在里面)。
 * @param options - 页数、origin 与 token 缓存。
 * @returns outcome 行(按上游顺序;ticker 去重)。
 * @throws {@link PolymarketError}:429 / 4xx / 5xx / 形状不符(折成 upstream-error)。
 */
export async function fetchMarketRows(
  port: EgressPort,
  options: CatalogOptions = {},
): Promise<readonly OutcomeRow[]> {
  const base = options.base ?? GAMMA_BASE;
  const pages = Math.max(1, Math.floor(options.pages ?? CATALOG_PAGES));
  const rows: OutcomeRow[] = [];
  const seen = new Set<string>();

  for (let page = 0; page < pages; page += 1) {
    const response = await port.fetchJson(marketListUrl(page, base));
    if (response.status !== 200) {
      const message = messageOfBody(response.body);
      const error = errorOfStatus(response.status, 'gamma /markets');
      throw message === undefined ? error : new PolymarketError(error.code, `${error.message}:${message}`);
    }
    let parsed;
    try {
      parsed = parseGammaMarketList(response.body, CATALOG_MAX_OUTCOMES - rows.length);
    } catch (error) {
      throw new PolymarketError(
        'upstream-error',
        `gamma /markets 第 ${String(page + 1)} 页解析失败:${error instanceof Error ? error.message : String(error)}`,
      );
    }
    options.resolver?.remember(parsed.metadata);
    for (const row of parsed.rows) {
      if (seen.has(row.ticker)) continue;
      seen.add(row.ticker);
      rows.push(row);
    }
    // 短页 = 已经到底;继续请求只会拿到空数组(空页是合法停止条件,不是错误)。
    if (parsed.rawCount < CATALOG_PAGE_SIZE) break;
  }
  return rows;
}

/**
 * 把一行折成宿主的标的一行。
 *
 * `description` 是「问题 · outcome」:图表的图例与自选读它,所以它必须自己就
 * 能认出是哪个市场,不能只写 outcome(满屏的 `Yes` 没有信息量)。
 * @param row - outcome 行。
 * @param event - 从 `/events` 拿到的所属事件(嵌套 market 不带 `events` 时用)。
 * @returns `SymbolRow`。
 */
export function symbolRowOf(row: OutcomeRow, event?: PredictionEvent): SymbolRow {
  const eventId = event?.id ?? row.eventId;
  const eventTitle = event?.title ?? row.eventTitle;
  return {
    ticker: row.ticker,
    description: `${row.question} · ${row.outcome}`,
    type: 'prediction',
    outcomeIndex: row.outcomeIndex,
    ...(row.mintick === undefined ? {} : { mintick: row.mintick }),
    ...(row.price === undefined ? {} : { price: row.price }),
    ...(eventId === undefined ? {} : { eventId }),
    ...(eventTitle === undefined ? {} : { eventTitle }),
  };
}

/** 单个市场最多收多少个 outcome；防止一个畸形市场把整份目录吃掉。 */
const MAX_OUTCOMES_PER_MARKET = 128;

/**
 * 目录切面。
 * @param options - origin、页数(快照用)与 token 缓存。
 * @returns `catalog` 切面。
 */
export function createPolymarketCatalog(options: CatalogOptions = {}): CatalogFacet {
  return {
    caps: {
      markets: [MARKET_KEY],
      /*
       * 全量目录要走几十上百页(实测约 7 秒/页),远超过协调器的缺省超时。
       * 租约在读取期间会续,所以这个上界只用来兜住卡死的上游。
       */
      timeoutMs: 2 * 60 * 60_000,
    },
    async list(_market, port) {
      const rows: OutcomeRow[] = [];
      const seen = new Set<string>();
      for await (const page of walkPredictionEvents(port, {
        ...(options.base === undefined ? {} : { base: options.base }),
        ...(options.warn === undefined ? {} : { warn: options.warn }),
      })) {
        for (const event of page) {
          for (const record of event.markets) {
            try {
              const market = parseGammaMarket(record);
              if (market === undefined) continue;
              // 目录顺手记下 token,历史面就不必再回查同一个市场。
              const metadata = metadataOf(market);
              if (metadata !== undefined) options.resolver?.remember([metadata]);
              for (const row of rowsOfMarket(market, MAX_OUTCOMES_PER_MARKET)) {
                if (seen.has(row.ticker)) continue;
                seen.add(row.ticker);
                // 嵌套在事件里的 market 不带 `events`,事件由调用方补。
                rows.push({ ...row, eventId: event.id, eventTitle: event.title });
              }
            } catch {
              // 单个坏 market 不拖垮整份目录。
            }
          }
        }
      }
      return rows.map((row) => symbolRowOf(row));
    },
  };
}
