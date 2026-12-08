// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 画布一级页面:多画布切换、卡片编排、订阅、保存与窄屏只读。
 *
 * ## 数据流只有一条
 *
 * 文档(`layout.json`)由页面持有;每次编辑都走 `mutate`(纯函数改文档 → 排队保存),
 * 保存是 CAS(`baseRevision` = 当前 revision)。`stale-revision` 意味着 agent/另一个
 * 页面刚写过:重读并明确告诉用户,而不是把两份合成一份。
 *
 * ## 卡片类型是席位
 *
 * 类型表来自 `dsh-invest-canvas.types` 账本(内置六种也在这里注册),所以下游插件
 * 用更小的 priority 就能换掉任何一种。页面只按 `card.type` 查组件;查不到就交给
 * 表面画「缺少类型」占位,不把整份文档判成坏。
 *
 * ## 窄屏
 *
 * 容器宽度小于 720 时进入只读浏览:画布仍可平移/缩放,点卡片弹全屏只读层,编辑
 * 入口(加卡/吸附/改名/删除/端口/缩放手柄)全部隐藏。决定按**容器**宽度做,不看视口。
 *
 * @module dsh-invest-canvas/client/components/canvas-page
 */

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type CSSProperties,
  type ReactElement,
  type ReactNode,
} from 'react';
import { Pencil, Plus, Trash2 } from 'lucide-react';
import type { CanvasCard, CanvasDocument, CanvasSubscription } from '../../shared/canvas.ts';
import {
  addCard,
  CanvasShapeError,
  cardTypeMetaOf,
  connectCards,
  disconnectCards,
  patchCard,
  removeCard,
  resizeCard,
  setSubscription,
  setView,
  topZ,
} from '../../shared/canvas.ts';
import {
  CanvasApiError,
  createCanvas,
  deleteCanvas,
  listCanvases,
  loadCanvas,
  renameCanvas,
  resolveCanvasSubscription,
  saveCanvas,
  type CanvasListItem,
} from '../api.ts';
import type {
  CanvasAgentRendererEntry,
  CanvasCardDataPort,
  CanvasCardEditor,
  CanvasCardProps,
  CanvasCardTypeEntry,
  CanvasOpenTarget,
  CanvasQuote,
  CanvasResolvedSubscription,
  Translate,
} from '../card-contract.ts';
import { canvasSparkIntervalOf } from '../card-contract.ts';
import { CanvasAgentContext } from '../cards/builtin.tsx';
import { boundTranslate, type LocaleSource } from '../i18n.ts';
import { NARROW_BREAKPOINT, REFRESH_INTERVAL_MS, SAVE_DEBOUNCE_MS } from '../constants.ts';
import { readAgentRenderers, readCardTypes, useSlotEntries } from '../slots.ts';
import { CANVAS_AGENTS_SLOT, CANVAS_TYPES_SLOT } from '../constants.ts';
import type { InvestDataFace, InvestNavPageProps, InvestOpenFace, InvestQuotesFace, SlotsLike } from '../types.ts';
import { fitView, screenToCanvas, snapToGrid, zoomAroundCenter } from '../geometry.ts';
import { Board, ZoomControls } from './surface.tsx';
import { AddCardDialog, CardSettingsDialog, ConfirmDialog, localizedText, PromptDialog } from './dialogs.tsx';
import { ReadonlyCardOverlay } from './readonly-card.tsx';

type SaveState = 'saved' | 'dirty' | 'saving' | 'failed';

type DialogState =
  | { readonly kind: 'add' }
  | { readonly kind: 'settings'; readonly cardId: string }
  | { readonly kind: 'create' }
  | { readonly kind: 'rename' }
  | { readonly kind: 'delete' }
  | null;

/** 页面 props。 */
export interface CanvasPageProps {
  readonly slots?: SlotsLike;
  readonly localeSource: LocaleSource;
  /** 页面级 dataset 推送面(`ctx.invest.data`)。 */
  readonly data?: InvestDataFace;
  /** 报价面(`ctx.invest.quotes`)。 */
  readonly quotes?: InvestQuotesFace;
  /** 打开标的/一级页面。 */
  readonly open?: InvestOpenFace;
  readonly locale?: string;
  readonly sessionId?: string;
  /** 本页所属工作区;画布文件落在 `<workspace>/.dsh/invest/canvas/`。 */
  readonly workspace?: string;
  /** 核心新版才有的导航条几何;缺席按没有导航条处理。 */
  readonly navGeometry?: InvestNavPageProps['navGeometry'];
}

function messageOf(error: unknown, t: Translate): string {
  if (error instanceof CanvasApiError) {
    switch (error.code) {
      case 'network':
        return t('error.network');
      case 'stale-revision':
        return t('error.stale-revision');
      case 'storage-unavailable':
        return t('error.storage-unavailable');
      case 'corrupt':
        return t('error.corrupt');
      case 'not-found':
        return t('error.not-found');
      case 'bad-args':
        return t('error.bad-args');
      default:
        return error.message;
    }
  }
  if (error instanceof CanvasShapeError) return error.message;
  return error instanceof Error ? error.message : String(error);
}

function quoteOf(value: unknown): CanvasQuote | undefined {
  if (typeof value !== 'object' || value === null) return undefined;
  const record = value as Record<string, unknown>;
  const key = record['key'];
  const ticker = record['ticker'];
  const price = record['price'];
  if (typeof key !== 'string' || key === '' || typeof price !== 'number') return undefined;
  const sparkInterval = canvasSparkIntervalOf(record['sparkInterval']);
  return {
    key,
    ...(typeof ticker === 'string' ? { ticker } : {}),
    ...(typeof record['code'] === 'string' ? { code: record['code'] } : {}),
    ...(typeof record['name'] === 'string' ? { name: record['name'] } : {}),
    price,
    pct: typeof record['pct'] === 'number' ? record['pct'] : 0,
    chg: typeof record['chg'] === 'number' ? record['chg'] : 0,
    ...(Array.isArray(record['spark'])
      ? { spark: record['spark'].filter((one): one is number => typeof one === 'number') }
      : {}),
    ...(sparkInterval === undefined ? {} : { sparkInterval }),
  };
}

function subscriptionKeyOf(subscription: CanvasSubscription | undefined): string {
  return subscription === undefined ? '' : JSON.stringify([subscription.id, subscription.scene ?? null, subscription.params ?? null, subscription.sceneParams ?? null]);
}

function plainObject(value: unknown): Record<string, unknown> | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : undefined;
}

/** 画布页面。 */
export function CanvasPage(props: CanvasPageProps): ReactElement {
  const face = useSyncExternalStore(
    props.localeSource.subscribe,
    props.localeSource.getSnapshot,
    props.localeSource.getSnapshot,
  );
  const t = useMemo(() => boundTranslate(face), [face]);
  const tRef = useRef(t);
  tRef.current = t;
  const rootRef = useRef<HTMLDivElement | null>(null);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const mountedRef = useRef(true);
  const narrowRef = useRef(false);
  const workspaceRef = useRef(props.workspace ?? '');
  const slugRef = useRef<string | null>(null);
  const docRef = useRef<CanvasDocument | null>(null);
  const dirtyRef = useRef(false);
  const savingRef = useRef(false);
  const timerRef = useRef<number | undefined>(undefined);

  const [items, setItems] = useState<readonly CanvasListItem[]>([]);
  const [listLoading, setListLoading] = useState(true);
  const [listError, setListError] = useState<string | undefined>(undefined);
  const [slug, setSlug] = useState<string | null>(null);
  const [doc, setDoc] = useState<CanvasDocument | null>(null);
  const [docLoading, setDocLoading] = useState(false);
  const [docError, setDocError] = useState<string | undefined>(undefined);
  const [saveState, setSaveState] = useState<SaveState>('saved');
  const [notice, setNotice] = useState<string | undefined>(undefined);
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const [selectedEdge, setSelectedEdge] = useState<string | null>(null);
  const [dialog, setDialog] = useState<DialogState>(null);
  const [readonlyId, setReadonlyId] = useState<string | null>(null);
  const [narrow, setNarrow] = useState(false);
  const [stage, setStage] = useState({ width: 0, height: 0 });
  const [visible, setVisible] = useState(true);
  const [resolved, setResolved] = useState<ReadonlyMap<string, CanvasResolvedSubscription | null>>(new Map());

  const typeSlotEntries = useSlotEntries(props.slots, CANVAS_TYPES_SLOT);
  const agentSlotEntries = useSlotEntries(props.slots, CANVAS_AGENTS_SLOT);
  const typeEntries: readonly CanvasCardTypeEntry[] = useMemo(
    () => readCardTypes(typeSlotEntries),
    [typeSlotEntries],
  );
  const agentEntries: readonly CanvasAgentRendererEntry[] = useMemo(
    () => readAgentRenderers(agentSlotEntries),
    [agentSlotEntries],
  );
  const typeMap = useMemo(() => new Map(typeEntries.map((entry) => [entry.id, entry])), [typeEntries]);
  const agentMap = useMemo(() => new Map(agentEntries.map((entry) => [entry.id, entry.component])), [agentEntries]);

  const labelOf = useCallback((type: string): string => {
    const entry = typeMap.get(type);
    return entry === undefined ? type : localizedText(entry.descriptor.label, props.locale);
  }, [typeMap, props.locale]);

  const minSizeOf = useCallback((card: CanvasCard): { w: number; h: number } => {
    const shared = cardTypeMetaOf(card.type);
    const descriptor = typeMap.get(card.type)?.descriptor;
    return {
      w: Math.max(shared.minW, descriptor?.minWidth ?? 0),
      h: Math.max(shared.minH, descriptor?.minHeight ?? 0),
    };
  }, [typeMap]);

  const openPage = useCallback((pageId: string): boolean => {
    try {
      return props.open?.nav?.show(pageId) === true;
    } catch {
      return false;
    }
  }, [props.open]);

  const openInstrument = useCallback((target: CanvasOpenTarget, template?: string, name?: string): boolean => {
    try {
      return props.open?.openInstrument?.(target, template, name) === true;
    } catch {
      return false;
    }
  }, [props.open]);

  const dataPort = useMemo<CanvasCardDataPort>(() => ({
    subscribe(id, params, onData, onError, onStatus, via) {
      if (props.data === undefined) {
        onError?.('no-data', '');
        return () => undefined;
      }
      const face = via === 'scene' ? props.data.scene : props.data;
      if (face === undefined) {
        onError?.('no-data', '');
        return () => undefined;
      }
      return face.subscribe(
        id,
        params ?? {},
        (value) => {
          const frame = plainObject(value);
          onData(frame?.['data'], {
            asOf: typeof frame?.['asOf'] === 'number' ? frame['asOf'] : Date.now(),
            ...(frame?.['stale'] === true ? { stale: true as const } : {}),
            ...(typeof frame?.['source'] === 'string' ? { source: frame['source'] } : {}),
          });
        },
        (error) => onError?.(
          typeof error?.code === 'string' ? error.code : 'error',
          typeof error?.message === 'string' ? error.message : '',
        ),
        (status) => onStatus?.(status),
      );
    },
    refresh(id, params, via) {
      const face = via === 'scene' ? props.data?.scene : props.data;
      face?.refresh(id, params ?? {});
    },
    quotes(targets, handlers) {
      if (props.quotes === undefined) return undefined;
      try {
        return props.quotes.subscribeRows(
          { rows: targets, refreshSec: 10 },
          {
            onQuotes: (quotes) => handlers.onQuotes(quotes.map(quoteOf).filter((one): one is CanvasQuote => one !== undefined)),
            ...(handlers.onError === undefined ? {} : { onError: handlers.onError }),
            ...(handlers.onStatus === undefined ? {} : { onStatus: handlers.onStatus }),
          },
        );
      } catch {
        return undefined;
      }
    },
  }), [props.data, props.quotes]);

  const editorFor = useCallback((card: CanvasCard): CanvasCardEditor | undefined => {
    if (narrowRef.current) return undefined;
    return {
      setConfig(patch) {
        const current = docRef.current;
        if (current === null) return;
        mutateRef.current((latest) => {
          const found = latest.cards.find((one) => one.id === card.id);
          if (found === undefined) return latest;
          return patchCard(latest, card.id, { config: { ...found.config, ...patch } });
        });
      },
      setSubscription(subscription) {
        mutateRef.current((latest) => setSubscription(latest, card.id, subscription));
      },
    };
  }, []);

  const scheduleSave = useCallback(() => {
    if (timerRef.current !== undefined) window.clearTimeout(timerRef.current);
    timerRef.current = window.setTimeout(() => {
      timerRef.current = undefined;
      void flushRef.current();
    }, SAVE_DEBOUNCE_MS);
  }, []);

  const reload = useCallback(async (target?: string): Promise<void> => {
    const workspace = workspaceRef.current;
    const targetSlug = target ?? slugRef.current;
    if (workspace === '' || targetSlug === null) return;
    setDocLoading(true);
    setDocError(undefined);
    try {
      const next = await loadCanvas(workspace, targetSlug);
      if (!mountedRef.current) return;
      docRef.current = next;
      dirtyRef.current = false;
      setDoc(next);
      setSaveState('saved');
      setSelected(new Set());
      setSelectedEdge(null);
    } catch (error) {
      if (!mountedRef.current) return;
      setDocError(messageOf(error, tRef.current));
    } finally {
      if (mountedRef.current) setDocLoading(false);
    }
  }, []);
  const reloadRef = useRef(reload);
  reloadRef.current = reload;

  const flush = useCallback(async (): Promise<void> => {
    const workspace = workspaceRef.current;
    const targetSlug = slugRef.current;
    const current = docRef.current;
    if (workspace === '' || targetSlug === null || current === null || !dirtyRef.current) return;
    if (savingRef.current) return;
    savingRef.current = true;
    dirtyRef.current = false;
    setSaveState('saving');
    try {
      const saved = await saveCanvas(workspace, targetSlug, current, current.revision);
      if (!mountedRef.current) return;
      // 保存期间画布被切走:这次结果不再属于当前文档,不能把 revision 合并进去。
      if (slugRef.current !== targetSlug) return;
      const now = docRef.current;
      if (now !== null && now !== current) {
        const merged: CanvasDocument = {
          ...now,
          revision: saved.revision,
          createdAt: saved.createdAt,
          updatedAt: saved.updatedAt,
        };
        docRef.current = merged;
        setDoc(merged);
      } else {
        docRef.current = saved;
        setDoc(saved);
      }
      if (dirtyRef.current) scheduleSave();
      else setSaveState('saved');
    } catch (error) {
      if (!mountedRef.current) return;
      if (slugRef.current !== targetSlug) return;
      dirtyRef.current = true;
      if (error instanceof CanvasApiError && error.code === 'stale-revision') {
        setNotice(tRef.current('status.conflict'));
        await reload();
        return;
      }
      setSaveState('failed');
      setNotice(messageOf(error, tRef.current));
    } finally {
      savingRef.current = false;
    }
  }, [reload, scheduleSave]);
  const flushRef = useRef(flush);
  flushRef.current = flush;

  const mutate = useCallback((edit: (latest: CanvasDocument) => CanvasDocument): void => {
    const current = docRef.current;
    if (current === null) return;
    let next: CanvasDocument;
    try {
      next = edit(current);
    } catch (error) {
      setNotice(messageOf(error, tRef.current));
      return;
    }
    if (next === current) return;
    docRef.current = next;
    setDoc(next);
    dirtyRef.current = true;
    setSaveState('dirty');
    scheduleSave();
  }, [scheduleSave]);
  const mutateRef = useRef(mutate);
  mutateRef.current = mutate;

  /* ── 工作区变了:重拉列表并重开当前画布 ── */
  useEffect(() => {
    const workspace = props.workspace ?? '';
    if (workspaceRef.current !== '' && workspaceRef.current !== workspace) void flushRef.current();
    workspaceRef.current = workspace;
    if (workspace === '') {
      setListLoading(false);
      setItems([]);
      slugRef.current = null;
      docRef.current = null;
      setSlug(null);
      setDoc(null);
      return undefined;
    }
    let cancelled = false;
    setListLoading(true);
    setListError(undefined);
    void (async () => {
      try {
        const list = await listCanvases(workspace);
        if (cancelled || !mountedRef.current) return;
        setItems(list);
        setListLoading(false);
        const currentslug = slugRef.current;
        const target = currentslug !== null && list.some((item) => item.slug === currentslug)
          ? currentslug
          : list[0]?.slug;
        if (target === undefined) {
          slugRef.current = null;
          docRef.current = null;
          setSlug(null);
          setDoc(null);
          setSaveState('saved');
          return;
        }
        slugRef.current = target;
        setSlug(target);
        await reloadRef.current(target);
      } catch (error) {
        if (cancelled || !mountedRef.current) return;
        setListLoading(false);
        setListError(messageOf(error, tRef.current));
      }
    })();
    return () => { cancelled = true; };
  }, [props.workspace]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (timerRef.current !== undefined) window.clearTimeout(timerRef.current);
      void flushRef.current();
    };
  }, []);

  /* ── 容器宽度:窄屏只读;舞台尺寸:适应画布 ── */
  useEffect(() => {
    const root = rootRef.current;
    const stageEl = stageRef.current;
    const measureRoot = (): void => {
      const width = root?.clientWidth ?? 0;
      narrowRef.current = width > 0 && width < NARROW_BREAKPOINT;
      setNarrow(narrowRef.current);
    };
    const measureStage = (): void => {
      if (stageEl === null) return;
      setStage({ width: stageEl.clientWidth, height: stageEl.clientHeight });
    };
    measureRoot();
    measureStage();
    const observer = typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(() => {
      measureRoot();
      measureStage();
    });
    if (observer !== undefined) {
      if (root !== null) observer.observe(root);
      if (stageEl !== null) observer.observe(stageEl);
    }
    window.addEventListener('resize', measureStage);
    return () => {
      observer?.disconnect();
      window.removeEventListener('resize', measureStage);
    };
  }, []);

  /* ── 可见性:不可见时卡片应当停订阅 ── */
  useEffect(() => {
    const element = rootRef.current;
    let observer: IntersectionObserver | undefined;
    if (element !== null && typeof IntersectionObserver !== 'undefined') {
      observer = new IntersectionObserver((entries) => {
        setVisible(entries[0]?.isIntersecting ?? true);
      });
      observer.observe(element);
    }
    const onVisibility = (): void => {
      if (document.visibilityState === 'hidden') setVisible(false);
      else setVisible(true);
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      observer?.disconnect();
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, []);

  /* ── 订阅解析:一张卡一个 key,场景在宿主侧解析 ── */
  useEffect(() => {
    const workspace = props.workspace ?? '';
    if (workspace === '' || doc === null) return undefined;
    const wanted = new Map<string, CanvasSubscription>();
    for (const card of doc.cards) {
      if (card.subscription === undefined) continue;
      const key = subscriptionKeyOf(card.subscription);
      if (!wanted.has(key)) wanted.set(key, card.subscription);
    }
    if (wanted.size === 0) return undefined;
    let cancelled = false;
    void (async () => {
      const next = new Map(resolved);
      let changed = false;
      for (const [key, subscription] of wanted) {
        if (next.has(key)) continue;
        try {
          const result = await resolveCanvasSubscription(workspace, subscription);
          next.set(key, result);
        } catch {
          next.set(key, null);
        }
        changed = true;
      }
      if (!cancelled && changed && mountedRef.current) setResolved(new Map(next));
    })();
    return () => { cancelled = true; };
  }, [doc, props.workspace, resolved]);

  /* ── 后台改动:列表轮询 + 当前画布 revision 变化时重读 ── */
  useEffect(() => {
    const workspace = props.workspace ?? '';
    if (workspace === '' || !visible) return undefined;
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'hidden') return;
      void (async () => {
        try {
          const list = await listCanvases(workspace);
          if (!mountedRef.current) return;
          setItems(list);
          const currentSlug = slugRef.current;
          if (currentSlug === null) return;
          const entry = list.find((item) => item.slug === currentSlug);
          if (entry === undefined) {
            slugRef.current = null;
            docRef.current = null;
            setSlug(null);
            setDoc(null);
            return;
          }
          const current = docRef.current;
          if (entry.summary !== undefined && current !== null
            && entry.summary.revision !== current.revision
            && !dirtyRef.current && !savingRef.current) {
            await reloadRef.current(currentSlug);
          }
        } catch {
          // 后台同步失败不打扰用户:主路径的读取/保存各有自己的失败说明。
        }
      })();
    }, REFRESH_INTERVAL_MS);
    return () => { window.clearInterval(timer); };
  }, [props.workspace, visible]);

  useEffect(() => {
    if (notice === undefined) return undefined;
    const timer = window.setTimeout(() => setNotice(undefined), 6000);
    return () => { window.clearTimeout(timer); };
  }, [notice]);

  const active = visible;

  const select = useCallback((ids: readonly string[], additive: boolean): void => {
    setSelected((previous) => {
      if (!additive) return new Set(ids);
      const next = new Set(previous);
      for (const id of ids) next.add(id);
      return next;
    });
    setSelectedEdge(null);
  }, []);

  const clearSelection = useCallback((): void => {
    setSelected(new Set());
    setSelectedEdge(null);
  }, []);

  const bodyFor = useCallback((card: CanvasCard, readOnly: boolean): ReactNode => {
    const entry = typeMap.get(card.type);
    if (entry === undefined) return null;
    const Component = entry.component;
    const key = subscriptionKeyOf(card.subscription);
    const resolvedValue = card.subscription === undefined ? undefined : resolved.get(key);
    const cardProps: CanvasCardProps = {
      card,
      ...(props.locale === undefined ? {} : { locale: props.locale }),
      active: active && card.enabled,
      ...(props.sessionId === undefined ? {} : { sessionId: props.sessionId }),
      ...(props.workspace === undefined ? {} : { workspace: props.workspace }),
      data: dataPort,
      t,
      ...(readOnly ? {} : { edit: editorFor(card) }),
      ...(resolvedValue === undefined || resolvedValue === null ? {} : { resolved: resolvedValue }),
      ...(card.subscription !== undefined && resolvedValue === null ? { unresolved: true as const } : {}),
      openInstrument,
      openPage,
    };
    return <Component {...cardProps} />;
  }, [typeMap, resolved, active, props.locale, props.sessionId, props.workspace, dataPort, t, editorFor, openInstrument, openPage]);

  const fit = useCallback((): void => {
    mutate((latest) => setView(latest, fitView(latest.cards, stage.width, stage.height)));
  }, [mutate, stage.height, stage.width]);

  const addType = useCallback((typeId: string): void => {
    const entry = typeMap.get(typeId);
    if (entry === undefined || docRef.current === null) return;
    const latest = docRef.current;
    const created = entry.descriptor.create?.() ?? {};
    const shared = cardTypeMetaOf(typeId);
    const width = entry.descriptor.defaultWidth ?? shared.defaultW;
    const height = entry.descriptor.defaultHeight ?? shared.defaultH;
    const center = screenToCanvas(stage.width / 2, stage.height / 2, latest.view);
    const x = snapToGrid(center.x - width / 2, latest.snap.enabled ? latest.snap.size : 1);
    const y = snapToGrid(center.y - height / 2, latest.snap.enabled ? latest.snap.size : 1);
    mutate((current) => addCard(current, {
      type: typeId,
      x,
      y,
      w: width,
      h: height,
      ...(created.config === undefined ? {} : { config: created.config }),
      ...(created.subscription === undefined ? {} : { subscription: created.subscription }),
    }).document);
  }, [typeMap, mutate, stage.height, stage.width]);

  const createWithName = useCallback((name: string): void => {
    const workspace = workspaceRef.current;
    if (workspace === '') return;
    void (async () => {
      try {
        await flushRef.current();
        const created = await createCanvas(workspace, name);
        const list = await listCanvases(workspace);
        if (!mountedRef.current) return;
        setItems(list);
        slugRef.current = created.slug;
        setSlug(created.slug);
        docRef.current = created.document;
        setDoc(created.document);
        setSaveState('saved');
        dirtyRef.current = false;
        setSelected(new Set());
      } catch (error) {
        setNotice(messageOf(error, tRef.current));
      }
    })();
  }, []);

  const renameWithName = useCallback((name: string): void => {
    const workspace = workspaceRef.current;
    const targetSlug = slugRef.current;
    const current = docRef.current;
    if (workspace === '' || targetSlug === null || current === null) return;
    void (async () => {
      try {
        await flushRef.current();
        const renamed = await renameCanvas(workspace, targetSlug, name, current.revision);
        if (!mountedRef.current) return;
        docRef.current = renamed;
        setDoc(renamed);
        setSaveState('saved');
        setItems(await listCanvases(workspace));
      } catch (error) {
        setNotice(messageOf(error, tRef.current));
        if (error instanceof CanvasApiError && error.code === 'stale-revision') await reload();
      }
    })();
  }, [reload]);

  const deleteCurrent = useCallback((): void => {
    const workspace = workspaceRef.current;
    const targetSlug = slugRef.current;
    if (workspace === '' || targetSlug === null) return;
    void (async () => {
      try {
        await flushRef.current();
        await deleteCanvas(workspace, targetSlug);
        const list = await listCanvases(workspace);
        if (!mountedRef.current) return;
        setItems(list);
        const next = list[0]?.slug;
        if (next === undefined) {
          slugRef.current = null;
          docRef.current = null;
          setSlug(null);
          setDoc(null);
          setSaveState('saved');
          return;
        }
        slugRef.current = next;
        setSlug(next);
        await reload(next);
      } catch (error) {
        setNotice(messageOf(error, tRef.current));
      }
    })();
  }, [reload]);

  const settingsCard = dialog?.kind === 'settings'
    ? doc?.cards.find((card) => card.id === dialog.cardId)
    : undefined;

  const readonlyCard = readonlyId === null
    ? undefined
    : doc?.cards.find((card) => card.id === readonlyId);

  const saveLabel = saveState === 'saved'
    ? t('status.saved')
    : saveState === 'saving'
      ? t('status.saving')
      : saveState === 'failed'
        ? t('status.failed')
        : t('status.dirty');

  /*
   * 画布是铺满的：不吃导航条的内边距（那会把白板缩成一块画框）。导航条浮在画布
   * 之上，方格从它背后穿过去就是想要的效果。只把底部那排控制件抬到导航条上方，
   * 它们在底部横栏下会被胶囊盖住 —— 这是定位问题，不是给页面让位。
   */
  const navBottom = props.navGeometry?.dock === 'bottom'
    ? props.navGeometry.inset?.bottom ?? 0
    : 0;
  const rootStyle = {
    '--dsh-invest-canvas-nav-bottom': `${navBottom}px`,
  } as CSSProperties;

  const stageMessage = ((): ReactNode => {
    if (props.workspace === undefined || props.workspace === '') {
      return (
        <div className="dsh-invest-canvas-state">
          <span className="dsh-invest-canvas-state-title">{t('board.workspaceMissing')}</span>
          <span className="dsh-invest-canvas-state-hint">{t('board.workspaceMissingHint')}</span>
        </div>
      );
    }
    if (listLoading) return <div className="dsh-invest-canvas-state">{t('board.loading')}</div>;
    if (listError !== undefined) {
      return (
        <div className="dsh-invest-canvas-state">
          <span className="dsh-invest-canvas-state-title">{t('board.loadFailed')}</span>
          <span className="dsh-invest-canvas-state-hint">{listError}</span>
          <button type="button" className="dsh-invest-canvas-btn" onClick={() => {
            const workspace = workspaceRef.current;
            if (workspace === '') return;
            setListLoading(true);
            setListError(undefined);
            void listCanvases(workspace).then((list) => {
              setItems(list);
              setListLoading(false);
              const target = list[0]?.slug;
              if (target !== undefined) {
                slugRef.current = target;
                setSlug(target);
                void reload(target);
              }
            }).catch((error: unknown) => {
              setListLoading(false);
              setListError(messageOf(error, tRef.current));
            });
          }}>{t('board.retry')}</button>
        </div>
      );
    }
    if (docError !== undefined) {
      return (
        <div className="dsh-invest-canvas-state">
          <span className="dsh-invest-canvas-state-title">{t('board.loadFailed')}</span>
          <span className="dsh-invest-canvas-state-hint">{docError}</span>
          <button type="button" className="dsh-invest-canvas-btn" onClick={() => { void reload(); }}>{t('board.retry')}</button>
        </div>
      );
    }
    if (items.length === 0) {
      return (
        <div className="dsh-invest-canvas-state">
          <span className="dsh-invest-canvas-state-title">{t('canvas.empty')}</span>
          <span className="dsh-invest-canvas-state-hint">{t('canvas.emptyHint')}</span>
          <button type="button" className="dsh-invest-canvas-btn dsh-invest-canvas-btn-primary" onClick={() => setDialog({ kind: 'create' })}>
            {t('canvas.create')}
          </button>
        </div>
      );
    }
    if (docLoading || doc === null) {
      return <div className="dsh-invest-canvas-state">{t('board.loading')}</div>;
    }
    return null;
  })();

  return (
    <div className="dsh-invest-canvas-root" ref={rootRef} style={rootStyle}>
      <header className="dsh-invest-canvas-toolbar">
        <div className="dsh-invest-canvas-switcher" role="tablist" aria-label={t('canvas.switcher')}>
          {items.map((item) => (
            <button
              key={item.slug}
              type="button"
              role="tab"
              className="dsh-invest-canvas-tab"
              data-active={item.slug === slug ? 'true' : 'false'}
              title={item.summary?.name ?? item.slug}
              onClick={() => {
                if (item.slug === slug) return;
                void (async () => {
                  await flushRef.current();
                  slugRef.current = item.slug;
                  setSlug(item.slug);
                  await reloadRef.current(item.slug);
                })();
              }}
            >
              {item.summary?.name ?? item.slug}
            </button>
          ))}
          <button
            type="button"
            className="dsh-invest-canvas-tab dsh-invest-canvas-tab-new"
            aria-label={t('canvas.new')}
            title={t('canvas.new')}
            onClick={() => setDialog({ kind: 'create' })}
          >
            <Plus size={12} />
          </button>
        </div>
        <span className="dsh-invest-canvas-spacer" />
        {doc === null ? null : (
          <span className="dsh-invest-canvas-save" data-state={saveState} role="status">
            {saveLabel}
          </span>
        )}
        {narrow || doc === null ? null : (
          <>
            <button type="button" className="dsh-invest-canvas-btn" onClick={() => setDialog({ kind: 'add' })}>
              <Plus size={12} /> {t('toolbar.addCard')}
            </button>
            <label className="dsh-invest-canvas-snap" title={t('toolbar.snap')}>
              <input
                type="checkbox"
                checked={doc.snap.enabled}
                onChange={(event) => mutate((latest) => ({
                  ...latest,
                  snap: { ...latest.snap, enabled: event.target.checked },
                }))}
              />
              <span>{t('toolbar.snap')}</span>
            </label>
            <button type="button" className="dsh-invest-canvas-icon" aria-label={t('canvas.rename')} title={t('canvas.rename')} onClick={() => setDialog({ kind: 'rename' })}>
              <Pencil size={13} />
            </button>
            <button type="button" className="dsh-invest-canvas-icon" aria-label={t('canvas.delete')} title={t('canvas.delete')} onClick={() => setDialog({ kind: 'delete' })}>
              <Trash2 size={13} />
            </button>
          </>
        )}
      </header>

      <div className="dsh-invest-canvas-stage" ref={stageRef}>
        {stageMessage}
        {stageMessage === null && doc !== null ? (
          <CanvasAgentContext.Provider value={agentMap}>
            <Board
              document={doc}
              snap={doc.snap}
              selected={selected}
              selectedEdge={selectedEdge}
              narrow={narrow}
              renderBody={(card) => bodyFor(card, narrow)}
              missingTypes={new Set(doc.cards.filter((card) => !typeMap.has(card.type)).map((card) => card.type))}
              minSizeOf={minSizeOf}
              labelOf={labelOf}
              t={t}
              onSelect={select}
              onSelectEdge={(id) => { setSelectedEdge(id); setSelected(new Set()); }}
              onClearSelection={clearSelection}
              onMove={(positions) => {
                if (positions.size === 0) return;
                mutate((latest) => {
                  let next = latest;
                  for (const [id, point] of positions) next = patchCard(next, id, { x: point.x, y: point.y });
                  return next;
                });
              }}
              onResize={(id, width, height) => mutate((latest) => resizeCard(latest, id, width, height))}
              onConnect={(from, to, fromSide, toSide) => mutate((latest) => connectCards(latest, { from, to, fromSide, toSide }).document)}
              onDeleteCard={(id) => {
                mutate((latest) => removeCard(latest, id).document);
                setSelected((previous) => {
                  const next = new Set(previous);
                  next.delete(id);
                  return next;
                });
                setSelectedEdge(null);
              }}
              onDeleteEdge={(id) => {
                mutate((latest) => disconnectCards(latest, id));
                setSelectedEdge(null);
              }}
              onEdit={(id) => setDialog({ kind: 'settings', cardId: id })}
              onBringToFront={(id) => {
                mutate((latest) => {
                  const card = latest.cards.find((one) => one.id === id);
                  if (card === undefined || card.z === topZ(latest)) return latest;
                  return patchCard(latest, id, { z: topZ(latest) + 1 });
                });
              }}
              onOpen={(id) => setReadonlyId(id)}
              onSetTitle={(id, title) => mutate((latest) => patchCard(latest, id, { title }))}
              onView={(view) => mutate((latest) => setView(latest, view))}
            />
          </CanvasAgentContext.Provider>
        ) : null}
        {stageMessage === null && doc !== null ? (
          <ZoomControls
            zoom={doc.view.zoom}
            onZoom={(zoom) => mutate((latest) => setView(latest, zoomAroundCenter(latest.view, stage.width, stage.height, zoom)))}
            onFit={fit}
            labels={{ zoomIn: t('toolbar.zoomIn'), zoomOut: t('toolbar.zoomOut'), fit: t('toolbar.fit') }}
          />
        ) : null}
        {narrow && stageMessage === null ? (
          <div className="dsh-invest-canvas-readonly-chip">{t('board.readOnly')}</div>
        ) : null}
        {notice === undefined ? null : (
          <div className="dsh-invest-canvas-notice" role="status">{notice}</div>
        )}
      </div>

      <AddCardDialog
        open={dialog?.kind === 'add'}
        types={typeEntries}
        locale={props.locale}
        t={t}
        onClose={() => setDialog(null)}
        onAdd={addType}
      />
      <CardSettingsDialog
        open={dialog?.kind === 'settings'}
        card={settingsCard}
        typeLabel={settingsCard === undefined ? '' : labelOf(settingsCard.type)}
        locale={props.locale}
        t={t}
        onClose={() => setDialog(null)}
        onApply={(patch) => {
          if (settingsCard !== undefined) {
            mutate((latest) => patchCard(latest, settingsCard.id, {
              title: patch.title,
              subscription: patch.subscription,
              enabled: patch.enabled,
            }));
          }
          setDialog(null);
        }}
      />
      <PromptDialog
        open={dialog?.kind === 'create'}
        title={t('canvas.new')}
        label={t('canvas.namePlaceholder')}
        initial={t('canvas.untitled')}
        placeholder={t('canvas.namePlaceholder')}
        confirmLabel={t('canvas.create')}
        t={t}
        onClose={() => setDialog(null)}
        onConfirm={(name) => { setDialog(null); createWithName(name); }}
      />
      <PromptDialog
        open={dialog?.kind === 'rename'}
        title={t('canvas.renameTitle')}
        label={t('canvas.namePlaceholder')}
        initial={doc?.name ?? ''}
        placeholder={t('canvas.namePlaceholder')}
        confirmLabel={t('canvas.rename')}
        t={t}
        onClose={() => setDialog(null)}
        onConfirm={(name) => { setDialog(null); renameWithName(name); }}
      />
      <ConfirmDialog
        open={dialog?.kind === 'delete'}
        title={t('canvas.deleteTitle')}
        body={t('canvas.deleteBody', { name: doc?.name ?? '' })}
        confirmLabel={t('action.delete')}
        t={t}
        onClose={() => setDialog(null)}
        onConfirm={() => { setDialog(null); deleteCurrent(); }}
      />
      {readonlyCard === undefined ? null : (
        <ReadonlyCardOverlay
          card={readonlyCard}
          title={readonlyCard.title ?? labelOf(readonlyCard.type)}
          typeLabel={labelOf(readonlyCard.type)}
          t={t}
          onClose={() => setReadonlyId(null)}
        >
          {bodyFor(readonlyCard, true)}
        </ReadonlyCardOverlay>
      )}
    </div>
  );
}
