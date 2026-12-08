// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/** Alpaca history 切面：双 header → bars → 裁窗口留尾部。 */

import type { HistoryFacet, HistoryQuery } from 'dsh-invest';
import { TIMEFRAMES } from '../shared/descriptor.ts';
import type { AlpacaAuth } from './auth.ts';
import { barsOf } from './parse.ts';
import { alpacaSymbolOf } from './symbol.ts';
import { barsUrl } from './url.ts';

const DAY = 86_400_000;

function barMsOf(timeframe: string): number {
  if (timeframe === '1d') return DAY;
  if (timeframe === '1h') return 3_600_000;
  return Number(timeframe.replace('m', '')) * 60_000;
}

export function alpacaHistoryFacet(options: {
  readonly auth: AlpacaAuth;
  readonly base?: string;
  readonly now?: () => number;
}): HistoryFacet {
  const now = options.now ?? (() => Date.now());
  return {
    caps: { timeframes: [...TIMEFRAMES], pageSize: 5000, adjust: ['none'], planes: { stock: 'stock:us' } },
    async fetch(q: HistoryQuery, port) {
      const symbol = alpacaSymbolOf(q.series.symbol);
      if (symbol === undefined) throw new Error(`${q.series.symbol} 不是美股代码`);
      const timeframe = q.series.timeframe;
      if (!(TIMEFRAMES as readonly string[]).includes(timeframe)) {
        throw new Error(`alpaca 不支持周期 ${String(timeframe)}`);
      }
      const headers = options.auth.headers(q.credentials) ?? options.auth.headers(q.credentials, 'testnet');
      if (headers === undefined) throw new Error('缺少 APCA_API_KEY_ID / APCA_API_SECRET_KEY：在工作区凭据或启动环境里配置');

      const to = Number.isFinite(q.to) ? (q.to as number) : now();
      const limit = q.limit ?? 300;
      const from = Number.isFinite(q.from) ? (q.from as number) : to - limit * barMsOf(timeframe);
      const response = await port.fetchJson(barsUrl({
        symbol, timeframe, from, to, limit,
        ...(options.base === undefined ? {} : { base: options.base }),
      }), { headers });
      if (response.status === 429) throw new Error('HTTP 429');
      if (response.status === 401 || response.status === 403) {
        throw new Error(`Alpaca 拒绝了这个 Key 或 feed（HTTP ${response.status}；免费档只有 iex）`);
      }
      if (response.status < 200 || response.status >= 300) throw new Error(`Alpaca 返回 HTTP ${response.status}`);
      const inside = barsOf(response.body, timeframe).filter((bar) => bar.eventTime >= from && bar.eventTime <= to);
      return { bars: inside.length > limit ? inside.slice(inside.length - limit) : inside };
    },
    classifyError(error) {
      if (error instanceof Error && /HTTP 429|rate-limited/.test(error.message)) return 'rate-limited';
      if (error instanceof Error && /HTTP 40[13]/.test(error.message)) return 'not-covered';
      return undefined;
    },
  };
}
