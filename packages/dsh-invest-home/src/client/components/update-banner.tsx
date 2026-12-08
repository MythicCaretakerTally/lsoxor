// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 更新结果的一次性提示条。
 *
 * 更新会把发起它的插件卸掉重挂(HMR 还可能是整页重载),所以这条提示由**重挂后的
 * 新代码**读 receipt 画出来:成功、回滚、需重启各一句。关掉就没了 —— 它是提示,
 * 不是状态;状态(需重启/可更新)由按钮自己说。
 *
 * @module dsh-invest-home/client/components/update-banner
 */

import { createElement, useCallback, useSyncExternalStore, type ReactElement } from 'react';
import { X } from 'lucide-react';
import type { InvestUpdateFace } from '../types.ts';
import type { Translate } from '../i18n.ts';
import { receiptTextOf } from '../update-copy.ts';

/**
 * 提示条。
 * @param props - 更新面与翻译。
 * @returns 提示条,或 null。
 */
export function UpdateBanner(props: {
  readonly update: InvestUpdateFace;
  readonly t: Translate;
}): ReactElement | null {
  const { update, t } = props;
  const subscribe = useCallback((listener: () => void) => update.subscribe(listener), [update]);
  const getSnapshot = useCallback(() => update.getSnapshot(), [update]);
  const state = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
  const receipt = state.receipt;
  if (receipt === undefined) return null;
  return createElement('div', {
    className: 'dsh-invest-home-update-banner',
    'data-outcome': receipt.outcome,
    role: 'status',
  },
  createElement('span', { className: 'dsh-invest-home-update-banner-text' }, receiptTextOf(t, receipt)),
  createElement('button', {
    type: 'button',
    className: 'dsh-invest-home-update-banner-close',
    'aria-label': t('update.banner.dismiss'),
    onClick: () => { update.dismiss(); },
  }, createElement(X, { size: 13, strokeWidth: 2, 'aria-hidden': true })));
}
