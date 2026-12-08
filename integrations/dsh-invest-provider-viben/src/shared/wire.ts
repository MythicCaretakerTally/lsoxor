// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * host 与 client 之间的 wire 类型(零值导入,两边都不产生运行期依赖)。
 *
 * 这些形状**是本插件的**规范化结果,不是 Viben 的原始响应:上游字段名、嵌套
 * (`item.moment.body`)与统计字段都不出现在客户端。这样上游改一版字段,只需要改
 * `host/viben.ts` 的投影,不用动界面。
 *
 * @module dsh-invest-provider-viben/shared/wire
 */

/** 登录用户(客户端只认这几个字段)。 */
export interface VibenUser {
  readonly id: string;
  readonly name: string;
  readonly handle?: string;
  readonly avatarUrl?: string;
}

/** 登录态。 */
export type VibenSessionStatus = 'anonymous' | 'authenticated' | 'unavailable';

/** `GET /session` 的响应。 */
export interface VibenSessionPayload {
  readonly status: VibenSessionStatus;
  readonly user?: VibenUser;
  /**
   * `unavailable` 时的机器码(`network` / `session-unreadable` / …)。
   * 不在这里放人话:host 不知道界面当前语言,翻译归浏览器半。
   */
  readonly code?: string;
  /** Viben 站点根地址(配置里的 `baseUrl`);面板拼外链时用,不参与认证。 */
  readonly siteUrl?: string;
}

/** 浏览器 OAuth 提供方。 */
export type VibenOAuthProvider = 'github' | 'google';

/** `POST /oauth/start` 的响应。 */
export interface VibenOAuthStartPayload {
  /** 在系统浏览器里打开的 Viben 授权地址(回调后关弹窗)。 */
  readonly url: string;
  /** 弹窗被拦截时用的同标签页地址(回调后自动回到 DSH)。 */
  readonly tabUrl: string;
  /** host 是否已经用系统默认浏览器打开了授权页。 */
  readonly opened: boolean;
  /** 轮询用的不透明 state。 */
  readonly state: string;
  /** 过期时刻(毫秒)。 */
  readonly expiresAt: number;
}

/** OAuth 轮询状态。 */
export type VibenOAuthStatus = 'pending' | 'done' | 'error' | 'expired';

/** `GET /oauth/poll` 的响应。 */
export interface VibenOAuthStatusPayload {
  readonly status: VibenOAuthStatus;
  /** `error` / `expired` 的机器码,文案由浏览器半折。 */
  readonly code?: string;
}

/** 注册输入(host 先做形状校验,再原样交给上游)。 */
export interface VibenRegisterInput {
  readonly email: string;
  readonly username: string;
  /** 显示名;留空时 host 用用户名补上。 */
  readonly displayName?: string;
  readonly password: string;
}

/** 动态流种类。`latest` 就是首页的「发现」。 */
export type VibenFeedKind = 'following' | 'latest' | 'recommended';

/** 一条动态里的附件(只保留展示需要的)。 */
export interface VibenFeedAttachment {
  readonly title: string;
  readonly coverUrl?: string;
}

/** 一条动态。 */
export interface VibenFeedItem {
  readonly id: string;
  readonly body: string;
  readonly author: {
    readonly name: string;
    readonly handle?: string;
    readonly avatarUrl?: string;
  };
  /** ISO 时间串(界面自己本地化)。 */
  readonly createdAt: string;
  readonly likeCount: number;
  readonly commentCount: number;
  readonly repostCount: number;
  readonly topics: readonly string[];
  readonly attachments: readonly VibenFeedAttachment[];
  /** 打开原始动态的绝对地址(带上配置的 baseUrl)。 */
  readonly href: string;
}

/** `GET /feed` 的响应。 */
export interface VibenFeedPayload {
  readonly feed: VibenFeedKind;
  readonly items: readonly VibenFeedItem[];
  readonly nextCursor?: string;
  readonly hasMore: boolean;
  /** 上游把「关注」降级成别的流时说明是哪个。 */
  readonly fallback?: VibenFeedKind;
  /** 这份数据写入本地缓存的时刻(毫秒)。 */
  readonly cachedAt?: number;
  /** true 表示上游这次失败,返回的是缓存里的旧数据。 */
  readonly stale?: boolean;
}

/** 热榜的一条。 */
export interface VibenHotItem {
  readonly rank: number;
  readonly title: string;
  readonly subtitle?: string;
  readonly href: string;
}

/** `GET /hot` 的响应。 */
export interface VibenHotPayload {
  /** 排名快照优先;没有快照时退回热门搜索词。 */
  readonly source: 'ranking' | 'hot-search';
  readonly items: readonly VibenHotItem[];
  /** 这份数据写入本地缓存的时刻(毫秒)。 */
  readonly cachedAt?: number;
  /** true 表示上游这次失败,返回的是缓存里的旧数据。 */
  readonly stale?: boolean;
}

/** 错误响应(客户端据此给可断言的文案)。 */
export interface VibenErrorPayload {
  readonly code: string;
  readonly message?: string;
}
