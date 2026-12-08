// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 通知宿主的 React 外壳:订阅通知 store,把 region 与卡片画出来。
 *
 * 宿主没有通知服务,席位与 store 都归插件;这里只负责渲染与关闭。
 * 语言变化要重渲染 region 名与关闭按钮,而 `t` 每次调用都读当前语言,
 * 所以订阅后触发一次重渲染即可,不需要像 Vela 那样 relabel。
 *
 * @module dsh-invest/client/components/toast-host
 */

import {
  IconCheckCircleFillRegular,
  IconCloseOutlineRegular,
  IconInfoOutlineRegular,
  IconWarningOutlineRegular,
} from '@deepseek-ai/dsh-client-ui-primitives';
import { useEffect, useReducer, useSyncExternalStore, type ReactElement } from 'react';

import type { Translate } from '../i18n.ts';
import {
  clearToasts,
  currentToasts,
  dismissToast,
  subscribeToasts,
  type ToastItem,
} from '../notifications.ts';

export interface InvestToastHostProps {
  readonly t: Translate;
  readonly subscribeLocale?: (listener: () => void) => () => void;
}

const ICONS = {
  info: IconInfoOutlineRegular,
  success: IconCheckCircleFillRegular,
  error: IconWarningOutlineRegular,
};

function ToastCard({ item, t }: { readonly item: ToastItem; readonly t: Translate }): ReactElement {
  const Icon = ICONS[item.kind];
  return (
    <div
      className={`dsh-invest-toast dsh-invest-toast-${item.kind}`}
      role={item.kind === 'error' ? 'alert' : 'status'}
    >
      <span className="dsh-invest-toast-icon" aria-hidden="true"><Icon size={18} /></span>
      <div className="dsh-invest-toast-body">
        <div className="dsh-invest-toast-title">{item.title}</div>
        {item.description === undefined
          ? null
          : <div className="dsh-invest-toast-description">{item.description}</div>}
      </div>
      <button
        type="button"
        className="dsh-invest-toast-close"
        aria-label={t('toast.close')}
        onClick={() => { dismissToast(item.id); }}
      >
        <IconCloseOutlineRegular size={20} />
      </button>
    </div>
  );
}

export function InvestToastHost({ t, subscribeLocale }: InvestToastHostProps): ReactElement | null {
  const items = useSyncExternalStore(subscribeToasts, currentToasts, currentToasts);
  const [, rerender] = useReducer((tick: number) => tick + 1, 0);
  useEffect(() => subscribeLocale?.(rerender), [subscribeLocale]);
  useEffect(() => () => { clearToasts(); }, []);

  if (items.length === 0) return null;
  return (
    <div className="dsh-invest-toast-host">
      <div className="dsh-invest-toast-region" role="region" aria-label={t('toast.region')}>
        {items.map((item) => <ToastCard key={item.id} item={item} t={t} />)}
      </div>
    </div>
  );
}
