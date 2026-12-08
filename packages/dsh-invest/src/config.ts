/**
 * host 半的入口配置:loader 行的 `config:` 块,同时是 Plugins 页那张表单的真源。
 *
 * ## 为什么一份 schema 能管两件事
 *
 * `Config` 被**两个消费者**读同一份:
 *  1. cordis 在 `apply` 之前用它的 Standard Schema 面校验 loader 行的 `config:`;
 *  2. harness 的 Config-form 生成器从同一份 schema 派生出 Plugins 页的实时表单
 *     (**只渲染 volatile 字段**;非 volatile 的观测开关因此不出现在表单里)。
 *
 * 所以「界面上能改什么」与「宿主会接受什么」不可能漂移 —— 它们本来就是同一个对象。
 *
 * ## `.volatile()` 与 `.loose()`
 *
 *  · `.volatile()` 标记**可在线上改**:偏好提交时不需要重挂插件(而 `config:` 里的
 *    普通字段在改动时会重挂 entry,因为 fold 在 `apply` 时就读了它们)。用户偏好
 *    (`panelSwitch` / `pinToSidebar`)是 volatile;观测开关(`logLevel` /
 *    `telemetry` / `otlpEndpoint`)是**部署方**字段,刻意非 volatile。
 *  · `.loose()` 让一个**过期的持久化值降级为默认值**而不是让整个 entry 校验失败。
 *    用户上一次存的 `panelSwitch: 'never'` 不该让插件加载不起来。
 *
 * 两个修饰符都是**特征探测**后再调(见 {@link volatileField}):这样同一份产物
 * 也能装在一个还没有 `.volatile()` 的 schemastery 上 —— 偏好退化为不可在线编辑,
 * 但插件照常加载。
 *
 * ## volatile 字段解析出来不是普通值
 *
 * 这是最容易踩的一点:`.volatile()` 字段解析后是一个 **cosmokit `Volatile` 引用**
 * (接口只有一个 `get()`),不是 `'show'` 这样的字符串。想读它的当前值必须
 * `get()` —— 直接读会得到 `{}`,而 `.loose()` 又会把它当成不认识的值降级成默认,
 * 于是「配置明明写了 hide,界面却还是 show」。
 * 见 {@link currentValue} 与 `tests/host/config.spec.ts`。
 * @module dsh-invest/config
 */

import z from '@deepseek-ai/schemastery';
import {
  COLOR_SCHEMES,
  DEFAULT_PREFS,
  EXTERNAL_LINK_OPENING,
  PANEL_SWITCH,
  type InvestPrefs,
} from './shared/prefs.ts';
import {
  DEFAULT_OBSERVABILITY,
  LOG_LEVELS,
  TELEMETRY_MODES,
  type ObservabilityField,
} from './shared/observability.ts';
import {
  DEFAULT_SCENE_SELECTION,
  SCENE_SELECTION_MODES,
  type SceneSelectionMode,
} from './shared/invest/scene.ts';
import {
  DEFAULT_UPDATE_CHANNEL,
  UPDATE_CHANNELS,
  type UpdateChannel,
} from './shared/update.ts';

export type { InvestPrefs, PanelSwitch, SettingsField } from './shared/prefs.ts';
export type { ObservabilityField } from './shared/observability.ts';

/**
 * 只出现在**插件详情页**表单里的字段(不参与客户端偏好 store)。
 *
 * `injectInvestAction` 控制是否把 `invest_action` 注册给 agent:它属于
 * 「本插件向宿主提供什么」,不是界面偏好,所以不塞进 `PREF_FIELDS` ——
 * 客户端设置卡片消费的是后者,而这个开关由 harness 从 schema 自动生成。
 */
export const AGENT_FIELDS = ['injectInvestAction'] as const;

/** 插件详情页字段名联合。 */
export type AgentField = (typeof AGENT_FIELDS)[number];

/** 插件详情页字段的默认值。 */
export const DEFAULT_AGENT_FIELDS: Readonly<Record<AgentField, boolean>> = {
  injectInvestAction: true,
};

/**
 * 在宿主真的提供 `.volatile()` 时标上它,否则原样返回。
 *
 * harness 的 Config-form 生成器只服务 volatile 字段;一个更老的 schemastery 没有
 * 这个修饰符,那时字段仍然能被 `config:` 校验,只是不出现在表单里。
 * @param field - 待标记的字段 schema。
 * @returns 标好(或原样)的字段 schema。
 */
export function volatileField<S extends z>(field: S): S {
  const volatile = (field as unknown as { volatile?: () => S }).volatile;
  return typeof volatile === 'function' ? volatile.call(field) : field;
}

/**
 * 入口配置 schema。
 *
 * 字段名只能逐个写出来(schemastery 要一个字面量字典),所以「与
 * {@link PREF_FIELDS} 一致」这件事靠**测试**守,而不是靠眼睛:
 * `tests/host/config.spec.ts` 逐项比对字段名与顺序。改名时漏改一边,测试当场红。
 */
export const Config = z.object({
  /*
   * 涨跌配色。枚举字段在插件详情页的自动表单里是原生 select,而我们自己的
   * `plugins.bundle.config` 卡片把它画成宿主 Menu —— 后者才是用户实际看到的控件
   * (见 components/settings-card.tsx)。字段本身必须留在 schema 里:持久化、校验
   * 与在线改都走这条命名空间。
   */
  colorScheme: volatileField(
    z.union(COLOR_SCHEMES).default(DEFAULT_PREFS.colorScheme).loose(),
  ),
  // `.loose()` 在 `.default()` 之后:先有默认值,再允许过期值降级到它。
  panelSwitch: volatileField(z.union(PANEL_SWITCH).default(DEFAULT_PREFS.panelSwitch).loose()),
  /*
   * 布尔字段同样 `loose`:过期/敌意的值(手改过的 profile、旧版本留下的字符串)
   * 降级成默认值,而不是让整条 entry 校验失败 —— 界面上少一个入口远好过插件不加载。
   */
  pinToSidebar: volatileField(z.boolean().default(DEFAULT_PREFS.pinToSidebar).loose()),
  /*
   * 外部链接往哪开。枚举值与偏好卡片的两项一一对应;默认 `browser` 保持改造前
   * 的行为,所以升级后点链接不会有任何变化,要留在应用里得自己打开。
   */
  externalLinkOpening: volatileField(
    z.union(EXTERNAL_LINK_OPENING).default(DEFAULT_PREFS.externalLinkOpening).loose(),
  ),
  /*
   * 插件更新通道。默认 `latest`;候选版走 `next`。两个名字就是 npm dist-tag。
   * 界面在「设置 → 关于」里改(不需要重挂 entry),宿主每次检查现读当前值。
   */
  updateChannel: volatileField(
    z.union(UPDATE_CHANNELS).default(DEFAULT_PREFS.updateChannel).loose(),
  ),
  /*
   * 体验改善计划。默认开,与引入开关前的收集行为一致。
   * 关掉后停止产生遥测事件与外发(本地事件文件、云端上报、provider 云 trace),
   * 但本机运行日志与 client.log 照写。
   */
  experienceImprovement: volatileField(
    z.boolean()
      .default(DEFAULT_PREFS.experienceImprovement)
      .loose()
      .description('只收集崩溃、渲染错误、卡顿、卡死、无响应与恶性 bug 等故障信息；不含账户、持仓、密钥或对话内容。'),
  ),
  /*
   * agent 面向的唯一工具开关:插件详情页的通用 Config 表单会把它画成开关。
   * 默认保持旧行为(注册),关掉后 agent 不再拿到 invest_action;界面侧
   * (`/dsh-invest/*` 与右栏)完全不受影响。
   */
  injectInvestAction: volatileField(
    z.boolean()
      .default(DEFAULT_AGENT_FIELDS.injectInvestAction)
      .loose()
      .description('向 agent 注册 invest_action 工具；关闭后 agent 不能调用投资动作，界面功能不受影响。'),
  ),
  /*
   * 观测层开关。**刻意非 volatile**:宿主的 Config-form 只渲染 volatile 字段,
   * 所以它们不出现在 Plugins 表单里;部署方从 cordis.yml 配置,改一次重挂一次
   * entry,`apply` 因此每次读到的都是当前值。
   * `.loose()` 仍生效:一个过期的级别/模式降级为默认,而不是让插件加载失败。
   */
  logLevel: z.union(LOG_LEVELS).default(DEFAULT_OBSERVABILITY.logLevel).loose(),
  telemetry: z.union(TELEMETRY_MODES).default(DEFAULT_OBSERVABILITY.telemetry).loose(),
  otlpEndpoint: z.string().default(DEFAULT_OBSERVABILITY.otlpEndpoint).loose(),
  /*
   * 场景选择保险丝。与观测开关同类：**刻意非 volatile**，只从 cordis.yml 配置。
   * `declared` = 只按应用声明的先验顺序取第一个，不探测/不熔断/不回退。
   */
  sceneSelection: z.union(SCENE_SELECTION_MODES).default(DEFAULT_SCENE_SELECTION).loose(),
  /*
   * 启动恢复开关。**刻意非 volatile**：它决定宿主首次接触工作区时是否接管 running
   * 会话，只从 cordis.yml 配置，默认关闭（spec §02.3 / §12）。
   */
  restoreOnBoot: z.boolean().default(false).loose()
    .description('宿主启动后自动接管 running 的执行会话；关闭时只在打开页面时恢复。'),
});

/**
 * loader 行 `config:` 块传入的形状。
 *
 * 字段声明为 `unknown` 而不是 `PanelSwitch`:`.volatile()` 字段解析出来是
 * `Volatile` 引用,不是字符串 —— 由 {@link currentValue} 统一取当前值。
 */
export type ConfigInput = Partial<Record<
  keyof InvestPrefs | ObservabilityField | AgentField | 'sceneSelection' | 'restoreOnBoot',
  unknown
>>;

/**
 * 从 host 侧配置里读出一项偏好的**当前值**。
 *
 * `.volatile()` 字段解析出来是一个 **cosmokit 的 `Volatile` 引用**。这是刻意的:
 * 偏好可以在线改而不重挂插件,所以持有者拿到的是一条**稳定引用**,harness 把新值
 * `updateVolatile` 进去。于是每次 `get()` 都读到现在生效的值 —— 这正是健康检查
 * 想要的东西(它也顺带证明了线上改动能被 Host 侧看到)。
 *
 * 特征探测(而不是 `instanceof`):一个还没有 `.volatile()` 的 schemastery 会把
 * 字段解析成普通值,那时直接返回它。两条路径都通向「当前值」,所以
 * {@link volatileField} 的开关不会改变这里的语义。
 * @param field - 配置字段(可能是 `Volatile` 引用,也可能是普通值)。
 * @returns 当前值;引用读不出来时返回 undefined。
 */
function currentValue(field: unknown): unknown {
  if (typeof field !== 'object' || field === null) return field;
  const get = (field as { get?: unknown }).get;
  if (typeof get !== 'function') return field;
  try {
    return (get as () => unknown).call(field);
  } catch {
    return undefined;
  }
}

/**
 * 插件更新通道。
 *
 * 只认两个字面量:一个过期的持久化值(包括上一版用过的 `stable`)降级为 `latest`,
 * 而不是让检查停摆 —— 停在 `latest` 最多是晚一点看到候选版。
 * @param config - 入口配置(可能为空)。
 * @returns `latest` 或 `next`。
 */
export function resolveUpdateChannel(config: ConfigInput | undefined): UpdateChannel {
  const value = currentValue(config?.updateChannel);
  return value === 'next' ? 'next' : DEFAULT_UPDATE_CHANNEL;
}

/**
 * 场景选择保险丝：`declared` = 只按先验顺序取第一个（旧行为）。
 * @param config - 入口配置（可能为空）。
 * @returns `auto` 或 `declared`；不认识的值退回默认。
 */
export function resolveRestoreOnBoot(config: ConfigInput | undefined): boolean {
  return config?.restoreOnBoot === true;
}

export function resolveSceneSelection(config: ConfigInput | undefined): SceneSelectionMode {
  const value = currentValue(config?.sceneSelection);
  return value === 'declared' ? 'declared' : DEFAULT_SCENE_SELECTION;
}

/**
 * 是否向 agent 注册 `invest_action`。
 *
 * 只认实际的布尔值:`undefined` / 旧版本的畸形值都退回默认(开启),这样升级
 * 不会悄悄把 agent 的入口摘掉;要关就明确写 `false`。
 * @param config - 入口配置(可能为空)。
 * @returns 当前开关值。
 */
export function resolveInjectInvestAction(config: ConfigInput | undefined): boolean {
  const value = currentValue(config?.injectInvestAction);
  return typeof value === 'boolean' ? value : DEFAULT_AGENT_FIELDS.injectInvestAction;
}

/**
 * 用户是否加入体验改善计划。
 *
 * 只认实际的布尔值:旧配置里没有这个字段时退回默认(开启),升级不会悄悄改变
 * 收集范围;要退出就明确写 `false`。
 * @param config - 入口配置(可能为空)。
 * @returns 当前开关值。
 */
export function resolveExperienceImprovement(config: ConfigInput | undefined): boolean {
  const value = currentValue(config?.experienceImprovement);
  return typeof value === 'boolean' ? value : DEFAULT_PREFS.experienceImprovement;
}

/**
 * 把任意入口配置解析成一份可用的偏好。
 *
 * 判据写在**我们自己的代码里**而不是依赖 schema 的推导类型:schema 已经被
 * {@link Config} 校验过一遍,这里再按「认识的值就用、不认识就退回默认」收窄一次。
 * 两次收窄不是重复 —— 前一次(`.loose()`)保证 entry 不会因为坏值加载失败,
 * 后一次保证 {@link DEFAULT_PREFS} 是唯一的兜底来源。
 * @param config - 入口配置(可能为空)。
 * @returns 解析后的偏好。
 */
export function resolvePrefs(config: ConfigInput | undefined): InvestPrefs {
  const panelSwitch = currentValue(config?.panelSwitch);
  const pinToSidebar = currentValue(config?.pinToSidebar);
  const colorScheme = currentValue(config?.colorScheme);
  const externalLinkOpening = currentValue(config?.externalLinkOpening);
  return {
    colorScheme: colorScheme === 'intl' ? 'intl' : DEFAULT_PREFS.colorScheme,
    externalLinkOpening: externalLinkOpening === 'in-app' ? 'in-app' : DEFAULT_PREFS.externalLinkOpening,
    updateChannel: resolveUpdateChannel(config),
    experienceImprovement: resolveExperienceImprovement(config),
    panelSwitch: panelSwitch === 'ask' ? 'ask' : DEFAULT_PREFS.panelSwitch,
    /*
     * 布尔值只认 `false`:schema 已经用过 `.loose()`,这里再收窄一次是同一
     * 条「兜底只来自 DEFAULT_PREFS」—— 一个 `undefined`/字符串不该被当成关闭。
     */
    pinToSidebar: typeof pinToSidebar === 'boolean' ? pinToSidebar : DEFAULT_PREFS.pinToSidebar,
  };
}
