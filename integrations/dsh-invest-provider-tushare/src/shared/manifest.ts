// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * TuShare 的 manifest：**按交易所三份 venue** + catalog / history / paper。
 *
 * 每份只覆盖一个交易所（`tushare.sh.stock` / `tushare.sz.stock` / `tushare.bj.stock`），
 * 与东财的 `eastmoney.sh.stock` / `eastmoney.sz.stock` / `eastmoney.bj.stock` 同构。
 * 好处是：**上游的 `600519.SH` 由 venue 直接拼出来**，
 * 号段规则只剩「拒绝不属于这个 venue 的票」这一个用途 —— 没有猜测就没有猜错。
 *
 * 三份 manifest 共用同一个上游客户端，所以目录与 K 线排在同一条串行队列里 ——
 * TuShare 按「每分钟每接口多少次」限速，一次突发（三家目录 + 几页 K 线）更容易撞线。
 *
 * 没有 `snapshot` / `stream` / `detail` / `lake`：
 *
 *  · 快照（24h 涨跌与成交额）TuShare 没有横截面快照接口，`daily` 是逐标的的；
 *  · 推送 TuShare 不提供，图表按 3 秒轮询拿最新一根（上游日线在收盘后入库，
 *    盘中看到的是上一交易日，这是上游的语义）；
 *  · 详情面板的四个 section 本包不认领（资讯/公告/简况/盘口各有专门的 provider）；
 *  · 湖驱动没有：日线一次能拿 6000 行（≈23 年），回填的收益不值一个新驱动。
 *
 * @module dsh-invest-provider-tushare/shared/manifest
 */

import { ashareExchangeOf, cashPaperExecution } from 'dsh-invest-executor-paper';
import type { MarketDecl, VenueManifest } from 'dsh-invest';
import { createTushareCatalog } from '../host/catalog.ts';
import { createTushareHistory } from '../host/history.ts';
import { createTushareClient, type TushareClient } from '../host/http.ts';
import type { CredentialSeamLike } from '../host/auth.ts';
import { acceptsOnExchange, parseTushareTicker } from '../host/symbol.ts';
import {
  A_SHARE_HOLIDAYS,
  EXCHANGE_VENUES,
  MARKET_KEY,
  SOURCE_DESCRIPTION,
  SOURCE_LABEL,
  SOURCE_LINKS,
  type ExchangeVenue,
} from './descriptor.ts';

/** manifest 工厂的可注入面（测试与镜像用）。 */
export interface TushareManifestOptions {
  /** 宿主凭据缝的晚绑定读取（`ctx.invest.credentials`）。 */
  readonly credentials?: () => CredentialSeamLike | undefined;
  /** 启动环境；缺省 `process.env`。 */
  readonly environment?: () => Record<string, string | undefined>;
  /** 源站；测试/镜像可换。 */
  readonly origin?: string;
  /** 上游客户端；给了就三份 manifest 共用它（测试注入假端口）。 */
  readonly client?: TushareClient;
  /** 时钟；测试注入固定值。 */
  readonly now?: () => number;
  /** 诊断出口。 */
  readonly warn?: (message: string) => void;
}

/**
 * 一个交易所的市场声明：族是 `stock`。
 *
 * 期间（09:30–11:30 / 13:00–15:00）与休市日都按沪深交易所的规则；周末由宿主的
 * `openWindows` 默认跳过，所以 `holidays` 只列法定休市日。
 * @param venue - 交易所声明。
 * @returns 市场声明。
 */
function stockMarket(venue: ExchangeVenue): MarketDecl {
  return {
    family: 'stock',
    display: venue.marketDisplay,
    symbols: { matches: (symbol: string) => acceptsOnExchange(venue.exchange, symbol) },
    clock: {
      timezone: 'Asia/Shanghai',
      sessions: [
        { open: '09:30', close: '11:30' },
        { open: '13:00', close: '15:00' },
      ],
      holidays: [...A_SHARE_HOLIDAYS],
    },
  };
}

/**
 * 造 TuShare 的三份 manifest。
 * @param options - 凭据、源站、客户端与时钟。
 * @returns 每个交易所一份（顺序即选择器顺序）。
 */
export function tushareManifests(options: TushareManifestOptions = {}): readonly VenueManifest[] {
  // 三份 manifest 共用一条串行队列；Token 由切面各自解析并随调用带进来。
  const client = options.client ?? createTushareClient(
    options.origin === undefined ? {} : { origin: options.origin },
  );

  return EXCHANGE_VENUES.map((venue) => {
    const common = {
      client,
      venue,
      ...(options.credentials === undefined ? {} : { credentials: options.credentials }),
      ...(options.environment === undefined ? {} : { environment: options.environment }),
      ...(options.warn === undefined ? {} : { warn: options.warn }),
    };
    return {
      id: venue.venue,
      display: venue.display,
      description: venue.description,
      links: [...SOURCE_LINKS],
      // 宿主按工作区解析交易所连接凭据（`HistoryQuery.credentials`）；读不到时
      // 解析器自己退到凭据域 / `.env` / 启动环境。
      requiresApiKey: true,
      assetClass: 'equity',
      marketType: 'stock',
      order: venue.order,
      defaultMarket: MARKET_KEY,
      defaultInstrument: { ticker: venue.defaultTicker },
      markets: [stockMarket(venue)],
      facets: {
        catalog: createTushareCatalog(common),
        execution: cashPaperExecution(venue.venue, {
          market: MARKET_KEY, currency: 'CNY',
          tickerOf(raw) {
            const parsed = parseTushareTicker(raw);
            return parsed?.exchange === venue.exchange && ashareExchangeOf(parsed.code) === venue.exchange ? parsed.code : undefined;
          },
        }),
        history: createTushareHistory({
          ...common,
          ...(options.now === undefined ? {} : { now: options.now }),
        }),
      },
    } satisfies VenueManifest;
  });
}

/** manifest 的展示名（插件页/诊断用；三份共用。数据入口只导出一次）。 */
export const TUSHARE_DISPLAY = SOURCE_LABEL;

/** 一句话说明（三份共用）。 */
export const TUSHARE_DESCRIPTION = SOURCE_DESCRIPTION;
