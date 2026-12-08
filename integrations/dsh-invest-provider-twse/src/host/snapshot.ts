// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 24 小时截面:一次 `GET /exchangeReport/STOCK_DAY_ALL` 拿到全市场收盘行情。
 *
 * 交易所只给「当日收盘价 + 涨跌额」,没有昨收价字段,所以昨收 = 收盘 − 涨跌。
 * 停牌与当日无成交的行收尾是 0,跳过它们 —— 0 不是价格。
 *
 * @module dsh-invest-provider-twse/host/snapshot
 */

import type { EgressPort, SnapshotFacet, SnapshotPage, SnapshotTicker } from 'dsh-invest';
import { OPENAPI_BASE, SNAPSHOT_PATH, USER_AGENT } from '../shared/descriptor.ts';
import { TwseError, classifyTwseError } from './errors.ts';
import { numberOf, textOf } from './parse.ts';

/** 快照的可注入面。 */
export interface SnapshotOptions {
  /** 开放数据源站;测试注入。 */
  readonly base?: string;
  /** 时钟;测试注入。 */
  readonly now?: () => number;
}

/** 一个合法的四位数股票代码。 */
const CODE = /^\d{4}$/u;

/**
 * 造快照切面。
 * @param options - 源站与时钟(测试)。
 * @returns `SnapshotFacet`。
 */
export function twseSnapshotFacet(options: SnapshotOptions = {}): SnapshotFacet {
  const base = options.base ?? OPENAPI_BASE;
  const now = options.now ?? (() => Date.now());

  return {
    caps: {},

    async read(port: EgressPort): Promise<SnapshotPage> {
      const response = await port.fetchJson(`${base}${SNAPSHOT_PATH}`, {
        headers: { 'user-agent': USER_AGENT },
      });
      if (response.status === 429) {
        throw new TwseError('rate-limited', '台湾证交所开放数据限流(HTTP 429),请稍后再读。');
      }
      if (response.status < 200 || response.status >= 300) {
        throw new TwseError('upstream-error', `台湾证交所收盘行情返回 HTTP ${response.status}`);
      }
      if (!Array.isArray(response.body)) {
        throw new TwseError('upstream-error', '台湾证交所收盘行情的响应不是数组');
      }

      const tickers: SnapshotTicker[] = [];
      for (const raw of response.body) {
        if (typeof raw !== 'object' || raw === null) continue;
        const record = raw as Record<string, unknown>;
        const code = textOf(record['Code']);
        if (code === undefined || !CODE.test(code)) continue;
        const close = numberOf(record['ClosingPrice']);
        if (close === undefined || close <= 0) continue;
        const change = numberOf(record['Change']) ?? 0;
        const prevClose = close - change;
        const volume = numberOf(record['TradeVolume']);
        const value = numberOf(record['TradeValue']);
        const open = numberOf(record['OpeningPrice']);
        const high = numberOf(record['HighestPrice']);
        const low = numberOf(record['LowestPrice']);
        tickers.push({
          ticker: code,
          price: close,
          ...(prevClose > 0 ? { prevClose, changePct: (change / prevClose) * 100 } : {}),
          ...(value === undefined ? {} : { quoteVolume: value }),
          ...(volume === undefined ? {} : { volume }),
          ...(open === undefined ? {} : { open }),
          ...(high === undefined ? {} : { high }),
          ...(low === undefined ? {} : { low }),
        });
      }
      return { tickers, asOf: now() };
    },

    classifyError: classifyTwseError,
  };
}
