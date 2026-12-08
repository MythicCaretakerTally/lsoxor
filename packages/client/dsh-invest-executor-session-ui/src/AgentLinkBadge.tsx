// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
import { Menu, MenuItemButton } from '@deepseek-ai/dsh-client-ui-primitives';
import type { ExecutorSessionLinkView } from 'dsh-invest-executor-api';
import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent, type ReactElement, type ReactNode } from 'react';
import { LOCAL_TRANSLATE, type Translate } from './i18n.ts';

/** 一条仍连着的 agent session；标题/状态来自宿主的会话列表，缺了也照样能跳。 */
export interface AgentSessionLink {
  readonly sessionId: string;
  readonly title?: string;
  readonly running?: boolean;
  /** 最后一次活动时间（宿主的会话摘要）。 */
  readonly updatedAt?: number;
}

export interface AgentLinkBadgeProps {
  readonly t?: Translate;
  readonly link?: ExecutorSessionLinkView;
  readonly agentSessions?: readonly AgentSessionLink[];
  /** 当前页面所属的 agent session；连接的就是它时按钮没有去处。 */
  readonly currentSessionId?: string;
  /** 跳到某条 agent session；缺席 = 这个宿主不能切会话，只画状态。 */
  onOpenAgentSession?(sessionId: string): void;
  /** 当前会话还没连上时，标题末尾的「加入」。 */
  onJoinAgentSession?(): void;
  /** 加入请求在途：按钮禁用，避免连点写两条 opened。 */
  readonly joining?: boolean;
}

/** 悬停多久开菜单：停在徽标上不立刻弹，划过去也不会闪。 */
const HOVER_OPEN_MS = 140;

const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;

function shortId(sessionId: string): string {
  return sessionId.length > 12 ? `${sessionId.slice(0, 12)}…` : sessionId;
}

function badgeLabel(t: Translate, link: ExecutorSessionLinkView | undefined): string {
  const status = link?.status ?? 'none';
  if (status === 'linked') return t('executor.header.link.linked');
  if (status === 'broken') return t('executor.header.link.broken');
  return t('executor.header.link.none');
}

/** 仍连着的 agent session，按 link/agent-opened 顺序。 */
export function linkedAgentSessionIds(link: ExecutorSessionLinkView | undefined): readonly string[] {
  if (link === undefined || link.status !== 'linked') return [];
  return link.sessionIds ?? [];
}

function updatedLabel(t: Translate, time: number): string {
  const delta = Math.max(0, Date.now() - time);
  if (delta < MINUTE_MS) return t('executor.header.link.justNow');
  if (delta < HOUR_MS) return t('executor.header.link.minutesAgo', { count: Math.floor(delta / MINUTE_MS) });
  if (delta < DAY_MS) return t('executor.header.link.hoursAgo', { count: Math.floor(delta / HOUR_MS) });
  return t('executor.header.link.daysAgo', { count: Math.floor(delta / DAY_MS) });
}

/** 菜单里的一行：名字 + 运行状态 + 最近活动 + 短 id。 */
function optionLabel(t: Translate, row: AgentSessionLink, current: boolean): ReactNode {
  const title = row.title?.trim();
  const named = title !== undefined && title !== '';
  const name = named ? title : shortId(row.sessionId);
  return (
    <span className="dsh-invest-executor-session-link-option" data-session-agent-row={row.sessionId}>
      <span className="dsh-invest-executor-session-link-option-head">
        <span className="dsh-invest-executor-session-link-option-name">{name}</span>
        {current ? (
          <span className="dsh-invest-executor-session-link-option-current">{t('executor.header.link.current')}</span>
        ) : null}
      </span>
      <span className="dsh-invest-executor-session-link-option-meta">
        {row.running === undefined ? null : (
          <span
            className="dsh-invest-executor-session-link-option-state"
            data-state={row.running ? 'running' : 'idle'}
          >
            {row.running ? t('executor.header.status.running') : t('executor.header.link.idle')}
          </span>
        )}
        {row.updatedAt === undefined ? null : <span>{updatedLabel(t, row.updatedAt)}</span>}
        {named ? <span className="dsh-invest-executor-session-link-option-id">{shortId(row.sessionId)}</span> : null}
      </span>
    </span>
  );
}

/**
 * 标题末尾的连接状态。
 *
 * 一个执行会话可以有 N 个平等操作者，所以这里按数量分三种：
 *  · 只有一个且不是当前会话 → 直接跳过去；
 *  · 只有一个且就是当前会话 → 只显示「已连接」（点了也无处可去）；
 *  · 多个 → 悬停/点击开菜单列出全部，选中当前会话不动作。
 *
 * 当前会话不在连接里时，同一行末尾再给一个「加入」。
 * @param props - 见 {@link AgentLinkBadgeProps}。
 * @returns 状态徽标（必要时带菜单）与加入按钮。
 */
export function AgentLinkBadge({
  t = LOCAL_TRANSLATE, link, agentSessions, currentSessionId, onOpenAgentSession, onJoinAgentSession, joining = false,
}: AgentLinkBadgeProps): ReactElement {
  const [open, setOpen] = useState(false);
  const hoverTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  /** 这次是悬停打开的：紧接着的一次点击只「钉住」，不关掉。 */
  const openedByHover = useRef(false);
  const close = (): void => {
    openedByHover.current = false;
    setOpen(false);
  };
  const cancelHover = (): void => {
    if (hoverTimer.current === undefined) return;
    clearTimeout(hoverTimer.current);
    hoverTimer.current = undefined;
  };
  useEffect(() => cancelHover, []);

  const linkStatus = link?.status ?? 'none';
  const ids = linkedAgentSessionIds(link);
  const rows = ids.map((sessionId) => agentSessions?.find((row) => row.sessionId === sessionId) ?? { sessionId });
  const label = badgeLabel(t, link);
  const canSwitch = onOpenAgentSession !== undefined;
  const canJoin = onJoinAgentSession !== undefined && currentSessionId !== undefined && !ids.includes(currentSessionId);
  const joinButton = canJoin ? (
    <button
      type="button"
      className="dsh-invest-executor-session-status dsh-invest-executor-session-status-join"
      data-session-agent-join
      disabled={joining}
      title={t('executor.header.link.join')}
      onClick={() => { onJoinAgentSession(); }}
    >
      {joining ? t('executor.header.link.joining') : t('executor.header.link.join')}
    </button>
  ) : null;

  let badge: ReactNode;
  if (rows.length === 0) {
    badge = <span className="dsh-invest-executor-session-status" data-link-status={linkStatus}>{label}</span>;
  } else if (rows.length === 1) {
    const only = rows[0]!;
    const current = only.sessionId === currentSessionId;
    if (current) {
      badge = (
        <span
          className="dsh-invest-executor-session-status"
          data-link-status={linkStatus}
          data-session-agent-current={only.sessionId}
          title={t('executor.header.link.linkedCurrentHint')}
        >
          {label}
        </span>
      );
    } else if (!canSwitch) {
      badge = <span className="dsh-invest-executor-session-status" data-link-status={linkStatus}>{label}</span>;
    } else {
      badge = (
        <button
          type="button"
          className="dsh-invest-executor-session-status dsh-invest-executor-session-status-link"
          data-link-status={linkStatus}
          data-session-agent-link={only.sessionId}
          title={t('executor.header.openAgent')}
          aria-label={`${label} · ${t('executor.header.openAgent')}`}
          onClick={() => { onOpenAgentSession(only.sessionId); }}
        >
          {label}
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
            <path d="M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5" />
          </svg>
        </button>
      );
    }
  } else {
    const countLabel = t('executor.header.link.count', { count: rows.length });
    if (!canSwitch) {
      badge = <span className="dsh-invest-executor-session-status" data-link-status={linkStatus}>{countLabel}</span>;
    } else {
      const trigger = (
        <button
          type="button"
          className="dsh-invest-executor-session-status dsh-invest-executor-session-status-link"
          data-link-status={linkStatus}
          data-session-agent-menu="true"
          data-session-agent-count={rows.length}
          title={t('executor.header.link.choose')}
          aria-label={`${countLabel} · ${t('executor.header.link.choose')}`}
          aria-haspopup="menu"
          aria-expanded={open}
          onPointerEnter={(event: ReactPointerEvent<HTMLButtonElement>) => {
            // 触屏没有「悬停」；点按走下面的 onClick。
            if (event.pointerType === 'touch') return;
            cancelHover();
            hoverTimer.current = setTimeout(() => {
              openedByHover.current = true;
              setOpen(true);
            }, HOVER_OPEN_MS);
          }}
          onPointerLeave={cancelHover}
          onFocus={cancelHover}
          onClick={() => {
            cancelHover();
            if (!open) {
              openedByHover.current = false;
              setOpen(true);
              return;
            }
            // 悬停已经开着了：这一次点击只把它钉住，第二次点击才关。
            if (openedByHover.current) {
              openedByHover.current = false;
              return;
            }
            close();
          }}
        >
          {countLabel}
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
            <path d="m6 9 6 6 6-6" />
          </svg>
        </button>
      );
      badge = (
        <Menu
          open={open}
          onClose={close}
          align="end"
          portal
          closeOnPointerLeave
          listClassName="dsh-invest-executor-session-link-menu"
          anchor={trigger}
        >
          <div
            className="dsh-invest-executor-session-link-menu-body"
            role="group"
            aria-label={countLabel}
          >
            <div className="dsh-invest-executor-session-link-menu-title">
              {t('executor.header.link.menu', { count: rows.length })}
            </div>
            {rows.map((row) => (
              <MenuItemButton
                key={row.sessionId}
                onSelect={() => {
                  close();
                  // 选中当前会话没有去处：菜单关掉，别把页面再切一次。
                  if (row.sessionId === currentSessionId) return;
                  onOpenAgentSession(row.sessionId);
                }}
              >
                {optionLabel(t, row, row.sessionId === currentSessionId)}
              </MenuItemButton>
            ))}
          </div>
        </Menu>
      );
    }
  }

  return <>{badge}{joinButton}</>;
}
