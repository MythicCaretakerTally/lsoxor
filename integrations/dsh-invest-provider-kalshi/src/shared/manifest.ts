// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * `kalshi` venue 的 manifest：一个身份 + 六个切面。
 *
 * 身份（`kalshi` / 预测市场）只在这里出现一次；核心把 catalog / history / quote /
 * detail 投影成旧的 `Venue`、报价面与详情面，图表、自选与设置页一行不改。
 *
 * 执行面同时挂本地模拟盘（核心的 paper）与 Kalshi 的 testnet/live 原生执行器。
 * 其余未声明的切面：
 *  · `lake` —— 概率 K 线的回填价值低（合约几天就结算），先不接；
 *  · `snapshot` —— 全市场快照要翻很多页，自选的价走批量 `quote` 已经够了。
 *
 * @module dsh-invest-provider-kalshi/shared/manifest
 */

import type { ExecutionFacet, VenueManifest } from 'dsh-invest';
import { createKalshiCatalog } from '../host/catalog.ts';
import { createKalshiDetail } from '../host/detail.ts';
import { kalshiExecutionFacet } from '../host/execution.ts';
import { createKalshiHistory } from '../host/history.ts';
import { kalshiStream } from '../host/stream.ts';
import { createKalshiQuote } from '../host/quote.ts';
import { acceptsKalshiTicker } from '../host/ticker.ts';
import {
  ASSET_CLASS,
  MARKET_DISPLAY,
  MARKET_KEY,
  MARKET_TYPE,
  PLUGIN_NAME,
  VENUE_DESCRIPTION,
  VENUE_ID,
  VENUE_LABEL,
  VENUE_LINKS,
  VENUE_ORDER,
} from './descriptor.ts';

/** manifest 工厂的可注入面（测试与代理镜像用）。 */
export interface KalshiManifestOptions {
  /** 上游 origin。 */
  readonly base?: string;
  /** 目录读几页。 */
  readonly pages?: number;
  /** 时钟；测试注入固定值。 */
  readonly now?: () => number;
  /** 诊断出口。 */
  readonly warn?: (message: string) => void;
  /**
   * 执行切面（可注入 credentialStore 构造的那份）。
   *
   * 缺省 = `kalshiExecutionFacet()`：仍包含 paper + testnet/live；只是没有宿主
   * 凭据存储，真实执行器读环境变量兜底。
   */
  readonly execution?: ExecutionFacet;
}

/**
 * Kalshi 的注册项。
 * @param options - origin、页数、时钟与诊断出口。
 * @returns 单元素数组（一个 venue 一份 manifest）。
 */
export function kalshiManifests(options: KalshiManifestOptions = {}): readonly VenueManifest[] {
  const base = options.base;
  const pages = options.pages;
  const now = options.now;

  return [{
    id: VENUE_ID,
    plugin: PLUGIN_NAME,
    display: VENUE_LABEL,
    description: VENUE_DESCRIPTION,
    assetClass: ASSET_CLASS,
    marketType: MARKET_TYPE,
    order: VENUE_ORDER,
    defaultMarket: MARKET_KEY,
    links: VENUE_LINKS,
    markets: [{
      // 预测市场是核心的独立家族（事件合约），不是伪装的现货：
      // `marketKey('prediction')` 让身份、筛选与自选分组都不再把它当币价。
      family: 'prediction',
      display: MARKET_DISPLAY,
      // 24/7 连续市场：没有收盘时刻，所以不声明 clock。
      // ticker 的语法必须允许小数点（行权价写进代码），见 descriptor 的 TICKER_PATTERN。
      symbols: { matches: acceptsKalshiTicker },
    }],
    facets: {
      stream: kalshiStream(base, now),
      catalog: createKalshiCatalog({
        ...(base === undefined ? {} : { base }),
        ...(pages === undefined ? {} : { pages }),
        ...(options.warn === undefined ? {} : { warn: options.warn }),
      }),
      execution: options.execution ?? kalshiExecutionFacet(),
      history: createKalshiHistory({
        ...(base === undefined ? {} : { base }),
        ...(now === undefined ? {} : { now }),
      }),
      quote: createKalshiQuote({
        ...(base === undefined ? {} : { base }),
        ...(now === undefined ? {} : { now }),
      }),
      detail: createKalshiDetail({
        ...(base === undefined ? {} : { base }),
        ...(now === undefined ? {} : { now }),
      }),
    },
  }];
}
