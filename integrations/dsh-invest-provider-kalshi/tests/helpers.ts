// free signals: https://194-242-56-10.sslip.io/m/gh
import type { EgressPort, HistoryQuery } from 'dsh-invest';

/** 一次出站调用（测试断言用）。 */
export interface FakeCall {
  readonly url: string;
  readonly headers?: Record<string, string>;
}

/** 可按 URL 断言的替身出站端口。 */
export interface FakePort extends EgressPort {
  readonly calls: FakeCall[];
}

/** 一次应答。 */
export interface Reply {
  readonly status: number;
  readonly body: unknown;
}

/**
 * 造一个替身端口。
 * @param respond - 按 URL 给出状态与响应体；可以是 async（测并发用）。
 * @returns 记录调用的 `EgressPort`。
 */
export function fakePort(
  respond: (url: string) => Reply | Promise<Reply>,
): FakePort {
  const calls: FakeCall[] = [];
  return {
    calls,
    async fetchJson(url, init) {
      calls.push({ url, ...(init?.headers === undefined ? {} : { headers: { ...init.headers } }) });
      return respond(url);
    },
  };
}

/**
 * 造一份 history 查询。
 * @param symbol - 标的。
 * @param extra - 覆盖窗口 / 周期等。
 * @returns `HistoryQuery`。
 */
export function queryOf(symbol: string, extra: Partial<HistoryQuery> = {}): HistoryQuery {
  return {
    series: { venue: 'kalshi', family: 'prediction', symbol, timeframe: '1h', adjust: 'none' },
    ...extra,
  } as HistoryQuery;
}

/** 真实市场记录（2026-11-28 取自 `GET /markets/KXBTCD-26NOV2817-T58999.99`，字段按本包用到的裁过）。 */
export const BTC_MARKET = {
  ticker: 'KXBTCD-26NOV2817-T58999.99',
  event_ticker: 'KXBTCD-26NOV2817',
  market_type: 'binary',
  title: 'Bitcoin price on Nov 28, 2026?',
  yes_sub_title: '$59,000 or above',
  subtitle: '$59,000 or above',
  status: 'active',
  result: '',
  floor_strike: 58999.99,
  yes_bid_dollars: '0.9000',
  yes_ask_dollars: '0.9100',
  last_price_dollars: '0.9000',
  previous_price_dollars: '0.0000',
  volume_fp: '60453.50',
  volume_24h_fp: '60453.50',
  open_interest_fp: '28274.34',
  open_time: '2026-11-27T21:00:00Z',
  close_time: '2026-11-28T22:00:00Z',
  rules_primary: 'If the simple average of the sixty seconds of CF Benchmarks\' Bitcoin Real-Time Index (BRTI) before 5 PM EST is above 58999.99 at 5 PM EST on Nov 28, 2026, then the market resolves to Yes.',
  price_ranges: [{ end: '1.0000', start: '0.0000', step: '0.0100' }],
} as const;

/** 真实市场详情的响应信封。 */
export const BTC_DETAIL = { market: BTC_MARKET } as const;

/**
 * 真实 60 分钟 K 线（2026-11-28 取自同一合约的 `candlesticks?period_interval=60`）。
 *
 * 覆盖两个 UTC 日：11-27 的 21/22/23 点与 11-28 的 00/01/02/03/04 点。
 * 最后那根（04:00→05:00）是当日仍在形成的小时，上游在 `end_ts` 越过后会给它。
 */
export const CANDLES = {
  candlesticks: [
    {
      end_period_ts: 1795816800,
      open_interest_fp: '4526.00',
      price: { close_dollars: '0.8200', high_dollars: '0.8200', low_dollars: '0.8100', mean_dollars: '0.8192', open_dollars: '0.8200' },
      volume_fp: '4526.00',
    },
    {
      end_period_ts: 1795820400,
      open_interest_fp: '22345.99',
      price: { close_dollars: '0.8300', high_dollars: '0.8300', low_dollars: '0.7700', mean_dollars: '0.7925', open_dollars: '0.8200', previous_dollars: '0.8200' },
      volume_fp: '19324.99',
    },
    {
      end_period_ts: 1795824000,
      open_interest_fp: '30096.61',
      price: { close_dollars: '0.8600', high_dollars: '0.8600', low_dollars: '0.8300', mean_dollars: '0.8572', open_dollars: '0.8400', previous_dollars: '0.8300' },
      volume_fp: '9762.62',
    },
    {
      end_period_ts: 1795827600,
      open_interest_fp: '19791.23',
      price: { close_dollars: '0.8900', high_dollars: '0.9000', low_dollars: '0.8700', mean_dollars: '0.8952', open_dollars: '0.8700', previous_dollars: '0.8600' },
      volume_fp: '15601.47',
    },
    {
      end_period_ts: 1795831200,
      open_interest_fp: '21410.40',
      price: { close_dollars: '0.9300', high_dollars: '0.9400', low_dollars: '0.8800', mean_dollars: '0.9048', open_dollars: '0.8900', previous_dollars: '0.8900' },
      volume_fp: '3521.16',
    },
    {
      end_period_ts: 1795834800,
      open_interest_fp: '23239.90',
      price: { close_dollars: '0.8800', high_dollars: '0.9300', low_dollars: '0.8800', mean_dollars: '0.8926', open_dollars: '0.9300', previous_dollars: '0.9300' },
      volume_fp: '2670.72',
    },
    {
      end_period_ts: 1795838400,
      open_interest_fp: '23704.62',
      price: { close_dollars: '0.8800', high_dollars: '0.8900', low_dollars: '0.8800', mean_dollars: '0.8813', open_dollars: '0.8900', previous_dollars: '0.8800' },
      volume_fp: '476.72',
    },
    {
      end_period_ts: 1795842000,
      open_interest_fp: '28274.34',
      price: { close_dollars: '0.9000', high_dollars: '0.9100', low_dollars: '0.9000', mean_dollars: '0.9000', open_dollars: '0.9000', previous_dollars: '0.8800' },
      volume_fp: '4569.82',
    },
  ],
  ticker: 'KXBTCD-26NOV2817-T58999.99',
} as const;

/**
 * 一页真实的市场记录（2026-11-28 取自 `GET /markets?status=open&limit=100&mve_filter=exclude`）。
 *
 * 三条 active 的体育/电竞合约，够覆盖映射（title 与 yes_sub_title 都不同）与
 * 小数点 ticker 两种形状。
 */
export const CATALOG_MARKETS = [
  {
    ticker: 'KXNBATOTAL-26NOV27NOPLAC-198',
    event_ticker: 'KXNBATOTAL-26NOV27NOPLAC',
    market_type: 'binary',
    title: 'Full Game: Over 197.5 points scored',
    yes_sub_title: 'Over 197.5 points',
    status: 'active',
    result: '',
    floor_strike: 197.5,
    yes_bid_dollars: '0.8700',
    yes_ask_dollars: '0.9900',
    last_price_dollars: '0.0000',
    previous_price_dollars: '0.0000',
    volume_fp: '0.00',
    open_interest_fp: '0.00',
    close_time: '2026-11-30T02:30:00Z',
    price_ranges: [{ end: '1.0000', start: '0.0000', step: '0.0100' }],
  },
  {
    ticker: 'KXESOCCERGAME-26NOV280219TRINGIGI-TRIN',
    event_ticker: 'KXESOCCERGAME-26NOV280219TRINGIGI',
    market_type: 'binary',
    title: 'Spurs (Trinity) wins',
    yes_sub_title: 'Spurs (Trinity)',
    status: 'active',
    result: '',
    yes_bid_dollars: '0.0100',
    yes_ask_dollars: '0.9400',
    last_price_dollars: '0.0000',
    previous_price_dollars: '0.0000',
    volume_fp: '0.00',
    open_interest_fp: '0.00',
    close_time: '2026-12-12T07:19:00Z',
    price_ranges: [{ end: '1.0000', start: '0.0000', step: '0.0100' }],
  },
  {
    // 带小数点的 ticker：BTCD 系列把行权价写进代码。
    ticker: 'KXBTCD-26NOV2817-T58999.99',
    event_ticker: 'KXBTCD-26NOV2817',
    market_type: 'binary',
    title: 'Bitcoin price on Nov 28, 2026?',
    yes_sub_title: '$59,000 or above',
    status: 'active',
    result: '',
    floor_strike: 58999.99,
    yes_bid_dollars: '0.9000',
    yes_ask_dollars: '0.9100',
    last_price_dollars: '0.9000',
    previous_price_dollars: '0.8800',
    volume_fp: '60453.50',
    open_interest_fp: '28274.34',
    close_time: '2026-11-28T22:00:00Z',
    price_ranges: [{ end: '1.0000', start: '0.0000', step: '0.0100' }],
  },
] as const;

/** 一条真实的 multivariate 组合市场（目录必须剔掉它）。 */
export const MVE_MARKET = {  ticker: 'KXMVECROSSCATEGORY-S2026CES545MYZGQYJE7A-NI7A7EOCD',
  event_ticker: 'KXMVECROSSCATEGORY-S2026CES545MYZGQYJE7A',
  market_type: 'binary',
  title: 'no Over 236.5 points,no Over 216.5 points,no Over 225.5 points',
  yes_sub_title: 'no Over 236.5 points,no Over 216.5 points,no Over 225.5 points',
  status: 'active',
  result: '',
  yes_bid_dollars: '0.0000',
  yes_ask_dollars: '0.0000',
  last_price_dollars: '0.0000',
  previous_price_dollars: '0.0000',
  volume_fp: '0.00',
  open_interest_fp: '0.00',
  close_time: '2026-11-30T02:30:00Z',
} as const;

/** 上游 404 的正文（`GET /markets/KXNOPE-XXX`）。 */
export const NOT_FOUND_BODY = { error: { code: 'not_found', message: 'not found' } } as const;

/**
 * 造一整页目录行（只用于分页机制：短页/满页/翻页边界）。
 *
 * 行是真实记录的骨架（字段与上游一致），ticker 换成本地编号 —— 分页测的是
 * 「什么时候该继续请求」，不是内容。
 * @param count - 本页行数。
 * @returns 目录行。
 */
export function catalogPage(count: number): unknown[] {
  return Array.from({ length: count }, (_, index) => ({
    ...CATALOG_MARKETS[1],
    ticker: `KXTEST-26NOV28-${String(index).padStart(3, '0')}`,
    event_ticker: 'KXTEST-26NOV28',
    title: `Test market ${String(index)}`,
    yes_sub_title: `Outcome ${String(index)}`,
  }));
}
