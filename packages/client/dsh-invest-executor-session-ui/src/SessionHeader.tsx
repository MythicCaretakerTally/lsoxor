// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
import type { ExecutorSessionView } from 'dsh-invest-executor-api';
import { useState, type ReactElement, type ReactNode } from 'react';
import { AgentLinkBadge, type AgentSessionLink } from './AgentLinkBadge.tsx';
import { buildChatRows } from './ChatView.tsx';
import { executorLabel, sessionStatusLabel } from './labels.ts';
import { dateLocale, LOCAL_TRANSLATE, type Translate } from './i18n.ts';

export interface SessionHeaderProps {
  readonly t?: Translate;
  readonly view: ExecutorSessionView;
  /** 页面栈里的返回键；局部视图（底页/面板）不传。 */
  onBack?(): void;
  /** Header 的第二段（当前是 tablist）；title 行与 tabs 共用一条底边线。 */
  readonly children?: ReactNode;
  /** 仍连着的 agent session 的补充信息（标题/运行状态/最近活动）；只有 id 也能用。 */
  readonly agentSessions?: readonly AgentSessionLink[];
  /** 当前页面所属的 agent session：连的就是它时徽标不提供跳转。 */
  readonly currentSessionId?: string;
  /** 跳到某条已连接的 agent session；交给宿主切会话。 */
  onOpenAgentSession?(sessionId: string): void;
  /** 当前会话还没连上时，标题末尾的「加入」。 */
  onJoinAgentSession?(): void;
  /** 加入请求在途。 */
  readonly joining?: boolean;
}

function sessionDigest(t: Translate, view: ExecutorSessionView): string {
  const executors = view.executors.map((executor) => executorLabel(t, executor)).join(' · ') || t('executor.digest.noExecutor');
  const rows = buildChatRows(view, t).slice(-80).map((row) => {
    const time = new Date(row.time).toLocaleTimeString(dateLocale(t), { hour12: false });
    return row.body === undefined
      ? t('executor.digest.rowBare', { time, title: row.title })
      : t('executor.digest.row', { time, title: row.title, body: row.body });
  });
  return [
    `# ${view.title === '' ? t('executor.digest.title') : view.title}`,
    '',
    `- ${t('executor.digest.status')}: ${sessionStatusLabel(t, view.status)}`,
    `- ${t('executor.digest.executors')}: ${executors}`,
    `- ${t('executor.digest.accounts', { count: view.accounts.length })}`,
    `- ${t('executor.digest.positions', { count: view.positions.length })}`,
    `- ${t('executor.digest.orders', { count: view.orders.length })}`,
    `- ${t('executor.digest.fills', { count: view.fills.length })}`,
    `- ${t('executor.digest.approvals', { count: view.approvals.filter((entry) => entry.outcome === undefined).length })}`,
    '',
    `## ${t('executor.digest.chat')}`,
    '',
    ...(rows.length === 0 ? [`_${t('executor.digest.noEvents')}_`] : rows),
  ].join('\n');
}

function downloadSession(view: ExecutorSessionView): void {
  const blob = new Blob([JSON.stringify(view, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = `executor-session-${view.executorSessionId}.json`;
  anchor.click();
  URL.revokeObjectURL(url);
}

export function SessionHeader({
  t = LOCAL_TRANSLATE, view, onBack, children, agentSessions, currentSessionId, onOpenAgentSession, onJoinAgentSession, joining = false,
}: SessionHeaderProps): ReactElement {
  const [copied, setCopied] = useState(false);
  const onCopy = (): void => {
    const clipboard = navigator.clipboard;
    if (clipboard === undefined) return;
    void clipboard.writeText(sessionDigest(t, view)).then(() => {
      setCopied(true);
      window.setTimeout(() => { setCopied(false); }, 1200);
    }).catch(() => undefined);
  };
  return (
    <header className="dsh-invest-executor-session-header" data-session-header>
      <div className="dsh-invest-executor-session-title-line" data-session-title>
        <div className="dsh-invest-executor-session-title-main">
          {onBack === undefined ? null : (
            <button
              className="dsh-invest-executor-session-back"
              type="button"
              data-session-back
              aria-label={t('back')}
              title={t('back')}
              onClick={onBack}
            >
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
                <path d="M19 12H5M11 18l-6-6 6-6" />
              </svg>
            </button>
          )}
          <div className="dsh-invest-executor-session-title-copy">
            <h1>{view.title === '' ? t('executor.header.defaultTitle') : view.title}</h1>
          </div>
        </div>
        <AgentLinkBadge
          t={t}
          link={view.link}
          {...(agentSessions === undefined ? {} : { agentSessions })}
          {...(currentSessionId === undefined ? {} : { currentSessionId })}
          {...(onOpenAgentSession === undefined ? {} : { onOpenAgentSession })}
          {...(onJoinAgentSession === undefined ? {} : { onJoinAgentSession })}
          joining={joining}
        />
        <span className="dsh-invest-executor-session-header-actions">
          <button
            className="dsh-invest-executor-session-header-action"
            type="button"
            data-header-action="copy"
            aria-label={t('executor.header.copy')}
            title={copied ? t('executor.header.copied') : t('executor.header.copy')}
            data-copied={copied || undefined}
            onClick={onCopy}
          >
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
              <rect x="8" y="8" width="11" height="11" rx="2" />
              <path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2" />
            </svg>
          </button>
          <button
            className="dsh-invest-executor-session-header-action"
            type="button"
            data-header-action="download"
            aria-label={t('executor.header.download')}
            title={t('executor.header.download')}
            onClick={() => { downloadSession(view); }}
          >
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
              <path d="M12 3v11M8 10l4 4 4-4" />
              <path d="M4 16v3a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-3" />
            </svg>
          </button>
        </span>
      </div>
      {children}
    </header>
  );
}
