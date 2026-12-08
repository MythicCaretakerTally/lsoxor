// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 「标的详情」的数据契约（双半共享的纯类型）。
 *
 * 面板认识三类 section：`news` / `announcements` / `profile`；具体某个
 * 市场怎么取数、怎么解析，全部由 provider 决定。核心只负责选择、缓存、单飞与
 * 错误归一。盘口不在 detail 里，走 market 的 `orderbook` kind。
 *
 * `announcements` 与 `news` **必须分开**：同一 section 的多个 provider 是
 * **回退链**而不是合并（`host/detail/service.ts` 取第一个成功的），所以公告
 * 塞进 `news` 只有两种结果 —— 要么挤掉个股新闻，要么永远轮不到。
 *
 * 这里**不 import host**：`DetailFetchJson` 是宿主 `FetchJson` 的结构重述，
 * 这样 `src/shared/**` 仍然可以被打进浏览器半。
 *
 * @module dsh-invest/shared/detail
 */

import type { LocalizedText } from './locale.ts';
import type { AssetClass } from './market/ids.ts';
import type { MarketFamily } from './invest/identity.ts';

/** 详情内容的三个 section。 */
export const DETAIL_SECTIONS = ['news', 'announcements', 'profile'] as const;

/** 详情内容 section 的 dataset id；盘口走 market 的 orderbook，不在这里。 */
export const DETAIL_DATASET_IDS = {
  news: 'dsh-invest:detail-news',
  announcements: 'dsh-invest:detail-announcements',
  profile: 'dsh-invest:detail-profile',
} as const;

/** 用「一页条目」形状（`NewsFeed`）的 section：两者只差语义与 provider。 */
export const FEED_SECTIONS = ['news', 'announcements'] as const;

/** 是否是条目流 section。 */
export function isFeedSection(section: DetailSection): section is (typeof FEED_SECTIONS)[number] {
  return (FEED_SECTIONS as readonly string[]).includes(section);
}

/** 一个 section。 */
export type DetailSection = (typeof DETAIL_SECTIONS)[number];

/** 一次读取的参数。 */
export interface DetailQuery {
  /** 图表侧 venue，小写（`tencent` / `binance` / `longbridge`）。 */
  readonly venue: string;
  /** 图表侧 ticker 原文（`600519` / `BTCUSDT` / `700.HK`）。 */
  readonly ticker: string;
  /** 品种类别；图表/目录已经知道时直传，provider 不再按 ticker 猜。 */
  readonly assetClass?: AssetClass;
  /** 规范市场键（`spot` / `linear-usdt` / …）；多市场 venue 用它选切面。 */
  readonly market?: string;
  /** 市场家族；与 `market` 同源，provider 只读它。 */
  readonly family?: MarketFamily;
  /** 当前界面语言；provider 据此给标题与错误说明。 */
  readonly locale: 'zh' | 'en';
  /** news / announcements 的每页条数；profile 忽略。 */
  readonly limit?: number;
  /** news / announcements 的翻页游标；provider 自定义，核心只透传。 */
  readonly cursor?: string;
  /**
   * 嵌入方显式注入的凭据（字段名由 provider 决定）。
   *
   * @deprecated 默认装配**不填**；用 `ctx.invest.credentials.resolve(ref)`。
   */
  readonly credentials?: Readonly<Record<string, string>>;
}

/** 出站请求的初始化面（`FetchJsonInit` 的结构子集）。 */
export interface DetailHttpInit {
  readonly method?: string;
  readonly headers?: Record<string, string>;
  readonly body?: string;
}

/**
 * 出站 JSON 读取面。
 *
 * 宿主 `host/feed/index.ts` 的 `FetchJson` 结构上直接赋给它；`src/shared/**`
 * 不依赖 host 目录。
 */
export type DetailFetchJson = (
  url: string,
  init?: DetailHttpInit,
) => Promise<{ readonly status: number; readonly body: unknown }>;

/** 宿主提供的 WebSocket 最小面（provider 不 import `ws`）。 */
export interface DetailSocket {
  send(data: string): void;
  close(): void;
  onMessage(listener: (data: unknown) => void): void;
  onClose(listener: () => void): void;
  onError(listener: (error: unknown) => void): void;
}

/** 建一条上游 WebSocket 时参考的工作区/来源信息（代理必须按它解析）。 */
export interface DetailConnectHints {
  readonly workspace?: unknown;
  readonly sessionId?: string;
  readonly venue?: string;
}

/** 建一条上游 WebSocket。 */
export type DetailConnect = (url: string, hints?: DetailConnectHints) => Promise<DetailSocket>;

/** provider 每次调用拿到的端口。 */
export interface DetailPorts {
  /** 宿主唯一的出站面：代理 / 并发闸 / 退避 / 计量都在里面。 */
  readonly fetchJson: DetailFetchJson;
  readonly now: () => number;
  readonly warn: (message: string) => void;
  /** 上游推送面；只有 live 方法需要，REST provider 不用看。 */
  readonly connect?: DetailConnect;
  /**
   * 与 `DetailQuery.credentials` 同值。
   *
   * @deprecated 默认装配**不填**；用 `ctx.invest.credentials.resolve(ref)`。
   */
  readonly credentials?: Readonly<Record<string, string>>;
  /**
   * 这个工作区当前生效的代理 URL；没有代理时缺席。
   *
   * 给不走 `connect`、自己建 WS 的 provider 用（CCXT Pro 的 watchOrderBook）。
   * REST 请求已经走 `fetchJson`，不需要读它。
   */
  readonly proxyUrl?: string;
}

/** 一个上游推送句柄。 */
export interface DetailLive {
  close(): void;
  /** 推送数据的来源；宿主把它写进快照的 source。 */
  readonly source?: { readonly id: string; readonly label: LocalizedText };
}

/** live 拿到的端口：connect 一定存在。 */
export interface DetailLivePorts extends DetailPorts {
  readonly connect: DetailConnect;
}

/** 失败码的封闭集合。 */
export type DetailErrorCode =
  | 'not-covered'
  | 'rate-limited'
  | 'upstream-error'
  | 'bad-args'
  | 'unavailable';

/** 一个 provider 的读取结果。 */
export type DetailResult<T> =
  | {
      readonly ok: true;
      readonly data: T;
      /** 数据点时间（不是取数时间）。 */
      readonly asOf: number;
      /** 源自己声明「这份不是实时的」。 */
      readonly stale?: boolean;
    }
  | {
      readonly ok: false;
      readonly code: DetailErrorCode;
      readonly message: string;
      /** 缺省：not-covered / bad-args 为 false，其余为 true。 */
      readonly retryable?: boolean;
    };

/** 成功响应的来源。 */
export interface DetailSource {
  readonly id: string;
  readonly label: LocalizedText;
}

/**
 * 路由与客户端共用的信封。
 *
 * `fetchedAt` 是核心取到这份数据的时刻；`asOf` 是数据点本身的时刻。两者不能混。
 */
export type DetailResponse<T> =
  | {
      readonly ok: true;
      readonly section: DetailSection;
      readonly source: DetailSource;
      readonly asOf: number;
      readonly fetchedAt: number;
      readonly stale?: boolean;
      readonly data: T;
    }
  | {
      readonly ok: false;
      readonly code: DetailErrorCode;
      readonly message: string;
      readonly retryable: boolean;
    };

/** 一条个股/标的新闻。 */
export interface NewsItem {
  /** provider 内稳定；没有自然 id 时由 url/title+time 派生。 */
  readonly id: string;
  readonly title: string;
  readonly summary?: string;
  /** 媒体名。 */
  readonly source: string;
  /** epoch 毫秒。 */
  readonly publishedAt: number;
  /** 只允许 http(s)。 */
  readonly url?: string;
  readonly kind?: 'news' | 'announcement' | 'research';
}

/** 一页新闻。 */
export interface NewsFeed {
  readonly items: readonly NewsItem[];
  /** 下一页游标；没有更多时省略。 */
  readonly nextCursor?: string;
}

/** 简况的一行 key/value。 */
export interface ProfileFact {
  readonly label: string;
  readonly value: string;
}

/** 简况的一段。 */
export type ProfileSection =
  | {
      readonly id: string;
      readonly title: string;
      readonly kind: 'facts';
      readonly facts: readonly ProfileFact[];
    }
  | {
      readonly id: string;
      readonly title: string;
      readonly kind: 'table';
      readonly columns: readonly string[];
      readonly rows: readonly (readonly string[])[];
      readonly note?: string;
    }
  | {
      readonly id: string;
      readonly title: string;
      readonly kind: 'text';
      readonly text: string;
    };

/** 预测市场简况里的结构化结算事实（其余字段是给人读的文本）。 */
export interface PredictionProfileFacts {
  /** 结算时刻（epoch ms）；上游没给日期时缺席。 */
  readonly endDate?: number;
  /** 市场已关闭（等待或已完成结算）。 */
  readonly closed: boolean;
}

/** 一份简况/F10。 */
export interface ProfileDocument {
  /** 公司简称（面板标题优先用它）。 */
  readonly title: string;
  /** 代码 + 市场 / 行业，一行。 */
  readonly subtitle?: string;
  readonly updatedAt?: number;
  readonly sections: readonly ProfileSection[];
  /** 可选段读取失败时的可读说明；整体仍然是 ready。 */
  readonly warnings?: readonly string[];
  /** 预测市场专用；其它标的缺席。 */
  readonly prediction?: PredictionProfileFacts;
}

/** 盘口的一档。`volume` 统一成「股/份」，不是手。 */
export interface DepthLevel {
  readonly price: number;
  readonly volume: number;
}

/** 一份盘口快照；这是 market `orderbook` kind 的载荷，不属于 detail。 */
export interface DepthSnapshot {
  /** 标的名称（源能拿到 UTF-8 名称时给）。 */
  readonly name?: string;
  readonly last?: number;
  readonly prevClose?: number;
  readonly open?: number;
  readonly high?: number;
  readonly low?: number;
  readonly change?: number;
  /** 百分数：`1.5` 表示 +1.5%。 */
  readonly changePct?: number;
  /** 成交量（股/份）。 */
  readonly volume?: number;
  /** 成交额（计价货币）。 */
  readonly turnover?: number;
  /** 换手率（百分数）。 */
  readonly turnoverRate?: number;
  readonly limitUp?: number;
  readonly limitDown?: number;
  readonly currency?: string;
  /** 行情时钟的 IANA 时区；缺省按浏览器。 */
  readonly timezone?: string;
  /** 买一→买五；缺档时数组短，不补 0。 */
  readonly bids: readonly DepthLevel[];
  /** 卖一→卖五；同上。 */
  readonly asks: readonly DepthLevel[];
  /** 源自己说「不是实时」。 */
  readonly stale?: boolean;
  /** 快照的数据时刻（epoch ms）；市场盘口通道用它补 asOf。 */
  readonly asOf?: number;
  /** 当前是休市（收盘/午休/周末/节假日），不是源故障。 */
  readonly marketClosed?: boolean;
  readonly note?: string;
}

/** 详情候选选择用的结构化身份。 */
export interface DetailSelectionRef {
  readonly venue: string;
  readonly ticker: string;
  readonly assetClass?: AssetClass;
  readonly market?: string;
  readonly family?: MarketFamily;
}

/** 一个详情数据源。 */
export interface DetailProvider {
  /** 必须 `<plugin>:<local>`；一个 section 一份，local 就是 section（`sse:news`）。 */
  readonly id: string;
  /** 来源展示名（双语）。 */
  readonly label: LocalizedText;
  /** 同一 section 多个 provider 时的排序，小的先；缺省 100。 */
  readonly priority?: number;
  /**
   * 这个源能服务的详情平面（`stock:cn` / `crypto:spot` …）。
   *
   * 平面不是市场：同一份资讯可以服务多个市场，所以它是 provider 的声明，不是
   * manifest 的 `markets`。缺省 = 这个源不参与平面拆分。
   */
  readonly planes?: readonly string[];
  /**
   * 这次读落在哪个平面。
   *
   * ticker 带市场信息时（`linear-usdt:BTCUSDT` / `BTC/USDT:USDT`）能精确到现货
   * 或永续；缺省 = `planes` 的唯一值。
   */
  planeOf?(query: DetailSelectionRef): string | undefined;
  /** 这个源认不认这只标的。核心会 try/catch，抛错按 false。 */
  accepts(query: DetailSelectionRef): boolean;
  news?(query: DetailQuery, ports: DetailPorts): Promise<DetailResult<NewsFeed>>;
  /** 公告/披露。形状与 `news` 相同，但**不共用回退链**（见文件头）。 */
  announcements?(query: DetailQuery, ports: DetailPorts): Promise<DetailResult<NewsFeed>>;
  profile?(query: DetailQuery, ports: DetailPorts): Promise<DetailResult<ProfileDocument>>;
  /**
   * 上游有推送时实现；宿主优先订阅它，没有才退回 REST 轮询。
   * 返回 undefined 表示这个 section 没有推送能力。
   */
  live?(
    section: DetailSection,
    query: DetailQuery,
    ports: DetailLivePorts,
    onResult: (result: DetailResult<unknown>) => void,
  ): Promise<DetailLive | undefined>;
}

/** 注册表给诊断/设置页看的 wire 安全投影。 */
export interface DetailProviderInfo {
  readonly id: string;
  readonly label: LocalizedText;
  readonly sections: readonly DetailSection[];
  readonly priority: number;
  /** 这个源声明的平面；缺省 = 不参与平面拆分。 */
  readonly planes?: readonly string[];
}

/** 详情 provider 的只读目录。 */
export interface InvestDetailsCatalog {
  /** wire 安全的投影：没有函数。 */
  list(): readonly DetailProviderInfo[];
  /** 按 accepts 过滤后的候选，已按 priority + 注册序排序。 */
  providers(query: DetailSelectionRef): readonly DetailProvider[];
  /** 单调递增；缓存签名/诊断用。 */
  signature(): string;
}
