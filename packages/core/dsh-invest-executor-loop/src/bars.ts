// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
export interface InboundBar {
  readonly venue: string;
  readonly instrument: string;
  readonly timeframe: string;
  readonly time: number;
  readonly open: number;
  readonly high: number;
  readonly low: number;
  readonly close: number;
  readonly volume?: number;
}

export interface BarAggregate {
  readonly key: string;
  readonly venue: string;
  readonly instrument: string;
  readonly timeframe: string;
  readonly first: number;
  readonly last: number;
  readonly high: number;
  readonly low: number;
  readonly count: number;
  readonly volume: number;
  readonly fromTime: number;
  readonly toTime: number;
}

export interface BarInbox {
  add(bar: InboundBar): boolean;
  drain(): readonly BarAggregate[];
  peek(): readonly BarAggregate[];
}

export const barKey = (bar: Pick<InboundBar, 'venue' | 'instrument' | 'timeframe'>): string =>
  `${bar.venue}|${bar.instrument}|${bar.timeframe}`;

function price(value: number): boolean {
  return Number.isFinite(value) && value > 0;
}

/** 内存 bar 聚合；只保留每个 series 的区间统计。 */
export function createBarInbox(): BarInbox {
  let map = new Map<string, BarAggregate>();
  return {
    add(bar) {
      if (bar.venue === '' || bar.instrument === '' || bar.timeframe === '') return false;
      if (!Number.isSafeInteger(bar.time) || bar.time < 0) return false;
      if (!price(bar.open) || !price(bar.high) || !price(bar.low) || !price(bar.close)) return false;
      if (bar.high < bar.low) return false;
      if (bar.volume !== undefined && (!Number.isFinite(bar.volume) || bar.volume < 0)) return false;
      const key = barKey(bar);
      const previous = map.get(key);
      map.set(key, previous === undefined
        ? {
            key, venue: bar.venue, instrument: bar.instrument, timeframe: bar.timeframe,
            first: bar.open, last: bar.close, high: bar.high, low: bar.low, count: 1,
            volume: bar.volume ?? 0, fromTime: bar.time, toTime: bar.time,
          }
        : {
            ...previous, last: bar.close,
            high: Math.max(previous.high, bar.high), low: Math.min(previous.low, bar.low),
            count: previous.count + 1, volume: previous.volume + (bar.volume ?? 0),
            fromTime: Math.min(previous.fromTime, bar.time), toTime: Math.max(previous.toTime, bar.time),
          });
      return true;
    },
    peek() {
      return Object.freeze([...map.values()].map((aggregate) => Object.freeze({ ...aggregate })));
    },
    drain() {
      const out = [...map.values()].map((aggregate) => Object.freeze({ ...aggregate }));
      map = new Map();
      return Object.freeze(out);
    },
  };
}
