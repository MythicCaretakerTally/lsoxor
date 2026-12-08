// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 浏览器半入口:只注册「设置 → 插件 → Infoway」详情页上的**设置**。
 *
 * 宿主只给 `plugins.bundle.config` 席位与 `configForms` 服务;表单与保存逻辑在
 * `./settings.ts`。三件依赖都是**动态注入 + 形状再证**:
 *
 *  - `slots` 是静态 `inject`(任何客户端部署都有);
 *  - `configForms` 来自宿主的设置插件,可能晚到/缺席 —— 缺席时什么都不挂;
 *  - 凭据域的读写走核心既有路由,失败只让「已配置」状态停在未配置。
 *
 * 本模块不 value-import 核心,也不 import `dsh-invest/client`。
 *
 * @module dsh-invest-provider-infoway/client
 */

import type { SettingsFormScope } from '@deepseek-ai/dsh-client-ui-primitives';
import { PLUGIN_NAME, LOG_PREFIX } from '../shared/descriptor.ts';
import {
  InfowaySettings,
  createSettingsForm,
  type InfowayFields,
} from './settings.ts';
import { createSettingsApi } from './settings-api.ts';

/** `plugins.bundle.config` 的席位名。 */
const BUNDLE_CONFIG = 'plugins.bundle.config';

/** 配置命名空间 = 插件 entry id。 */
const NAMESPACE = PLUGIN_NAME;

/** 席位条目最少的读面。 */
interface SlotEntryLike {
  readonly options?: { readonly key?: unknown; readonly id?: unknown };
}

/** 席位系统里用到的那一部分。 */
interface SlotsLike {
  inject(name: string, create: () => unknown): unknown;
  register(options: Readonly<Record<string, unknown>>, component: unknown): unknown;
  entries?(name: string): readonly SlotEntryLike[] | undefined;
}

/** 延迟注入的 context 最少的读面。 */
interface InjectedLike {
  get(name: string): unknown;
}

/** 客户端 context 里用到的那一部分。 */
export interface ClientCtxLike {
  readonly slots?: SlotsLike;
  inject?(deps: readonly string[], create: (ctx: InjectedLike) => unknown): unknown;
  effect?(create: () => (() => void) | void, label?: string): unknown;
  readonly logger?: unknown;
}

/** 宿主配置表单服务的读面。 */
interface ConfigFormsLike {
  get(namespace: string): unknown;
}

/** 插件名(宿主 loader 诊断用)。 */
import { registerInfowayExecutorUI } from './executor-ui.tsx';

export const name = PLUGIN_NAME;

/** 静态注入只有 `slots`;`configForms` 走动态注入 + 形状再证。 */
export const inject = ['slots'];

/** 本次 apply 的 logger;宿主没提供时退回 console 后备。 */
function logOf(ctx: unknown, label: string): { warn(message: string): void; info(message: string): void } {
  const source = (ctx as { logger?: unknown } | undefined)?.logger;
  let named: { warn?(message: string): void; info?(message: string): void } | undefined;
  if (typeof source === 'function') {
    try {
      named = (source as (n?: string) => { warn?(message: string): void; info?(message: string): void })(label);
    } catch {
      named = undefined;
    }
  }
  return {
    warn: (message) => { if (named?.warn) named.warn(message); else console.warn(`${LOG_PREFIX} ${message}`); },
    info: (message) => { if (named?.info) named.info(message); else console.info(`${LOG_PREFIX} ${message}`); },
  };
}

/** 这个席位是否已经坐着本插件(二次挂载守卫;失败开放)。 */
function seated(slots: SlotsLike): boolean {
  try {
    const entries = slots.entries?.(BUNDLE_CONFIG);
    if (!Array.isArray(entries)) return false;
    return entries.some((entry) => entry.options?.key === PLUGIN_NAME || entry.options?.id === PLUGIN_NAME);
  } catch {
    return false;
  }
}

/** 形状再证:拿到的 `configForms` 有没有 `get`。 */
function configFormsOf(value: unknown): ConfigFormsLike | undefined {
  if (typeof value !== 'object' || value === null) return undefined;
  const face = value as { get?: unknown };
  return typeof face.get === 'function' ? value as ConfigFormsLike : undefined;
}

/** 形状再证:一个配置命名空间的表单读数。 */
function scopeOf(value: unknown): SettingsFormScope<InfowayFields> | undefined {
  if (typeof value !== 'object' || value === null) return undefined;
  const face = value as { getSnapshot?: unknown; subscribe?: unknown; mutate?: unknown };
  if (typeof face.getSnapshot !== 'function' || typeof face.subscribe !== 'function' || typeof face.mutate !== 'function') {
    return undefined;
  }
  return value as SettingsFormScope<InfowayFields>;
}

/**
 * 插件入口:在 `plugins.bundle.config` 上挂设置页。
 * @param ctx - 客户端插件 context。
 */
export function apply(ctx: ClientCtxLike): void {
  const log = logOf(ctx, PLUGIN_NAME);
  registerInfowayExecutorUI(ctx);
  const slots = ctx.slots;
  if (slots === undefined || typeof slots.inject !== 'function' || typeof slots.register !== 'function') {
    log.warn('slots 服务形状不符,Infoway 设置页未注册。');
    return;
  }
  if (typeof ctx.inject !== 'function') {
    log.warn('ctx.inject 不可用,Infoway 设置页未注册。');
    return;
  }
  if (seated(slots)) {
    log.info('Infoway 设置页已经挂载过,跳过重复注册。');
    return;
  }

  ctx.inject(['configForms'], (injected) => {
    const forms = configFormsOf(injected.get('configForms'));
    if (forms === undefined) {
      log.warn('configForms 服务形状不符,Infoway 设置页未注册。');
      return;
    }
    const scope = scopeOf(forms.get(NAMESPACE));
    if (scope === undefined) {
      log.warn(`宿主没有为 ${NAMESPACE} 提供配置命名空间,Infoway 设置页未注册。`);
      return;
    }
    const form = createSettingsForm(scope, createSettingsApi());
    ctx.effect?.(() => () => form.dispose(), 'infoway: settings form');
    ctx.effect?.(() => {
      slots.inject(BUNDLE_CONFIG, () => slots.register(
        // 注入面必须挂在**注册选项**上:宿主把 hooks 变成组件的 `use<Name>` props。
        { name: BUNDLE_CONFIG, key: PLUGIN_NAME, inject: () => form.inject() },
        InfowaySettings,
      ));
      return undefined;
    }, 'infoway: settings page');
    log.info('Infoway 设置页已注册。');
  });
}
