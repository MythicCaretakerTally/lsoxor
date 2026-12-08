// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 日线切面:公共数据门户的「주식시세정보」(금융위원회, `getStockPriceInfo_V2`)。
 *
 * 需要服务密钥(`DATA_GO_KR_KEY`)。一次读按 `beginBasDt`/`endBasDt` 取一段,按
 * `numOfRows` 翻页,凑够一页就停。
 *
 * @module dsh-invest-provider-krx/host/history
 */

import type { Bar, EgressPort, HistoryFacet, HistoryQuery } from 'dsh-invest';
import {
  DATA_GO_KR_BASE,
  KEY_ENV,
  MAX_PAGES,
  PAGE_SIZE,
  REQUEST_INTERVAL_MS,
  TIMEFRAMES,
  USER_AGENT,
  dateStampOf,
  krxCodeOf,
  priceUrl,
} from '../shared/descriptor.ts';
import { KrxError, classifyKrxError } from './errors.ts';
import { pricePageOf } from './parse.ts';

const DAY = 86_400_000;

/** 日线切面的可注入面。 */
export interface HistoryOptions {
  /** 服务根;测试注入。 */
  readonly base?: string;
  /** 密钥来源;缺省读启动环境。 */
  readonly environment?: () => Record<string, string | undefined>;
  /** 时钟;测试注入。 */
  readonly now?: () => number;
  /** 两次请求之间的最小间隔;测试传 0。 */
  readonly intervalMs?: number;
}

/**
 * 造日线切面。
 * @param options - 服务根、密钥、时钟与节奏(测试)。
 * @returns `HistoryFacet`。
 */
export function krxHistoryFacet(options: HistoryOptions = {}): HistoryFacet {
  const base = options.base ?? DATA_GO_KR_BASE;
  const environment = options.environment ?? (() => process.env);
  const now = options.now ?? (() => Date.now());
  const interval = Math.max(0, options.intervalMs ?? REQUEST_INTERVAL_MS);
  let lastAt = 0;

  const pace = async (): Promise<void> => {
    if (interval === 0) return;
    const wait = interval - (Date.now() - lastAt);
    if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
    lastAt = Date.now();
  };

  return {
    caps: {
      timeframes: [...TIMEFRAMES],
      pageSize: PAGE_SIZE,
      adjust: ['none'],
    },

    async fetch(q: HistoryQuery, port: EgressPort) {
      const code = krxCodeOf(q.series.symbol);
      if (code === undefined) {
        throw new KrxError('not-covered', `${q.series.symbol} 不是 KRX 的六位代码`);
      }
      if (!(TIMEFRAMES as readonly string[]).includes(q.series.timeframe)) {
        throw new KrxError('not-covered', `KRX 只有日线,没有 ${q.series.timeframe}`);
      }
      const key = environment()[KEY_ENV]?.trim();
      if (key === undefined || key === '') {
        throw new KrxError(
          'not-covered',
          `缺少 ${KEY_ENV}:韩国交易所的日线走公共数据门户的「주식시세정보」,要在 data.go.kr 申请服务密钥(用「일반 인증키(Decoding)」那一串)。`,
        );
      }

      const to = Number.isFinite(q.to) ? q.to as number : now();
      const limit = Math.max(1, Math.min(PAGE_SIZE, Math.floor(q.limit ?? PAGE_SIZE)));
      const from = Number.isFinite(q.from) ? q.from as number : to - limit * DAY * 2;
      if (from >= to) return { bars: [] };

      const collected = new Map<number, Bar>();
      let total = 0;
      for (let page = 1; page <= MAX_PAGES; page += 1) {
        await pace();
        const response = await port.fetchJson(
          priceUrl(key, code, dateStampOf(from), dateStampOf(to), page, base),
          { headers: { 'user-agent': USER_AGENT, accept: 'application/json' } },
        );
        if (response.status === 429) {
          throw new KrxError('rate-limited', '公共数据门户限流(HTTP 429),请稍后再读。');
        }
        if (response.status < 200 || response.status >= 300) {
          throw new KrxError('upstream-error', `公共数据门户返回 HTTP ${response.status}`);
        }
        const parsed = pricePageOf(response.body);
        // 正常是 `00`;密钥错误/配额用尽会带自己的码,直接抛出来比空图有用。
        if (parsed.code !== '' && parsed.code !== '00') {
          throw new KrxError('upstream-error', `公共数据门户回应 ${parsed.code}:${parsed.message}`);
        }
        total = parsed.total;
        for (const bar of parsed.bars) {
          if (bar.eventTime < from || bar.eventTime > to) continue;
          collected.set(bar.eventTime, bar);
        }
        if (collected.size >= limit || page * 100 >= total) break;
      }

      const inside = [...collected.values()].sort((left, right) => left.eventTime - right.eventTime);
      const tail = inside.length > limit ? inside.slice(inside.length - limit) : inside;
      return { bars: tail };
    },

    classifyError: classifyKrxError,
  };
}
