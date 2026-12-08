// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 聊天页 header 的执行会话入口。
 *
 * 它回答「当前 agent session 绑定了哪条执行会话」：绑定时在右上角插一个图标，
 * 点一下就把右侧栏的投资 tab 摆到前台，并压入那条执行会话的整页。
 *
 * 绑定来自执行会话列表的 `sessionIds`（link 事件折出来的结果），列表由宿主推送
 * （`SESSION_LIST_DATASET_ID`）；推送不可用（旧宿主 / 没有 socket 载体）时退回一次
 * HTTP 读取。两条路都失败就什么都不画 —— 头部没有地方显示失败说明，一个假入口
 * 比没有入口更糟。
 *
 * @module dsh-invest/client/components/session-binding-chip
 */

import { useEffect, useState, type ReactElement } from 'react';
import { TrendingUp } from 'lucide-react';
import { Tooltip } from '@deepseek-ai/dsh-client-ui-primitives';
import type { ExecutorSessionSummaryView } from 'dsh-invest-executor-api';
import { SESSION_LIST_DATASET_ID } from '../../shared/invest/session.ts';
import { EXECUTOR_SESSION_PAGE } from '../../shared/pages.ts';
import { NAMESPACE, TAB_ID } from '../constants.ts';
import type { InvestDataApi } from '../data-api.ts';
import { boundExecutorSessionOf, executorSessionRowsOf } from '../executor-session-binding.ts';
import { listExecutorSessions } from '../executor-session-api.ts';
import { currentInvestService } from '../invest/current.ts';
import type { InvestPagesApi } from '../invest/pages.ts';
import type { LocaleSource } from '../locale-source.ts';
import type { Shell } from '../shell.ts';
import { getShell } from '../shell.ts';
import type { SessionSelectorLike, SessionsSelectorLike } from '../types.ts';
import { sessionIdOfSlot, useSessionWorkspaceOfSlot } from '../slot-session.ts';
import { useInvestKit } from '../viewkit.ts';
import type { Translate } from '../i18n.ts';
import { applyViewRequest } from '../view-request.ts';

/** 打开执行会话整页时可以替换的两个落点（测试用）。 */
export interface OpenExecutorSessionDeps {
  /** 右侧栏（或它的替身）。 */
  readonly shell?: Pick<Shell, 'openTab'>;
  /** 页面栈（或它的替身）。 */
  readonly pages?: InvestPagesApi;
  /** 诊断出口。 */
  readonly warn?: (message: string) => void;
}

/**
 * 把投资 tab 摆到前台，并打开一条执行会话的整页。
 *
 * `openTab` 抛错（没有在屏会话、宿主没有右侧栏）时不再压页面栈：否则页面会停在
 * 一个永远画不出来的栈里。
 * @param executorSessionId - 执行会话 id。
 * @param title - 会话标题；缺失时页面标题退回 id。
 * @param deps - 落点替身；省略时用当前页面上的壳与页面栈。
 * @returns 是否已经把页面压进栈。
 */
export function openExecutorSession(
  executorSessionId: string,
  title?: string,
  deps: OpenExecutorSessionDeps = {},
): boolean {
  const id = executorSessionId.trim();
  if (id === '') return false;
  const shell = deps.shell ?? getShell();
  const pages = deps.pages ?? currentInvestService()?.pages;
  if (shell === undefined || pages === undefined) {
    deps.warn?.('打开执行会话失败：页面壳或页面栈还没就位。');
    return false;
  }
  try {
    shell.openTab(TAB_ID);
  } catch (error) {
    deps.warn?.(`打开投资 tab 失败：${String(error)}`);
    return false;
  }
  try {
    // 宿主请求的是「在投资 tab 里展示」：两个席位都挂着时也要落在 tab 上。
    pages.setSeat('tab');
    applyViewRequest({
      kind: EXECUTOR_SESSION_PAGE,
      params: { executorSessionId: id },
      ...(title === undefined || title.trim() === '' ? {} : { title }),
    }, pages);
    return true;
  } catch (error) {
    deps.warn?.(`打开执行会话页面失败：${String(error)}`);
    return false;
  }
}

/** 头部入口的入参：会话席位 + 数据面 + 语言面。 */
export interface SessionBindingChipProps {
  /** 席位直接给的会话 id。 */
  readonly sessionId?: unknown;
  /** 旧宿主只给选择器。 */
  readonly useSession?: SessionSelectorLike;
  /** 会话列表选择器；用来补工作区。 */
  readonly useSessions?: SessionsSelectorLike;
  /** 页面级 dataset 订阅面。 */
  readonly data?: InvestDataApi;
  /** 语言面持有者。 */
  readonly localeSource: LocaleSource;
  /** 打开动作的替身（测试用）。 */
  readonly open?: (executorSessionId: string, title: string | undefined) => void;
}

/**
 * 入口的名字（只进 tooltip 与可访问名称）：会话自己的标题优先，没有标题时退回执行方式。
 *
 * 刚建出来的执行会话通常还没有标题（`title/title` 由 agent 后来写），把原始 id
 * 摆进 tooltip 对用户没有意义。
 * @param t - 翻译函数。
 * @param row - 绑定的会话。
 * @returns 可读的名字。
 */
function labelOf(t: Translate, row: ExecutorSessionSummaryView): string {
  const title = row.title?.trim() ?? '';
  if (title !== '') return title;
  switch (row.mode) {
    case 'paper': return t('trading.mode.paper');
    case 'testnet': return t('trading.mode.testnet');
    case 'live': return t('trading.mode.live');
    case 'backtest': return t('trading.mode.backtest');
    default: return t('sessionBinding.fallback');
  }
}

/**
 * 头部入口：绑定时出现一个图标，点击打开对应的执行会话整页。
 * @param props - 见 {@link SessionBindingChipProps}。
 * @returns 按钮或 null。
 */
export function SessionBindingChip(props: SessionBindingChipProps): ReactElement | null {
  const kit = useInvestKit(props.localeSource, NAMESPACE);
  const sessionId = sessionIdOfSlot(props);
  const workspace = useSessionWorkspaceOfSlot(props.useSessions, sessionId);
  const [bound, setBound] = useState<ExecutorSessionSummaryView | undefined>(undefined);

  useEffect(() => {
    setBound(undefined);
    const data = props.data;
    if (sessionId === undefined || data === undefined) return undefined;
    let alive = true;
    /** 收到过推送帧后，迟到的 HTTP 结果不再覆盖它。 */
    let framed = false;
    let fellBack = false;
    const show = (rows: readonly ExecutorSessionSummaryView[]): void => {
      if (!alive) return;
      setBound(boundExecutorSessionOf(rows, sessionId));
    };
    const readOnce = (): void => {
      if (!alive || framed || fellBack) return;
      fellBack = true;
      void listExecutorSessions({ sessionId, ...(workspace === undefined ? {} : { workspace }) })
        .then((rows) => { if (!framed) show(rows); })
        .catch(() => { /* 读不到就当作没有绑定：头部不显示错误 */ });
    };
    const off = data.subscribe(
      SESSION_LIST_DATASET_ID,
      workspace === undefined ? {} : { workspace },
      (frame) => {
        const rows = executorSessionRowsOf(frame.data);
        if (rows === undefined) return;
        framed = true;
        fellBack = false;
        show(rows);
      },
      readOnce,
      (status) => { if (status === 'down') readOnce(); },
    );
    return () => {
      alive = false;
      off();
    };
  }, [props.data, sessionId, workspace]);

  if (bound === undefined) return null;
  const label = kit.t('sessionBinding.open', { title: labelOf(kit.t, bound) });
  const open = props.open ?? openExecutorSession;
  return (
    <Tooltip label={label} side="bottom" delayMs={500}>
      <button
        type="button"
        className="dsh-invest-session-binding"
        data-testid="session-binding-chip"
        data-executor-session-id={bound.executorSessionId}
        aria-label={label}
        onClick={() => { open(bound.executorSessionId, bound.title); }}
      >
        <TrendingUp size={16} strokeWidth={1.8} aria-hidden="true" />
      </button>
    </Tooltip>
  );
}
