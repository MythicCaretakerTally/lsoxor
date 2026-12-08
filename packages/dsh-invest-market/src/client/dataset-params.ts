// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 各 dataset 的订阅参数。
 *
 * 对象必须在模块级固定：每次渲染新建一个字面量会让 `useDataset` 认为参数变了，
 * 于是反复重订阅 —— 表现是「行情一直在闪」。
 *
 * 参数值本身来自各 provider 的 `params` 契约（`limit` 是行数）。
 *
 * @module dsh-invest-market/client/dataset-params
 */

/** 成交额：要 5 个交易日做柱形。 */
export const TURNOVER_PARAMS = Object.freeze({ limit: 5 });

/** 四张个股榜：每张 5 行。 */
export const MOVERS_PARAMS = Object.freeze({ limit: 5 });

/** 两组板块热点：每组 5 行。 */
export const HOTSPOTS_PARAMS = Object.freeze({ limit: 5 });

/** 港股 / 美股涨跌榜：各 10 行。 */
export const HK_MOVERS_PARAMS = Object.freeze({ limit: 10 });
export const US_MOVERS_PARAMS = Object.freeze({ limit: 10 });

/** 场内 ETF：三种榜单各 10 行（成交额 / 涨幅 / 跌幅）。 */
export const ETF_AMOUNT_PARAMS = Object.freeze({ limit: 10, sort: 'amount' });
export const ETF_GAINERS_PARAMS = Object.freeze({ limit: 10, sort: 'gainers' });
export const ETF_LOSERS_PARAMS = Object.freeze({ limit: 10, sort: 'losers' });

/** 可转债：三种榜单各 10 行。 */
export const CONVERTIBLE_AMOUNT_PARAMS = Object.freeze({ limit: 10, sort: 'amount' });
export const CONVERTIBLE_GAINERS_PARAMS = Object.freeze({ limit: 10, sort: 'gainers' });
export const CONVERTIBLE_LOSERS_PARAMS = Object.freeze({ limit: 10, sort: 'losers' });

/** 加密货币：市值 / 24h 涨幅 / 24h 跌幅各 10 个。 */
export const COIN_MARKET_CAP_PARAMS = Object.freeze({ limit: 10, sort: 'market_cap' });
export const COIN_VOLUME_PARAMS = Object.freeze({ limit: 10, sort: 'volume' });
export const COIN_GAINERS_PARAMS = Object.freeze({ limit: 10, sort: 'gainers' });
export const COIN_LOSERS_PARAMS = Object.freeze({ limit: 10, sort: 'losers' });

/** 热门板块：10 行。 */
export const HOT_SECTORS_PARAMS = Object.freeze({ limit: 10 });

/** 主力资金净流入榜：10 行。 */
export const CAPITAL_FLOW_PARAMS = Object.freeze({ limit: 10 });

/** 涨停池：12 行（总只数仍由载荷的 `count` 给）。 */
export const LIMIT_UP_PARAMS = Object.freeze({ limit: 12 });

/**
 * 涨停四池：行数只要够画连板梯队就行（首板最多），计数与晋级率不依赖这个上限。
 */
export const LIMIT_POOLS_PARAMS = Object.freeze({ limit: 100 });

/** 板块资金流：行业板块按今日主力净额排，48 个格子是一屏能读的热力网格。 */
export const BOARD_FLOW_PARAMS = Object.freeze({
  boardType: 'industry',
  period: 'today',
  limit: 48,
});

/** 龙虎榜：20 行（东财一页 50，取前 20 够看）。 */
export const LHB_PARAMS = Object.freeze({ limit: 20 });

/** 两融：10 行（按融资余额降序，上游默认已是这个序）。 */
export const MARGIN_PARAMS = Object.freeze({ limit: 10 });

/** 要闻：10 条（第一条做导语，其余单行）。 */
export const HEADLINES_PARAMS = Object.freeze({ limit: 10 });

/** 快讯：10 条时间轴。 */
export const FLASH_PARAMS = Object.freeze({ limit: 10 });
