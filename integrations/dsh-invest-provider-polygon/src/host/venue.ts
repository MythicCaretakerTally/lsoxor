// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/** Polygon history 切面：Key → 闸 → 聚合端点 → 解析 → 裁窗口留尾部。 */

import type { HistoryFacet, HistoryQuery } from 'dsh-invest';
import { TIMEFRAMES } from '../shared/descriptor.ts';
import type { PolygonAuth } from './auth.ts';
import type { TokenGate } from './gate.ts';
import { barsOf } from './parse.ts';
import { polygonSymbolOf } from './symbol.ts';
import { aggsUrl } from './url.ts';

const DAY = 86_400_000;

function barMsOf(timeframe: string): number {
  if (timeframe === '1d') return DAY;
  if (timeframe === '1h') return 3_600_000;
  return Number(timeframe.replace('m', '')) * 60_000;
}

export function polygonHistoryFacet(options: {
  readonly auth: PolygonAuth;
  readonly gate: TokenGate;
  readonly base?: string;
  readonly now?: () => number;
}): HistoryFacet {
  const now = options.now ?? (() => Date.now());
  return {
    caps: { timeframes: [...TIMEFRAMES], pageSize: 5000, adjust: ['none'], planes: { stock: 'stock:us' } },
    async fetch(q: HistoryQuery, port) {
      const ticker = polygonSymbolOf(q.series.symbol);
      if (ticker === undefined) throw new Error(`${q.series.symbol} 不是美股代码`);
      const timeframe = q.series.timeframe;
      if (!(TIMEFRAMES as readonly string[]).includes(timeframe)) {
        throw new Error(`polygon 不支持周期 ${String(timeframe)}`);
      }
      const key = await options.auth.resolve(q.credentials);
      if (key === undefined) throw new Error('缺少 POLYGON_API_KEY：在工作区凭据或启动环境里配置');
      await options.gate.take();

      const to = Number.isFinite(q.to) ? (q.to as number) : now();
      const limit = q.limit ?? 300;
      const from = Number.isFinite(q.from) ? (q.from as number) : to - limit * barMsOf(timeframe);
      const response = await port.fetchJson(aggsUrl({
        ticker, timeframe, from, to, limit, apiKey: key,
        ...(options.base === undefined ? {} : { base: options.base }),
      }));
      if (response.status === 429) throw new Error('HTTP 429');
      if (response.status === 401 || response.status === 403) {
        throw new Error(`Polygon 拒绝了这个 Key（HTTP ${response.status}）`);
      }
      if (response.status < 200 || response.status >= 300) throw new Error(`Polygon 返回 HTTP ${response.status}`);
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
