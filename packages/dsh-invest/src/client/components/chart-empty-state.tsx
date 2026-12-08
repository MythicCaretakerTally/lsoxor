// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 画布内的空状态卡片:图暂时没有内容时,占住画布中间那块空白说话。
 *
 * 为什么不是 toast:它要能读、能点(重试/换源),而且「暂时没有数据」不该 3 秒
 * 后自己消失。为什么不是顶部横条:横条会把图表往下推,这也是这次改造的起因。
 *
 * 契约:外层铺满画布但 `pointer-events: none`,只有卡片本身接收事件 —— Vela 的顶栏
 * 在这些状态下仍然要能点。
 *
 * @module dsh-invest/client/components/chart-empty-state
 */

import { createElement, type ReactElement } from 'react';

export interface ChartEmptyStateAction {
  readonly label: string;
  readonly onClick: () => void;
}

export interface ChartEmptyStateAlternative {
  readonly key: string;
  readonly label: string;
  readonly title: string;
  readonly onClick: () => void;
}

export interface ChartEmptyStateProps {
  readonly kind: 'loading' | 'unavailable' | 'unresolved';
  readonly title: string;
  readonly body?: string;
  readonly actions: readonly ChartEmptyStateAction[];
  readonly alternatives?: readonly ChartEmptyStateAlternative[];
  readonly alternativeLabel?: string;
}

export function ChartEmptyState({
  kind,
  title,
  body,
  actions,
  alternatives,
  alternativeLabel,
}: ChartEmptyStateProps): ReactElement {
  return createElement(
    'div',
    { className: 'dsh-invest-chart-empty' },
    createElement(
      'div',
      { className: 'dsh-invest-chart-empty-card', role: 'status', 'data-state': kind },
      kind === 'loading'
        ? createElement('span', { className: 'dsh-invest-chart-empty-spinner', 'aria-hidden': true })
        : null,
      createElement('div', { className: 'dsh-invest-chart-empty-title' }, title),
      body === undefined ? null : createElement('div', { className: 'dsh-invest-chart-empty-body' }, body),
      actions.length === 0
        ? null
        : createElement(
          'div',
          { className: 'dsh-invest-chart-empty-actions' },
          actions.map((action) => createElement(
            'button',
            {
              key: action.label,
              type: 'button',
              className: 'dsh-invest-chart-empty-action',
              onClick: action.onClick,
            },
            action.label,
          )),
        ),
      alternatives === undefined || alternatives.length === 0
        ? null
        : createElement(
          'div',
          { className: 'dsh-invest-chart-empty-alternatives' },
          alternativeLabel === undefined
            ? null
            : createElement('span', { className: 'dsh-invest-chart-empty-hint' }, alternativeLabel),
          alternatives.map((one) => createElement(
            'button',
            {
              key: one.key,
              type: 'button',
              className: 'dsh-invest-chart-empty-action',
              title: one.title,
              onClick: one.onClick,
            },
            one.label,
          )),
        ),
    ),
  );
}
