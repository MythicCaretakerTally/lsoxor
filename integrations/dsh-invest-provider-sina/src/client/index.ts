// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 新浪浏览器半：只注册一条「开/高/低」组合列。
 *
 * 单字段列由核心的字段目录提供；这里保留一条组合呈现，避免与目录列同名。
 */

import type { WatchlistColumnContribution, WatchlistQuote } from 'dsh-invest/client/service';
import { registerRankings } from './rankings.ts';
import { registerSinaExecutorUi } from './executor-ui.tsx';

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

interface SlotsLike {
  inject(name: string, fn: () => (() => void) | void): () => void;
  register(spec: Record<string, unknown>, component: unknown): () => void;
  entries?(name: string): unknown;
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

function cellValueOf(quote: WatchlistQuote | undefined, field: 'open' | 'high' | 'low'): number | undefined {
  if (quote === undefined) return undefined;
  const cell = quote.cells?.[field];
  if (typeof cell === 'number' && Number.isFinite(cell)) return cell;
  const value = quote[field];
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

/** 浏览器半入口。 */
export function apply(ctx: ClientCtx): void {
  registerSinaExecutorUi(ctx);
  if (typeof ctx.inject !== 'function') return;
  ctx.inject(['slots'], (injected) => {
    const slots = recordOf(injected.get('slots'));
    if (slots === undefined || typeof slots['inject'] !== 'function' || typeof slots['register'] !== 'function') {
      return undefined;
    }
    return registerRankings(slots as unknown as SlotsLike);
  });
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
        id: 'sina:range',
        title: () => (active === 'en' ? 'Open/High/Low' : '开/高/低'),
        width: 148,
        align: 'right',
        data: ['open', 'high', 'low'],
        cell: ({ quote }) => {
          const open = cellValueOf(quote, 'open');
          const high = cellValueOf(quote, 'high');
          const low = cellValueOf(quote, 'low');
          if (open === undefined && high === undefined && low === undefined) return '—';
          const one = (value: number | undefined): string => (value === undefined ? '—' : value.toFixed(2));
          return `${one(open)} / ${one(high)} / ${one(low)}`;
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
