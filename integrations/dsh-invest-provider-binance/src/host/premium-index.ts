// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * Binance USDⓈ-M 的标记价 / 资金费率 / 最新价。
 *
 * 这三项在期货 WS 上是 `markPrice@1s` 与 `@ticker` 频道，但部分网络/地区只放行
 * 深度频道（BTCUSDT 的 depth 有帧、markPrice/ticker 永远空）。这里把它们收成一份
 * **只读 dataset**：宿主按 2s 地板轮询 REST，页面拿到的仍是同一条 WS 推送。
 *
 * 数据源是 Binance 自己的公开 REST：
 * - `/fapi/v1/premiumIndex`：markPrice / indexPrice / lastFundingRate / nextFundingTime
 * - `/fapi/v1/ticker/price`：最新成交价
 *
 * @module dsh-invest-provider-binance/host/premium-index
 */

import type { DatasetProvider, DatasetReadContext, EgressPort } from 'dsh-invest';
import { FUTURES_BASE } from '../shared/descriptor.ts';

/** dataset id。 */
export const BINANCE_PREMIUM_DATASET = 'binance:premium-index';

/** 一帧资金费率/标记价。 */
export interface BinancePremiumPayload {
  readonly ticker: string;
  readonly markPrice?: number;
  readonly indexPrice?: number;
  readonly last?: number;
  readonly fundingRate?: number;
  readonly nextFundingTime?: number;
  readonly at: number;
}

function failure(code: 'bad-args' | 'rate-limited' | 'upstream-error', message: string): Error {
  return Object.assign(new Error(message), { code });
}

function numberOf(value: unknown): number | undefined {
  if (typeof value === 'number') return Number.isFinite(value) ? value : undefined;
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : undefined;
  }
  return undefined;
}

function recordOf(value: unknown): Record<string, unknown> | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : undefined;
}

async function readJson(port: EgressPort, url: string): Promise<unknown> {
  let response: Awaited<ReturnType<EgressPort['fetchJson']>>;
  try {
    response = await port.fetchJson(url);
  } catch (error) {
    throw failure('upstream-error', `Binance 请求失败：${error instanceof Error ? error.message : String(error)}`);
  }
  if (response.status === 429) throw failure('rate-limited', 'Binance 被限速（HTTP 429）。');
  if (response.status < 200 || response.status >= 300) {
    throw failure('upstream-error', `Binance 返回 HTTP ${String(response.status)}。`);
  }
  return response.body;
}

/**
 * 造资金费率/标记价 dataset。
 * @param options - 上游 origin（测试注入）。
 * @returns dataset。
 */
export function createPremiumIndexDataset(options: { readonly origin?: string } = {}): DatasetProvider {
  const origin = options.origin ?? FUTURES_BASE;
  return {
    id: BINANCE_PREMIUM_DATASET,
    title: { zh: 'Binance 资金费率 / 标记价', en: 'Binance funding / mark price' },
    description: {
      zh: 'USDⓈ-M 永续的资金费率、下次结算时间、标记价与最新价（2s 轮询）',
      en: 'USDⓈ-M perpetual funding rate, next settlement, mark and last price (2s poll)',
    },
    minIntervalMs: 2_000,
    cacheTtlMs: 2_000,
    classifyError(error) {
      return (error as { code?: unknown }).code === 'rate-limited' ? 'rate-limited' : undefined;
    },
    params: {
      ticker: { type: 'string', description: '上游 symbol，例如 BTCUSDT' },
    },
    async read(ctx: DatasetReadContext): Promise<BinancePremiumPayload> {
      const raw = ctx.params['ticker'];
      if (typeof raw !== 'string' || raw.trim() === '') throw failure('bad-args', 'ticker 必填');
      const ticker = raw.trim().toUpperCase();
      const symbol = encodeURIComponent(ticker);
      const [premiumBody, priceBody] = await Promise.all([
        readJson(ctx.port, `${origin}/fapi/v1/premiumIndex?symbol=${symbol}`),
        readJson(ctx.port, `${origin}/fapi/v1/ticker/price?symbol=${symbol}`),
      ]);
      const premium = recordOf(premiumBody);
      const price = recordOf(priceBody);
      if (premium === undefined) throw failure('upstream-error', 'Binance premiumIndex 返回的不是对象。');
      const markPrice = numberOf(premium['markPrice']);
      const indexPrice = numberOf(premium['indexPrice']);
      const fundingRate = numberOf(premium['lastFundingRate']);
      const nextFundingTime = numberOf(premium['nextFundingTime']);
      const last = numberOf(price?.['price']);
      return {
        ticker,
        ...(markPrice === undefined ? {} : { markPrice }),
        ...(indexPrice === undefined ? {} : { indexPrice }),
        ...(fundingRate === undefined ? {} : { fundingRate }),
        ...(nextFundingTime === undefined ? {} : { nextFundingTime }),
        ...(last === undefined ? {} : { last }),
        at: Date.now(),
      };
    },
  };
}
