// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 页面自己的 header（back + 标题 + 可选 actions）。
 *
 * 宿主**不再**替页面画 header：页面栈只提供正文层，页面（插件）决定自己的头部。
 * 这个组件是可选复用件 —— 用宿主主题令牌（背景/文字/边框）与同一套间距，
 * 这样各页面的 header 看起来仍是一套；不用的页面完全可以自己画。
 *
 * @module dsh-invest/client/pages/page-header
 */

import { createElement, type ReactNode } from 'react';
import { ArrowLeft } from 'lucide-react';
import type { HTMLMotionProps } from 'motion/react';
import { motion } from './motion.ts';
import type { Translate } from '../i18n.ts';

/** 页面 header 的入参。 */
export interface PageHeaderProps {
  /** 页面标题。 */
  readonly title: string;
  /** 左上角 back 的动作（通常是页面栈的 back）。 */
  readonly back: () => void;
  /** 翻译函数（back 的无障碍文案走 `pageStack.back`）。 */
  readonly t: Translate;
  /** 右侧额外动作。 */
  readonly actions?: ReactNode;
  /** 与入口卡片标题共享的 Motion `layoutId`（可选）。 */
  readonly layoutId?: string;
}

/**
 * 画一个 token 化的页面 header。
 * @param props - 见 {@link PageHeaderProps}。
 * @returns header 元素。
 */
export function PageHeader({ title, back, t, actions, layoutId }: PageHeaderProps) {
  const label = t('pageStack.back');
  return createElement(
    'header',
    { className: 'dsh-invest-page-header' },
    createElement(
      'button',
      {
        type: 'button',
        className: 'dsh-invest-page-back',
        onClick: back,
        'aria-label': label,
        title: label,
      },
      createElement(ArrowLeft, { size: 18, strokeWidth: 1.8, 'aria-hidden': true }),
    ),
    createElement(motion.h2, {
      className: 'dsh-invest-page-title',
      ...(layoutId === undefined ? {} : { layoutId }),
    } as HTMLMotionProps<'h2'>, title),
    actions === undefined ? null : createElement('div', { className: 'dsh-invest-page-actions' }, actions),
  );
}
