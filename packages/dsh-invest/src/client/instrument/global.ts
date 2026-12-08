// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 全局详情实例：懒创建、常驻、open/close、确保会话与最后标的恢复。
 *
 * 浮层只是它的一个 View；关闭只改可见性，实例与 Vela 都留着。其他应用通过
 * `ctx.invest.instrumentDetail.open()` 或 `detail.open` 动作进来。
 *
 * @module dsh-invest/client/instrument/global
 */

import { TAB_ID } from '../constants.ts';
import { reportToHost } from '../diagnostics.ts';
import { getSessionId, subscribeSessionId } from '../session.ts';
import { getShell as currentShell, type Shell } from '../shell.ts';
import { detailSymbolOf, detailTargetOf } from './target.ts';
import type {
  InstrumentDetailCreateOptions,
  InstrumentDetailFace,
  InstrumentDetailInstance,
  InstrumentDetailOpenInput,
  InstrumentDetailOpenResult,
  InstrumentDetailPersistence,
  InstrumentDetailSlotRegistry,
  InstrumentDetailTemplateRegistry,
} from './types.ts';

/** 构造参数。 */
export interface InstrumentDetailFaceDeps {
  readonly createInstance: (options: InstrumentDetailCreateOptions) => InstrumentDetailInstance;
  readonly templates: InstrumentDetailTemplateRegistry;
  readonly slots: InstrumentDetailSlotRegistry;
  readonly persistence?: InstrumentDetailPersistence;
  readonly getShell?: () => Shell | undefined;
  /** 测试/宿主可覆盖「确保会话」；缺省用 openTab + 等 binding。 */
  readonly ensureSession?: () => Promise<boolean>;
  readonly warn?: (message: string) => void;
}

function targetOf(input: InstrumentDetailOpenInput): ReturnType<typeof detailTargetOf> | undefined {
  const venue = input.venue?.trim() ?? '';
  const ticker = input.ticker?.trim() ?? '';
  /*
   * 只收结构字段。缺少 ticker 的入口直接拒绝——旧持久化数据由 persistence
   * 读取时过滤。
   */
  if (ticker === '') return undefined;
  return detailTargetOf({
    ticker,
    ...(venue === '' ? {} : { venue }),
    ...(input.assetClass === undefined ? {} : { assetClass: input.assetClass }),
    ...(input.market === undefined ? {} : { market: input.market }),
    ...(input.family === undefined ? {} : { family: input.family }),
    ...(input.provider === undefined ? {} : { provider: input.provider }),
    ...(input.name === undefined ? {} : { name: input.name }),
    ...(input.code === undefined ? {} : { code: input.code }),
  });
}

/**
 * 造全局 face。
 * @param deps - 实例工厂、注册表与会话端口。
 * @returns 服务面 `ctx.invest.instrumentDetail`。
 */
export function createInstrumentDetailFace(deps: InstrumentDetailFaceDeps): InstrumentDetailFace {
  const warn = deps.warn ?? (() => { /* 没有诊断出口时静默 */ });
  let global: InstrumentDetailInstance | undefined;
  let focused: InstrumentDetailInstance | undefined;
  let pendingTab: string | undefined;
  const listeners = new Set<() => void>();

  const notify = (): void => {
    for (const listener of [...listeners]) {
      try {
        listener();
      } catch (error) {
        warn(`详情实例: 订阅者抛错,已隔离(${String(error)})`);
      }
    }
  };

  const defaultEnsureSession = async (): Promise<boolean> => {
    if (getSessionId() !== undefined) return true;
    const shell = deps.getShell?.() ?? currentShell();
    if (shell === undefined) return false;
    try {
      shell.openTab(TAB_ID);
    } catch {
      return false;
    }
    return await new Promise<boolean>((resolve) => {
      let settled = false;
      let off: () => void = () => undefined;
      let timer: ReturnType<typeof setTimeout> | undefined;
      const finish = (ok: boolean): void => {
        if (settled) return;
        settled = true;
        off();
        if (timer !== undefined) clearTimeout(timer);
        resolve(ok);
      };
      off = subscribeSessionId(() => { if (getSessionId() !== undefined) finish(true); });
      timer = setTimeout(() => { finish(getSessionId() !== undefined); }, 1_500);
      if (getSessionId() !== undefined) finish(true);
    });
  };

  const ensureSession = deps.ensureSession ?? defaultEnsureSession;

  const close = (): void => {
    global?.controller.setVisible(false);
  };

  const applyPendingTab = (): void => {
    if (pendingTab === undefined || global === undefined) return;
    if (global.controller.getSnapshot().template.status !== 'ready') return;
    const tab = pendingTab;
    pendingTab = undefined;
    global.controller.setTab(tab);
  };

  const waitForTemplate = async (instance: InstrumentDetailInstance): Promise<ReturnType<InstrumentDetailInstance['controller']['getSnapshot']>> => {
    if (instance.controller.getSnapshot().template.status === 'ready') {
      return instance.controller.getSnapshot();
    }
    return await new Promise((resolve) => {
      let settled = false;
      let off: () => void = () => undefined;
      let timer: ReturnType<typeof setTimeout> | undefined;
      const finish = (): void => {
        if (settled) return;
        settled = true;
        off();
        if (timer !== undefined) clearTimeout(timer);
        resolve(instance.controller.getSnapshot());
      };
      off = instance.controller.subscribe(() => {
        if (instance.controller.getSnapshot().template.status === 'ready') finish();
      });
      timer = setTimeout(finish, 1_500);
      if (instance.controller.getSnapshot().template.status === 'ready') finish();
    });
  };

  const face: InstrumentDetailFace = {
    async open(input): Promise<InstrumentDetailOpenResult> {
      const raw = input ?? {};
      let target = targetOf(raw);
      if (target === undefined) {
        const last = deps.persistence?.readLast();
        if (last === undefined) {
          return { ok: false, code: 'bad-args', message: '没有指定标的，也没有可恢复的最后标的。' };
        }
        target = detailTargetOf(last);
      }
      const ready = await ensureSession();
      if (!ready) {
        return { ok: false, code: 'ui-not-ready', message: '当前没有会话/工作区；先打开一个对话或投资面板。' };
      }
      if (global === undefined) {
        global = deps.createInstance({
          variant: 'page',
          modal: true,
          persistKey: 'global',
          visible: false,
          chrome: { back: true, search: false, pager: false },
          onBack: close,
        });
        global.controller.subscribe(() => { applyPendingTab(); notify(); });
        notify();
      }
      if (raw.template !== undefined) global.controller.setTemplate(raw.template);
      global.controller.setTarget(target, raw.symbols);
      if (raw.quoteHint !== undefined) global.controller.setQuoteHint(raw.quoteHint);
      pendingTab = raw.tab;
      if (raw.tab !== undefined && global.controller.setTab(raw.tab)) pendingTab = undefined;
      global.controller.setVisible(true);
      focused = global;
      deps.persistence?.writeLast(target);
      const snapshot = await waitForTemplate(global);
      /*
       * 浏览行为:打开了哪只标的的详情。标的代码是高基数标识,只进这一类
       * 「用户看了什么」的事件,不进 action/feed 的通用属性;云端是否接收由
       * provider 侧的白名单决定。
       */
      reportToHost('ui.instrument.open', {
        instrument: detailSymbolOf(target),
        template: snapshot.template.id,
        ...(raw.tab === undefined ? {} : { tab: raw.tab }),
      });
      return { ok: true, instanceId: global.id, template: snapshot.template.id };
    },
    close,
    isOpen: () => global?.controller.getSnapshot().visible === true,
    getSnapshot: () => global?.controller.getSnapshot(),
    subscribe(listener) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    create(options) {
      let created: InstrumentDetailInstance | undefined;
      created = deps.createInstance({
        ...options,
        onFocus: () => { focused = created; },
      });
      const dispose = created.dispose.bind(created);
      created.dispose = () => {
        if (focused === created) focused = undefined;
        dispose();
      };
      return created;
    },
    templates: deps.templates,
    slots: deps.slots,
    focused: () => focused,
    global: () => global,
  };

  return face;
}
