// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/** 117 个 REST 端点 → 面 / id / 档位的唯一覆盖表。 */

export type EndpointTier = 'free' | 'paid' | 'subscription' | 'case-by-case';
export type SurfaceKind = 'venue' | 'detail' | 'dataset' | 'action';

export interface EndpointSurfaceRef {
  readonly kind: SurfaceKind;
  readonly id: string;
}

export interface EndpointSpec {
  readonly method: 'GET' | 'POST';
  readonly path: string;
  readonly surfaces: readonly EndpointSurfaceRef[];
  readonly tier: EndpointTier;
  /** 上游必填参数名。 */
  readonly required: readonly string[];
}

function row(
  method: 'GET' | 'POST',
  path: string,
  tier: EndpointTier,
  required: readonly string[],
  ...surfaces: readonly EndpointSurfaceRef[]
): EndpointSpec {
  return { method, path, tier, required, surfaces };
}

/** 已接线的推送：三个 venue 各一条 trades 连接。 */
export interface StreamSpecRef {
  readonly venue: string;
  readonly channel: 'trades';
  readonly upstream: string;
}

export const STREAMS: readonly StreamSpecRef[] = [
  { venue: 'finnhub', channel: 'trades', upstream: 'wss://ws.finnhub.io' },
  { venue: 'finnhub.forex', channel: 'trades', upstream: 'wss://ws.finnhub.io' },
  { venue: 'finnhub.crypto', channel: 'trades', upstream: 'wss://ws.finnhub.io' },
];

export const ENDPOINTS: readonly EndpointSpec[] = [
  row('GET', '/search', 'free', ['q'], { kind: 'dataset', id: 'finnhub:symbol-search' }),
  row('GET', '/stock/symbol', 'free', ['exchange'], { kind: 'venue', id: 'finnhub:catalog' }),
  row('GET', '/stock/market-status', 'free', ['exchange'], { kind: 'dataset', id: 'finnhub:market-status' }),
  row('GET', '/stock/market-holiday', 'free', ['exchange'], { kind: 'dataset', id: 'finnhub:market-holiday' }),
  row('GET', '/stock/profile', 'paid', [], { kind: 'detail', id: 'finnhub:detail.profile' }),
  row('GET', '/stock/profile2', 'free', [], { kind: 'detail', id: 'finnhub:detail.profile' }),
  row('GET', '/stock/executive', 'paid', ['symbol'], { kind: 'dataset', id: 'finnhub:executives' }),
  row('GET', '/news', 'free', ['category'], { kind: 'dataset', id: 'finnhub:market-news' }),
  row('GET', '/company-news', 'free', ['symbol', 'from', 'to'], { kind: 'detail', id: 'finnhub:detail.news' }),
  row('GET', '/press-releases', 'paid', ['symbol'], { kind: 'dataset', id: 'finnhub:press-releases' }),
  row('GET', '/news-sentiment', 'paid', ['symbol'], { kind: 'dataset', id: 'finnhub:news-sentiment' }),
  row('GET', '/stock/peers', 'free', ['symbol'], { kind: 'dataset', id: 'finnhub:peers' }),
  row('GET', '/stock/metric', 'free', ['symbol', 'metric'], { kind: 'dataset', id: 'finnhub:company-metrics' }),
  row('GET', '/stock/price-metric', 'paid', ['symbol'], { kind: 'dataset', id: 'finnhub:price-metrics' }),
  row('GET', '/ca/symbol-change', 'paid', ['from', 'to'], { kind: 'dataset', id: 'finnhub:symbol-changes' }),
  row('GET', '/ca/isin-change', 'paid', ['from', 'to'], { kind: 'dataset', id: 'finnhub:isin-changes' }),
  row('GET', '/stock/historical-market-cap', 'subscription', ['symbol', 'from', 'to'], { kind: 'dataset', id: 'finnhub:market-cap-history' }),
  row('GET', '/stock/historical-employee-count', 'subscription', ['symbol', 'from', 'to'], { kind: 'dataset', id: 'finnhub:employee-history' }),
  row('GET', '/institutional/profile', 'paid', [], { kind: 'dataset', id: 'finnhub:institution-profile' }),
  row('GET', '/institutional/portfolio', 'paid', ['cik', 'from', 'to'], { kind: 'dataset', id: 'finnhub:institution-portfolio' }),
  row('GET', '/institutional/ownership', 'paid', ['symbol', 'cusip', 'from', 'to'], { kind: 'dataset', id: 'finnhub:institutional-ownership' }),
  row('GET', '/stock/ownership', 'paid', ['symbol'], { kind: 'dataset', id: 'finnhub:ownership' }),
  row('GET', '/stock/fund-ownership', 'paid', ['symbol'], { kind: 'dataset', id: 'finnhub:fund-ownership' }),
  row('GET', '/stock/insider-transactions', 'free', ['symbol'], { kind: 'dataset', id: 'finnhub:insider-transactions' }),
  row('GET', '/stock/insider-sentiment', 'free', ['symbol', 'from', 'to'], { kind: 'dataset', id: 'finnhub:insider-sentiment' }),
  row('GET', '/stock/financials', 'paid', ['symbol', 'statement', 'freq'], { kind: 'dataset', id: 'finnhub:financials' }),
  row('GET', '/stock/financials-reported', 'free', [], { kind: 'dataset', id: 'finnhub:financials-reported' }),
  row('GET', '/stock/revenue-breakdown', 'paid', [], { kind: 'dataset', id: 'finnhub:revenue-breakdown' }),
  row('GET', '/stock/filings', 'free', [], { kind: 'dataset', id: 'finnhub:filings' }),
  row('GET', '/stock/filings-sentiment', 'paid', ['accessNumber'], { kind: 'dataset', id: 'finnhub:filing-sentiment' }),
  row('GET', '/stock/similarity-index', 'paid', [], { kind: 'dataset', id: 'finnhub:similarity-index' }),
  row('GET', '/calendar/ipo', 'free', ['from', 'to'], { kind: 'dataset', id: 'finnhub:ipo-calendar' }),
  row('GET', '/sector/metrics', 'paid', ['region'], { kind: 'dataset', id: 'finnhub:sector-metrics' }),
  row('GET', '/stock/dividend', 'paid', ['symbol', 'from', 'to'], { kind: 'dataset', id: 'finnhub:dividends' }),
  row('GET', '/stock/recommendation', 'free', ['symbol'], { kind: 'dataset', id: 'finnhub:recommendation' }),
  row('GET', '/stock/price-target', 'paid', ['symbol'], { kind: 'dataset', id: 'finnhub:price-target' }),
  row('GET', '/stock/historical-price-target', 'paid', ['symbol'], { kind: 'dataset', id: 'finnhub:price-target-history' }),
  row('GET', '/stock/upgrade-downgrade', 'paid', [], { kind: 'dataset', id: 'finnhub:upgrade-downgrade' }),
  row('GET', '/stock/revenue-estimate', 'paid', ['symbol'], { kind: 'dataset', id: 'finnhub:estimate-revenue' }),
  row('GET', '/stock/ebitda-estimate', 'paid', ['symbol'], { kind: 'dataset', id: 'finnhub:estimate-ebitda' }),
  row('GET', '/stock/ebit-estimate', 'paid', ['symbol'], { kind: 'dataset', id: 'finnhub:estimate-ebit' }),
  row('GET', '/stock/net-income-estimate', 'paid', ['symbol'], { kind: 'dataset', id: 'finnhub:estimate-net-income' }),
  row('GET', '/stock/pretax-income-estimate', 'paid', ['symbol'], { kind: 'dataset', id: 'finnhub:estimate-pretax-income' }),
  row('GET', '/stock/gross-income-estimate', 'paid', ['symbol'], { kind: 'dataset', id: 'finnhub:estimate-gross-income' }),
  row('GET', '/stock/dps-estimate', 'paid', ['symbol'], { kind: 'dataset', id: 'finnhub:estimate-dps' }),
  row('GET', '/stock/fcf-estimate', 'paid', ['symbol'], { kind: 'dataset', id: 'finnhub:estimate-fcf' }),
  row('GET', '/stock/capex-estimate', 'paid', ['symbol'], { kind: 'dataset', id: 'finnhub:estimate-capex' }),
  row('GET', '/stock/ocf-estimate', 'paid', ['symbol'], { kind: 'dataset', id: 'finnhub:estimate-ocf' }),
  row('GET', '/stock/eps-estimate', 'paid', ['symbol'], { kind: 'dataset', id: 'finnhub:estimate-eps' }),
  row('GET', '/stock/earnings', 'free', ['symbol'], { kind: 'dataset', id: 'finnhub:earnings-surprises' }),
  row('GET', '/calendar/earnings', 'free', [], { kind: 'dataset', id: 'finnhub:earnings-calendar' }),
  row('GET', '/quote', 'free', ['symbol'], { kind: 'venue', id: 'finnhub:quote' }),
  row('GET', '/stock/candle', 'paid', ['symbol', 'resolution', 'from', 'to'], { kind: 'venue', id: 'finnhub:history' }),
  row('GET', '/stock/tick', 'paid', ['symbol', 'date', 'limit', 'skip'], { kind: 'dataset', id: 'finnhub:ticks' }),
  row('GET', '/stock/bbo', 'paid', ['symbol', 'date', 'limit', 'skip'], { kind: 'dataset', id: 'finnhub:bbo' }),
  row('GET', '/stock/bidask', 'paid', ['symbol'], { kind: 'dataset', id: 'finnhub:bid-ask' }),
  row('GET', '/stock/split', 'paid', ['symbol', 'from', 'to'], { kind: 'dataset', id: 'finnhub:splits' }),
  row('GET', '/stock/dividend2', 'paid', ['symbol'], { kind: 'dataset', id: 'finnhub:dividends-basic' }),
  row('GET', '/index/constituents', 'paid', ['symbol'], { kind: 'dataset', id: 'finnhub:index-constituents' }),
  row('GET', '/etf/profile', 'paid', [], { kind: 'dataset', id: 'finnhub:etf-profile' }),
  row('GET', '/etf/holdings', 'paid', [], { kind: 'dataset', id: 'finnhub:etf-holdings' }),
  row('GET', '/etf/sector', 'paid', [], { kind: 'dataset', id: 'finnhub:etf-sector' }),
  row('GET', '/etf/country', 'paid', [], { kind: 'dataset', id: 'finnhub:etf-country' }),
  row('GET', '/etf/allocation', 'paid', [], { kind: 'dataset', id: 'finnhub:etf-allocation' }),
  row('GET', '/mutual-fund/profile', 'paid', [], { kind: 'dataset', id: 'finnhub:fund-profile' }),
  row('GET', '/mutual-fund/holdings', 'paid', [], { kind: 'dataset', id: 'finnhub:fund-holdings' }),
  row('GET', '/mutual-fund/sector', 'paid', [], { kind: 'dataset', id: 'finnhub:fund-sector' }),
  row('GET', '/mutual-fund/country', 'paid', [], { kind: 'dataset', id: 'finnhub:fund-country' }),
  row('GET', '/mutual-fund/eet', 'paid', ['isin'], { kind: 'dataset', id: 'finnhub:fund-eet' }),
  row('GET', '/mutual-fund/eet-pai', 'paid', ['isin'], { kind: 'dataset', id: 'finnhub:fund-eet-pai' }),
  row('GET', '/forex/exchange', 'free', [], { kind: 'dataset', id: 'finnhub:forex-exchanges' }),
  row('GET', '/forex/symbol', 'free', ['exchange'], { kind: 'venue', id: 'finnhub.forex:catalog' }, { kind: 'dataset', id: 'finnhub:forex-symbols' }),
  row('GET', '/forex/candle', 'paid', ['symbol', 'resolution', 'from', 'to'], { kind: 'venue', id: 'finnhub.forex:history' }),
  row('GET', '/forex/rates', 'paid', [], { kind: 'dataset', id: 'finnhub:forex-rates' }),
  row('GET', '/crypto/exchange', 'free', [], { kind: 'dataset', id: 'finnhub:crypto-exchanges' }),
  row('GET', '/crypto/symbol', 'free', ['exchange'], { kind: 'venue', id: 'finnhub.crypto:catalog' }, { kind: 'dataset', id: 'finnhub:crypto-symbols' }),
  row('GET', '/crypto/profile', 'paid', ['symbol'], { kind: 'detail', id: 'finnhub.crypto:detail.profile' }),
  row('GET', '/crypto/candle', 'paid', ['symbol', 'resolution', 'from', 'to'], { kind: 'venue', id: 'finnhub.crypto:history' }),
  row('GET', '/scan/pattern', 'paid', ['symbol', 'resolution'], { kind: 'dataset', id: 'finnhub:patterns' }),
  row('GET', '/scan/support-resistance', 'paid', ['symbol', 'resolution'], { kind: 'dataset', id: 'finnhub:support-resistance' }),
  row('GET', '/scan/technical-indicator', 'paid', ['symbol', 'resolution'], { kind: 'dataset', id: 'finnhub:technical-indicators' }),
  row('GET', '/indicator', 'paid', ['symbol', 'resolution', 'from', 'to', 'indicator'], { kind: 'dataset', id: 'finnhub:indicator-series' }),
  row('GET', '/stock/transcripts/list', 'paid', ['symbol'], { kind: 'dataset', id: 'finnhub:transcript-list' }),
  row('GET', '/stock/transcripts', 'paid', ['id'], { kind: 'dataset', id: 'finnhub:transcript' }),
  row('GET', '/stock/earnings-call-live', 'paid', [], { kind: 'dataset', id: 'finnhub:earnings-call-live' }),
  row('GET', '/stock/presentation', 'paid', ['symbol'], { kind: 'dataset', id: 'finnhub:presentations' }),
  row('GET', '/stock/social-sentiment', 'paid', ['symbol'], { kind: 'dataset', id: 'finnhub:social-sentiment' }),
  row('GET', '/stock/investment-theme', 'paid', ['theme'], { kind: 'dataset', id: 'finnhub:investment-theme' }),
  row('GET', '/stock/supply-chain', 'paid', ['symbol'], { kind: 'dataset', id: 'finnhub:supply-chain' }),
  row('GET', '/stock/esg', 'paid', ['symbol'], { kind: 'dataset', id: 'finnhub:esg' }),
  row('GET', '/stock/historical-esg', 'paid', ['symbol'], { kind: 'dataset', id: 'finnhub:esg-history' }),
  row('GET', '/stock/earnings-quality-score', 'paid', ['symbol', 'freq'], { kind: 'dataset', id: 'finnhub:earnings-quality' }),
  row('GET', '/covid19/us', 'free', [], { kind: 'dataset', id: 'finnhub:covid-us' }),
  row('GET', '/fda-advisory-committee-calendar', 'free', [], { kind: 'dataset', id: 'finnhub:fda-calendar' }),
  row('GET', '/stock/uspto-patent', 'free', ['symbol', 'from', 'to'], { kind: 'dataset', id: 'finnhub:patents' }),
  row('GET', '/stock/visa-application', 'free', ['symbol', 'from', 'to'], { kind: 'dataset', id: 'finnhub:visa-applications' }),
  row('GET', '/stock/lobbying', 'free', ['symbol', 'from', 'to'], { kind: 'dataset', id: 'finnhub:lobbying' }),
  row('GET', '/stock/usa-spending', 'free', ['symbol', 'from', 'to'], { kind: 'dataset', id: 'finnhub:usa-spending' }),
  row('GET', '/stock/congressional-trading', 'paid', ['symbol', 'from', 'to'], { kind: 'dataset', id: 'finnhub:congressional-trading' }),
  row('GET', '/bond/profile', 'paid', [], { kind: 'dataset', id: 'finnhub:bond-profile' }),
  row('GET', '/bond/price', 'paid', ['isin', 'from', 'to'], { kind: 'dataset', id: 'finnhub:bond-price' }),
  row('GET', '/bond/tick', 'paid', ['isin', 'date', 'limit', 'skip', 'exchange'], { kind: 'dataset', id: 'finnhub:bond-ticks' }),
  row('GET', '/bond/yield-curve', 'paid', ['code'], { kind: 'dataset', id: 'finnhub:yield-curve' }),
  row('GET', '/bank-branch', 'subscription', ['symbol'], { kind: 'dataset', id: 'finnhub:bank-branches' }),
  row('GET', '/airline/price-index', 'subscription', ['airline', 'from', 'to'], { kind: 'dataset', id: 'finnhub:airline-price-index' }),
  row('GET', '/country', 'free', [], { kind: 'dataset', id: 'finnhub:countries' }),
  row('GET', '/calendar/economic', 'paid', [], { kind: 'dataset', id: 'finnhub:economic-calendar' }),
  row('GET', '/economic/code', 'subscription', [], { kind: 'dataset', id: 'finnhub:economic-codes' }),
  row('GET', '/economic', 'subscription', ['code'], { kind: 'dataset', id: 'finnhub:economic-series' }),
  row('GET', '/stock/international-filings', 'case-by-case', [], { kind: 'dataset', id: 'finnhub:international-filings' }),
  row('GET', '/stock/revenue-breakdown2', 'paid', ['symbol'], { kind: 'dataset', id: 'finnhub:revenue-kpi' }),
  row('GET', '/stock/newsroom', 'paid', ['symbol'], { kind: 'dataset', id: 'finnhub:newsroom' }),
  row('POST', '/ai-chat', 'paid', [], { kind: 'dataset', id: 'finnhub:ai-chat' }),
  row('POST', '/global-filings/search', 'paid', [], { kind: 'dataset', id: 'finnhub:global-filings-search' }),
  row('POST', '/global-filings/search-in-filing', 'paid', [], { kind: 'dataset', id: 'finnhub:global-filings-search-in-filing' }),
  row('GET', '/global-filings/filter', 'paid', ['field'], { kind: 'dataset', id: 'finnhub:global-filings-filter' }),
  row('GET', '/global-filings/download', 'paid', ['documentId'], { kind: 'action', id: 'finnhub.download_filing' }),
];
