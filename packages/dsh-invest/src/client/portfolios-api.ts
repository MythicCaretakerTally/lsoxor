// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 组合视图的浏览器面（`ctx.invest.portfolios`）。
 *
 * 存在的理由与 `quotes-api` 相同：资产子插件不许 value-import 核心，所以核心把
 * 组合订阅收成一个窄门面，子插件按存在性探测。`subscribe` 返回 `undefined` 表示
 * 这个部署没有这条能力（没有 mux 端口 / 没有 socket 载体），调用方据此显示
 * 「订阅不可用」，而不是一条永远没有帧的空订阅。
 *
 * @module dsh-invest/client/portfolios-api
 */

import type { MuxFrameMeta, MuxStreamStatus } from './mux/client.ts';
import type { PortfoliosFrame, PortfoliosPort } from './mux/port.ts';

/** 订阅选项。 */
export interface InvestPortfoliosOptions {
  /** 页面所在工作区的绝对路径；缺省按当前会话解析。 */
  readonly workspace?: string;
  /** 只要增量帧（核心 `tableDelta` 能力存在时）。 */
  readonly delta?: boolean;
}

/** 一条组合增量：按 portfolio 切片 upsert/remove。 */
export interface PortfoliosDelta {
  readonly upsert: readonly PortfoliosFrame['portfolios'][number][];
  readonly remove: readonly string[];
  readonly failures: readonly PortfoliosFrame['failures'][number][];
  readonly base: number;
  readonly seq: number;
}

/** 组合帧的处理面。 */
export interface InvestPortfoliosHandlers {
  onPortfolios(frame: PortfoliosFrame, meta: MuxFrameMeta): void;
  /** `delta: true` 的订阅在首帧之后收增量。 */
  onDelta?(delta: PortfoliosDelta, meta: MuxFrameMeta): void;
  onStatus?(status: MuxStreamStatus): void;
  onError?(code: string, message: string): void;
}

/** 一条组合订阅的句柄。 */
export interface InvestPortfoliosSubscription {
  stop(): void;
  /** 让宿主立刻重算一次。 */
  refresh(): void;
}

/** 组合视图的浏览器面。 */
export interface InvestPortfoliosApi {
  /**
   * 订阅当前工作区的组合视图。
   * @param options - 节流下限。
   * @param handlers - 帧/状态/错误。
   * @returns 句柄；`undefined` = 这个部署不支持订阅。
   */
  subscribe(
    options: InvestPortfoliosOptions,
    handlers: InvestPortfoliosHandlers,
  ): InvestPortfoliosSubscription | undefined;
}

/** 造组合门面。 */
export function createInvestPortfoliosApi(options: {
  /**
   * 取当前端口。做成函数而不是构造时抓一个值：端口要等宿主 `connection`
   * 服务到位才装得上，而这个门面在 `apply` 里就建好了。
   */
  readonly port: () => PortfoliosPort | undefined;
}): InvestPortfoliosApi {
  return {
    subscribe(portOptions, handlers) {
      const port = options.port();
      if (port === undefined) return undefined;
      return port.subscribe({
        ...(portOptions.workspace === undefined ? {} : { workspace: portOptions.workspace }),
        ...(portOptions.delta === true ? { delta: true } : {}),
      }, handlers);
    },
  };
}
