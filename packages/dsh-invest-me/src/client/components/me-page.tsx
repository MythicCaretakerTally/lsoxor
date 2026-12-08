/**
 * 「我的」列表页。
 *
 * 这里**不认识任何具体条目**:只读 `dsh-invest-me.items` 的账本、投影出标题/图标/
 * 状态,并按条目自己声明的去处压栈或切一级页面。新增一个功能不需要改这个文件。
 *
 * 不可用不是渲染期判据:条目所属插件可能比「我的」晚挂载。所以行永远可点,点击时
 * 再看页面是否注册;打不开就落一行可读的提示,而不是把行灰掉却没人解释。
 *
 * @module dsh-invest-me/client/components/me-page
 */

import { createElement, useCallback, useMemo, useState, type ReactElement, type ReactNode } from 'react';
import type { InvestNavRegistry, InvestPagesApi } from 'dsh-invest/client/service';
import {
  meStatusSourceOf,
  meTextOf,
  readMeEntries,
  readMeStatus,
  type MeEntryView,
  type MeRouteContext,
} from '../../entries.ts';
import { ME_ITEMS_SLOT } from '../constants.ts';
import { useLocaleFace, useLocaleRevision, useSlotEntries, useStatusRevision, useValue } from '../hooks.ts';
import { boundTranslate, type LocaleSource, type Translate } from '../i18n.ts';
import type { ValueStore } from '../store.ts';
import type { PluginNavigationFace, SlotsLike } from '../types.ts';

/** 列表页入参。 */
export interface MePageProps {
  readonly slots: SlotsLike;
  readonly localeSource: LocaleSource;
  readonly navStore: ValueStore<InvestNavRegistry | undefined>;
  readonly pagesStore: ValueStore<InvestPagesApi | undefined>;
  readonly pluginStore: ValueStore<PluginNavigationFace | undefined>;
  readonly locale?: string;
  readonly sessionId?: string;
  readonly workspace?: string;
  readonly report?: (event: string, fields: Record<string, string | number | boolean>) => void;
}

/** 默认图标:条目没给图标时留一个同尺寸的占位。 */
function defaultIcon(): ReactElement {
  return createElement('svg', {
    width: 20,
    height: 20,
    viewBox: '0 0 20 20',
    fill: 'none',
    'aria-hidden': 'true',
  }, createElement('circle', {
    cx: 10,
    cy: 10,
    r: 3.4,
    stroke: 'currentColor',
    strokeWidth: 1.5,
  }));
}

/** 一行的状态投影(订阅源变化就重读)。 */
function useEntryStatus(entry: MeEntryView): ReturnType<typeof readMeStatus> {
  const source = useMemo(() => meStatusSourceOf(entry.descriptor.status), [entry]);
  const revision = useStatusRevision(source);
  // revision 是触发重读的版本号;读的值本身不参与 memo 依赖。
  return useMemo(() => readMeStatus(entry.descriptor.status), [entry, revision]);
}

/** 一行:图标 / 标题 / 状态 / 箭头。 */
function EntryRow(props: {
  readonly entry: MeEntryView;
  readonly t: Translate;
  readonly onOpen: (entry: MeEntryView) => void;
}): ReactElement {
  const { entry, t } = props;
  const status = useEntryStatus(entry);
  let icon: ReactNode = defaultIcon();
  try {
    icon = entry.descriptor.icon?.(20) ?? defaultIcon();
  } catch {
    icon = defaultIcon();
  }
  const label = status === undefined
    ? entry.title
    : t('me.rowAria', { title: entry.title, status: status.text });
  return createElement(
    'li',
    { className: 'dsh-invest-me-item' },
    createElement(
      'button',
      {
        type: 'button',
        className: 'dsh-invest-me-row',
        'data-entry-id': entry.id,
        'aria-label': label,
        title: label,
        onClick: () => { props.onOpen(entry); },
      },
      createElement('span', { className: 'dsh-invest-me-row-icon', 'aria-hidden': 'true' }, icon),
      createElement('span', { className: 'dsh-invest-me-row-title' }, entry.title),
      createElement('span', {
        className: 'dsh-invest-me-row-status',
        'data-tone': status?.tone ?? 'default',
      },
      status?.tone === 'alert'
        ? createElement('span', { className: 'dsh-invest-me-row-alert', 'aria-hidden': 'true' })
        : null,
      createElement('span', { className: 'dsh-invest-me-row-status-text' }, status?.text ?? '')),
      createElement('span', { className: 'dsh-invest-me-row-chevron', 'aria-hidden': 'true' },
        createElement('svg', {
          width: 16,
          height: 16,
          viewBox: '0 0 16 16',
          fill: 'none',
          focusable: 'false',
        }, createElement('path', {
          d: 'M6 3.5 10.5 8 6 12.5',
          stroke: 'currentColor',
          'stroke-width': 1.5,
          'stroke-linecap': 'round',
          'stroke-linejoin': 'round',
        }))),
    ),
  );
}

/**
 * 「我的」列表页。
 * @param props - 见 {@link MePageProps}。
 * @returns 整页内容。
 */
export function MePage(props: MePageProps): ReactElement {
  const face = useLocaleFace(props.localeSource);
  const localeRevision = useLocaleRevision(face);
  const t = useMemo(() => boundTranslate(face), [face, localeRevision]);
  const ledger = useSlotEntries(props.slots, ME_ITEMS_SLOT);
  // 语言变化要让标题/状态重新求值:条目的 title/status 是 thunk,不是冻住的字符串。
  const entries = useMemo(() => readMeEntries(ledger), [ledger, face, localeRevision]);
  // 分区已经由 readMeEntries 排好;这里只把两组切成各自一个列表,空的组不出现。
  const sections = useMemo(() => {
    const plugin = entries.filter((entry) => entry.section === 'plugin');
    const builtin = entries.filter((entry) => entry.section === 'builtin');
    return [
      ...(plugin.length === 0 ? [] : [{ key: 'plugin' as const, entries: plugin }]),
      ...(builtin.length === 0 ? [] : [{ key: 'builtin' as const, entries: builtin }]),
    ];
  }, [entries]);
  const nav = useValue(props.navStore);
  const pages = useValue(props.pagesStore);
  const pluginNav = useValue(props.pluginStore);
  const [notice, setNotice] = useState<string | undefined>(undefined);

  const fail = useCallback((entry: MeEntryView, reason: 'unavailable' | 'failed' | 'plugin'): void => {
    setNotice(reason === 'unavailable'
      ? t('me.notice.unavailable', { title: entry.title })
      : reason === 'plugin'
        ? t('me.notice.plugin')
        : t('me.notice.failed', { title: entry.title }));
    props.report?.('ui.me.open', { target: entry.descriptor.target.kind, ok: false });
  }, [props.report, t]);

  const open = useCallback((entry: MeEntryView): void => {
    const target = entry.descriptor.target;
    const context: MeRouteContext = {
      ...(props.locale === undefined ? {} : { locale: props.locale }),
      ...(props.sessionId === undefined ? {} : { sessionId: props.sessionId }),
      ...(props.workspace === undefined ? {} : { workspace: props.workspace }),
    };

    if (target.kind === 'plugin') {
      if (pluginNav === undefined) {
        fail(entry, 'plugin');
        return;
      }
      try {
        pluginNav.openBundle(target.packageName);
      } catch {
        fail(entry, 'failed');
        return;
      }
      setNotice(undefined);
      props.report?.('ui.me.open', { target: 'plugin', ok: true });
      return;
    }

    if (target.kind === 'nav') {
      let opened = false;
      try {
        opened = nav?.show(target.navId) === true;
      } catch {
        opened = false;
      }
      if (!opened) {
        fail(entry, 'unavailable');
        return;
      }
      setNotice(undefined);
      props.report?.('ui.me.open', { target: 'nav', ok: true });
      return;
    }

    if (pages === undefined) {
      fail(entry, 'unavailable');
      return;
    }
    let registered = false;
    try {
      registered = pages.registration(target.pageKind) !== undefined;
    } catch {
      registered = false;
    }
    if (!registered) {
      fail(entry, 'unavailable');
      return;
    }

    let params: Record<string, unknown> = {};
    try {
      params = typeof target.params === 'function'
        ? { ...target.params(context) }
        : { ...(target.params ?? {}) };
    } catch {
      fail(entry, 'failed');
      return;
    }
    const rawTitle = target.title === undefined ? entry.title : meTextOf(target.title, entry.title);
    const title = rawTitle.trim() === '' ? entry.title : rawTitle;
    try {
      pages.open({ kind: target.pageKind, params, title });
    } catch {
      fail(entry, 'failed');
      return;
    }
    setNotice(undefined);
    props.report?.('ui.me.open', { target: 'page', ok: true });
  }, [fail, nav, pages, pluginNav, props.locale, props.report, props.sessionId, props.workspace]);

  return createElement(
    'div',
    { className: 'dsh-invest-me-root' },
    createElement(
      'div',
      { className: 'dsh-invest-me-inner' },
      createElement(
        'header',
        { className: 'dsh-invest-me-header' },
        createElement('h1', { className: 'dsh-invest-me-title' }, t('me.title')),
      ),
      entries.length === 0
        ? createElement('p', { className: 'dsh-invest-me-empty' }, t('me.empty.title'))
        : createElement(
            'div',
            { className: 'dsh-invest-me-groups' },
            ...sections.map((section) => createElement(
              'ul',
              {
                key: section.key,
                className: 'dsh-invest-me-list',
                'data-section': section.key,
              },
              ...section.entries.map((entry) => createElement(EntryRow, {
                key: entry.id,
                entry,
                t,
                onOpen: open,
              })),
            )),
          ),
      notice === undefined
        ? null
        : createElement('p', { className: 'dsh-invest-me-notice', role: 'status' }, notice),
    ),
  );
}
