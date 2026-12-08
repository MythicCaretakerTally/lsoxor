// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 状态胶囊:列表、详情、Executor Session 页共用。
 *
 * 只画结构,不碰语言:label 由调用方传**已翻译**的文本(字典 key 是
 * `trading.session.status.*`)。这样组件不需要 `Translate`,也不会把原始 key 泄漏到界面上。
 *
 * @module dsh-invest/client/components/status-pill
 */

import type { ReactElement } from 'react';
import type { ExecutorSession } from '../../shared/trading/index.ts';
import { sessionTone } from '../trading-format.ts';

/** 状态胶囊入参。 */
export interface StatusPillProps {
  readonly status: ExecutorSession['status'];
  /** 已翻译的状态文案。 */
  readonly label: string;
}

/**
 * 状态胶囊。
 * @param props - 见 {@link StatusPillProps}。
 * @returns 带 tone 与圆点的胶囊。
 */
export function StatusPill({ status, label }: StatusPillProps): ReactElement {
  return (
    <span className="dsh-invest-status" data-tone={sessionTone(status)}>
      <span className="dsh-invest-status-dot" aria-hidden="true" />
      {label}
    </span>
  );
}
