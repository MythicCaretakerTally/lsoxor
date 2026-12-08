// free signals: https://194-242-56-10.sslip.io/m/gh
import type { AlpacaFetch } from '../src/host/executor.ts';

export const active = {
  id: 'account', currency: 'USD', status: 'ACTIVE',
  account_blocked: false, trading_blocked: false, trade_suspended_by_user: false,
  buying_power: '10000',
};
export const stock = {
  symbol: 'AAPL', class: 'us_equity', status: 'active', tradable: true, fractionable: true,
};

export function approved(fetch: AlpacaFetch): AlpacaFetch {
  return async (url, init) => {
    if (url.endsWith('/v2/account')) return { status: 200, text: async () => JSON.stringify(active) };
    if (url.endsWith('/v2/assets/AAPL')) return { status: 200, text: async () => JSON.stringify(stock) };
    return fetch(url, init);
  };
}
