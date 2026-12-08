// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 二级页共用的内容块。
 *
 * 页面头用核心导出的 `PageHeader`(与首页卡详情同一份),这里只提供「整页内容列 +
 * 字段行」两个小件,不重画宿主页面栈的 header/返回键。
 *
 * @module dsh-invest-me/client/components/page-frame
 */

import { createElement, type ReactElement, type ReactNode } from 'react';

/** 二级页的内容根(撑满宿主页面栈给的宽度)。 */
export function MePageContent({ children }: { readonly children?: ReactNode }): ReactElement {
  return createElement('div', { className: 'dsh-invest-me-page-content' }, children);
}

/**
 * 一行「标签 + 值 + 可选动作」。
 * @param props - 标签、值、备注与可选动作。
 * @returns 字段。
 */
export function MeField(props: {
  readonly label: string;
  readonly children?: ReactNode;
  readonly action?: ReactNode;
  /** 值下面的一行小字(单位、负载、注册面)。 */
  readonly note?: ReactNode;
  /** 稳定锚点,给 e2e/诊断定位用。 */
  readonly field?: string;
}): ReactElement {
  return createElement(
    'div',
    {
      className: 'dsh-invest-me-field',
      ...(props.field === undefined ? {} : { 'data-field': props.field }),
    },
    createElement('span', { className: 'dsh-invest-me-label' }, props.label),
    createElement(
      'span',
      { className: 'dsh-invest-me-value' },
      createElement('span', { className: 'dsh-invest-me-value-main' }, props.children),
      props.note === undefined
        ? null
        : createElement('span', { className: 'dsh-invest-me-value-note' }, props.note),
    ),
    props.action === undefined
      ? null
      : createElement('span', { className: 'dsh-invest-me-field-action' }, props.action),
  );
}
