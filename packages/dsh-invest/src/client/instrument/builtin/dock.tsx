/**
 * dock 布局：Vela 侧栏里的详情面板。
 *
 * 主图已经是 Vela 的 K 线，这里不再画第二张图；只把 tab 条 portal 到 Vela
 * panel 的 header，body 里放当前 tab。没有 headerSlot 时 tab 条留在 body 顶部，
 * 方便测试/旧宿主。
 *
 * @module dsh-invest/client/instrument/builtin/dock
 */

import { createElement, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { detailIdentityOf } from '../../detail-model.ts';
import type { DetailSection } from '../../../shared/detail.ts';
import type { InstrumentDetailTemplateProps } from '../types.ts';

/**
 * dock 模板。
 * @param props - 模板入参。
 * @returns dock 面板。
 */
export function DockLayout(props: InstrumentDetailTemplateProps): ReactNode {
  const { ctx, state, slots } = props;
  const parsed = detailIdentityOf(ctx.target);
  const section = (state.tab.startsWith('core:') ? state.tab.slice('core:'.length) : state.tab) as DetailSection;
  const active = state.sections[section];
  const tabs = slots.tabs();
  return createElement('section', {
    className: 'dsh-invest-instrument-detail is-dock',
    'data-testid': 'stock-detail-panel',
    'data-variant': 'dock',
    'data-venue': parsed.venue,
    'data-ticker': parsed.ticker,
    'data-tab': section,
    'data-source': active?.source?.id ?? '',
  },
  ctx.headerSlot === undefined ? tabs : createPortal(tabs, ctx.headerSlot),
  createElement('div', {
    className: 'dsh-invest-instrument-body dsh-invest-instrument-dock-body',
    'data-testid': 'instrument-detail-body',
  }, slots.tabBody()));
}
