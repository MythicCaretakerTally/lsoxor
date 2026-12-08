// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 导航「自选」按钮的悬停浮层：列出全部分组、计数与平均涨幅，点一行切过去。
 *
 * 与图表按钮的快捷切换同一套外壳：导航条负责定位与开合延迟，这里只画列表。
 * 分组与成员来自已挂载的自选页（页面没挂载过才自己读一份文档）。
 *
 * 涨幅只用**页面已经有的行情** + 上一次悬停取回来的那份（`nav-groups` 里的短
 * TTL 缓存）；只有这两处都没有的成员才发一次请求，取回来的结果继续进缓存，
 * 反复悬停不会反复打行情。
 *
 * @module dsh-invest-watchlist/client/components/nav-groups-popover
 */

import { Check, X } from 'lucide-react';
import { Fragment, useCallback, useEffect, useRef, useState, type ReactElement } from 'react';
import type { WatchlistQuote } from 'dsh-invest/client/service';
import { createWatchlistApi, type FetchLike } from '../api.ts';
import { formatSigned } from '../grid.ts';
import type { WatchlistNavGroupList, WatchlistNavGroups } from '../nav-groups.ts';
import { GROUP_ALL, groupStats, groupTreeRows, quoteKeyOf } from '../query.ts';
import { useWatchlistSettings, type WatchlistSettingsStore } from '../settings.ts';
import { useWatchlistKit, type LocaleSource } from '../viewkit.ts';

/** 浮层内容入参（由导航条在每次展开时传入）。 */
export interface NavGroupsPopoverProps {
  readonly localeSource: LocaleSource;
  readonly settings: WatchlistSettingsStore;
  /** 自选页此刻是不是当前页。 */
  readonly active: boolean;
  /** 关闭浮层。 */
  readonly close: () => void;
  /** 切到自选页（不负责选分组）。 */
  readonly navigate: () => void;
  /** 本页所属会话；与自选页读同一份文档。 */
  readonly sessionId?: string;
  /** 本页所属工作区；同上。 */
  readonly workspace?: string;
  /** 与自选页共享的分组选择面。 */
  readonly groups: WatchlistNavGroups;
}

/** 浮层的数据态。 */
type GroupsState =
  | { readonly status: 'loading' }
  | { readonly status: 'ready'; readonly list: WatchlistNavGroupList }
  | { readonly status: 'error'; readonly message?: string };

const EMPTY_QUOTES: ReadonlyMap<string, WatchlistQuote> = new Map();

/** 涨幅只取这一个字段，别把走势也拖下来。 */
const QUOTE_FIELDS = ['pct'] as const;

/**
 * 一次报价最多几只。
 *
 * 核心的 `WATCHLIST_LIMITS.quoteBatch` 是 500，超了整批 400；子插件不能 value-import
 * 核心常量，所以在这里留同一个数并分批，别让「全部 800 只」直接没有涨幅。
 */
const QUOTE_BATCH = 500;

const browserFetch: FetchLike = (input, init) => (globalThis.fetch as unknown as FetchLike)(input, init);

/**
 * 分组快捷切换列表。
 * @param props - 见 {@link NavGroupsPopoverProps}。
 * @returns 浮层内容（外框与定位由导航条负责）。
 */
export function NavGroupsPopover(props: NavGroupsPopoverProps): ReactElement {
  const { localeSource, settings, active, close, navigate, sessionId, workspace, groups } = props;
  const { t, locale } = useWatchlistKit(localeSource);
  const prefs = useWatchlistSettings(settings);
  // 自选页挂过就有现成的分组与成员，不必为一次悬停再读整份文档。
  const [state, setState] = useState<GroupsState>(() => {
    const known = groups.list();
    return known === undefined ? { status: 'loading' } : { status: 'ready', list: known };
  });
  const [quotes, setQuotes] = useState<ReadonlyMap<string, WatchlistQuote>>(
    () => groups.list()?.quotes ?? EMPTY_QUOTES,
  );
  const mounted = useRef(true);
  const listRef = useRef<WatchlistNavGroupList | undefined>(groups.list());
  listRef.current = state.status === 'ready' ? state.list : undefined;
  const scope = sessionId === undefined || sessionId === '' ? 'global' : 'workspace';

  const load = useCallback(async (): Promise<void> => {
    const api = createWatchlistApi({
      fetcher: browserFetch,
      sessionId: () => sessionId,
      workspace: () => workspace,
    });
    setState((current) => (current.status === 'ready' ? current : { status: 'loading' }));
    // 与自选页同一条判据：有会话就是工作区那份，没有才是全局自选。
    const result = await api.read(scope);
    if (!mounted.current) return;
    if (!result.ok) {
      setState({ status: 'error', message: result.message });
      return;
    }
    const list: WatchlistNavGroupList = {
      groups: result.document.groups,
      items: result.document.items,
      revision: result.document.revision,
      quotes: EMPTY_QUOTES,
    };
    groups.publishGroups(list);
    setState({ status: 'ready', list });
  }, [groups, scope, sessionId, workspace]);

  useEffect(() => {
    mounted.current = true;
    if (groups.list() === undefined) void load();
    return () => { mounted.current = false; };
  }, [groups, load]);

  /*
   * 涨幅：先铺页面现有的行情与浮层上次取回的缓存，只对仍然缺行情的成员发一次
   * 请求。成员没变（revision 相同）时这段只跑一次；行情缓存的寿命由 store 管。
   */
  const revision = state.status === 'ready' ? state.list.revision : undefined;
  useEffect(() => {
    const list = listRef.current;
    if (revision === undefined || list === undefined) return undefined;
    const seed = new Map<string, WatchlistQuote>(groups.cachedQuotes() ?? []);
    for (const [key, quote] of list.quotes) seed.set(key, quote);
    setQuotes(seed);
    const missing = list.items.filter((item) => !seed.has(quoteKeyOf(item)));
    if (missing.length === 0) return undefined;
    let alive = true;
    const api = createWatchlistApi({
      fetcher: browserFetch,
      sessionId: () => sessionId,
      workspace: () => workspace,
    });
    const targets = missing.map((item) => ({
      venue: item.venue,
      ticker: item.ticker,
      ...(item.market === undefined ? {} : { market: item.market }),
    }));
    void (async () => {
      const merged = new Map(seed);
      let found = false;
      // 串行分批：万行自选不该为一次悬停并发几十条报价请求。
      for (let at = 0; at < targets.length; at += QUOTE_BATCH) {
        const result = await api.quotes(scope, targets.slice(at, at + QUOTE_BATCH), QUOTE_FIELDS);
        if (!alive) return;
        if (!result.ok) continue;
        found = true;
        for (const quote of result.quotes) merged.set(quote.key, quote);
      }
      if (!found) return;
      // 请求回来之前页面可能已经推了更新的行情：页面那份优先。
      for (const [key, quote] of listRef.current?.quotes ?? []) merged.set(key, quote);
      groups.rememberQuotes(merged);
      setQuotes(merged);
    })().catch(() => { /* 没有涨幅就显示 — */ });
    return () => { alive = false; };
  }, [groups, revision, scope, sessionId, workspace]);

  const choose = (groupId: string): void => {
    groups.select(groupId);
    if (!active) navigate();
    close();
  };

  const header = (
    <div className="dsh-invest-nav-popover-head">
      <span className="dsh-invest-nav-popover-title">{t('nav.groups')}</span>
      <button
        type="button"
        className="dsh-invest-nav-popover-close"
        aria-label={t('surface.close')}
        onClick={close}
      >
        <X size={13} aria-hidden="true" />
      </button>
    </div>
  );

  if (state.status === 'loading') {
    return (
      <Fragment>
        {header}
        <div className="dsh-invest-nav-popover-state" role="status">{t('nav.groupsLoading')}</div>
      </Fragment>
    );
  }

  if (state.status === 'error') {
    return (
      <Fragment>
        {header}
        <div className="dsh-invest-nav-popover-state" data-error="true" role="status">
          <span>{t('nav.groupsFailed')}</span>
          {state.message === undefined ? null : (
            <span className="dsh-invest-nav-popover-detail">{state.message}</span>
          )}
          <button type="button" className="dsh-invest-nav-popover-retry" onClick={() => { void load(); }}>
            {t('surface.retry')}
          </button>
        </div>
      </Fragment>
    );
  }

  const { groups: groupList, items } = state.list;
  // 收盘后表格里仍有涨跌幅,这里也按「看到的那一列」算,不能让整列变成 —。
  const stats = groupStats({ groups: groupList, items }, quotes, Date.now(), { includeStale: true });
  /*
   * 只有一个分组时它与「全部」是同一批 membership（与分组页签同一条），
   * 选中态也落在那个分组上，再画一行「全部」只会让一行长得像两行。
   */
  const showAll = groupList.length !== 1;
  const selected = groups.activeGroup() ?? (groupList.length === 1 ? groupList[0]!.id : GROUP_ALL);
  const rows = [
    ...(showAll ? [{ id: GROUP_ALL, label: t('group.all'), depth: 0 }] : []),
    ...groupTreeRows(groupList).map(({ group, depth }) => ({
      id: group.id,
      label: `${group.dynamic === undefined ? '' : '⚡ '}${group.name}`,
      depth,
    })),
  ];

  return (
    <Fragment>
      {header}
      <div className="dsh-invest-nav-popover-list">
        {rows.map((row) => {
          const stat = stats.get(row.id);
          const pct = stat?.avgPct;
          const current = row.id === selected;
          const dir = pct === undefined || pct === 0 ? 'flat' : pct > 0 ? 'up' : 'down';
          return (
            <button
              key={row.id}
              type="button"
              className="dsh-invest-nav-popover-item"
              data-group-id={row.id}
              data-active={current ? 'true' : 'false'}
              aria-current={current ? 'true' : undefined}
              style={row.depth === 0 ? undefined : { paddingLeft: 7 + row.depth * 14 }}
              onClick={() => { choose(row.id); }}
            >
              <span className="dsh-invest-nav-popover-text">
                <span className="dsh-invest-nav-popover-name">{row.label}</span>
                <span className="dsh-invest-nav-popover-meta">
                  {t('group.count', { n: stat?.count ?? 0 })}
                </span>
              </span>
              <span
                className={`dsh-invest-watchlist-nav-pct${prefs.colorScheme === 'intl' ? ' is-intl' : ''}`}
                data-dir={dir}
              >
                {formatSigned(pct, locale, '%')}
              </span>
              {current ? <Check className="dsh-invest-nav-popover-check" size={14} aria-hidden="true" /> : null}
            </button>
          );
        })}
      </div>
    </Fragment>
  );
}
