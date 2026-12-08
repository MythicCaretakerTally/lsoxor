/** Tiingo history 切面：Token header → 闸 → prices → 裁窗口留尾部。 */

import type { CredentialSeam, HistoryFacet, HistoryQuery } from 'dsh-invest';
import { TIMEFRAMES } from '../shared/descriptor.ts';
import type { TiingoAuth } from './auth.ts';
import type { TokenGate } from './gate.ts';
import { suppliedKey } from './key.ts';
import { barsOf } from './parse.ts';
import { tiingoSymbolOf } from './symbol.ts';
import { pricesUrl } from './url.ts';

const DAY = 86_400_000;

function barMsOf(timeframe: string): number {
  if (timeframe === '1d') return DAY;
  if (timeframe === '1h') return 3_600_000;
  return Number(timeframe.replace('m', '')) * 60_000;
}

export function tiingoHistoryFacet(options: {
  readonly auth: TiingoAuth;
  readonly gate: TokenGate;
  /**
   * 宿主的凭据接缝（`ctx.invest.credentials`）。
   *
   * facet 的入参里没有工作区根，所以只能按接缝的默认根解析；`q.credentials`
   * 保留给嵌入方显式注入。
   */
  readonly credentials?: () => CredentialSeam | undefined;
  readonly base?: string;
  readonly now?: () => number;
}): HistoryFacet {
  const now = options.now ?? (() => Date.now());
  return {
    caps: { timeframes: [...TIMEFRAMES], pageSize: 5000, adjust: ['none'], planes: { stock: 'stock:us' } },
    async fetch(q: HistoryQuery, port) {
      const symbol = tiingoSymbolOf(q.series.symbol);
      if (symbol === undefined) throw new Error(`${q.series.symbol} 不是美股代码`);
      const timeframe = q.series.timeframe;
      if (!(TIMEFRAMES as readonly string[]).includes(timeframe)) {
        throw new Error(`tiingo 不支持周期 ${String(timeframe)}`);
      }
      const headers = options.auth.headers(await suppliedKey(options, q.credentials));
      if (headers === undefined) throw new Error('缺少 TIINGO_API_KEY：在工作区凭据或启动环境里配置');
      await options.gate.take();

      const to = Number.isFinite(q.to) ? (q.to as number) : now();
      const limit = q.limit ?? 300;
      const from = Number.isFinite(q.from) ? (q.from as number) : to - limit * barMsOf(timeframe);
      const response = await port.fetchJson(pricesUrl({
        symbol, timeframe, from, to,
        ...(options.base === undefined ? {} : { base: options.base }),
      }), { headers });
      if (response.status === 429) throw new Error('HTTP 429');
      if (response.status === 401 || response.status === 403) {
        throw new Error(`Tiingo 拒绝了这个 Key（HTTP ${response.status}）`);
      }
      if (response.status < 200 || response.status >= 300) throw new Error(`Tiingo 返回 HTTP ${response.status}`);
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
