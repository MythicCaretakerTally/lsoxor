// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 指标选择器。
 *
 * 只认 ChartApi：目录、handle、添加与移除都走 api.indicators，自己不知道 Vela。
 * 原生目录一次读入；官方源 / 第三方源走 `/dsh-invest-indicator`，两侧失败互不
 * 阻挡。M2 只有三个视图：已在图上、热门、全部。
 *
 * @module dsh-invest-indicator/client/picker/picker
 */

import {
  useCallback, useEffect, useMemo, useRef, useState,
  type ReactElement,
} from 'react';
import { createPortal } from 'react-dom';
import type { ChartApi, IndicatorHandleView } from 'dsh-invest/client/service';
import type { Translate } from '../i18n.ts';
import {
  FAMILIES, POPULAR_NATIVE_TYPES, POPULAR_OFFICIAL_REFS, displayTitle, filterPickerEntries,
  groupPickerEntries, libraryEntries, nativeEntries, popularOrder,
} from './catalog.ts';
import {
  addLibrarySource, deleteIndicator, favoriteIndicator, fetchIndicatorSource, fetchLibrary, fetchLibrarySources,
  fetchLibraryRevisions, previewLibrarySource, refreshLibrarySources, removeLibrarySource, readLibraryCache, rollbackLibrarySource, saveIndicator,
  type LibraryPage, type LibrarySource, type LibrarySourceText,
} from './library.ts';
import { IndicatorDetails, ScriptHandleDetails } from './details.tsx';
import { ArrowLeftIcon, ChevronDownIcon, CloseIcon, CodeIcon, LibraryIcon, PlusIcon, SortIcon } from './icons.tsx';
import { SourceDialog, type SourceFormInput } from './source-dialog.tsx';
import { SaveScriptDialog } from './save-dialog.tsx';
import type {
  IndicatorFamily, IndicatorSort, IndicatorTab, LibraryEntry, NativeEntry, PickerEntry,
} from './types.ts';

export interface IndicatorPickerProps {
  readonly api: ChartApi;
  readonly t: Translate;
  readonly close: () => void;
  readonly initialTab?: IndicatorTab;
  readonly initialQuery?: string;
}

/** M2 视图顺序。 */
const TABS: readonly IndicatorTab[] = ['onChart', 'popular', 'mine', 'favorites', 'all'];

/** 行在 DOM 里的稳定 id；只用于 aria-activedescendant。 */
function rowDomId(id: string): string {
  return `dsh-invest-option-${id.replace(/[^a-zA-Z0-9_-]/g, '_')}`;
}

/** 窄屏：页面模式下用列表页与详情页。 */
function useNarrow(): boolean {
  const [narrow, setNarrow] = useState(() => typeof matchMedia === 'function' && matchMedia('(max-width: 640px)').matches);
  useEffect(() => {
    if (typeof matchMedia !== 'function') return undefined;
    const media = matchMedia('(max-width: 640px)');
    const change = (): void => setNarrow(media.matches);
    media.addEventListener('change', change);
    return () => media.removeEventListener('change', change);
  }, []);
  return narrow;
}

/** 同一组按钮里的左右移动。 */
function moveSibling(event: React.KeyboardEvent<HTMLButtonElement>): void {
  if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
  event.preventDefault();
  const buttons = [...(event.currentTarget.parentElement?.querySelectorAll<HTMLButtonElement>('button') ?? [])];
  const index = buttons.indexOf(event.currentTarget);
  buttons[(index + (event.key === 'ArrowRight' ? 1 : -1) + buttons.length) % buttons.length]?.focus();
}
/** 每个视图的提示 key。 */
const TAB_HINT: Readonly<Record<string, string>> = {
  onChart: 'indicatorPicker.tab.onChart.hint',
  popular: 'indicatorPicker.tab.popular.hint',
  mine: 'indicatorPicker.tab.mine.hint',
  favorites: 'indicatorPicker.tab.favorites.hint',
  all: 'indicatorPicker.tab.all.hint',
};

/** 第三方指标的本地信任记录：仅按 hash 记住已确认。 */
const TRUST_KEY = 'dsh-invest-indicator:trusted-hashes';

/** 读已确认的 hash。 */
function trustedHashes(): Set<string> {
  try {
    const raw = typeof localStorage === 'undefined' ? null : localStorage.getItem(TRUST_KEY);
    if (raw === null) return new Set();
    const parsed = JSON.parse(raw) as unknown;
    return new Set(Array.isArray(parsed) ? parsed.filter((one): one is string => typeof one === 'string') : []);
  } catch {
    return new Set();
  }
}

/** 记住一个已确认的 hash。 */
function trustHash(hash: string): void {
  try {
    if (typeof localStorage === 'undefined') return;
    const current = trustedHashes();
    current.add(hash);
    localStorage.setItem(TRUST_KEY, JSON.stringify([...current]));
  } catch {
    // 隐私模式下不记住，下一次仍会确认。
  }
}

/** 一个来源 pill。 */
function SourcePill({ entry, t }: { entry: PickerEntry; t: Translate }): ReactElement {
  const key = entry.kind === 'native' ? 'native' : entry.source;
  return <span className={`dsh-invest-indicator-pill is-${key}`}>{t(`indicatorPicker.source.${key}`)}</span>;
}

/** 行图标：内置用线图，脚本用代码括号。 */
function EntryIcon({ script }: { script: boolean }): ReactElement {
  return script
    ? <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m8 8-4 4 4 4" /><path d="m16 8 4 4-4 4" /></svg>
    : <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M3 17l4-5 3 2 5-7 6 4" /></svg>;
}

/** 行元信息。 */
function metaOf(entry: PickerEntry, t: Translate): string {
  const placement = entry.overlay ? t('indicatorPicker.placement.main') : t('indicatorPicker.placement.subchart');
  const family = t(`indicatorPicker.family.${entry.family}`);
  if (entry.kind === 'native') {
    const params = entry.inputs?.length ?? 0;
    return `${family} · ${placement}${params === 0 ? '' : ` · ${t('indicatorPicker.meta.params', { n: params })}`}`;
  }
  const scope = entry.source === 'my'
    ? ` · ${t(`indicatorPicker.meta.scope.${entry.scope ?? 'global'}`)}`
    : '';
  return `${family} · ${placement} · ${t('indicatorPicker.meta.script')}${scope}`;
}

/** 详情副标题。 */
function _subOf(entry: PickerEntry, t: Translate): string {
  if (entry.kind === 'native') return `${t('indicatorPicker.source.native')} · ${entry.type}`;
  return `${t(`indicatorPicker.source.${entry.source}`)} · ${entry.externalKey} · ${t('indicatorPicker.meta.script')}`;
}

/** 是否还能添加。 */
function canAdd(entry: PickerEntry): boolean {
  if (entry.kind === 'native') return entry.supported && (entry.presentCount === 0 || entry.multiInstance);
  return entry.presentCount === 0;
}

/** 主组件。 */
export function IndicatorPicker({ api, t, close, initialTab, initialQuery }: IndicatorPickerProps): ReactElement {
  const [native, setNative] = useState<readonly NativeEntry[]>([]);
  const [library, setLibrary] = useState<readonly Omit<LibraryEntry, 'presentCount' | 'kind'>[]>([]);
  const [handles, setHandles] = useState<readonly IndicatorHandleView[]>(() => api.indicators.handles());
  const [tab, setTab] = useState<IndicatorTab>(initialTab ?? 'popular');
  const [query, setQuery] = useState(initialQuery ?? '');
  const [families, setFamilies] = useState<Set<IndicatorFamily>>(() => new Set());
  const [sourceId, setSourceId] = useState<string | undefined>();
  const [sort, setSort] = useState<IndicatorSort>('default');
  const [selected, setSelected] = useState<string | undefined>();
  const [selectedHandle, setSelectedHandle] = useState<string | undefined>();
  const [loadingNative, setLoadingNative] = useState(true);
  const [loadingLibrary, setLoadingLibrary] = useState(true);
  const [libraryError, setLibraryError] = useState<string | undefined>();
  const [nativeError, setNativeError] = useState<string | undefined>();
  const [sources, setSources] = useState<readonly LibrarySource[]>([]);
  const [sourcesLoading, setSourcesLoading] = useState(false);
  const [sourceDialog, setSourceDialog] = useState(false);
  const [saveDialog, setSaveDialog] = useState(false);
  const [editScript, setEditScript] = useState<{
    readonly entry: LibraryEntry;
    readonly pine: string;
    readonly mode: 'edit' | 'copy';
  } | undefined>();
  const [mobileDetail, setMobileDetail] = useState(false);
  const narrow = useNarrow();
  const [sourceMenu, setSourceMenu] = useState(false);
  const [adding, setAdding] = useState<string | undefined>();
  const [confirmEntry, setConfirmEntry] = useState<LibraryEntry | undefined>();
  const [sourceText, setSourceText] = useState<LibrarySourceText | undefined>();
  const [sourceTextError, setSourceTextError] = useState<string | undefined>();
  const [libraryPage, setLibraryPage] = useState<LibraryPage | undefined>();
  const [nativeFavoriteIds, setNativeFavoriteIds] = useState<readonly string[]>([]);
  const [nativeFavoriteAt, setNativeFavoriteAt] = useState<Record<string, string>>({});
  const [tabTip, setTabTip] = useState<{ readonly text: string; readonly left: number; readonly top: number } | undefined>();
  const [actionError, setActionError] = useState<string | undefined>();
  const input = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLElement>(null);
  const sentinelRef = useRef<HTMLDivElement>(null);
  const requestSeq = useRef(0);
  const detail = api.surface === 'detail';
  const visibleTabs = detail ? TABS.filter((value) => value === 'onChart' || value === 'popular' || value === 'all') : TABS;

  useEffect(() => {
    if (!narrow) setMobileDetail(false);
  }, [narrow]);

  useEffect(() => {
    if (tab !== 'onChart') setMobileDetail(false);
  }, [tab]);

  const refreshHandles = useCallback((): void => {
    setHandles(api.indicators.handles());
  }, [api]);

  /** 重新读来源列表。 */
  const reloadSources = useCallback(async (): Promise<void> => {
    setSourcesLoading(true);
    try {
      setSources(await fetchLibrarySources());
    } catch {
      setSources([]);
    } finally {
      setSourcesLoading(false);
    }
  }, []);

  /** 读一页指标库。 */
  const loadLibrary = useCallback(async (offset = 0): Promise<void> => {
    const seq = requestSeq.current + 1;
    requestSeq.current = seq;
    setLoadingLibrary(true);
    setLibraryError(undefined);
    if (offset === 0) setLibrary([]);
    try {
      const categories = [...families];
      const shared = {
        categories,
        ...(sourceId === undefined ? {} : { sourceIds: [sourceId] }),
        ...(query.trim() === '' ? {} : { q: query }),
        lang: api.locale,
      };
      const request = tab === 'popular'
        ? {
          ...shared,
          refs: POPULAR_OFFICIAL_REFS.map((ref) => `${ref.sourceSlug}:${ref.externalKey}`),
        }
        : tab === 'mine'
          ? { ...shared, scope: 'mine' as const, offset, limit: 50, sort: 'updated' as const }
          : tab === 'favorites'
            ? { ...shared, scope: 'all' as const, favorite: true, offset, limit: 50 }
            : {
              ...shared,
              offset,
              limit: 50,
              sourceKind: 'all' as const,
              ...(sort === 'default' ? {} : { sort }),
            };
      if (offset === 0) {
        const cached = await readLibraryCache(request);
        if (seq !== requestSeq.current) return;
        if (cached !== undefined) {
          setLibrary(cached.items);
          setLibraryPage(cached);
          setNativeFavoriteIds(cached.nativeFavoriteIds);
          setNativeFavoriteAt(cached.nativeFavoriteAt);
          setLoadingLibrary(false);
        }
      }
      const page = await fetchLibrary(request);
      if (seq !== requestSeq.current) return;
      setLibrary((current) => offset === 0 ? page.items : [...current, ...page.items]);
      setLibraryPage(page);
      setNativeFavoriteIds(page.nativeFavoriteIds);
      setNativeFavoriteAt(page.nativeFavoriteAt);
    } catch (reason) {
      if (seq !== requestSeq.current) return;
      setLibraryError(reason instanceof Error ? reason.message : String(reason));
      if (offset === 0) setLibrary([]);
    } finally {
      if (seq === requestSeq.current) setLoadingLibrary(false);
    }
  }, [api.locale, families, query, sort, sourceId, tab]);

  const loadNative = useCallback((): void => {
    setLoadingNative(true);
    setNativeError(undefined);
    void api.indicators.native().then(
      (items) => {
        setNative(nativeEntries(items, api.indicators.handles()));
        setLoadingNative(false);
      },
      (reason: unknown) => {
        setNativeError(reason instanceof Error ? reason.message : String(reason));
        setLoadingNative(false);
      },
    );
  }, [api]);

  useEffect(() => { loadNative(); }, [loadNative]);

  useEffect(() => {
    const coarse = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;
    if (!coarse) input.current?.focus();
  }, []);

  useEffect(() => {
    setNative((current) => nativeEntries(current.map((entry) => ({
      type: entry.type,
      title: entry.title,
      supported: entry.supported,
      present: entry.presentCount > 0,
      multiInstance: entry.multiInstance,
      ...(entry.beta === true ? { beta: true } : {}),
    })), handles));
  }, [handles]);

  useEffect(() => {
    if (!detail) void reloadSources();
  }, [detail, reloadSources]);

  useEffect(() => {
    if (detail || tab === 'onChart') return;
    setLibrary([]);
    setLibraryPage(undefined);
  }, [detail, families, sourceId, sort, tab]);

  useEffect(() => {
    if (detail || tab === 'onChart') {
      setLoadingLibrary(false);
      return undefined;
    }
    const timer = setTimeout(() => { void loadLibrary(0); }, query.trim() === '' ? 0 : 200);
    return () => { clearTimeout(timer); };
  }, [detail, loadLibrary, query, tab]);

  useEffect(() => {
    if (detail || libraryPage?.hasMore !== true || (tab !== 'all' && tab !== 'mine' && tab !== 'favorites')) return undefined;
    const sentinel = sentinelRef.current;
    const root = listRef.current;
    if (sentinel === null || root === null || typeof IntersectionObserver === 'undefined') return undefined;
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) {
        void loadLibrary(libraryPage.nextOffset ?? library.length);
      }
    }, { root, rootMargin: '240px' });
    observer.observe(sentinel);
    return () => { observer.disconnect(); };
  }, [library.length, libraryPage, loadLibrary, tab, detail]);

  useEffect(() => {
    if (tab === 'onChart') {
      setSelected(undefined);
      setSelectedHandle((current) => current ?? handles[0]?.id);
      return;
    }
    setSelectedHandle(undefined);
    setSelected((current) => current !== undefined && entries().some((entry) => entry.id === current)
      ? current
      : undefined);
  }, [tab, handles, library, native, families, sourceId, query]);

  /** 全部条目。 */
  function entries(): PickerEntry[] {
    if (detail) return [...native];
    const all = [...native, ...libraryEntries(library, handles)];
    if (tab === 'favorites') {
      return all.filter((entry) => entry.kind === 'native'
        ? nativeFavoriteIds.includes(entry.id)
        : entry.favorite === true);
    }
    if (tab === 'mine') return all.filter((entry) => entry.kind === 'script' && entry.source === 'my');
    return all;
  }

  const nativeWithFavorites = useMemo(() => native.map((entry) => ({
    ...entry,
    ...(nativeFavoriteAt[entry.id] === undefined ? {} : { favoritedAt: nativeFavoriteAt[entry.id] }),
  })), [native, nativeFavoriteAt]);
  const allEntries = useMemo(() => {
    if (detail) return [...nativeWithFavorites];
    const all = [...nativeWithFavorites, ...libraryEntries(library, handles)];
    if (tab === 'favorites') {
      return all.filter((entry) => entry.kind === 'native'
        ? nativeFavoriteIds.includes(entry.id)
        : entry.favorite === true);
    }
    if (tab === 'mine') return all.filter((entry) => entry.kind === 'script' && entry.source === 'my');
    return all;
  }, [detail, handles, library, nativeWithFavorites, nativeFavoriteIds, tab]);
  const visibleRows = useMemo(() => {
    if (tab === 'onChart') return [];
    return filterPickerEntries(allEntries, { tab, query, families, sourceId, sort });
  }, [allEntries, families, query, sort, sourceId, tab]);
  const popularRows = useMemo(() => popularOrder(allEntries.filter((entry) => {
    if (entry.kind === 'native') return POPULAR_NATIVE_TYPES.includes(entry.type);
    return !detail && entry.source === 'official'
      && POPULAR_OFFICIAL_REFS.some((ref) => ref.sourceSlug === entry.sourceSlug && ref.externalKey === entry.externalKey);
  })), [allEntries, detail]);
  const rows = tab === 'popular' ? filterPickerEntries(popularRows, { tab, query, families, sourceId, sort }) : visibleRows;
  const groups = useMemo(() => (tab === 'mine' || tab === 'favorites'
    ? (rows.length === 0 ? [] : [{ source: null, rows }])
    : groupPickerEntries(rows, sourceId, sort, query)), [rows, sourceId, sort, query, tab]);
  useEffect(() => {
    if (tab === 'onChart') return;
    if (selected !== undefined && rows.some((entry) => entry.id === selected)) return;
    setSelected(rows[0]?.id);
  }, [rows, selected, tab]);

  const selectedEntry = allEntries.find((entry) => entry.id === selected);
  const selectedOnChart = handles.find((handle) => handle.id === selectedHandle);
  const onChartEntry = selectedOnChart === undefined ? undefined : allEntries.find((entry) => entry.kind === 'native'
    ? entry.type === selectedOnChart.nativeType
    : entry.id === selectedOnChart.id);
  useEffect(() => {
    if (mobileDetail && selectedEntry === undefined && selectedOnChart === undefined) setMobileDetail(false);
  }, [mobileDetail, selectedEntry, selectedOnChart]);
  const visibleHandles = useMemo(() => {
    const q = query.trim().toLowerCase();
    return handles.filter((handle) => {
      const meta = native.find((entry) => entry.type === handle.nativeType);
      if (sourceId !== undefined && meta !== undefined) return false;
      if (families.size > 0 && meta !== undefined && !families.has(meta.family)) return false;
      if (q === '') return true;
      return `${handle.title} ${handle.nativeType ?? ''}`.toLowerCase().includes(q);
    });
  }, [families, handles, native, query, sourceId]);

  useEffect(() => {
    if (tab !== 'onChart' && selected === undefined && rows.length > 0) setSelected(rows[0]?.id);
    if (tab === 'onChart') {
      setSelectedHandle((current) => current !== undefined && visibleHandles.some((handle) => handle.id === current)
        ? current
        : visibleHandles[0]?.id);
    }
  }, [rows, selected, tab, visibleHandles]);

  useEffect(() => {
    setSourceText(undefined);
    setSourceTextError(undefined);
  }, [selected, selectedHandle]);

  const toggleFamily = (family: IndicatorFamily): void => {
    setFamilies((current) => {
      const next = new Set(current);
      if (next.has(family)) next.delete(family); else next.add(family);
      return next;
    });
  };

  const move = (delta: number): void => {
    if (tab === 'onChart') {
      if (visibleHandles.length === 0) return;
      const index = visibleHandles.findIndex((handle) => handle.id === selectedHandle);
      const next = (index + delta + visibleHandles.length) % visibleHandles.length;
      setSelectedHandle(visibleHandles[next]?.id);
      return;
    }
    if (rows.length === 0) return;
    const index = rows.findIndex((entry) => entry.id === selected);
    const next = (index + delta + rows.length) % rows.length;
    setSelected(rows[next]?.id);
  };

  const jump = (edge: 'start' | 'end'): void => {
    if (tab === 'onChart') setSelectedHandle(visibleHandles[edge === 'start' ? 0 : visibleHandles.length - 1]?.id);
    else setSelected(rows[edge === 'start' ? 0 : rows.length - 1]?.id);
  };

  const remove = (handleId: string): void => {
    try {
      api.indicators.remove(handleId);
      refreshHandles();
      setSelectedHandle((current) => current === handleId ? undefined : current);
    } catch (reason) {
      setActionError(reason instanceof Error ? reason.message : String(reason));
    }
  };

  const handlesOf = (entry: PickerEntry): readonly IndicatorHandleView[] => entry.kind === 'native'
    ? handles.filter((handle) => handle.nativeType === entry.type)
    : handles.filter((handle) => handle.id === entry.id);

  const removeEntry = (entry: PickerEntry): void => {
    const first = handlesOf(entry)[0];
    if (first !== undefined) remove(first.id);
  };

  const addNative = async (entry: NativeEntry): Promise<void> => {
    if (!canAdd(entry)) return;
    setAdding(entry.id);
    setActionError(undefined);
    try {
      const handleId = await api.indicators.add({ kind: 'native', type: entry.type });
      refreshHandles();
      setSelected(entry.id);
      setSelectedHandle(handleId);
    } catch (reason) {
      setActionError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setAdding(undefined);
    }
  };

  /** 真正添加脚本；第三方在调用前已确认。 */
  const addScript = async (entry: LibraryEntry): Promise<void> => {
    setAdding(entry.id);
    setActionError(undefined);
    try {
      const text = await fetchIndicatorSource(entry.id);
      setSourceText(text);
      if (entry.source === 'thirdparty' && text.sourceHash !== entry.sourceHash) {
        setConfirmEntry({ ...entry, sourceHash: text.sourceHash });
        return;
      }
      await api.indicators.add({
        kind: 'script',
        id: entry.id,
        title: displayTitle(entry, api.locale),
        script: text.source,
        source: { sourceId: entry.sourceId, sourceSlug: entry.sourceSlug, sourceHash: text.sourceHash },
      });
      refreshHandles();
      setSelected(entry.id);
      setConfirmEntry(undefined);
    } catch (reason) {
      setActionError(t('indicatorPicker.failed.add', { reason: reason instanceof Error ? reason.message : String(reason) }));
    } finally {
      setAdding(undefined);
    }
  };

  const openSources = (): void => {
    setSourceDialog(true);
    void reloadSources();
  };

  const selectEntry = (id: string): void => {
    setSelected(id);
    if (narrow) setMobileDetail(true);
  };

  const requestAdd = (entry: PickerEntry): void => {
    if (entry.kind === 'native') { void addNative(entry); return; }
    if (detail || !canAdd(entry)) return;
    if (entry.source === 'thirdparty' && !trustedHashes().has(entry.sourceHash)) {
      setConfirmEntry(entry);
      return;
    }
    void addScript(entry);
  };

  const favoriteOf = (entry: PickerEntry): boolean => entry.kind === 'native'
    ? nativeFavoriteIds.includes(entry.id)
    : entry.favorite === true;

  const toggleFavorite = async (entry: PickerEntry): Promise<void> => {
    const next = !favoriteOf(entry);
    try {
      await favoriteIndicator(entry.id, next);
      if (entry.kind === 'native') {
        setNativeFavoriteIds((current) => next
          ? [...current, entry.id]
          : current.filter((id) => id !== entry.id));
        setNativeFavoriteAt((current) => {
          const copy = { ...current };
          if (next) copy[entry.id] = new Date().toISOString();
          else delete copy[entry.id];
          return copy;
        });
      } else {
        setLibrary((current) => current.map((item) => item.id === entry.id ? { ...item, favorite: next } : item));
      }
      await loadLibrary(0);
    } catch (reason) {
      setActionError(reason instanceof Error ? reason.message : String(reason));
    }
  };

  const openEdit = async (entry: LibraryEntry): Promise<void> => {
    try {
      const source = await fetchIndicatorSource(entry.id);
      setEditScript({ entry, pine: source.source, mode: 'edit' });
      setSaveDialog(true);
    } catch (reason) {
      setActionError(reason instanceof Error ? reason.message : String(reason));
    }
  };

  const openSaveAs = async (entry: LibraryEntry): Promise<void> => {
    try {
      const source = await fetchIndicatorSource(entry.id);
      setEditScript({ entry, pine: source.source, mode: 'copy' });
      setSaveDialog(true);
    } catch (reason) {
      setActionError(reason instanceof Error ? reason.message : String(reason));
    }
  };

  const removeMine = async (entry: LibraryEntry): Promise<void> => {
    try {
      await deleteIndicator(entry.id);
      setLibrary((current) => current.filter((item) => item.id !== entry.id));
      setSelected(undefined);
      await loadLibrary(0);
    } catch (reason) {
      setActionError(reason instanceof Error ? reason.message : String(reason));
    }
  };

  const openPine = (): void => {
    try {
      api.togglePanel('dsh-invest-pine', true);
    } catch {
      // 没有 Pine 面板的壳只关闭选择器。
    }
    close();
  };

  const primary = (): { label: string; disabled: boolean; danger?: boolean; run: () => void } => {
    if (tab === 'onChart') {
      return {
        label: t('indicatorPicker.remove'),
        disabled: selectedHandle === undefined,
        danger: true,
        run: () => { if (selectedHandle !== undefined) remove(selectedHandle); },
      };
    }
    const entry = selectedEntry;
    if (entry === undefined) return { label: t('indicatorPicker.add'), disabled: true, run: () => {} };
    if (entry.presentCount > 0 && handlesOf(entry).length > 0) {
      return {
        label: t('indicatorPicker.removeFromChart'),
        disabled: false,
        danger: true,
        run: () => removeEntry(entry),
      };
    }
    if (entry.kind === 'native' && !entry.supported) {
      return { label: t('indicatorPicker.unsupported'), disabled: true, run: () => {} };
    }
    if (!canAdd(entry)) return { label: t('indicatorPicker.added'), disabled: true, run: () => {} };
    return {
      label: adding === entry.id ? t('indicatorPicker.adding') : t('indicatorPicker.add'),
      disabled: adding !== undefined,
      run: () => requestAdd(entry),
    };
  };

  const action = primary();
  const sourceLibraries = detail ? [] : sources.filter((source) => source.kind === 'thirdparty');
  const nativeVisible = (sourceId === undefined ? native : []).filter((entry) => entry.kind === 'native' && (entry.supported || entry.presentCount > 0)
    && (families.size === 0 || families.has(entry.family))
    && (query.trim() === '' || displayTitle(entry, api.locale).toLowerCase().includes(query.trim().toLowerCase())
      || entry.type.toLowerCase().includes(query.trim().toLowerCase())));
  const count = tab === 'all' ? nativeVisible.length + (libraryPage?.total ?? 0) : rows.length;
  const onKeyDown = (event: React.KeyboardEvent): void => {
    const tag = event.target instanceof HTMLElement ? event.target.tagName : '';
    if (event.key === 'Escape') {
      event.preventDefault();
      if (sourceDialog) { setSourceDialog(false); return; }
      if (confirmEntry !== undefined) { setConfirmEntry(undefined); return; }
      close();
      return;
    }
    if (tag === 'SELECT') return;
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      move(event.key === 'ArrowDown' ? 1 : -1);
      return;
    }
    if (event.key === 'Home' || event.key === 'End') {
      event.preventDefault();
      jump(event.key === 'Home' ? 'start' : 'end');
      return;
    }
    if (event.key === 'Enter' && tag !== 'INPUT' && tag !== 'BUTTON' && tag !== 'TEXTAREA') {
      event.preventDefault();
      action.run();
    }
  };

  const openSource = async (entry: LibraryEntry): Promise<void> => {
    if (sourceText !== undefined || adding === entry.id) return;
    try {
      setSourceText(await fetchIndicatorSource(entry.id));
    } catch (reason) {
      setSourceTextError(reason instanceof Error ? reason.message : String(reason));
    }
  };

  return (
    <div className={`dsh-invest-indicator-dialog${narrow ? ' is-mobile' : ''}${narrow && mobileDetail ? ' is-mobile-detail' : ''}`} role="dialog" aria-modal="true" aria-label={t('indicatorPicker.title')} onKeyDown={onKeyDown}>
      <header className="dsh-invest-indicator-search">
        {narrow && !mobileDetail ? <button type="button" className="dsh-invest-indicator-mobile-back" aria-label={t('indicatorPicker.back')} onClick={close}><ArrowLeftIcon size={18} /></button> : null}
        <span className="dsh-invest-indicator-search-icon" aria-hidden="true">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"><circle cx="11" cy="11" r="7" /><path d="m20 20-3.5-3.5" /></svg>
        </span>
        <span className="dsh-invest-indicator-searchfield">
          <input
            ref={input}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder={t('indicatorPicker.search')}
            aria-label={t('indicatorPicker.search')}
            role="combobox"
            aria-expanded="true"
            aria-controls="dsh-invest-indicator-list"
            aria-autocomplete="list"
            {...(selected === undefined ? {} : { 'aria-activedescendant': rowDomId(selected) })}
          />
          {query === '' ? null : <button type="button" className="dsh-invest-indicator-clear" aria-label={t('indicatorPicker.clear')} onClick={() => setQuery('')}><CloseIcon /></button>}
        </span>
        <span className="dsh-invest-indicator-count">{t('indicatorPicker.count', { n: tab === 'onChart' ? handles.length : count })}</span>
        <button type="button" className="dsh-invest-indicator-close" onClick={close} aria-label={t('indicatorPicker.close')}><CloseIcon size={16} /></button>
      </header>

      <div className="dsh-invest-indicator-filters">
        <div className="dsh-invest-indicator-filters-scroll">
          <div className="dsh-invest-indicator-tabs" role="tablist" aria-label={t('indicatorPicker.tabs.label')}>
            {visibleTabs.map((value) => (
              <button
                key={value}
                type="button"
                role="tab"
                aria-describedby={`indicator-tab-tip-${value}`}
                className={`dsh-invest-indicator-tab${tab === value ? ' is-active' : ''}`}
                aria-selected={tab === value}
                aria-label={value === 'onChart' ? t('indicatorPicker.tab.onChart.aria', { n: handles.length }) : undefined}
                onClick={() => setTab(value)}
                onMouseEnter={(event) => {
                  const rect = event.currentTarget.getBoundingClientRect();
                  setTabTip({
                    text: t(TAB_HINT[value] ?? 'indicatorPicker.tabs.label'),
                    left: Math.max(8, Math.min(rect.left, window.innerWidth - 232)),
                    top: rect.bottom + 6,
                  });
                }}
                onMouseLeave={() => setTabTip(undefined)}
                onFocus={(event) => {
                  const rect = event.currentTarget.getBoundingClientRect();
                  setTabTip({
                    text: t(TAB_HINT[value] ?? 'indicatorPicker.tabs.label'),
                    left: Math.max(8, Math.min(rect.left, window.innerWidth - 232)),
                    top: rect.bottom + 6,
                  });
                }}
                onBlur={() => setTabTip(undefined)}
                onKeyDown={(event) => {
                  if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
                  event.preventDefault();
                  const index = visibleTabs.indexOf(value);
                  const next = visibleTabs[(index + (event.key === 'ArrowRight' ? 1 : -1) + visibleTabs.length) % visibleTabs.length];
                  if (next !== undefined) setTab(next);
                }}
              >
                {value === 'onChart'
                  ? t('indicatorPicker.tab.onChart', { n: handles.length })
                  : t(`indicatorPicker.tab.${value}`)}
                <span id={`indicator-tab-tip-${value}`} className="dsh-invest-indicator-sr">{t(TAB_HINT[value] ?? 'indicatorPicker.tabs.label')}</span>
              </button>
            ))}
          </div>
          {detail ? null : <span className="dsh-invest-indicator-source-divider" aria-hidden="true" />}
          <div className="dsh-invest-indicator-sources">
            {sourceLibraries.map((source) => (
              <button
                key={source.id}
                type="button"
                className="dsh-invest-indicator-source-chip"
                aria-pressed={sourceId === source.id}
                onClick={() => setSourceId((current) => current === source.id ? undefined : source.id)}
                onKeyDown={moveSibling}
              >
                {api.locale === 'en' ? source.title.en : source.title.zh}
              </button>
            ))}
            <button type="button" className="dsh-invest-indicator-source-add" aria-label={t('indicatorPicker.source.title')} onClick={openSources}><PlusIcon /></button>
          </div>
        </div>
      </div>

      {detail ? null : (
        <div className="dsh-invest-indicator-source-row">
          <button type="button" className="dsh-invest-indicator-source-mobile" aria-haspopup="menu" aria-expanded={sourceMenu} onClick={() => setSourceMenu((open) => !open)}>
            <span>{sourceId === undefined ? t('indicatorPicker.source.title') : (api.locale === 'en' ? (sourceLibraries.find((source) => source.id === sourceId)?.title.en ?? t('indicatorPicker.source.all')) : (sourceLibraries.find((source) => source.id === sourceId)?.title.zh ?? t('indicatorPicker.source.all')))}</span>
            <ChevronDownIcon />
          </button>
          {sourceMenu ? (
            <div className="dsh-invest-indicator-source-menu" role="menu">
              <button type="button" role="menuitem" onClick={() => { setSourceId(undefined); setSourceMenu(false); }}>{t('indicatorPicker.source.all')}</button>
              {sourceLibraries.length === 0 ? (
                <span className="dsh-invest-indicator-source-menu-status">
                  {sourcesLoading ? t('indicatorPicker.loading.library') : t('indicatorPicker.source.empty.thirdparty')}
                </span>
              ) : null}
              {sourceLibraries.map((source) => (
                <button key={source.id} type="button" role="menuitem" onClick={() => { setSourceId(source.id); setSourceMenu(false); }}>
                  {api.locale === 'en' ? source.title.en : source.title.zh}
                </button>
              ))}
              <button type="button" role="menuitem" onClick={() => { setSourceMenu(false); openSources(); }}>{t('indicatorPicker.source.manage')}</button>
            </div>
          ) : null}
        </div>
      )}

      <div className="dsh-invest-indicator-categories">
        <div className="dsh-invest-indicator-category-scroll">
          <button type="button" className={`dsh-invest-indicator-category${families.size === 0 ? ' is-active' : ''}`} aria-pressed={families.size === 0} onClick={() => setFamilies(new Set())} onKeyDown={moveSibling}>{t('indicatorPicker.category.all')}</button>
          {FAMILIES.map((family) => (
            <button key={family} type="button" className={`dsh-invest-indicator-category${families.has(family) ? ' is-active' : ''}`} aria-pressed={families.has(family)} onClick={() => toggleFamily(family)} onKeyDown={moveSibling}>
              {t(`indicatorPicker.family.${family}`)}
            </button>
          ))}
        </div>
        {narrow ? (
          <button
            type="button"
            className="dsh-invest-indicator-sort-mobile"
            aria-label={t('indicatorPicker.sort')}
            title={t(`indicatorPicker.sort.${sort === 'default' ? 'default' : sort}`)}
            onClick={() => setSort((current) => current === 'default' ? 'title' : current === 'title' ? 'updated' : 'default')}
          ><SortIcon /></button>
        ) : null}
        <select className="dsh-invest-indicator-sort" aria-label={t('indicatorPicker.sort')} value={sort} onChange={(event) => setSort(event.target.value as IndicatorSort)}>
          <option value="default">{t('indicatorPicker.sort.default')}</option>
          <option value="title">{t('indicatorPicker.sort.title')}</option>
          <option value="updated">{t('indicatorPicker.sort.updated')}</option>
        </select>
      </div>

      <div className="dsh-invest-indicator-body">
        <section className="dsh-invest-indicator-list" id="dsh-invest-indicator-list" role="listbox" aria-label={t('indicatorPicker.list')} ref={listRef}>
          {tab === 'mine' && !detail ? (
            <div className="dsh-invest-indicator-manage-row">
              <span className="dsh-invest-indicator-row-icon" aria-hidden="true"><LibraryIcon size={16} /></span>
              <span className="dsh-invest-indicator-manage-main">
                <span className="dsh-invest-indicator-manage-title">{t('indicatorPicker.mine.new')}</span>
              </span>
              <button type="button" className="dsh-invest-indicator-manage-trigger" onClick={() => { setEditScript(undefined); setSaveDialog(true); }}>{t('indicatorPicker.mine.new')}</button>
            </div>
          ) : null}
          {tab === 'popular' && !detail ? (
            <div className="dsh-invest-indicator-manage-row">
              <span className="dsh-invest-indicator-row-icon" aria-hidden="true"><EntryIcon script={false} /></span>
              <span className="dsh-invest-indicator-manage-main">
                <span className="dsh-invest-indicator-manage-title">{t('indicatorPicker.source.title')}</span>
                <span className="dsh-invest-indicator-manage-sub">{t('indicatorPicker.source.count', { n: sourceLibraries.length })}</span>
              </span>
              <button type="button" className="dsh-invest-indicator-manage-trigger" onClick={openSources}>{t('indicatorPicker.source.title')}<ChevronDownIcon size={12} /></button>
            </div>
          ) : null}
          {nativeError === undefined ? null : <div className="dsh-invest-indicator-banner" role="alert">{t('indicatorPicker.failed.catalog')}<button type="button" className="dsh-invest-indicator-retry" onClick={loadNative}>{t('indicatorPicker.retry')}</button></div>}
          {libraryPage?.offline === true ? <div className="dsh-invest-indicator-banner" role="status">{t('indicatorPicker.failed.offline')}<button type="button" className="dsh-invest-indicator-retry" onClick={() => { void loadLibrary(0); }}>{t('indicatorPicker.retry')}</button></div> : null}
          {libraryError === undefined ? null : <div className="dsh-invest-indicator-banner" role="alert">{t('indicatorPicker.failed.library')}<button type="button" className="dsh-invest-indicator-retry" onClick={() => { void loadLibrary(0); }}>{t('indicatorPicker.retry')}</button></div>}
          {actionError === undefined ? null : <div className="dsh-invest-indicator-banner" role="alert">{actionError}</div>}
          {loadingNative ? <div className="dsh-invest-indicator-skeleton" aria-hidden="true"><i /><i /><i /></div> : null}
          {tab === 'onChart' ? visibleHandles.map((handle) => (
            <div
              key={handle.id}
              id={rowDomId(handle.id)}
              role="option"
              aria-selected={selectedHandle === handle.id}
              className={`dsh-invest-indicator-row${selectedHandle === handle.id ? ' is-focused' : ''}`}
              onClick={() => { setSelectedHandle(handle.id); if (narrow) setMobileDetail(true); }}
              onDoubleClick={() => remove(handle.id)}
            >
              <span className="dsh-invest-indicator-tile" aria-hidden="true"><EntryIcon script={handle.nativeType === undefined} /></span>
              <span className="dsh-invest-indicator-name"><strong>{handle.title}</strong><small>{handle.nativeType ?? t('indicatorPicker.source.script')}</small></span>
              <button type="button" tabIndex={-1} className="dsh-invest-indicator-remove" aria-label={t('indicatorPicker.remove')} onClick={(event) => { event.stopPropagation(); remove(handle.id); }}><CloseIcon /></button>
            </div>
          )) : null}
          {tab !== 'onChart' ? groups.map((group) => (
            <div key={group.source ?? 'flat'}>
              {group.source === null ? null : (
                <div className="dsh-invest-indicator-section" role="group" aria-label={t(`indicatorPicker.section.${group.source}`)}>
                  <span>{t(`indicatorPicker.section.${group.source}`)}</span><span>{group.source === 'native' ? group.rows.length : (libraryPage?.sourceTotals[group.source] ?? group.rows.length)}</span>
                </div>
              )}
              {group.rows.map((entry) => (
                <div
                  key={entry.id}
                  id={rowDomId(entry.id)}
                  role="option"
                  aria-selected={selected === entry.id}
                  aria-disabled={entry.kind === 'native' && !entry.supported ? 'true' : undefined}
                  className={`dsh-invest-indicator-row${selected === entry.id ? ' is-focused' : ''}${entry.kind === 'native' && !entry.supported ? ' is-disabled' : ''}`}
                  onClick={() => selectEntry(entry.id)}
                  onDoubleClick={() => { if (canAdd(entry)) requestAdd(entry); }}
                >
                  <span className="dsh-invest-indicator-tile" aria-hidden="true"><EntryIcon script={entry.kind === 'script'} /></span>
                  <span className="dsh-invest-indicator-name">
                    <span className="dsh-invest-indicator-title-line">
                      <strong>{displayTitle(entry, api.locale)}</strong>
                      <SourcePill entry={entry} t={t} />
                    </span>
                    <small>{entry.kind === 'native' && !entry.supported ? t('indicatorPicker.unsupported') : metaOf(entry, t)}</small>
                  </span>
                  {entry.presentCount > 0 ? <span className="dsh-invest-indicator-state">{t('indicatorPicker.added')}{entry.presentCount > 1 ? ` ×${entry.presentCount}` : ''}</span> : null}
                  {entry.presentCount > 0 && handlesOf(entry).length > 0 ? (
                    <button type="button" tabIndex={-1} className="dsh-invest-indicator-remove" aria-label={t('indicatorPicker.removeFromChart')} data-action="remove" onClick={(event) => { event.stopPropagation(); removeEntry(entry); }}><CloseIcon size={15} /></button>
                  ) : canAdd(entry) ? (
                    <button type="button" tabIndex={-1} className="dsh-invest-indicator-add" aria-label={t('indicatorPicker.add')} onClick={(event) => { event.stopPropagation(); requestAdd(entry); }}><PlusIcon /></button>
                  ) : null}
                </div>
              ))}
            </div>
          )) : null}
          {loadingLibrary && tab !== 'onChart' ? <div className="dsh-invest-indicator-skeleton" aria-hidden="true"><i /><i /><i /></div> : null}
          {tab === 'onChart' && !loadingNative && visibleHandles.length === 0 ? (
            <div className="dsh-invest-indicator-empty">
              <span>{handles.length === 0 ? t('indicatorPicker.onChart.empty') : t('indicatorPicker.empty')}</span>
              <button type="button" onClick={() => { if (handles.length === 0) setTab('all'); else { setQuery(''); setFamilies(new Set()); setSourceId(undefined); } }}>
                {handles.length === 0 ? t('indicatorPicker.onChart.goAll') : t('indicatorPicker.clear')}
              </button>
            </div>
          ) : null}
          {tab !== 'onChart' && !loadingNative && rows.length === 0 ? (
            <div className="dsh-invest-indicator-empty">
              <span>{tab === 'mine' ? t('indicatorPicker.mine.empty')
                : tab === 'favorites' ? t('indicatorPicker.favorites.empty')
                  : t('indicatorPicker.empty')}</span>
              {tab === 'mine' || tab === 'favorites' ? (
                <button type="button" onClick={() => { if (tab === 'mine') openPine(); else setTab('all'); }}>{tab === 'mine' ? t('indicatorPicker.mine.openPine') : t('indicatorPicker.favorites.goAll')}</button>
              ) : query === '' ? null : <button type="button" onClick={() => setQuery('')}>{t('indicatorPicker.clear')}</button>}
            </div>
          ) : null}
          {libraryPage?.hasMore === true && (tab === 'all' || tab === 'mine' || tab === 'favorites') ? <div ref={sentinelRef} aria-hidden="true" /> : null}
          {libraryPage?.hasMore === true && (tab === 'all' || tab === 'mine' || tab === 'favorites') ? (
            <div className="dsh-invest-indicator-more">
              <button type="button" disabled={loadingLibrary} onClick={() => { void loadLibrary(libraryPage.nextOffset ?? library.length); }}>{t('indicatorPicker.loadMore')}</button>
            </div>
          ) : null}
        </section>

        {tab === 'onChart' && selectedOnChart !== undefined ? (
          onChartEntry !== undefined ? (
            <IndicatorDetails
              entry={onChartEntry}
              t={t}
              locale={api.locale}
              relatedEntries={allEntries}
              {...(sourceText === undefined ? {} : { sourceText: sourceText.source })}
              {...(sourceTextError === undefined ? {} : { sourceTextError })}
              onOpenSource={() => { if (onChartEntry.kind === 'script') void openSource(onChartEntry); }}
              favorite={favoriteOf(onChartEntry)}
              onFavorite={() => { void toggleFavorite(onChartEntry); }}
              onSelectRelated={(entry) => { setSelected(entry.id); setSelectedHandle(undefined); }}
              {...(narrow ? { onBack: () => setMobileDetail(false) } : {})}
            />
          ) : selectedOnChart.nativeType === undefined ? (
            <ScriptHandleDetails
              handle={selectedOnChart}
              t={t}
              onRemove={() => remove(selectedOnChart.id)}
              {...(narrow ? { onBack: () => setMobileDetail(false) } : {})}
            />
          ) : (
            <aside className="dsh-invest-indicator-detail" aria-label={t('indicatorPicker.detail')}>
              <div className="dsh-invest-indicator-detail-head">
                <span className="dsh-invest-indicator-tile is-lg" aria-hidden="true"><EntryIcon script={false} /></span>
                <span className="dsh-invest-indicator-heading">
                  <span className="dsh-invest-indicator-detail-title">{selectedOnChart.title}</span>
                  <span className="dsh-invest-indicator-detail-sub">{selectedOnChart.nativeType}</span>
                </span>
              </div>
            </aside>
          )
        ) : selectedEntry !== undefined ? (
          <IndicatorDetails
            entry={selectedEntry}
            t={t}
            locale={api.locale}
            relatedEntries={allEntries}
            {...(sourceText === undefined ? {} : { sourceText: sourceText.source })}
            {...(sourceTextError === undefined ? {} : { sourceTextError })}
            onOpenSource={() => { if (selectedEntry.kind === 'script') void openSource(selectedEntry); }}
            favorite={favoriteOf(selectedEntry)}
            onFavorite={() => { void toggleFavorite(selectedEntry); }}
            onSelectRelated={(entry) => setSelected(entry.id)}
            {...(narrow ? { onBack: () => setMobileDetail(false) } : {})}
            {...(selectedEntry.kind === 'script' && selectedEntry.source === 'my'
              ? {
                onDelete: () => { void removeMine(selectedEntry); },
                onEdit: () => { void openEdit(selectedEntry); },
                onSaveAs: () => { void openSaveAs(selectedEntry); },
              }
              : {})}
          />
        ) : <aside className="dsh-invest-indicator-detail" aria-label={t('indicatorPicker.detail')}><div className="dsh-invest-indicator-empty">{t('indicatorPicker.select')}</div></aside>}
      </div>

      {tabTip === undefined ? null : createPortal(
        <div className="dsh-invest-indicator-tooltip" role="tooltip" style={{ left: tabTip.left, top: tabTip.top }}>{tabTip.text}</div>,
        document.body,
      )}
      <span className="dsh-invest-indicator-sr" aria-live="polite">{actionError ?? ''}</span>
      <footer className="dsh-invest-indicator-footer">
        <span className="dsh-invest-indicator-hints"><kbd>↑↓</kbd> {t('indicatorPicker.hint.nav')} <kbd>Enter</kbd> {t('indicatorPicker.hint.add')} <kbd>Esc</kbd> {t('indicatorPicker.hint.close')}</span>
        <div className="dsh-invest-indicator-actions">
          {detail ? null : (
            <button type="button" className="dsh-invest-indicator-btn is-ghost is-pine" onClick={openPine}>
              <span className="dsh-invest-indicator-pine-icon" aria-hidden="true"><CodeIcon size={15} /></span>
              <span className="dsh-invest-indicator-pine-label">{t('indicatorPicker.mine.openPine')}</span>
            </button>
          )}
          <button type="button" className="dsh-invest-indicator-btn is-outline" onClick={close}>{t('indicatorPicker.close')}</button>
          <button type="button" className={`dsh-invest-indicator-btn ${action.danger === true ? 'is-danger' : 'is-primary'}`} disabled={action.disabled} onClick={action.run}>{action.label}</button>
        </div>
      </footer>

      {saveDialog ? (
        <SaveScriptDialog
          t={t}
          editing={editScript?.mode === 'edit'}
          {...(editScript === undefined ? {} : {
            initial: {
              title: displayTitle(editScript.entry, api.locale),
              scope: editScript.entry.scope ?? 'global',
              pine: editScript.pine,
            },
          })}
          close={() => { setSaveDialog(false); setEditScript(undefined); }}
          save={async (input) => {
            const editing = editScript;
            const id = editing?.mode === 'edit' && input.scope === (editing.entry.scope ?? 'global')
              ? editing.entry.id
              : undefined;
            await saveIndicator({
              ...(id === undefined ? {} : { id }),
              title: input.title,
              family: editing?.entry.family ?? 'other',
              overlay: editing?.entry.overlay ?? true,
              pine: input.pine,
              scope: input.scope,
            });
            setEditScript(undefined);
            setTab('mine');
            await loadLibrary(0);
          }}
        />
      ) : null}

      {confirmEntry === undefined ? null : (
        <div className="dsh-invest-indicator-confirm-backdrop">
          <div className="dsh-invest-indicator-confirm" role="dialog" aria-modal="true" aria-label={t('indicatorPicker.source.trust')}>
            <h4>{t('indicatorPicker.confirm.title')}</h4>
            <p>{t('indicatorPicker.confirm.body')}</p>
            <div className="dsh-invest-indicator-confirm-row"><span>{t('indicatorPicker.source.title')}</span><b>{confirmEntry.sourceName}</b></div>
            <div className="dsh-invest-indicator-confirm-row"><span>{t('indicatorPicker.confirm.version')}</span><b>{confirmEntry.version} · {confirmEntry.sourceHash.slice(0, 12)}…</b></div>
            <div className="dsh-invest-indicator-actions">
              <button type="button" className="dsh-invest-indicator-btn is-outline" onClick={() => setConfirmEntry(undefined)}>{t('indicatorPicker.cancel')}</button>
              <button type="button" className="dsh-invest-indicator-btn is-primary" onClick={() => { trustHash(confirmEntry.sourceHash); void addScript(confirmEntry); }}>{t('indicatorPicker.confirm.add')}</button>
            </div>
          </div>
        </div>
      )}

      {!detail && sourceDialog ? (
        <SourceDialog
          sources={sources}
          loading={sourcesLoading}
          locale={api.locale}
          t={t}
          close={() => setSourceDialog(false)}
          add={async (input: SourceFormInput) => {
            await addLibrarySource({ ...input, trusted: true });
            await reloadSources();
            await loadLibrary(0);
          }}
          remove={async (id) => {
            await removeLibrarySource(id);
            if (sourceId === id) setSourceId(undefined);
            await reloadSources();
            await loadLibrary(0);
          }}
          refresh={async (id) => {
            await refreshLibrarySources(id);
            await reloadSources();
            await loadLibrary(0);
          }}
          revisions={fetchLibraryRevisions}
          rollback={async (id, revision) => {
            await rollbackLibrarySource(id, revision);
            await reloadSources();
            await loadLibrary(0);
          }}
          preview={previewLibrarySource}
        />
      ) : null}
    </div>
  );
}
