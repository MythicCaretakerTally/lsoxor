/** Futu history 切面：符号 → OpenD 会话 → 行 → Bar → 裁窗口留尾部。 */

import type { Bar, HistoryCaps, HistoryFacet, HistoryQuery, SocketLike } from 'dsh-invest';
import { KL_TYPE, PAGE_SIZE, TIMEFRAMES } from '../shared/descriptor.ts';
import { FutuError, createFutuClient, type KLineRow } from './client.ts';
import { dateOf, zonedMsOf } from './time.ts';
import { futuSymbolOf, type FutuMarket } from './symbol.ts';

const DAY = 86_400_000;
const TIMEZONE: Readonly<Record<FutuMarket, string>> = {
  HK: 'Asia/Hong_Kong',
  US: 'America/New_York',
  SH: 'Asia/Shanghai',
  SZ: 'Asia/Shanghai',
};

function timeZoneOf(ticker: string): string | undefined {
  const symbol = futuSymbolOf(ticker);
  return symbol === undefined ? undefined : TIMEZONE[symbol.market];
}

export function futuHistoryFacet(options: {
  readonly openWebSocket?: (url: string) => Promise<SocketLike>;
  readonly url?: string;
  readonly now?: () => number;
  /** 市场 → K 线平面；四个 venue 分属港/美/沪/深。 */
  readonly planes?: HistoryCaps['planes'];
}): HistoryFacet {
  const now = options.now ?? (() => Date.now());
  return {
    caps: { timeframes: [...TIMEFRAMES], pageSize: PAGE_SIZE, adjust: ['none'], ...(options.planes === undefined ? {} : { planes: options.planes }) },
    async fetch(q: HistoryQuery, port) {
      const symbol = futuSymbolOf(q.series.symbol);
      if (symbol === undefined) throw new Error(`${q.series.symbol} 不是 Futu 代码（用 700.HK / AAPL.US / 600519.SH）`);
      const timeframe = q.series.timeframe;
      const klType = KL_TYPE[timeframe as keyof typeof KL_TYPE];
      if (klType === undefined || !(TIMEFRAMES as readonly string[]).includes(timeframe)) {
        throw new Error(`futu 不支持周期 ${String(timeframe)}`);
      }
      const opener = options.openWebSocket ?? port.openWebSocket;
      if (opener === undefined) throw new FutuError('本部署未开 WebSocket 出站（EgressPort.openWebSocket 不存在）', true);

      const zone = TIMEZONE[symbol.market];
      const to = Number.isFinite(q.to) ? (q.to as number) : now();
      const limit = Math.max(1, Math.min(PAGE_SIZE, Math.floor(q.limit ?? PAGE_SIZE)));
      const from = Number.isFinite(q.from) ? (q.from as number) : to - limit * (timeframe === '1d' ? DAY : timeframe === '1h' ? 3_600_000 : Number(timeframe.replace('m', '')) * 60_000);

      const client = createFutuClient({ openWebSocket: opener, ...(options.url === undefined ? {} : { url: options.url }) });
      try {
        const rows = await client.historyKLine({
          symbol,
          klType,
          beginDate: dateOf(from, zone),
          endDate: dateOf(to, zone),
          maxCount: limit,
        });
        const bars: Bar[] = [];
        for (const row of rows) {
          const eventTime = timeframe === '1d'
            ? Math.floor(zonedMsOf(`${row.time.slice(0, 10)} 00:00:00`, zone) / DAY) * DAY
            : zonedMsOf(row.time, zone);
          bars.push(barOf(row, eventTime));
        }
        const inside = bars
          .sort((left, right) => left.eventTime - right.eventTime)
          .filter((bar) => bar.eventTime >= from && bar.eventTime <= to);
        return { bars: inside.length > limit ? inside.slice(inside.length - limit) : inside };
      } finally {
        client.close();
      }
    },
    classifyError(error) {
      if (error instanceof FutuError) return error.notCovered ? 'not-covered' : undefined;
      return undefined;
    },
  };
}

function barOf(row: KLineRow, eventTime: number): Bar {
  return {
    eventTime: eventTime as unknown as Bar['eventTime'],
    open: row.open,
    high: row.high,
    low: row.low,
    close: row.close,
    ...(row.volume === undefined ? {} : { volume: row.volume }),
  };
}

export { timeZoneOf };
