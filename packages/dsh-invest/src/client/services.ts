// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 宿主服务的读取与形状再证。
 *
 * 这里每个函数都遵守同一条纪律:**声明过的面不等于存在的面**。类型是我们自己
 * 重述的(见 `types.ts`),宿主演进后它们会失真,所以每个面在使用点再证一次形状,
 * 证不过就当作「没有这个能力」——而不是让一个属性访问把整条启动链带下去。
 * @module dsh-invest/client/services
 */

import type { ClientCtx, ConfigFormsFace, LocaleFace, SidebarRightTabsLike, SlotsLike } from './types.ts';

/**
 * 把未知值收窄成普通对象(数组不算)。
 * @param value - 待收窄的值。
 * @returns 普通对象,或 null。
 */
export function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null;
}

/**
 * 这一页的席位账本里是否已经坐着 `name` 席位上的 `id`。
 *
 * ## 为什么需要它(cordis/DSH 的一个真实失效模式)
 *
 * client-plugin runner 会为**每一次**注册强制分配一个新的 shadowing priority,
 * 于是席位注册表里「同 id 去重」的守卫在**跨两次挂载**时永远不触发。两次挂载
 * 会让每个席位被画两遍 —— 界面上是重复的 tab 与重复的正文。
 *
 * 判据刻意读**原始账本**(会话头部渲染的就是这个视图):坐在账本里的条目就是
 * 宿主真的会画的条目,那正是第二次挂载不该再加的东西。命中 `options.id` 或
 * `options.key` 都算 —— 列表席位用 `id`,keyed 席位(本插件的正文席位)用 `key`。
 *
 * **失败开放**:面缺失、形状不符、或账本里是敌意对象时都返回 false,于是挂载继续 ——
 * 一次探测失误绝不该让一个本来能用的部署变成空白。
 * @param ctx - 客户端 context。
 * @param name - 席位名。
 * @param id - 注册用的 id 或 key。
 * @returns 已经坐着时为 true。
 */
export function entrySeated(ctx: ClientCtx, name: string, id: string): boolean {
  try {
    const entries = ctx.slots?.entries?.(name);
    if (!Array.isArray(entries)) return false;
    for (const entry of entries) {
      const options = asRecord(asRecord(entry)?.options);
      if (options === null) continue;
      if (options.id === id || options.key === id) return true;
    }
    return false;
  } catch {
    return false;
  }
}

/**
 * tab 类型是否已经在宿主的注册表里。
 *
 * **为什么不能只看 {@link entrySeated}**:类型与正文是**两条账本**。类型坐在
 * `SidebarRightTabRegistry.ids` 里,正文坐在 `sidebar.right.pane.tab` 席位里,
 * 而那个席位是宿主的 keyed 会话席位 —— 声明塌掉时条目会整席消失、类型却留在原处。
 * 在这个窗口里再挂一次,只探席位就会漏掉「类型其实还在」,`register` 随即抛
 * `tab type id "…" is already registered`,异常穿出延迟注入,整条挂载链断掉。
 *
 * 探的是注册表的公开读面 `entries()`(只在册的类型)。失败开放与
 * {@link entrySeated} 同一条:面缺失、形状不符或抛错都判为「不在册」,
 * 于是放行 —— 真撞上重复时由调用处的 try/catch 兜底,没有一次探测失误
 * 该让本来能用的部署变空白。
 * @param tabs - 宿主的 tab 类型注册表。
 * @param id - 类型的注册 id(本插件等于包名)。
 * @returns 已经注册时为 true。
 */
export function tabTypeSeated(tabs: SidebarRightTabsLike, id: string): boolean {
  try {
    const entries = tabs.entries?.();
    if (!Array.isArray(entries)) return false;
    for (const entry of entries) {
      if (asRecord(entry)?.id === id) return true;
    }
    return false;
  } catch {
    return false;
  }
}

/**
 * 把一个**延迟注入拿到的值**再证成语言服务面。
 * @param value - `injected.get('locale')` 的返回值。
 * @returns 可用的语言面,或 undefined。
 */
export function localeFaceOf(value: unknown): LocaleFace | undefined {
  const face = asRecord(value);
  if (face === null) return undefined;
  if (typeof face.register !== 'function') return undefined;
  if (typeof face.bind !== 'function') return undefined;
  if (typeof face.getSnapshot !== 'function') return undefined;
  if (typeof face.subscribe !== 'function') return undefined;
  return value as LocaleFace;
}

/**
 * 把一个**延迟注入拿到的值**再证成 `configForms` 服务面。
 * @param value - `injected.get('configForms')` 的返回值。
 * @returns 可用的 configForms 面,或 undefined。
 */
export function configFormsFaceOf(value: unknown): ConfigFormsFace | undefined {
  const face = asRecord(value);
  if (face === null) return undefined;
  if (typeof face.get !== 'function' || typeof face.whileServed !== 'function') return undefined;
  return value as ConfigFormsFace;
}

/**
 * 取出席位系统,并再证它的形状。
 *
 * 走静态 `inject` 里的 `slots`,所以这是**合法**的属性访问(cordis 只允许访问
 * 已声明的服务属性)。
 * @param ctx - 客户端 context。
 * @returns 可用的席位面,或 undefined。
 */
export function slotsOf(ctx: ClientCtx): SlotsLike | undefined {
  const slots = ctx.slots;
  if (slots === undefined) return undefined;
  if (typeof slots.inject !== 'function' || typeof slots.register !== 'function') return undefined;
  return slots;
}
