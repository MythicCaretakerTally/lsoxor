// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
import {
  IconEllipsisOutlineRegular,
  IconPluginPinwheelOutlineRegular,
  IconPlusOutlineRegular,
  Menu,
  MenuItemButton,
} from '@deepseek-ai/dsh-client-ui-primitives';
import { useEffect, useRef, useState, type KeyboardEvent, type ReactElement } from 'react';
import { LOCAL_TRANSLATE, type Translate } from './i18n.ts';
import { CORE_SESSION_TABS, SESSION_VIEW_PANEL_ID, sessionTabDomId, type SessionTabEntry } from './session-tabs.ts';
import type { ChatMode, CollapseTiming, SessionView } from './state.ts';

const MODES: readonly { readonly mode: ChatMode; readonly label: string; readonly detail: string }[] = [
  { mode: 'detailed', label: 'executor.chatMode.detailed', detail: 'executor.chatMode.detailedDetail' },
  { mode: 'balanced', label: 'executor.chatMode.balanced', detail: 'executor.chatMode.balancedDetail' },
  { mode: 'compact', label: 'executor.chatMode.compact', detail: 'executor.chatMode.compactDetail' },
];

const COLLAPSE_TIMINGS: readonly { readonly timing: CollapseTiming; readonly label: string }[] = [
  { timing: 'completion', label: 'executor.tab.collapse.completion' },
  { timing: 'next-input', label: 'executor.tab.collapse.nextInput' },
];

export interface ViewTabsProps {
  readonly t?: Translate;
  readonly active: SessionView;
  readonly chatMode: ChatMode;
  readonly collapseTiming?: CollapseTiming;
  /**
   * 要画的页签；缺省只画内建五页。
   *
   * `SessionShell` 会传合并后的表（内建 + 下游插件注入的页）。单独渲染
   * `ViewTabs` 的调用方（测试、story）不需要接注册表。
   */
  readonly tabs?: readonly SessionTabEntry[];
  onView(view: SessionView): void;
  onChatMode(mode: ChatMode): void;
  onCollapseTiming?(timing: CollapseTiming): void;
  /** More 菜单底部的插件导航；缺席时只保留菜单行，不假装能跳。 */
  onBrowsePlugins?(): void;
  /** More 菜单底部的创建入口；缺席时只保留菜单行，不假装能建。 */
  onCreatePlugin?(): void;
}

export function ViewTabs({ t = LOCAL_TRANSLATE, active, chatMode, collapseTiming = 'completion', tabs, onView, onChatMode, onCollapseTiming, onBrowsePlugins, onCreatePlugin }: ViewTabsProps): ReactElement {
  /*
   * 内建页签的 label 是字典 key；插件页签的 label 由 provider 自己给，已经是文案。
   * 用「有没有正文组件」区分，而不是猜 key 前缀：撤销中的插件页签也不会被翻译。
   */
  const labelOf = (entry: SessionTabEntry): string => entry.component === undefined ? t(entry.label) : entry.label;
  const all = tabs ?? CORE_SESSION_TABS;
  const [modeOpen, setModeOpen] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const hasMoreActions = onBrowsePlugins !== undefined || onCreatePlugin !== undefined;
  const buttons = useRef(new Map<string, HTMLButtonElement>());
  useEffect(() => {
    const button = buttons.current.get(active);
    if (button !== undefined && typeof button.scrollIntoView === 'function') {
      button.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    }
  }, [active, all]);
  const onTabKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight' && event.key !== 'Home' && event.key !== 'End') return;
    const nodes = [...event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="tab"]')];
    if (nodes.length === 0) return;
    const current = Math.max(0, nodes.indexOf(document.activeElement as HTMLButtonElement));
    const next = event.key === 'Home' ? 0
      : event.key === 'End' ? nodes.length - 1
        : (current + (event.key === 'ArrowRight' ? 1 : -1) + nodes.length) % nodes.length;
    event.preventDefault();
    const node = nodes[next]!;
    node.focus();
    const id = node.dataset['viewTab'];
    if (id !== undefined) onView(id);
  };
  return (
    <div className="dsh-invest-executor-session-tabs-cluster">
      <div className="dsh-invest-executor-session-tabs-scroll">
        <div className="dsh-invest-executor-session-tabs" role="tablist" aria-label={t('executor.tab.listLabel')} onKeyDown={onTabKeyDown}>
          {all.map((entry) => entry.id === 'chat' ? (
            <span key={entry.id} className="dsh-invest-executor-session-chat-tab">
              <button
                className="dsh-invest-executor-session-tab-button"
                type="button"
                role="tab"
                id={sessionTabDomId('chat')}
                aria-controls={SESSION_VIEW_PANEL_ID}
                aria-selected={active === 'chat'}
                tabIndex={active === 'chat' ? 0 : -1}
                data-chat-trigger
                data-view-tab="chat"
                ref={(el) => { if (el === null) buttons.current.delete('chat'); else buttons.current.set('chat', el); }}
                onClick={() => onView('chat')}
              >
                {labelOf(entry)}
              </button>
              <Menu
                open={modeOpen}
                portal
                align="start"
                listClassName="dsh-invest-executor-session-mode-menu"
                anchor={(
                  <button
                    className="dsh-invest-executor-session-tab-chevron-btn"
                    type="button"
                    data-chat-mode-trigger
                    aria-expanded={modeOpen}
                    aria-haspopup="menu"
                    aria-label={t('executor.tab.chatMode')}
                    onClick={() => setModeOpen((value) => !value)}
                  >
                    <svg className="dsh-invest-executor-session-tab-chevron" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
                      <path d="m6 9 6 6 6-6" />
                    </svg>
                  </button>
                )}
                onClose={() => setModeOpen(false)}
              >
                <div className="dsh-invest-executor-session-menu-body" data-chat-mode-menu role="menu" aria-label={t('executor.tab.chatMode')}>
                  <div className="dsh-invest-executor-session-menu-title">
                    <span>{t('executor.tab.chatModeTitle')}</span>
                    <small>{t('executor.tab.chatModeDefault')}</small>
                  </div>
                  {MODES.map((mode) => (
                    <button
                      key={mode.mode}
                      className="dsh-invest-executor-session-mode-option"
                      type="button"
                      data-chat-mode-option={mode.mode}
                      aria-checked={chatMode === mode.mode}
                      role="menuitemradio"
                      onClick={() => { onChatMode(mode.mode); setModeOpen(false); }}
                    >
                      <span className="dsh-invest-executor-session-mode-copy">
                        <b>{t(mode.label)}</b>
                        <small>{t(mode.detail)}</small>
                      </span>
                      <span className="dsh-invest-executor-session-mode-check" aria-hidden="true">✓</span>
                    </button>
                  ))}
                  <div className="dsh-invest-executor-session-menu-title">
                    <span>{t('executor.tab.collapse.title')}</span>
                  </div>
                  {onCollapseTiming === undefined ? null : COLLAPSE_TIMINGS.map((entry) => (
                    <button
                      key={entry.timing}
                      className="dsh-invest-executor-session-mode-option"
                      type="button"
                      data-chat-collapse-option={entry.timing}
                      aria-checked={collapseTiming === entry.timing}
                      role="menuitemradio"
                      onClick={() => { onCollapseTiming(entry.timing); setModeOpen(false); }}
                    >
                      <span className="dsh-invest-executor-session-mode-copy"><b>{t(entry.label)}</b></span>
                      <span className="dsh-invest-executor-session-mode-check" aria-hidden="true">✓</span>
                    </button>
                  ))}
                </div>
              </Menu>
            </span>
          ) : (
            <button
              key={entry.id}
              className="dsh-invest-executor-session-tab-button"
              type="button"
              role="tab"
              id={sessionTabDomId(entry.id)}
              aria-controls={SESSION_VIEW_PANEL_ID}
              aria-selected={active === entry.id}
              tabIndex={active === entry.id ? 0 : -1}
              data-view-tab={entry.id}
              data-plugin-tab={entry.component === undefined ? undefined : entry.id}
              ref={(el) => { if (el === null) buttons.current.delete(entry.id); else buttons.current.set(entry.id, el); }}
              onClick={() => onView(entry.id)}
            >
              {labelOf(entry)}
            </button>
          ))}
        </div>
        {/*
          More 紧跟在最后一个内建页签后面，而不是用 flex 推到 tablist 最右；
          窄栏里它随 tablist 一起横向滚动，和 agent session 的 View 标签行一致。
        */}
        {hasMoreActions ? (
          <Menu
            open={moreOpen}
            portal
            autoFocus
            align="end"
            listClassName="dsh-invest-executor-session-more-menu"
            anchor={(
              <button
                className="dsh-invest-executor-session-tabs-more"
                type="button"
                data-more-trigger
                aria-label={t('executor.tab.moreViews')}
                title={t('executor.tab.more')}
                aria-haspopup="menu"
                aria-expanded={moreOpen}
                onClick={() => setMoreOpen((value) => !value)}
              >
                <IconEllipsisOutlineRegular size={13} />
              </button>
            )}
            onClose={() => setMoreOpen(false)}
          >
            <div className="dsh-invest-executor-session-menu-body dsh-invest-executor-session-more-body" data-more-menu role="menu" aria-label={t('executor.tab.moreViews')}>
              <MenuItemButton
                icon={<IconPluginPinwheelOutlineRegular size={16} />}
                onSelect={() => { setMoreOpen(false); onBrowsePlugins?.(); }}
              >
                {t('executor.tab.browsePlugins')}
              </MenuItemButton>
              <MenuItemButton
                icon={<IconPlusOutlineRegular size={16} />}
                onSelect={() => { setMoreOpen(false); onCreatePlugin?.(); }}
              >
                {t('executor.tab.createPlugin')}
              </MenuItemButton>
            </div>
          </Menu>
        ) : null}
      </div>
    </div>
  );
}
