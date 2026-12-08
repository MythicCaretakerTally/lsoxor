/** Polymarket 浏览器半：注册一条带美元缩写的 24h 成交额列。 */

import type { WatchlistColumnContribution, WatchlistQuote } from 'dsh-invest/client/service';
import { registerPolymarketExecutorUi } from './executor-ui.tsx';

interface WatchlistFace {
  readonly features?: readonly string[];
  registerColumn?(column: WatchlistColumnContribution): (() => void) | void;
}

interface InvestFace {
  readonly features: readonly string[];
  readonly watchlist?: WatchlistFace;
}

interface LocaleFace {
  getSnapshot(): { readonly active: string };
  subscribe?(listener: () => void): () => void;
}

interface ClientCtx {
  effect?(fn: () => () => void, label?: string): unknown;
  inject?(deps: readonly string[], callback: (injected: { get(name: string): unknown }) => unknown): unknown;
}

function recordOf(value: unknown): Record<string, unknown> | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : undefined;
}

function investOf(value: unknown): InvestFace | undefined {
  const face = recordOf(value);
  return face !== undefined && Array.isArray(face['features']) ? value as InvestFace : undefined;
}

function localeOf(value: unknown): LocaleFace | undefined {
  const face = recordOf(value);
  return face !== undefined && typeof face['getSnapshot'] === 'function' ? value as LocaleFace : undefined;
}

function amountOf(quote: WatchlistQuote | undefined): number | undefined {
  const cell = quote?.cells?.['amount'];
  if (typeof cell === 'number' && Number.isFinite(cell)) return cell;
  return typeof quote?.amount === 'number' && Number.isFinite(quote.amount) ? quote.amount : undefined;
}

/** 浏览器半入口。 */
export function apply(ctx: ClientCtx): void {
  registerPolymarketExecutorUi(ctx);
  if (typeof ctx.inject !== 'function') return;
  ctx.inject(['invest', 'locale'], (injected) => {
    const invest = investOf(injected.get('invest'));
    const watchlist = invest?.watchlist;
    if (
      invest === undefined
      || !invest.features.includes('watchlist')
      || watchlist === undefined
      || typeof watchlist.registerColumn !== 'function'
      || !Array.isArray(watchlist.features)
      || !watchlist.features.includes('watchlist:columns')
    ) {
      return;
    }
    const locale = localeOf(injected.get('locale'));
    let active = locale?.getSnapshot().active === 'en' ? 'en' : 'zh';
    const offLocale = locale?.subscribe?.(() => {
      active = locale.getSnapshot().active === 'en' ? 'en' : 'zh';
    });
    let dispose: (() => void) | undefined;
    try {
      const registered = watchlist.registerColumn({
        id: 'polymarket:notional',
        title: () => (active === 'en' ? '24h volume' : '24h 成交额'),
        width: 112,
        align: 'right',
        data: ['amount'],
        cell: ({ quote }) => {
          const amount = amountOf(quote);
          if (amount === undefined) return '—';
          const text = new Intl.NumberFormat(active === 'en' ? 'en' : 'zh', {
            style: 'currency',
            currency: 'USD',
            notation: 'compact',
            maximumFractionDigits: 2,
          }).format(amount);
          return text;
        },
      });
      if (typeof registered === 'function') dispose = registered;
    } catch {
      // 旧宿主或同 id 已存在：少一列。
    }
    return () => {
      offLocale?.();
      dispose?.();
    };
  });
}
