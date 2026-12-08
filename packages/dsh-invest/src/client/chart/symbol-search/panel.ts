// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 图表侧的标的搜索：把成熟的 `SymbolSearchPanel` 挂进 Vela 的弹窗入口。
 *
 * 数据全部走宿主的 `/sources` + `/catalog/search`，不再为每个 provider 建一份
 * Vela 全量索引。弹窗本身是 React 组件，这里只负责 mount/unmount 与 Vela 的
 * dialog keymap。
 *
 * @module dsh-invest/client/chart/symbol-search/panel
 */

import { createElement, useEffect, useMemo, useState, type ReactElement } from 'react';
import { SymbolSearchPanel, type SymbolSearchEntry, type SymbolSearchGroup } from '../../components/symbol-search-panel.tsx';
import { createSymbolCatalogApi, loadSymbolQuotes } from '../../symbol-catalog.ts';
import { quoteSparkUri } from '../../spark.ts';
import type { Translate } from '../../i18n.ts';
import type { SymbolSearchContext } from '../../../shared/chart-contributions/types.ts';
import { withSessionHeader } from '../../session.ts';
import {
  openSymbolSearchSurface,
  type SymbolSearchSurfaceHandle,
} from '../../symbol-search/surface.tsx';

/** 一次打开可以覆盖的候选过滤与选中回调（叠加面板用）。 */
export interface ChartSymbolSearchPick {
  readonly acceptEntry?: (entry: SymbolSearchEntry) => boolean;
  readonly onPick?: (entry: SymbolSearchEntry) => void;
}


/** 自选分组的短缓存；同一次页面里连续打开搜索不重复读。 */
let groupsCache: { at: number; groups: readonly SymbolSearchGroup[] } | undefined;

async function readGroups(): Promise<readonly SymbolSearchGroup[]> {
  if (groupsCache !== undefined && Date.now() - groupsCache.at < 30_000) return groupsCache.groups;
  try {
    const response = await fetch('/dsh-invest/watchlist', { headers: withSessionHeader() });
    if (!response.ok) return [];
    const payload = await response.json() as {
      document?: { groups?: Array<{ id?: unknown; name?: unknown }> };
    };
    const rows = payload.document?.groups;
    if (!Array.isArray(rows)) return [];
    const groups = rows.flatMap((row) => {
      if (typeof row.id !== 'string' || row.id === '') return [];
      return [{ id: row.id, label: typeof row.name === 'string' && row.name !== '' ? row.name : row.id }];
    });
    groupsCache = { at: Date.now(), groups };
    return groups;
  } catch {
    return [];
  }
}

/**
 * 把面板的写入项发给宿主。
 *
 * 面板已经给出结构化的 venue/ticker/market/name;这里不再从字符串反推身份。
 * @param items - 要写入的 membership。
 * @param groupId - 目标分组。
 * @returns 是否写入成功。
 */
async function addToWatchlist(
  items: readonly { readonly venue: string; readonly ticker: string; readonly market?: string; readonly name?: string }[],
  groupId: string,
): Promise<boolean> {
  try {
    const headers = withSessionHeader();
    const read = await fetch('/dsh-invest/watchlist', { headers });
    if (!read.ok) return false;
    const payload = await read.json() as { revision?: unknown; document?: { revision?: unknown } };
    const revision = typeof payload.revision === 'number'
      ? payload.revision
      : typeof payload.document?.revision === 'number' ? payload.document.revision : undefined;
    if (typeof revision !== 'number') return false;
    if (items.length === 0) return false;
    const rows = items.map((item) => ({
      venue: item.venue,
      ticker: item.ticker,
      ...(item.market === undefined || item.market.trim() === '' ? {} : { market: item.market.trim() }),
      ...(item.name === undefined || item.name.trim() === '' ? {} : { name: item.name.trim() }),
      groupId,
    }));
    const write = await fetch('/dsh-invest/watchlist', {
      method: 'PUT',
      headers: { ...headers, 'content-type': 'application/json' },
      body: JSON.stringify({ baseRevision: revision, ops: [{ kind: 'add', items: rows }] }),
    });
    if (write.ok) groupsCache = undefined;
    return write.ok;
  } catch {
    return false;
  }
}

/** 面板正文：分组异步到达后自己重画，不重建整页/整窗。 */
function ChartSymbolSearchContent(props: {
  readonly mode: 'dialog' | 'panel';
  readonly onClose: () => void;
  readonly onPick: (entry: SymbolSearchEntry) => void;
  readonly t: Translate;
  readonly locale?: string;
  readonly query?: string;
  readonly watchlist?: readonly string[];
  readonly groups?: readonly SymbolSearchGroup[];
  readonly writeGroup: NonNullable<SymbolSearchContext['onAddToGroup']>;
  readonly acceptEntry?: (entry: SymbolSearchEntry) => boolean;
}): ReactElement {
  const api = useMemo(() => createSymbolCatalogApi(), []);
  const [groups, setGroups] = useState(props.groups);
  useEffect(() => {
    if (props.groups !== undefined) {
      setGroups(props.groups);
      return undefined;
    }
    let alive = true;
    void readGroups().then((loaded) => {
      if (alive && loaded.length > 0) setGroups(loaded);
    });
    return () => { alive = false; };
  }, [props.groups]);
  return createElement(SymbolSearchPanel, {
    t: props.t,
    api,
    mode: props.mode,
    selection: 'single',
    ...(props.query === undefined || props.query === '' ? {} : { initialQuery: props.query }),
    ...(props.locale === undefined ? {} : { locale: props.locale }),
    ...(props.watchlist === undefined ? {} : { watchlistIds: new Set(props.watchlist) }),
    ...(groups === undefined || groups.length === 0 ? {} : { groups }),
    loadQuotes: loadSymbolQuotes,
    sparkFor: (quote) => quoteSparkUri(quote),
    onAddToGroup: props.writeGroup,
    ...(props.acceptEntry === undefined ? {} : { acceptEntry: props.acceptEntry }),
    onPick: props.onPick,
    onClose: props.onClose,
  });
}

export interface ChartSymbolSearchPanelOptions {
  readonly t: () => Translate;
  readonly locale?: string;
  readonly onPick: (entry: SymbolSearchEntry) => void;
  readonly onOpenChange?: (open: boolean) => void;
}

export interface ChartSymbolSearchPanelHandle {
  open(query?: string, context?: SymbolSearchContext, pick?: ChartSymbolSearchPick): void;
  destroy(): void;
}

export function createChartSymbolSearchPanel(
  options: ChartSymbolSearchPanelOptions,
): ChartSymbolSearchPanelHandle {
  let surface: SymbolSearchSurfaceHandle | undefined;
  let context: SymbolSearchContext | undefined;

  const close = (): void => {
    const current = surface;
    surface = undefined;
    current?.close();
  };

  const mount = (query?: string, pick?: ChartSymbolSearchPick): void => {
    const current = context;
    const watchlist = current?.watchlist;
    const handle = openSymbolSearchSurface({
      title: options.t()('pick.title'),
      onClose: () => {
        if (surface === handle) surface = undefined;
        options.onOpenChange?.(false);
      },
      render: ({ mode, close: closeSurface, pick: wrapPick }) => createElement(ChartSymbolSearchContent, {
        mode,
        onClose: closeSurface,
        onPick: wrapPick((entry: SymbolSearchEntry) => { (pick?.onPick ?? options.onPick)(entry); }),
        t: options.t(),
        ...(options.locale === undefined ? {} : { locale: options.locale }),
        ...(query === undefined || query === '' ? {} : { query }),
        ...(watchlist === undefined ? {} : { watchlist }),
        ...(current?.groups === undefined ? {} : { groups: current.groups }),
        writeGroup: current?.onAddToGroup ?? addToWatchlist,
        ...(pick?.acceptEntry === undefined ? {} : { acceptEntry: pick.acceptEntry }),
      }),
    });
    surface = handle;
    options.onOpenChange?.(true);
  };

  return {
    open(query, next, pick) {
      context = next;
      close();
      mount(query, pick);
    },
    destroy() {
      close();
    },
  };
}
