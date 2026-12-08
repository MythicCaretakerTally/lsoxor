// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * `@deepseek-ai/dsh-client-ui-primitives` 的 jsdom 替身。
 *
 * 生产走宿主的模块表;真身在 isolated linker 下会在收集阶段因为 CSS module 与
 * 未声明的运行期依赖直接失败。这里只顶替本包真的 value-import 的 `Modal`,
 * 保留测试会断言的 portal、role、aria-label 与关闭键。
 *
 * @module dsh-invest-ai/tests/client/primitives-stub
 */

import { createElement, useEffect, type ReactNode } from 'react';
import { createPortal } from 'react-dom';

/** 弹窗替身:与真身同形的 portal + role=dialog。 */
export function Modal({ open, onClose, title, closeLabel, children, className }: {
  readonly open: boolean;
  readonly onClose: () => void;
  readonly title: string;
  readonly closeLabel: string;
  readonly children?: ReactNode;
  readonly className?: string;
}): ReactNode {
  useEffect(() => {
    if (!open) return undefined;
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => { document.removeEventListener('keydown', onKeyDown); };
  }, [onClose, open]);
  if (!open) return null;
  return createPortal(createElement('div', null,
    createElement('div', { 'aria-hidden': true, onClick: onClose }),
    createElement('div', {
      role: 'dialog',
      'aria-modal': true,
      'aria-label': title,
      className,
    },
    createElement('h2', null, title),
    createElement('button', { type: 'button', 'aria-label': closeLabel, onClick: onClose }, 'close'),
    children)), document.body);
}
