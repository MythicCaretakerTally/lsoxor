// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 理杏仁的纯数据描述：包名、端点、凭据引用名、展示文案。
 *
 * shared 里不许出现 `ctx`、不发请求、不读环境变量 —— 它同时被打包进 host 产物与
 * 测试，只放能在两边安全共用的字面量。
 *
 * @module dsh-invest-provider-lixinger/shared/descriptor
 */

import type { LocalizedText } from 'dsh-invest';

/** 包名（宿主 loader 诊断、provider 归属都用它）。 */
export const PLUGIN_NAME = 'dsh-invest-provider-lixinger';

/** 展示名。 */
export const SOURCE_LABEL: LocalizedText = { zh: '理杏仁', en: 'Lixinger' };

/** 开放 API 的源站。 */
export const API_ORIGIN = 'https://open.lixinger.com';

/** 指数 → 跟踪基金的反向表。 */
export const TRACKING_FUND_PATH = '/api/cn/index/tracking-fund';

/** 指数估值与历史分位。 */
export const INDEX_FUNDAMENTAL_PATH = '/api/cn/index/fundamental';

/** 指数成分名单（`date: latest`）。 */
export const INDEX_CONSTITUENTS_PATH = '/api/cn/index/constituents';

/** 个股数据覆盖的三个市场；也是端点路径里的那一段。 */
export type LixingerArea = 'cn' | 'hk' | 'us';

/**
 * 一个市场下的公司端点与指数端点。
 *
 * 上游按地区把同一套面拆成 `/api/cn/...`、`/api/hk/...`、`/api/us/...`。
 * 公司面三个地区都有估值/财报（指标集合略有差异）；指数面三个地区都有信息/估值/
 * 成分/K 线。公司资料只有 A 股与港股（美股上游没实现），分红三个地区都有。
 */
export const AREA_PATHS: Readonly<Record<LixingerArea, {
  readonly info: string;
  readonly fundamental: string;
  readonly fs: string;
  readonly profile: string;
  readonly dividend: string;
  readonly equityChange: string;
  readonly pledge: string;
  readonly announcement: string;
  readonly index: string;
  readonly indexFundamental: string;
  readonly indexConstituents: string;
  readonly indexCandlestick: string;
}>> = {
  cn: {
    info: '/api/cn/company',
    fundamental: '/api/cn/company/fundamental',
    fs: '/api/cn/company/fs',
    profile: '/api/cn/company/profile',
    dividend: '/api/cn/company/dividend',
    equityChange: '/api/cn/company/equity-change',
    pledge: '/api/cn/company/pledge',
    // 美股公告上游没实现（调用 500），dataset 会对 us 直接回 not-covered。
    announcement: '/api/cn/company/announcement',
    index: '/api/cn/index',
    indexFundamental: '/api/cn/index/fundamental',
    indexConstituents: '/api/cn/index/constituents',
    indexCandlestick: '/api/cn/index/candlestick',
  },
  hk: {
    info: '/api/hk/company',
    fundamental: '/api/hk/company/fundamental',
    fs: '/api/hk/company/fs',
    profile: '/api/hk/company/profile',
    dividend: '/api/hk/company/dividend',
    equityChange: '/api/hk/company/equity-change',
    pledge: '/api/hk/company/pledge',
    // 美股公告上游没实现（调用 500），dataset 会对 us 直接回 not-covered。
    announcement: '/api/hk/company/announcement',
    index: '/api/hk/index',
    indexFundamental: '/api/hk/index/fundamental',
    indexConstituents: '/api/hk/index/constituents',
    indexCandlestick: '/api/hk/index/candlestick',
  },
  us: {
    info: '/api/us/company',
    fundamental: '/api/us/company/fundamental',
    fs: '/api/us/company/fs',
    // 上游没有实现美股的公司资料与公告（`CompanyNameChangeDao` not found），
    // 调用会 500；dataset 对 us 直接回 not-covered。
    profile: '',
    dividend: '/api/us/company/dividend',
    equityChange: '/api/us/company/equity-change',
    pledge: '/api/us/company/pledge',
    announcement: '',
    index: '/api/us/index',
    indexFundamental: '/api/us/index/fundamental',
    indexConstituents: '/api/us/index/constituents',
    indexCandlestick: '/api/us/index/candlestick',
  },
};

/** 公募基金基础信息。 */
export const FUND_PATH = '/api/cn/fund';

/** 公募基金净值。 */
export const FUND_NET_VALUE_PATH = '/api/cn/fund/net-value';

/** 公募基金分红。 */
export const FUND_DIVIDEND_PATH = '/api/cn/fund/dividend';

/**
 * 凭据引用名。
 *
 * 它同时是官方凭据域的引用名与启动环境变量名 —— 两个名字必须一致，否则
 * 「只导出了环境变量的部署」在界面里会显示未配置，而请求其实是通的。
 */
export const TOKEN_REF = 'LIXINGER_TOKEN';
