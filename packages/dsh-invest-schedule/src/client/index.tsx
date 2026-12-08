// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 浏览器半入口:把「自动化任务」挂进「我的」,并注册页面与条目。
 *
 * 不新开一级 nav tab —— 这是「我的」的二级页。条目只携带描述符,页面 kind 由
 * `ctx.invest.pages.register` 注册;两者都在本包,dsh-invest-me 只负责读账本。
 *
 * @module dsh-invest-schedule/client
 */

import { createElement, type ComponentType, type ReactNode } from 'react';
import { Bell, BellRing, CalendarClock } from 'lucide-react';
import type { InvestAlertsApi, PageRenderProps } from 'dsh-invest/client/service';
import type { DeclaredScheduleSummary } from '../shared/declared.ts';
import type { ScheduleTaskView } from '../shared/schedule.ts';
import { EVENT_ALERT_HANDLER } from '../shared/event-alert.ts';
import { SchedulePage } from './components/schedule-page.tsx';
import { ScheduleTaskPage, type ScheduleTaskPageParams } from './components/task-page.tsx';
import { ScheduleEditorPage, type ScheduleEditorPageParams } from './components/editor-page.tsx';
import { PriceAlertPage } from './components/price-alert-page.tsx';
import { PriceAlertEditorPage, type PriceAlertEditorPageParams } from './components/price-alert-editor-page.tsx';
import { PriceAlertDetailPage, type PriceAlertDetailPageParams } from './components/price-alert-detail-page.tsx';
import { createPriceAlertApi } from './price-alert-api.ts';
import { PriceAlertStore } from './price-alert-store.ts';
import { createScheduleApi } from './api.ts';
import {
  DICT_EN,
  DICT_ZH,
  NAMESPACE,
  boundTranslate,
  createLocaleSource,
  localeIdOf,
  translateWith,
} from './i18n.ts';
import { formatDateTime, localized } from './format.ts';
import { ScheduleStore, type ScheduleSnapshot } from './store.ts';
import { createSessionCatalog } from './session-catalog.ts';
import { ensureScheduleStyles } from './styles.ts';
import { localeFaceOf, pagesOf, sessionsFaceOf, slotsOf } from './services.ts';
import type { ClientCtx, PagesFace, SlotsLike } from './types.ts';

/** 插件名。 */
export const name = 'dsh-invest-schedule';

/** 静态依赖:只有外壳核心服务。 */
export const inject = ['slots'];

/** 页面 kind:发车板、任务详情、新建/编辑。 */
export const SCHEDULE_PAGE_KIND = 'invest:schedule';
export const SCHEDULE_TASK_PAGE_KIND = 'invest:schedule-task';
export const SCHEDULE_EDITOR_PAGE_KIND = 'invest:schedule-editor';
export const EVENT_ALERTS_PAGE_KIND = 'invest:event-alerts';
export const PRICE_ALERT_PAGE_KIND = 'invest:price-alerts';
export const PRICE_ALERT_EDITOR_PAGE_KIND = 'invest:price-alert-editor';
export const PRICE_ALERT_DETAIL_PAGE_KIND = 'invest:price-alert-detail';

/**
 * 执行会话整页的 kind（核心注册）。
 *
 * 与核心 `shared/pages.ts` 的 `EXECUTOR_SESSION_PAGE` 是同一个字符串；子插件只许
 * `import type` 核心，所以这里留一份值。改一处必须同时改另一处。
 */
const EXECUTOR_SESSION_PAGE = 'executor-session';

/** 「我的」条目席位名(契约来自 dsh-invest-me/entries)。 */
const ME_ITEMS_SLOT = 'dsh-invest-me.items';

/** 条目描述符在组件上的键(契约来自 dsh-invest-me/entries)。 */
const ME_ENTRY_TAG = 'dshInvestMeEntry' as const;

/** 已经挂过本插件的宿主。 */
const mountedHosts = new WeakSet<object>();

/** 本包自己的条目描述符(与 dsh-invest-me 的公开形状一致)。 */
interface MeEntryDescriptor {
  readonly title: string | (() => string);
  readonly icon?: (size: number) => ReactNode;
  readonly status?: {
    read(): { readonly text: string; readonly tone?: 'default' | 'accent' | 'warn' | 'alert' } | undefined;
    subscribe?(listener: () => void): () => void;
  };
  readonly target:
    | { readonly kind: 'page'; readonly pageKind: string; readonly params?: Readonly<Record<string, unknown>>; readonly title?: string | (() => string) }
    | { readonly kind: 'nav'; readonly navId: string }
    | { readonly kind: 'plugin'; readonly packageName: string };
  readonly order?: number;
}

/** 带描述符的条目组件。 */
type TaggedEntry = ComponentType<Record<string, never>> & { readonly [ME_ENTRY_TAG]?: MeEntryDescriptor };

/** 造一个只携带描述符、不画东西的组件。 */
function entryComponent(descriptor: MeEntryDescriptor): TaggedEntry {
  const component = (() => null) as TaggedEntry & { [ME_ENTRY_TAG]?: MeEntryDescriptor };
  component[ME_ENTRY_TAG] = descriptor;
  return component;
}

/** 读 options.id / options.key,做二次挂载守卫。 */
function entrySeated(slots: SlotsLike, id: string): boolean {
  try {
    const entries = slots.entries?.(ME_ITEMS_SLOT);
    if (!Array.isArray(entries)) return false;
    return entries.some((entry) => {
      if (typeof entry !== 'object' || entry === null) return false;
      const options = (entry as { options?: unknown }).options;
      if (typeof options !== 'object' || options === null) return false;
      const record = options as { id?: unknown; key?: unknown };
      return record.id === id || record.key === id;
    });
  } catch {
    return false;
  }
}

/** 目录 → 条目状态文本。 */
function entryStatus(
  snapshot: ScheduleSnapshot,
  t: (key: string, params?: Record<string, string | number>) => string,
  locale: string,
  scope: 'schedule' | 'event-alert' = 'schedule',
): { text: string; tone: 'default' | 'warn' } {
  if (snapshot.status === 'loading') return { text: t('entry.loading'), tone: 'default' };
  if (snapshot.status === 'error') return { text: t('entry.error'), tone: 'warn' };
  const tasks = snapshot.tasks.filter((task) => (scope === 'event-alert'
    ? task.handler === EVENT_ALERT_HANDLER
    : task.handler !== EVENT_ALERT_HANDLER));
  if (tasks.length === 0) {
    if (scope === 'schedule' && snapshot.declared.length > 0) {
      return { text: t('entry.declared', { count: snapshot.declared.length }), tone: 'default' };
    }
    return { text: t(scope === 'event-alert' ? 'entry.eventAlert.empty' : 'entry.empty'), tone: 'default' };
  }
  const active = tasks.filter((task) => task.status === 'active');
  const disabled = tasks.filter((task) => task.status === 'disabled').length;
  if (disabled > 0) {
    return { text: t('entry.failed', { count: tasks.length, failed: disabled }), tone: 'warn' };
  }
  const next = active
    .map((task) => task.nextAt)
    .filter((value): value is string => value !== undefined)
    .sort()[0];
  return {
    text: t(scope === 'event-alert' ? 'entry.eventAlert.summary' : 'entry.summary', {
      count: tasks.length,
      next: next === undefined ? '—' : formatDateTime(next, locale),
    }),
    tone: 'default',
  };
}

/**
 * 插件入口。
 * @param ctx - 浏览器插件上下文。
 */
export function apply(ctx: ClientCtx): void {
  const host: object = ctx;
  if (mountedHosts.has(host)) return;
  mountedHosts.add(host);
  ensureScheduleStyles();

  const localeSource = createLocaleSource();
  const sessionCatalog = createSessionCatalog();
  const api = createScheduleApi();
  const store = new ScheduleStore(api);
  const priceAlertStore = new PriceAlertStore(createPriceAlertApi());
  store.start();
  priceAlertStore.start();
  const slots = slotsOf(ctx);
  if (slots === undefined) {
    store.dispose();
    priceAlertStore.dispose();
    mountedHosts.delete(host);
    return;
  }

  try {
    ctx.effect(() => () => {
      store.dispose();
      priceAlertStore.dispose();
      mountedHosts.delete(host);
    }, 'dsh-invest-schedule: client runtime');
  } catch {
    /* 没有 effect 的替身宿主:不影响页面注册 */
  }

  // 会话目录只用来显示投递目标的标题；服务缺席时按 id 显示。
  ctx.inject?.(['sessions'], (injected) => {
    const face = sessionsFaceOf(injected.get('sessions'));
    if (face === undefined) return;
    return sessionCatalog.attach(face);
  });

  // 语言面可能晚到;先注册字典再持有它。
  ctx.inject?.(['locale'], (injected) => {
    const face = localeFaceOf(injected.get('locale'));
    if (face === undefined) return;
    localeSource.set(face);
    const dispose = face.register(NAMESPACE, { zh: DICT_ZH, en: DICT_EN });
    return () => {
      try {
        dispose();
      } catch {
        /* 已清理 */
      }
      localeSource.set(undefined);
    };
  });

  /** 「我的」条目：页面 kind 已注册时才登记，避免出现点了没有去处的行。 */
  const registerEntry = (): (() => void) | undefined => {
    try {
      return slots.inject(ME_ITEMS_SLOT, () => {
        if (entrySeated(slots, 'schedule')) return undefined;
        const status = {
          read: () => entryStatus(
            store.getSnapshot(),
            (key, params) => boundTranslate(localeSource.getSnapshot())(key, params),
            localeIdOf(localeSource.getSnapshot()),
            'schedule',
          ),
          subscribe: store.subscribe,
        };
        const component = entryComponent({
          title: () => translateWith(localeSource, 'entry.title'),
          icon: (size: number) => createElement(CalendarClock, { size, strokeWidth: 1.75, 'aria-hidden': 'true' }),
          status,
          target: { kind: 'page', pageKind: SCHEDULE_PAGE_KIND, params: {}, title: () => translateWith(localeSource, 'entry.title') },
        });
        try {
          return slots.register({
            name: ME_ITEMS_SLOT,
            id: 'schedule',
            order: 25,
            label: () => translateWith(localeSource, 'entry.title'),
          }, component);
        } catch {
          return undefined;
        }
      });
    } catch {
      return undefined;
    }
  };

  /** 「我的 → 事件提醒」条目。 */
  const registerEventEntry = (): (() => void) | undefined => {
    try {
      return slots.inject(ME_ITEMS_SLOT, () => {
        if (entrySeated(slots, 'event-alerts')) return undefined;
        const status = {
          read: () => entryStatus(
            store.getSnapshot(),
            (key, params) => boundTranslate(localeSource.getSnapshot())(key, params),
            localeIdOf(localeSource.getSnapshot()),
            'event-alert',
          ),
          subscribe: store.subscribe,
        };
        const component = entryComponent({
          title: () => translateWith(localeSource, 'entry.eventAlert.title'),
          icon: (size: number) => createElement(Bell, { size, strokeWidth: 1.75, 'aria-hidden': 'true' }),
          status,
          target: {
            kind: 'page',
            pageKind: EVENT_ALERTS_PAGE_KIND,
            params: {},
            title: () => translateWith(localeSource, 'entry.eventAlert.title'),
          },
        });
        try {
          return slots.register({
            name: ME_ITEMS_SLOT,
            id: 'event-alerts',
            order: 26,
            label: () => translateWith(localeSource, 'entry.eventAlert.title'),
          }, component);
        } catch {
          return undefined;
        }
      });
    } catch {
      return undefined;
    }
  };

  /** 「我的 → 价格预警」条目。 */
  const registerPriceEntry = (): (() => void) | undefined => {
    try {
      return slots.inject(ME_ITEMS_SLOT, () => {
        if (entrySeated(slots, 'price-alerts')) return undefined;
        const status = {
          read: () => {
            const snapshot = priceAlertStore.getSnapshot();
            const t = boundTranslate(localeSource.getSnapshot());
            if (snapshot.status === 'loading') return { text: t('priceAlert.loading'), tone: 'default' as const };
            if (snapshot.status === 'error') return { text: t('priceAlert.status.error'), tone: 'warn' as const };
            const count = snapshot.alerts.filter((view) => view.record.enabled).length;
            return count === 0
              ? { text: t('entry.priceAlert.empty'), tone: 'default' as const }
              : { text: t('entry.priceAlert.count', { count }), tone: 'default' as const };
          },
          subscribe: priceAlertStore.subscribe,
        };
        const component = entryComponent({
          title: () => translateWith(localeSource, 'entry.priceAlert.title'),
          icon: (size: number) => createElement(BellRing, { size, strokeWidth: 1.75, 'aria-hidden': 'true' }),
          status,
          target: { kind: 'page', pageKind: PRICE_ALERT_PAGE_KIND, params: {}, title: () => translateWith(localeSource, 'entry.priceAlert.title') },
        });
        try {
          return slots.register({
            name: ME_ITEMS_SLOT,
            id: 'price-alerts',
            order: 27,
            label: () => translateWith(localeSource, 'entry.priceAlert.title'),
          }, component);
        } catch {
          return undefined;
        }
      });
    } catch {
      return undefined;
    }
  };

  // 页面栈由 core 提供；页面与「我的」条目一起登记，条目才有去处。
  ctx.inject?.(['invest'], (injected) => {
    const pages: PagesFace | undefined = pagesOf(injected.get('invest'));
    const alertsFace = (injected.get('invest') as { readonly alerts?: InvestAlertsApi } | undefined)?.alerts;
    const disconnectAlerts = priceAlertStore.connect(alertsFace);
    if (pages === undefined) {
      return () => {
        disconnectAlerts();
      };
    }

    const open = (kind: string, params: unknown, title?: string): void => {
      try {
        pages.open({ kind, params, ...(title === undefined ? {} : { title }) });
      } catch {
        /* 页面注册被撤时按不动 */
      }
    };
    const openTask = (task: ScheduleTaskView): void => {
      open(SCHEDULE_TASK_PAGE_KIND, { taskId: task.id, title: task.title }, task.title);
    };
    const openDeclared = (one: DeclaredScheduleSummary): void => {
      const title = localized(one.title, localeIdOf(localeSource.getSnapshot()));
      open(SCHEDULE_TASK_PAGE_KIND, { declaredId: one.id, title }, title);
    };
    const openEditor = (params: ScheduleEditorPageParams): void => {
      open(SCHEDULE_EDITOR_PAGE_KIND, params);
    };
    const openPriceAlert = (view: import('../shared/price-alert.ts').PriceAlertView): void => {
      open(PRICE_ALERT_DETAIL_PAGE_KIND, { alertId: view.record.id }, view.record.title);
    };
    const openPriceAlertEditor = (params: PriceAlertEditorPageParams): void => {
      open(PRICE_ALERT_EDITOR_PAGE_KIND, params);
    };
    const openExecutorSession = (executorSessionId: string, title: string): void => {
      open(EXECUTOR_SESSION_PAGE, { executorSessionId, name: title }, title);
    };

    const disposers: Array<() => void> = [];
    const register = <P,>(
      kind: string,
      component: (props: PageRenderProps<P>) => ReactNode,
      title?: () => string,
    ): void => {
      try {
        if (pages.registration?.(kind) !== undefined) return;
        disposers.push(pages.register({
          kind,
          component,
          ...(title === undefined ? {} : { title }),
        }));
      } catch {
        /* 页面已由另一次挂载注册；其它页面照常登记 */
      }
    };

    register<unknown>(
      SCHEDULE_PAGE_KIND,
      (props) => createElement(SchedulePage, {
        ...props,
        store,
        localeSource,
        sessionCatalog,
        onOpenTask: openTask,
        onOpenDeclared: openDeclared,
        onNewTask: (handler) => { openEditor({ handler, scope: 'schedule' }); },
      }),
      () => translateWith(localeSource, 'entry.title'),
    );
    register<ScheduleTaskPageParams>(
      SCHEDULE_TASK_PAGE_KIND,
      (props) => createElement(ScheduleTaskPage, {
        ...props,
        store,
        api,
        localeSource,
        sessionCatalog,
        onEdit: (task) => { openEditor({ taskId: task.id }); },
        onOpenExecutorSession: openExecutorSession,
      }),
    );
    register<ScheduleEditorPageParams>(
      SCHEDULE_EDITOR_PAGE_KIND,
      (props) => createElement(ScheduleEditorPage, {
        ...props,
        store,
        api,
        localeSource,
        sessionCatalog,
      }),
    );

    register<unknown>(
      EVENT_ALERTS_PAGE_KIND,
      (props) => createElement(SchedulePage, {
        ...props,
        scope: 'event-alert',
        store,
        localeSource,
        sessionCatalog,
        onOpenTask: openTask,
        onOpenDeclared: openDeclared,
        onNewTask: () => { openEditor({ handler: EVENT_ALERT_HANDLER, scope: 'event-alert' }); },
      }),
      () => translateWith(localeSource, 'entry.eventAlert.title'),
    );

    register<unknown>(
      PRICE_ALERT_PAGE_KIND,
      (props) => createElement(PriceAlertPage, {
        ...props,
        store: priceAlertStore,
        localeSource,
        sessionCatalog,
        onOpen: openPriceAlert,
        onNew: () => { openPriceAlertEditor({}); },
      }),
    );
    register<PriceAlertEditorPageParams>(
      PRICE_ALERT_EDITOR_PAGE_KIND,
      (props) => createElement(PriceAlertEditorPage, {
        ...props,
        store: priceAlertStore,
        api: createPriceAlertApi(),
        localeSource,
        sessionCatalog,
      }),
    );
    register<PriceAlertDetailPageParams>(
      PRICE_ALERT_DETAIL_PAGE_KIND,
      (props) => createElement(PriceAlertDetailPage, {
        ...props,
        store: priceAlertStore,
        api: createPriceAlertApi(),
        localeSource,
        sessionCatalog,
        onEdit: (record) => { openPriceAlertEditor({ alertId: record.id }); },
      }),
    );

    const entryDispose = registerEntry();
    const eventEntryDispose = registerEventEntry();
    const priceEntryDispose = registerPriceEntry();
    return () => {
      try {
        entryDispose?.();
        eventEntryDispose?.();
        priceEntryDispose?.();
        disconnectAlerts();
      } catch {
        /* 已清理 */
      }
      for (const dispose of disposers.reverse()) {
        try {
          dispose();
        } catch {
          /* 已清理 */
        }
      }
    };
  });
}
