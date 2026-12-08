/**
 * 核心 header：返回 / 左右切标的 / 身份 / 搜索 / 插件动作。
 *
 * 它是 chain 里的默认贡献（priority 负值），所以插件可以整块替换；替换者仍可
 * 通过 `DetailHeaderParts` 复用这里的部件。
 *
 * @module dsh-invest/client/instrument/builtin/header
 */

import { createElement, useRef, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react';
import { detailIdentityOf } from '../../detail-model.ts';
import { copy } from '../../detail-model.ts';
import { marketIdentityIn } from '../../chart/venue-market.ts';
import { hostVenueInfo } from '../../chart/host-provider.ts';
import type { DetailContext, DetailHeaderParts } from '../types.ts';
import { sameDetailTarget } from '../target.ts';
import { reportToHost } from '../../diagnostics.ts';
import { detailSymbolOf } from '../target.ts';

/** 是否是合约类市场（永续/期货/期权）。 */
function isContract(ctx: DetailContext): boolean {
  if (ctx.target.market === undefined) return false;
  const family = marketIdentityIn(hostVenueInfo(ctx.target.venue ?? ''), ctx.target.market)?.family;
  return family === 'perp' || family === 'future' || family === 'option';
}

/**
 * 默认 header。
 * @param props - 运行时上下文与可复用部件。
 * @returns header 节点。
 */
export function CoreHeader(props: { readonly ctx: DetailContext; readonly parts: DetailHeaderParts }): ReactNode {
  const { ctx, parts } = props;
  const swipe = useRef<{ x: number; y: number } | undefined>(undefined);
  const parsed = detailIdentityOf(ctx.target);
  const code = ctx.target.code ?? parsed.ticker;
  const name = ctx.target.name ?? code;
  const index = ctx.symbols.findIndex((one) => sameDetailTarget(one, ctx.target));
  return createElement('header', {
    className: 'dsh-invest-instrument-header',
    'data-testid': 'instrument-detail-header',
  },
  ctx.chrome.back ? parts.back() : null,
  createElement('div', {
    className: 'dsh-invest-instrument-switcher',
    'data-testid': 'instrument-detail-switcher',
    onPointerDown: (event: ReactPointerEvent<HTMLDivElement>) => {
      swipe.current = { x: event.clientX, y: event.clientY };
    },
    onPointerUp: (event: ReactPointerEvent<HTMLDivElement>) => {
      const origin = swipe.current;
      swipe.current = undefined;
      if (origin === undefined) return;
      const dx = event.clientX - origin.x;
      const dy = event.clientY - origin.y;
      if (Math.abs(dx) < 44 || Math.abs(dx) <= Math.abs(dy)) return;
      reportToHost('ui.instrument.pager', { direction: dx < 0 ? 'next' : 'prev', from: detailSymbolOf(ctx.target) });
      ctx.pager(dx < 0 ? 1 : -1);
    },
    onPointerCancel: () => { swipe.current = undefined; },
  },
  ctx.chrome.pager ? parts.pager('prev') : null,
  createElement('div', {
    className: 'dsh-invest-instrument-identity',
    'data-testid': 'instrument-detail-identity',
  },
  createElement('strong', { className: 'dsh-invest-instrument-name', title: name }, name),
  createElement('span', { className: 'dsh-invest-instrument-meta' },
    createElement('span', { className: 'dsh-invest-instrument-code' }, code),
    parsed.venue === '' ? null : createElement('span', { className: 'dsh-invest-instrument-venue' }, parsed.venue.toUpperCase()),
    isContract(ctx) ? createElement('span', { className: 'dsh-invest-instrument-contract' }, copy(ctx.locale, '永续', 'Perp')) : null,
    ctx.symbols.length > 1 && index >= 0
      ? createElement('span', { className: 'dsh-invest-instrument-position', 'data-testid': 'instrument-detail-position' }, `${index + 1} / ${ctx.symbols.length}`)
      : null)),
  ctx.chrome.pager ? parts.pager('next') : null),
  createElement('div', {
    className: 'dsh-invest-instrument-header-price',
    'data-testid': 'instrument-detail-header-price',
  }, parts.price()),
  ctx.chrome.search ? parts.search() : null,
  parts.actions());
}
