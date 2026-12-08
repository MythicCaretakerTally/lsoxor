// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 交易工作区的单行 Header:左边面包屑,右边当前路径动作。
 *
 * 面包屑的 Segment 整块可点开菜单而不是原生 `<select>`:策略和 Executor Session 的切换是
 * 导航,不是表单输入,原生 select 会把「当前在哪」和「改一个值」混成同一件事。
 *
 * @module dsh-invest/client/components/trading-header
 */

import { useCallback, useEffect, useRef, useState, type ReactElement, type ReactNode, type Ref } from 'react';
import { Check, ChevronDown, Database, Pencil, Play, Plus, Search } from 'lucide-react';
import { Menu, MenuItemButton } from '@deepseek-ai/dsh-client-ui-primitives';
import type { ExecutorSession } from '../../shared/trading/index.ts';
import { pluralKey, type Translate } from '../i18n.ts';
import type { StrategyView, TradingWorkspaceView } from '../trading-workspace.ts';

/**
 * 选项超过这个数量才在菜单顶部放搜索框。
 *
 * 低于它时整个列表一屏内可以扫完,搜索框只是把「点一下」变成「点一下再打字」。
 */
const MENU_SEARCH_THRESHOLD = 20;

/**
 * 按用户看得见的文字匹配。needle 已经 trim + 小写。
 * @param needle - 小写搜索词;空串匹配全部。
 * @param parts - 名称、标识、状态等可匹配字段。
 * @returns 是否命中。
 */
function matchesMenuQuery(needle: string, parts: readonly string[]): boolean {
  return needle === '' || parts.some((part) => part.toLowerCase().includes(needle));
}

/** Header 向右发出的动作;页面负责解释它。 */
export type TradingHeaderAction =
  | 'new-strategy' | 'edit-strategy' | 'session-strategy' | 'downloads';

/** Header 入参。 */
export interface TradingHeaderProps {
  readonly t: Translate;
  readonly view: TradingWorkspaceView;
  readonly strategies: readonly StrategyView[];
  readonly strategy?: StrategyView;
  readonly executorSession?: ExecutorSession;
  readonly onNavigate: (view: TradingWorkspaceView) => void;
  readonly onAction: (action: TradingHeaderAction) => void;
  /** 下载入口的引用:从下载页返回后由页面把焦点还回来。 */
  readonly downloadsButtonRef?: Ref<HTMLButtonElement>;
}

/** 长列表下拉顶部的过滤框。 */
function MenuSearch({ label, value, onChange }: {
  readonly label: string;
  readonly value: string;
  readonly onChange: (value: string) => void;
}): ReactElement {
  const input = useRef<HTMLInputElement | null>(null);
  /*
   * 打开菜单即聚焦。Menu 的 portal 首帧用 visibility:hidden 量尺寸,那一刻
   * focus() 会落空,所以先试一次、再在随后几帧里重试,直到它真的拿到焦点。
   * 方向键仍归 Menu 管(输入框不是 button);这里只负责把光标放进去。
   */
  useEffect(() => {
    const focus = (): void => {
      const element = input.current;
      if (element === null) return;
      element.focus();
    };
    focus();
    if (typeof requestAnimationFrame !== 'function') return undefined;
    let frame = 0;
    let remaining = 4;
    const retry = (): void => {
      const element = input.current;
      if (element === null) return;
      if (document.activeElement !== element && remaining > 0) {
        remaining -= 1;
        element.focus();
        frame = requestAnimationFrame(retry);
      }
    };
    frame = requestAnimationFrame(retry);
    return () => { cancelAnimationFrame(frame); };
  }, []);
  return (
    <label className="dsh-invest-workspace-menu-search">
      <Search size={13} aria-hidden="true" />
      <input
        ref={input}
        type="search"
        data-testid="trading-menu-search"
        className="dsh-invest-workspace-menu-search-input"
        aria-label={label}
        placeholder={label}
        value={value}
        onChange={(event) => { onChange(event.target.value); }}
      />
    </label>
  );
}

/**
 * 交易 Header。
 * @param props - 见 {@link TradingHeaderProps}。
 * @returns 单行 Header。
 */
export function TradingHeader({ t, view, strategies, strategy, executorSession, onNavigate, onAction, downloadsButtonRef }: TradingHeaderProps): ReactElement {
  const [open, setOpen] = useState<'strategy' | 'session' | undefined>(undefined);
  const strategySegment = useRef<HTMLButtonElement | null>(null);
  const sessionSegment = useRef<HTMLButtonElement | null>(null);
  const [strategyQuery, setStrategyQuery] = useState('');
  const [sessionQuery, setExecutorSessionQuery] = useState('');
  const executorSessions = strategy?.executorSessions ?? [];
  const strategiesSearchable = strategies.length > MENU_SEARCH_THRESHOLD;
  const runsSearchable = executorSessions.length > MENU_SEARCH_THRESHOLD;
  const closeMenus = useCallback(() => {
    setOpen(undefined);
    setStrategyQuery('');
    setExecutorSessionQuery('');
  }, []);
  const toggleMenu = (kind: 'strategy' | 'session'): void => {
    // 每次切换都从完整列表开始:两个列表的搜索词互不相干,也不跨打开存活。
    setStrategyQuery('');
    setExecutorSessionQuery('');
    setOpen((current) => current === kind ? undefined : kind);
  };
  const strategyNeedle = strategyQuery.trim().toLowerCase();
  const visibleStrategies = strategies.filter((item) => matchesMenuQuery(strategyNeedle, [item.name, item.slug]));
  const sessionNeedle = sessionQuery.trim().toLowerCase();
  const visibleExecutorSessions = executorSessions.filter((item) => matchesMenuQuery(sessionNeedle, [item.name, item.slug, t(`trading.session.status.${item.status}`)]));
  const sessionStrategyId = view.kind === 'session' ? view.strategyId : undefined;
  const navigateToStrategy = (id: string): void => {
    closeMenus();
    onNavigate({ kind: 'strategy', strategyId: id });
  };
  const navigateToExecutorSession = (id: string): void => {
    if (sessionStrategyId === undefined) return;
    closeMenus();
    onNavigate({ kind: 'session', strategyId: sessionStrategyId, executorSessionId: id });
  };
  /**
   * 一行策略的名字/标识。搜索打开时由我们画当前项的对勾 —— `MenuItemButton`
   * 不参与 Menu 的 selectedId,而静默丢掉这个标记会让「现在在哪」消失。
   */
  const strategyOption = (item: StrategyView, withCheck: boolean): ReactNode => (
    <span className="dsh-invest-workspace-option" data-current={item.id === strategy?.id ? 'true' : undefined}>
      <span className="dsh-invest-workspace-option-copy">
        <strong>{item.name}</strong>
        <small>{item.slug} · {t(pluralKey('trading.sessions.count', item.executorSessions.length), { count: item.executorSessions.length })}</small>
      </span>
      {withCheck && item.id === strategy?.id ? <Check size={12} className="dsh-invest-workspace-option-check" aria-hidden="true" /> : null}
    </span>
  );
  /** 一行 Executor Session 的名字/标识与状态;对勾同上。 */
  const sessionOption = (item: ExecutorSession, withCheck: boolean): ReactNode => (
    <span className="dsh-invest-workspace-option" data-current={item.id === executorSession?.id ? 'true' : undefined}>
      <span className="dsh-invest-workspace-option-copy">
        <strong>{item.name}</strong>
        <small>{item.slug} · {t(`trading.session.status.${item.status}`)}</small>
      </span>
      {withCheck && item.id === executorSession?.id ? <Check size={12} className="dsh-invest-workspace-option-check" aria-hidden="true" /> : null}
    </span>
  );
  const strategyName = strategy?.name ?? '—';
  return (
    <header className="dsh-invest-workspace-header">
      <nav className="dsh-invest-workspace-breadcrumb" aria-label={t('trading.breadcrumb')}>
        <button
          type="button"
          className="dsh-invest-workspace-root"
          data-testid="trading-breadcrumb-root"
          aria-current={view.kind === 'list' ? 'page' : undefined}
          onClick={() => { closeMenus(); onNavigate({ kind: 'list' }); }}
        >
          {t('trading.workspace.root')}
        </button>
        {view.kind === 'list' ? null : (
          <>
            {/*
              * 分隔符和它后面的 segment 必须一起换行:窄栏里只剩一个「/」留在
              * 上一行会让人以为后面还有内容被截掉了。
              */}
            <span className="dsh-invest-workspace-crumb">
            <span className="dsh-invest-workspace-slash" aria-hidden="true">/</span>
            <div className="dsh-invest-workspace-segment">
              <Menu
                open={open === 'strategy'}
                selectedId={strategy?.id}
                portal
                anchorRef={strategySegment}
                listClassName="dsh-invest-workspace-menu-card"
                onClose={closeMenus}
                onSelect={navigateToStrategy}
                /*
                 * 长列表改用组件行(`children`)而不是 `items`:只有组件行能在列表
                 * 顶部塞进一个非 menuitem 的搜索框。短列表保持宿主数据行,选中勾由
                 * 宿主画。
                 */
                items={strategiesSearchable ? [] : strategies.map((item) => ({
                  id: item.id,
                  icon: <span className="dsh-invest-workspace-option-mark" aria-hidden="true">{item.name.slice(0, 1).toUpperCase()}</span>,
                  label: strategyOption(item, false),
                }))}
                anchor={(
                  <button
                    ref={strategySegment}
                    type="button"
                    className="dsh-invest-workspace-segment-button"
                    data-testid="trading-strategy-segment"
                    title={strategyName}
                    aria-haspopup="menu"
                    aria-expanded={open === 'strategy'}
                    aria-current={view.kind === 'strategy' ? 'page' : undefined}
                    onClick={() => { toggleMenu('strategy'); }}
                  >
                    <span className="dsh-invest-workspace-segment-label">{strategyName}</span>
                    <ChevronDown size={10} aria-hidden="true" />
                  </button>
                )}
              >
                {strategiesSearchable ? (
                  <>
                    <MenuSearch
                      label={t('trading.breadcrumb.searchStrategy')}
                      value={strategyQuery}
                      onChange={setStrategyQuery}
                    />
                    {visibleStrategies.map((item) => (
                      <MenuItemButton
                        key={item.id}
                        icon={<span className="dsh-invest-workspace-option-mark" aria-hidden="true">{item.name.slice(0, 1).toUpperCase()}</span>}
                        onSelect={() => { navigateToStrategy(item.id); }}
                      >
                        {strategyOption(item, true)}
                      </MenuItemButton>
                    ))}
                    {visibleStrategies.length === 0 ? (
                      <div className="dsh-invest-workspace-menu-empty" data-testid="trading-menu-empty">{t('trading.breadcrumb.noMatch')}</div>
                    ) : null}
                  </>
                ) : null}
              </Menu>
            </div>
            </span>
          </>
        )}
        {view.kind === 'session' && executorSession !== undefined ? (
          <>
            <span className="dsh-invest-workspace-crumb">
            <span className="dsh-invest-workspace-slash" aria-hidden="true">/</span>
            <div className="dsh-invest-workspace-segment">
              <Menu
                open={open === 'session'}
                selectedId={executorSession.id}
                align="start"
                portal
                anchorRef={sessionSegment}
                listClassName="dsh-invest-workspace-menu-card"
                onClose={closeMenus}
                onSelect={navigateToExecutorSession}
                items={runsSearchable ? [] : executorSessions.map((item) => ({
                  id: item.id,
                  icon: <span className="dsh-invest-workspace-option-dot" data-status={item.status} aria-hidden="true" />,
                  label: sessionOption(item, false),
                }))}
                anchor={(
                  <button
                    ref={sessionSegment}
                    type="button"
                    className="dsh-invest-workspace-segment-button"
                    data-testid="trading-session-segment"
                    title={executorSession.name}
                    aria-haspopup="menu"
                    aria-expanded={open === 'session'}
                    aria-current="page"
                    onClick={() => { toggleMenu('session'); }}
                  >
                    <span className="dsh-invest-workspace-segment-label">{executorSession.name}</span>
                    <ChevronDown size={10} aria-hidden="true" />
                  </button>
                )}
              >
                {runsSearchable ? (
                  <>
                    <MenuSearch
                      label={t('trading.breadcrumb.searchExecutorSession')}
                      value={sessionQuery}
                      onChange={setExecutorSessionQuery}
                    />
                    {visibleExecutorSessions.map((item) => (
                      <MenuItemButton
                        key={item.id}
                        icon={<span className="dsh-invest-workspace-option-dot" data-status={item.status} aria-hidden="true" />}
                        onSelect={() => { navigateToExecutorSession(item.id); }}
                      >
                        {sessionOption(item, true)}
                      </MenuItemButton>
                    ))}
                    {visibleExecutorSessions.length === 0 ? (
                      <div className="dsh-invest-workspace-menu-empty" data-testid="trading-menu-empty">{t('trading.breadcrumb.noMatch')}</div>
                    ) : null}
                  </>
                ) : null}
              </Menu>
            </div>
            </span>
          </>
        ) : null}
      </nav>
      <div className="dsh-invest-workspace-actions">
        {/*
          * 下载入口与当前停在哪个视图无关:它是**工作区级**的另一页(同一 tab 正文里
          * 的局部视图),不在策略列表/详情/Executor Session 的层级里。
          */}
        {view.kind === 'list' ? (
          <button ref={downloadsButtonRef} type="button" className="dsh-invest-workspace-action" data-testid="trading-downloads" data-action="downloads" onClick={() => { onAction('downloads'); }}>
            <Database size={12} aria-hidden="true" />{t('downloads.entry')}
          </button>
        ) : null}
        {view.kind === 'list' ? (
          <button type="button" className="dsh-invest-workspace-action is-primary" data-testid="trading-new-strategy" onClick={() => { onAction('new-strategy'); }}>
            <Plus size={12} aria-hidden="true" />{t('trading.workspace.newStrategy')}
          </button>
        ) : null}
        {view.kind === 'strategy' ? (
          <>
            <button type="button" className="dsh-invest-workspace-action" data-testid="trading-edit-strategy" onClick={() => { onAction('edit-strategy'); }}>
              <Pencil size={12} aria-hidden="true" />{t('trading.workspace.editStrategy')}
            </button>
            <button type="button" className="dsh-invest-workspace-action is-primary" data-testid="trading-session-strategy" onClick={() => { onAction('session-strategy'); }}>
              <Play size={12} aria-hidden="true" />{t('trading.workspace.runStrategy')}
            </button>
          </>
        ) : null}
        {/*
          * 手工下单由执行会话底部的下单 dock 接管。Header 不再放第二个下单入口 ——
          * 它会把用户带到一个绕开 dock 的旧抽屉，两套表单还会对同一笔订单给不同摘要。
          */}
      </div>
    </header>
  );
}
