// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/** 走真实 manifest 和宿主投影，行情与账户都用隔离的测试数据。 */
import { vi } from 'vitest';
import type { ExecutorScope, OrderIntent, PaperBarQuery, TradingAccount, VenueManifest } from 'dsh-invest';
import type { CashPaperExecutor } from '../src/index.ts';
import { projectExecution } from '../../../dsh-invest/src/host/invest/execution.ts';
import { TdxDays } from '../../../../integrations/dsh-invest-provider-tdx/src/host/days.ts';
import { alpacaManifests } from '../../../../integrations/dsh-invest-provider-alpaca/src/shared/manifest.ts';
import { ecbManifests } from '../../../../integrations/dsh-invest-provider-ecb/src/shared/manifest.ts';
import { finnhubManifests } from '../../../../integrations/dsh-invest-provider-finnhub/src/shared/manifest.ts';
import { fortytwoManifests } from '../../../../integrations/dsh-invest-provider-fortytwo/src/shared/manifest.ts';
import { futuManifests } from '../../../../integrations/dsh-invest-provider-futu/src/shared/manifest.ts';
import { jpxManifests } from '../../../../integrations/dsh-invest-provider-jpx/src/shared/manifest.ts';
import { kalshiManifests } from '../../../../integrations/dsh-invest-provider-kalshi/src/shared/manifest.ts';
import { klineShareManifests } from '../../../../integrations/dsh-invest-provider-klineshare/src/shared/manifest.ts';
import { krxManifests } from '../../../../integrations/dsh-invest-provider-krx/src/shared/manifest.ts';
import { nseManifests } from '../../../../integrations/dsh-invest-provider-nse/src/shared/manifest.ts';
import { polygonManifests } from '../../../../integrations/dsh-invest-provider-polygon/src/shared/manifest.ts';
import { sinaManifests } from '../../../../integrations/dsh-invest-provider-sina/src/shared/manifest.ts';
import { tdxVenue } from '../../../../integrations/dsh-invest-provider-tdx/src/shared/manifest.ts';
import { tickDbManifests } from '../../../../integrations/dsh-invest-provider-tickdb/src/shared/manifest.ts';
import { tiingoManifests } from '../../../../integrations/dsh-invest-provider-tiingo/src/shared/manifest.ts';
import { tushareManifests } from '../../../../integrations/dsh-invest-provider-tushare/src/shared/manifest.ts';
import { twelveManifests } from '../../../../integrations/dsh-invest-provider-twelvedata/src/shared/manifest.ts';
import { twseManifests } from '../../../../integrations/dsh-invest-provider-twse/src/shared/manifest.ts';
import { yahooManifests } from '../../../../integrations/dsh-invest-provider-yahoo/src/shared/manifest.ts';

const blocked = async (): Promise<never> => { throw new Error('unexpected network access'); };
const auth = { headers: () => undefined, resolve: blocked, refName: () => '' };
const gate = { take: blocked };
export const manifests: readonly VenueManifest[] = [
  ...alpacaManifests({ auth }), ...ecbManifests(), ...finnhubManifests({ auth: {} }),
  ...fortytwoManifests(), ...futuManifests(), ...jpxManifests(), ...kalshiManifests(),
  ...klineShareManifests(auth), ...krxManifests(), ...nseManifests(), ...polygonManifests({ auth, gate }),
  ...sinaManifests(), tdxVenue({ days: new TdxDays({ now: () => 0 }) }), ...tickDbManifests(auth),
  ...tiingoManifests({ auth, gate }), ...tushareManifests(), ...twelveManifests({ auth, gate }),
  ...twseManifests(), ...yahooManifests(),
];
export const factories = manifests.flatMap((m) => m.facets.execution ? projectExecution(m, m.facets.execution) : []);
const outcome = '0x38d8ca35d8662b2c6c94199497d787c93aa34fee.2';
export const cases: [venue: string, market: string, currency: string, ticker: string, normalized?: string][] = [
  ['alpaca', 'stock', 'USD', 'aapl', 'AAPL'],
  ['ecb.fx', 'fx', 'USD', 'EURUSD'],
  ['finnhub', 'stock', 'USD', 'AAPL'],
  ['finnhub.crypto', 'spot', 'USDT', 'BTCUSDT', 'BINANCE:BTCUSDT'],
  ['finnhub.forex', 'fx', 'USD', 'EUR_USD', 'OANDA:EUR_USD'],
  ['fortytwo', 'prediction', 'USDT', outcome],
  ['futu.hk', 'stock', 'HKD', '700.HK'],
  ['futu.us', 'stock', 'USD', 'AAPL.US'],
  ['futu.sh', 'stock', 'CNY', '600519.SH'],
  ['futu.sz', 'stock', 'CNY', '000001.SZ'],
  ['jpx', 'stock', 'JPY', '7203.T', '7203'],
  ['kalshi', 'prediction', 'USD', 'KXBTCD-26NOV2817-T58999.99'],
  ['klineshare', 'stock', 'CNY', '600519.SS'],
  ['klineshare', 'etf', 'CNY', '510300.SS'],
  ['krx', 'stock', 'KRW', '005930'],
  ['nse', 'stock', 'INR', 'INFY.NS', 'INFY'],
  ['polygon', 'stock', 'USD', 'AAPL'],
  ['sina.cn', 'stock', 'CNY', 'sh600519'],
  ['sina.cn.etf', 'etf', 'CNY', 'sh510300'],
  ['tdx', 'stock', 'CNY', '600519'],
  ['tickdb', 'stock', 'CNY', '600519.SH'],
  ['tiingo', 'stock', 'USD', 'AAPL'],
  ['tiingo.fx', 'fx', 'USD', 'EUR/USD', 'EURUSD'],
  ['tushare.sh.stock', 'stock', 'CNY', '600519.SH', '600519'],
  ['tushare.sz.stock', 'stock', 'CNY', '000001'],
  ['tushare.bj.stock', 'stock', 'CNY', '920982'],
  ['twelvedata', 'stock', 'USD', 'AAPL'],
  ['twelvedata.fx', 'fx', 'USD', 'EURUSD'],
  ['twse', 'stock', 'TWD', '2330'],
  ['yahoo.us', 'stock', 'USD', 'AAPL'],
  ['yahoo.hk', 'stock', 'HKD', 'hk00700', '0700.HK'],
  ['yahoo.cn', 'stock', 'CNY', 'sh600519', '600519.SS'],
  ['yahoo.jp', 'stock', 'JPY', '7203.T'],
  ['yahoo.kr', 'stock', 'KRW', '005930.KS'],
  ['yahoo.tw', 'stock', 'TWD', '2330.TW'],
  ['yahoo.in', 'stock', 'INR', 'INFY.NS'],
];

export function setup(venue: string, market: string, ticker: string, price = 10, open = true) {
  const id = `paper:${venue}:${market}`;
  const factory = factories.find((f) => f.id === id)!;
  const bar = vi.fn(async (_query: PaperBarQuery) => ({
    at: 100, open: price, high: price, low: price, close: price,
  }));
  let now = 100;
  function advance(close: number) {
    now += 86_400_000;
    bar.mockResolvedValue({ at: now, open: close, high: close, low: close, close });
  }
  const scope: ExecutorScope = {
    root: '.', now: () => now, egress: blocked,
    credentialStore: () => { throw new Error('unexpected credentials'); },
    paper: { bar, instrument: async () => undefined, funding: async () => [], session: async () => ({ open }) },
  };
  const account: TradingAccount = {
    id: 'a', label: 'paper', executorId: id, mode: 'paper', balance: 100_000,
    defaultRiskRuleId: 'full-access', createdAt: 1, updatedAt: 1,
  };
  const intent: OrderIntent = {
    clientOrderId: 'c', executorSessionId: 's', accountId: 'a', basis: 'test',
    instrument: { venue, market, ticker }, side: 'buy', type: 'market', qty: 1000, referencePrice: price * 1.01,
  };
  const executor = factory.create(scope) as CashPaperExecutor;
  return { id, factory, scope, executor, bar, account, intent, advance };
}
