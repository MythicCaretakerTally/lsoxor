/**
 * 腾讯盘口 reader：给 market 的 `orderbook` 通道供实时五档（详情不再有 depth section）。
 *
 * 字段下标是腾讯的协议知识，只留在本包；核心只认识 `DepthSnapshot`。
 * 首次走 `newfqkline/get` 拿 UTF-8 名称与第一屏盘口，之后轮询 `qt.gtimg.cn`
 * （不占 K 线端的配额）。名称只有首次拿得到，因为 `qt.gtimg.cn&fmt=json`
 * 的名称是 GBK 被按 UTF-8 解码后的乱码。
 *
 * @module dsh-invest-provider-tencent-finance/host/detail
 */

import type {
  DepthLevel,
  DepthSnapshot,
  DetailPorts,
  DetailQuery,
  DetailResult,
  StreamTicker,
} from 'dsh-invest';
import { DAILY_BASE_URL, SOURCE_LABEL } from '../shared/descriptor.ts';
import { A_SHARE_HOLIDAYS } from './holidays.ts';
import { fetchWithHostFallback, type KlineHttp } from './kline-hosts.ts';
import { tencentTradableSymbolOf } from './symbol.ts';

/**
 * 名称缓存上限。
 *
 * 名称只用于展示，跨请求共享是合理的；但缓存随「请求过的标的数」单调增长，
 * 不封顶就是一条长跑进程里的泄漏（I-04）。导出是为了让用例按同一个上限造边界。
 */
export const NAME_CACHE_LIMIT = 5000;

const UA = 'Mozilla/5.0 (compatible; dsh-invest detail)';
const CN_VENUES = new Set(['tencent', 'eastmoney', 'sse', 'szse']);

const SHANGHAI_CLOCK = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Shanghai',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  weekday: 'short',
  hourCycle: 'h23',
});
const A_SHARE_HOLIDAY_SET = new Set(A_SHARE_HOLIDAYS);

/** 沪深 A 股是否在交易时段（含周末/法定节假日判断）。 */
function isAshareSession(now: number): boolean {
  const parts = SHANGHAI_CLOCK.formatToParts(new Date(now));
  const at = (type: string): string => parts.find((part) => part.type === type)?.value ?? '';
  const weekday = at('weekday');
  if (weekday === 'Sat' || weekday === 'Sun') return false;
  const date = `${at('year')}-${at('month')}-${at('day')}`;
  if (A_SHARE_HOLIDAY_SET.has(date)) return false;
  const minutes = Number(at('hour')) * 60 + Number(at('minute'));
  return (minutes >= 9 * 60 + 30 && minutes < 11 * 60 + 30)
    || (minutes >= 13 * 60 && minutes < 15 * 60);
}

/** 对象但不是数组。 */
function recordOf(value: unknown): Record<string, unknown> | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : undefined;
}

/** 数组。 */
function arrayOf(value: unknown): readonly unknown[] | undefined {
  return Array.isArray(value) ? value : undefined;
}

/** 非空数字字符串/数字 → number；空串/缺失 → undefined。 */
function numberOf(value: unknown): number | undefined {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : undefined;
  }
  return undefined;
}

/** 腾讯 symbol；A 股（0/3/6）与场内基金（1/5）共用报价/盘口/逐笔口径。 */
export function symbolOf(ticker: string): string | undefined {
  const symbol = tencentTradableSymbolOf(ticker);
  if (symbol === undefined) return undefined;
  const code = symbol.slice(2);
  return /^[01356]/.test(code) ? symbol : undefined;
}

/** 五档量：腾讯给的是手，一律折成股。 */
function levelVolumeOf(raw: number | undefined): number | undefined {
  return raw === undefined ? undefined : raw * 100;
}

/** 总量单位：科创板（688/689）已经是股，其余是手。 */
function totalVolumeOf(raw: number | undefined, symbol: string): number | undefined {
  if (raw === undefined) return undefined;
  const code = symbol.slice(2);
  return raw * (code.startsWith('688') || code.startsWith('689') ? 1 : 100);
}

/** `YYYYMMDDHHmmss`（上海）→ epoch。 */
function timeOf(raw: unknown): number | undefined {
  if (typeof raw !== 'string') return undefined;
  const match = /^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})$/.exec(raw.trim());
  if (match === null) return undefined;
  const time = Date.parse(
    `${match[1]}-${match[2]}-${match[3]}T${match[4]}:${match[5]}:${match[6]}+08:00`,
  );
  return Number.isFinite(time) ? time : undefined;
}

/** 从一对下标读一档。 */
function levelAt(values: readonly unknown[], priceAt: number, volumeAt: number, symbol: string): DepthLevel | undefined {
  const price = numberOf(values[priceAt]);
  const volume = levelVolumeOf(numberOf(values[volumeAt]));
  if (price === undefined || volume === undefined || price <= 0 || volume <= 0) return undefined;
  return { price, volume };
}

/** 把腾讯的 88 字段数组折成 `DepthSnapshot`；`name` 来自 provider 实例的缓存。 */
function snapshotOf(
  values: readonly unknown[],
  symbol: string,
  now: number,
  name?: string,
): DetailResult<DepthSnapshot> {
  if (values.length < 53) {
    return { ok: false, code: 'upstream-error', message: '腾讯行情字段不足 53 个。', retryable: true };
  }
  const last = numberOf(values[3]);
  const prevClose = numberOf(values[4]);
  if (last === undefined || prevClose === undefined) {
    return { ok: false, code: 'not-covered', message: '腾讯没有返回这只标的的行情。' };
  }
  const bids: DepthLevel[] = [];
  for (let index = 0; index < 5; index += 1) {
    const level = levelAt(values, 9 + index * 2, 10 + index * 2, symbol);
    if (level !== undefined) bids.push(level);
  }
  const asks: DepthLevel[] = [];
  for (let index = 0; index < 5; index += 1) {
    const level = levelAt(values, 19 + index * 2, 20 + index * 2, symbol);
    if (level !== undefined) asks.push(level);
  }
  const amountWan = numberOf(values[37]);
  const asOf = timeOf(values[30]) ?? now;
  /*
   * 收盘/午休/周末/节假日不是「源坏了」：此时行情本来就不再变化，
   * 标成 stale 会让选择器把正常盘口当成失败并反复熔断。
   */
  const marketClosed = !isAshareSession(now);
  const stale = !marketClosed && ((amountWan === 0 && last === prevClose && last > 0)
    || now - asOf > 5 * 60_000);
  return {
    ok: true,
    asOf,
    ...(stale ? { stale: true } : {}),
    data: {
      ...(name === undefined ? {} : { name }),
      asOf,
      ...(marketClosed ? { marketClosed: true, note: '休市' } : {}),
      last,
      prevClose,
      open: numberOf(values[5]),
      high: numberOf(values[33]),
      low: numberOf(values[34]),
      change: numberOf(values[31]),
      changePct: numberOf(values[32]),
      volume: totalVolumeOf(numberOf(values[6]), symbol),
      turnover: amountWan === undefined ? undefined : amountWan * 10_000,
      turnoverRate: numberOf(values[38]),
      limitUp: numberOf(values[47]),
      limitDown: numberOf(values[48]),
      currency: 'CNY',
      timezone: 'Asia/Shanghai',
      bids,
      asks,
      ...(stale ? { stale: true, note: '无成交 / 非实时。' } : {}),
    },
  };
}

/** 报价字段 → `StreamTicker`；与盘口共用同一份 88 字段数组。 */
function tickerOf(values: readonly unknown[], symbol: string, now: number): DetailResult<StreamTicker> {
  if (values.length < 53) {
    return { ok: false, code: 'upstream-error', message: '腾讯行情字段不足 53 个。', retryable: true };
  }
  const last = numberOf(values[3]);
  if (last === undefined) {
    return { ok: false, code: 'not-covered', message: '腾讯没有返回这只标的的行情。' };
  }
  const bid = numberOf(values[9]);
  const ask = numberOf(values[19]);
  const quoteVolume = numberOf(values[37]);
  const baseVolume = totalVolumeOf(numberOf(values[6]), symbol);
  const asOf = timeOf(values[30]) ?? now;
  return {
    ok: true,
    asOf,
    data: {
      last,
      ...(bid === undefined || bid <= 0 ? {} : { bid }),
      ...(ask === undefined || ask <= 0 ? {} : { ask }),
      ...(numberOf(values[5]) === undefined ? {} : { open: numberOf(values[5]) }),
      ...(numberOf(values[33]) === undefined ? {} : { high: numberOf(values[33]) }),
      ...(numberOf(values[34]) === undefined ? {} : { low: numberOf(values[34]) }),
      ...(numberOf(values[4]) === undefined ? {} : { prevClose: numberOf(values[4]) }),
      ...(numberOf(values[32]) === undefined ? {} : { changePct: numberOf(values[32]) }),
      ...(baseVolume === undefined ? {} : { baseVolume }),
      ...(quoteVolume === undefined ? {} : { quoteVolume: quoteVolume * 10_000 }),
      timestamp: asOf,
    },
  };
}

/** 从 K 线响应里取 `data[symbol].qt[symbol]`。 */
function quoteFromKline(body: unknown, symbol: string): readonly unknown[] | undefined {
  const data = recordOf(recordOf(body)?.['data']);
  const item = recordOf(data?.[symbol]);
  const qt = recordOf(item?.['qt']);
  return arrayOf(qt?.[symbol]);
}

/** 从 `qt.gtimg.cn&fmt=json` 里取数组。 */
function quoteFromQt(body: unknown, symbol: string): readonly unknown[] | undefined {
  return arrayOf(recordOf(body)?.[symbol]);
}

/** 一次上游的状态映射。 */
function failureOf(status: number, what: string): DetailResult<never> | undefined {
  if (status === 404) return { ok: false, code: 'not-covered', message: `腾讯没有 ${what}。` };
  if (status === 429) return { ok: false, code: 'rate-limited', message: '腾讯限速，请稍后重试。', retryable: true };
  if (status < 200 || status >= 300) {
    return { ok: false, code: 'upstream-error', message: `腾讯 ${what} 返回 HTTP ${status}。`, retryable: true };
  }
  return undefined;
}

/** 腾讯行情 reader：`orderbook` 读五档，`ticker` 只读报价字段。 */
export interface TencentQuoteReader {
  accepts(ref: { venue: string; ticker: string }): boolean;
  depth(query: DetailQuery, ports: DetailPorts): Promise<DetailResult<DepthSnapshot>>;
  ticker(query: DetailQuery, ports: DetailPorts): Promise<DetailResult<StreamTicker>>;
}

export function tencentQuoteReader(): TencentQuoteReader {
  /**
   * 名称缓存：腾讯 symbol → UTF-8 名称，**按工作区的出站面隔离**。
   *
   * 注册表里 provider 是全局单例，模块级/实例级 Map 会让 A 工作区缓存的名称被
   * B 工作区读到。核心给每个工作区一份稳定的 `ports.fetchJson`（同一工作区跨
   * 请求复用、换设置才换新对象），所以用它当 WeakMap 键：既隔离工作区，又保留
   * 同工作区跨轮询的缓存。上限仍然是 {@link NAME_CACHE_LIMIT}。
   */
  const namesByFetch = new WeakMap<DetailPorts['fetchJson'], Map<string, string>>();
  const namesOf = (port: DetailPorts): Map<string, string> => {
    let names = namesByFetch.get(port.fetchJson);
    if (names === undefined) {
      names = new Map<string, string>();
      namesByFetch.set(port.fetchJson, names);
    }
    return names;
  };
  const rememberName = (names: Map<string, string>, symbol: string, name: string): void => {
    names.set(symbol, name);
    if (names.size <= NAME_CACHE_LIMIT) return;
    const oldest = names.keys().next();
    if (oldest.done !== true) names.delete(oldest.value);
  };

  return {
    accepts: ({ venue, ticker }) => CN_VENUES.has(venue.toLowerCase()) && symbolOf(ticker) !== undefined,
    async depth(query: DetailQuery, ports: DetailPorts): Promise<DetailResult<DepthSnapshot>> {
      const symbol = symbolOf(query.ticker);
      if (symbol === undefined) {
        return { ok: false, code: 'not-covered', message: '腾讯不提供这只标的的盘口。' };
      }

      const names = namesOf(ports);
      // 首次：拿名称 + 第一屏盘口；失败不阻断，回退 qt。
      let values: readonly unknown[] | undefined;
      if (!names.has(symbol)) {
        try {
          // 名称这一跳同样会被 WAF 挡住:与 K 线共用主/备/网关回退。
          const http: KlineHttp = async (url) => {
            const response = await ports.fetchJson(url, { headers: { 'user-agent': UA } });
            return { status: response.status, body: response.body };
          };
          const { status, body } = await fetchWithHostFallback(http, DAILY_BASE_URL, 'depth-name',
            (host) => `${host}/appstock/app/newfqkline/get?param=${symbol},day,,,1,qfq`);
          if (status >= 200 && status < 300) {
            values = quoteFromKline(body, symbol);
            const rawName = values?.[1];
            if (typeof rawName === 'string' && rawName.trim() !== '') rememberName(names, symbol, rawName.trim());
          } else {
            ports.warn(`腾讯盘口首次请求失败(HTTP ${status})，回退 qt。`);
          }
        } catch (error) {
          ports.warn(`腾讯盘口首次请求失败，回退 qt：${error instanceof Error ? error.message : String(error)}`);
        }
      }

      if (values === undefined) {
        try {
          const { status, body } = await ports.fetchJson(
            `https://qt.gtimg.cn/q=${symbol}&fmt=json`,
            { headers: { 'user-agent': UA } },
          );
          const failed = failureOf(status, '盘口');
          if (failed !== undefined) return failed;
          values = quoteFromQt(body, symbol);
        } catch (error) {
          return {
            ok: false,
            code: 'upstream-error',
            message: error instanceof Error ? error.message : String(error),
            retryable: true,
          };
        }
      }

      if (values === undefined) {
        return { ok: false, code: 'not-covered', message: '腾讯没有返回这只标的的盘口。' };
      }
      return snapshotOf(values, symbol, ports.now(), names.get(symbol));
    },
    async ticker(query: DetailQuery, ports: DetailPorts): Promise<DetailResult<StreamTicker>> {
      const symbol = symbolOf(query.ticker);
      if (symbol === undefined) {
        return { ok: false, code: 'not-covered', message: '腾讯不提供这只标的的报价。' };
      }
      // ticker 不拿名称、不读 K 线：一条 `qt` 报价就够，失败也不该拖累盘口那条连接。
      try {
        const { status, body } = await ports.fetchJson(
          `https://qt.gtimg.cn/q=${symbol}&fmt=json`,
          { headers: { 'user-agent': UA } },
        );
        const failed = failureOf(status, '报价');
        if (failed !== undefined) return failed;
        const values = quoteFromQt(body, symbol);
        if (values === undefined) {
          return { ok: false, code: 'not-covered', message: '腾讯没有返回这只标的的行情。' };
        }
        return tickerOf(values, symbol, ports.now());
      } catch (error) {
        return {
          ok: false,
          code: 'upstream-error',
          message: error instanceof Error ? error.message : String(error),
          retryable: true,
        };
      }
    },
  };
}
