// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 只读取数面 `ctx.investReads` 的契约（双半共享的纯类型）。
 *
 * 这是**事件提醒**（以及以后的数据 sdk）的唯一取数口：消费方只拿结构化参数，
 * 不解析 instrument 串、不自己拼 URL、不 import 任何 provider。核心在 host 侧
 * 把 dataset reader 与 detail service 折成同一个结果形状，失败是返回值而不是异常。
 *
 * `dataset` 与 `detail` 两个方法分别对应两条既有读路：
 *  · dataset —— `ctx.invest.provideDataset` 注册的横截面/检索目标；
 *  · detail  —— manifest 的 `detail` 切面（news / announcements / profile）。
 *
 * @module dsh-invest/shared/invest/reads
 */

import type { AssetClass } from '../market/ids.ts';
import type { MarketFamily } from './identity.ts';

/** 读一份数据时的作用域与取消。 */
export interface InvestReadOptions {
  /** 按工作区取设置（代理、凭据都按它解析）；缺省 = 全局。 */
  readonly workspace?: string;
  /** 退订/超时取消。 */
  readonly signal?: AbortSignal;
}

/** 一次读取的结果：失败是返回值，带机器可读的 `code`。 */
export type InvestReadResult<T> =
  | {
      readonly ok: true;
      readonly data: T;
      /** 拿到它的时刻（epoch ms）。 */
      readonly asOf?: number;
      /** 上游这次没刷新成功，给的是 last-good。 */
      readonly stale?: boolean;
    }
  | {
      readonly ok: false;
      readonly code: string;
      /** 给人看的一句话。 */
      readonly message: string;
      /** 调用方是否值得重试；缺省按可重试处理。 */
      readonly retryable?: boolean;
    };

/** 一个标的的结构化身份；`market` 是多市场 venue 的切面键。 */
export interface InvestReadSubject {
  readonly venue: string;
  readonly ticker: string;
  readonly market?: string;
  readonly assetClass?: AssetClass;
  readonly family?: MarketFamily;
}

/** `detail` 读取的 section。 */
export type InvestReadDetailSection = 'news' | 'announcements' | 'profile';

/** `detail` 读取的参数。 */
export interface InvestReadDetailQuery extends InvestReadSubject {
  /** 界面语言；provider 据此给标题与错误说明。 */
  readonly locale?: 'zh' | 'en';
  /** news 的每页条数。 */
  readonly limit?: number;
  /** news 的翻页游标；核心只透传。 */
  readonly cursor?: string;
}

/** 只读取数面。 */
export interface InvestReadsService {
  /**
   * 读一份已注册的 dataset。
   * @param id - dataset id（例如 `cninfo:announcement-search`）。
   * @param params - 该 dataset 声明的参数。
   * @param options - 工作区与取消信号。
   * @returns 数据或一条带 code 的失败说明。
   */
  dataset(
    id: string,
    params?: Readonly<Record<string, unknown>>,
    options?: InvestReadOptions,
  ): Promise<InvestReadResult<unknown>>;

  /**
   * 读一个标的的详情 section。
   * @param section - news / announcements / profile。
   * @param query - 结构化标的与分页/语言参数。
   * @param options - 工作区与取消信号。
   * @returns section 载荷或一条带 code 的失败说明。
   */
  detail(
    section: InvestReadDetailSection,
    query: InvestReadDetailQuery,
    options?: InvestReadOptions,
  ): Promise<InvestReadResult<unknown>>;

  /** 这个部署里有没有注册这个 dataset。 */
  hasDataset(id: string): boolean;

  /** 这个部署里有没有 provider 覆盖这个 section。 */
  hasDetail(section: InvestReadDetailSection): boolean;
}
