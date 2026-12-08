// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 自选文档的浏览器面（`ctx.invest.watchlistDocument`）。
 *
 * 与 quotes / portfolios 同一条纪律：子插件不许 value-import 核心，所以核心把
 * 文档订阅收成一个窄门面；没有 mux 端口时 `subscribe` 返回 undefined，调用方
 * 据此回退自己的轮询。
 *
 * @module dsh-invest/client/watchlist-document-api
 */

import type { MuxFrameMeta, MuxStreamStatus } from './mux/client.ts';
import type { WatchlistDocumentFrame, WatchlistDocumentPort } from './mux/port.ts';

export type { WatchlistDocumentFrame } from './mux/port.ts';

/** 订阅选项。 */
export interface InvestWatchlistDocumentOptions {
  /** 只订阅全局自选。 */
  readonly scope?: 'global';
  /** 页面声明的工作区绝对路径；缺省按当前会话解析。 */
  readonly workspace?: string;
  /** 只要增量帧（核心 `tableDelta` 能力存在时）。 */
  readonly delta?: boolean;
}

/** 帧处理面。 */
export interface InvestWatchlistDocumentHandlers {
  onDocument(frame: WatchlistDocumentFrame, meta: MuxFrameMeta): void;
  onStatus?(status: MuxStreamStatus): void;
  onError?(code: string, message: string): void;
}

/** 一条订阅的句柄。 */
export interface InvestWatchlistDocumentSubscription {
  stop(): void;
  refresh(): void;
}

/** 自选文档订阅面。 */
export interface InvestWatchlistDocumentApi {
  /**
   * 订阅当前作用域的自选文档。
   * @param options - 作用域。
   * @param handlers - 帧/状态/错误。
   * @returns 句柄；`undefined` = 这个部署没有 mux 端口。
   */
  subscribe(
    options: InvestWatchlistDocumentOptions,
    handlers: InvestWatchlistDocumentHandlers,
  ): InvestWatchlistDocumentSubscription | undefined;
}

/** 造门面。 */
export function createInvestWatchlistDocumentApi(options: {
  /** 端口要等 `connection` 服务到位才装得上，所以每次订阅时再解析。 */
  readonly port: () => WatchlistDocumentPort | undefined;
}): InvestWatchlistDocumentApi {
  return {
    subscribe(subOptions, handlers) {
      const port = options.port();
      if (port === undefined) return undefined;
      return port.subscribe({
        ...(subOptions.scope === undefined ? {} : { scope: subOptions.scope }),
        ...(subOptions.workspace === undefined ? {} : { workspace: subOptions.workspace }),
        ...(subOptions.delta === true ? { delta: true } : {}),
      }, handlers);
    },
  };
}
