// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 资产页的告警区:读取失败、宿主的逐条 failures、页级对账残差。
 *
 * 对账从组合体底部升到这里:它是「账户对不上」的判断,不该藏在某个组合的展开体里。
 *
 * 三种提示共用一套「页边批注」:左侧一条语义色轨、浅色底、标题行(图标/标题/计数/操作),
 * 细节排在标题下。它们贴在页面边上,不再各画一张带边框的卡片。
 *
 * @module dsh-invest-asset/client/components/warnings
 */

import { useEffect, useRef, useState, type ReactElement, type ReactNode } from 'react';
import { AlertTriangle, CircleAlert, Info, X } from 'lucide-react';
import type { AssetError, AssetFailure } from '../types.ts';
import { instrumentLabelOf } from '../format.ts';
import { formatQty } from '../format.ts';
import type { Translate } from '../i18n.ts';
import type { AssetReconRow } from '../model.ts';

/** 对账残差只是警告,显示这么久后自动消失。 */
export const RECON_TTL_MS = 30_000;

/** 提示的语义色:错误、警告、诊断。 */
type NoticeTone = 'error' | 'warn' | 'info';

/** 提示版式 props。 */
interface NoticeProps {
  readonly tone: NoticeTone;
  readonly icon: ReactNode;
  readonly title: string;
  /** 行数/条数;没有计数时不画。 */
  readonly count?: number;
  /** 标题行右侧的操作(重试、倒计时、关闭)。 */
  readonly actions?: ReactNode;
  readonly role?: 'alert' | 'status';
  /** 额外的语义类,给测试与后续定位用。 */
  readonly className?: string;
  readonly children?: ReactNode;
}

/**
 * 一条页边批注。
 * @param props - 见 {@link NoticeProps}。
 * @returns 提示块。
 */
function Notice(props: NoticeProps): ReactElement {
  const { tone, icon, title, count, actions, role, className, children } = props;
  return (
    <section
      className={`dsh-invest-asset-notice is-${tone}${className === undefined ? '' : ` ${className}`}`}
      {...(role === undefined ? { 'aria-label': title } : { role })}
    >
      <div className="dsh-invest-asset-notice-head">
        <span className="dsh-invest-asset-notice-icon" aria-hidden="true">{icon}</span>
        <span className="dsh-invest-asset-notice-title">{title}</span>
        {count === undefined ? null : <span className="dsh-invest-asset-notice-count">{count}</span>}
        {actions === undefined ? null : <span className="dsh-invest-asset-notice-actions">{actions}</span>}
      </div>
      {children}
    </section>
  );
}

/** 失败横幅 props。 */
export interface ErrorBannerProps {
  readonly error: AssetError;
  /** 还有旧数据:说明下面显示的可能已过期。 */
  readonly stale: boolean;
  readonly t: Translate;
  readonly onRetry: () => void;
}

/**
 * 读取失败横幅。
 * @param props - 见 {@link ErrorBannerProps}。
 * @returns 横幅。
 */
export function ErrorBanner(props: ErrorBannerProps): ReactElement {
  const { error, stale, t, onRetry } = props;
  return (
    <Notice
      tone="error"
      role="alert"
      icon={<CircleAlert size={14} />}
      title={t('asset.error.title')}
      actions={error.retryable ? (
        <button type="button" className="dsh-invest-asset-notice-action" onClick={onRetry}>
          {t('asset.retry')}
        </button>
      ) : undefined}
    >
      <p className="dsh-invest-asset-notice-text">
        {error.message}
        <span
          className="dsh-invest-asset-notice-code"
          title={t('asset.error.code', { code: error.code })}
        >
          {error.code}
        </span>
      </p>
      {stale ? <p className="dsh-invest-asset-notice-sub">{t('asset.error.stale')}</p> : null}
    </Notice>
  );
}

/** 宿主 failures props。 */
export interface FailureListProps {
  readonly failures: readonly AssetFailure[];
  readonly t: Translate;
}

/**
 * 宿主逐条 failures。
 * @param props - 见 {@link FailureListProps}。
 * @returns 列表;没有失败时 null。
 */
export function FailureList(props: FailureListProps): ReactElement | null {
  const { failures, t } = props;
  if (failures.length === 0) return null;
  return (
    <Notice
      tone="info"
      icon={<Info size={14} />}
      title={t('asset.failures.title')}
      count={failures.length}
    >
      <ul className="dsh-invest-asset-notice-list">
        {failures.map((failure) => (
          <li className="dsh-invest-asset-notice-item" key={failure.id}>
            <span className="dsh-invest-asset-notice-id">{failure.id}</span>
            <span className="dsh-invest-asset-notice-reason">{failure.message}</span>
          </li>
        ))}
      </ul>
    </Notice>
  );
}

/** 对账倒计时:回调只走 ref,父组件重渲染不会重置计时器。 */
function useRemainingSec(expiresAt: number, onExpire: () => void): number {
  const remainingOf = (): number => Math.max(0, Math.ceil((expiresAt - Date.now()) / 1000));
  const [remaining, setRemaining] = useState(remainingOf);
  const expireRef = useRef(onExpire);
  expireRef.current = onExpire;
  useEffect(() => {
    const tick = (): void => {
      const next = remainingOf();
      setRemaining(next);
      if (next === 0) expireRef.current();
    };
    tick();
    const timer = setInterval(tick, 1000);
    return () => { clearInterval(timer); };
  }, [expiresAt]);
  return remaining;
}

/** 差额带符号:正数补 +,一眼分开「我们多」与「我们少」。 */
function diffText(value: number): string {
  const text = formatQty(value);
  return value > 0 ? `+${text}` : text;
}

/** 对账残差 props。 */
export interface ReconciliationProps {
  readonly rows: readonly AssetReconRow[];
  /** 多于一个账户时才画账户列。 */
  readonly showPortfolio: boolean;
  /** 自动消失的时刻(epoch ms);到点后由父组件停止渲染。 */
  readonly expiresAt: number;
  readonly onExpire: () => void;
  readonly onDismiss: () => void;
  readonly t: Translate;
}

/**
 * 页级对账残差。
 * @param props - 见 {@link ReconciliationProps}。
 * @returns 块;没有差额行时 null。
 */
export function Reconciliation(props: ReconciliationProps): ReactElement | null {
  const { rows, showPortfolio, expiresAt, onExpire, onDismiss, t } = props;
  const remaining = useRemainingSec(expiresAt, onExpire);
  if (rows.length === 0) return null;
  return (
    <Notice
      tone="warn"
      className="dsh-invest-asset-recon"
      icon={<AlertTriangle size={14} />}
      title={t('asset.recon.title')}
      count={rows.length}
      actions={(
        <>
          <span className="dsh-invest-asset-notice-expiry">
            {t('asset.recon.expires', { sec: remaining })}
          </span>
          <button
            type="button"
            className="dsh-invest-asset-notice-close"
            aria-label={t('asset.recon.dismiss')}
            title={t('asset.recon.dismiss')}
            onClick={onDismiss}
          >
            <X size={14} aria-hidden="true" />
          </button>
        </>
      )}
    >
      <table className="dsh-invest-asset-notice-table">
        <thead>
          <tr>
            {showPortfolio ? <th>{t('asset.recon.portfolio')}</th> : null}
            <th>{t('asset.recon.instrument')}</th>
            <th className="dsh-invest-asset-num">{t('asset.recon.ours')}</th>
            <th className="dsh-invest-asset-num">{t('asset.recon.venue')}</th>
            <th className="dsh-invest-asset-num">{t('asset.recon.diff')}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={`${row.portfolioId}/${instrumentLabelOf(row.instrument)}`}>
              {showPortfolio ? <td>{row.portfolioLabel}</td> : null}
              <td className="dsh-invest-asset-notice-symbol">{instrumentLabelOf(row.instrument)}</td>
              <td className="dsh-invest-asset-num">{formatQty(row.oursQty)}</td>
              <td className="dsh-invest-asset-num">{formatQty(row.venueQty)}</td>
              <td className="dsh-invest-asset-num dsh-invest-asset-notice-diff">{diffText(row.diffQty)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </Notice>
  );
}
