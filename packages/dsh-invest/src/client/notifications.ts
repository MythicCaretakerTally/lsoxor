// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 插件级通知:一个 toaster,挂在 `shell.overlay` 的席位上。
 *
 * 宿主没有通知服务,只有 `shell.overlay` 这个通用浮层席位;宿主自己的 `Toast`
 * 是单条横幅,没有堆叠与关闭。这里保留插件自己的 store 与 React 宿主,表面按
 * 宿主 Toast 的令牌与尺寸做,位置留在右下角(见 docs/superpowers/specs/
 * 2026-12-02-host-toast-notifications-design.md)。
 *
 * 为什么不是图表页自己建:失败发生在切走 tab 之后也要看得见。
 *
 * @module dsh-invest/client/notifications
 */

/** 通知类型。 */
export type ToastKind = 'info' | 'success' | 'error';

/** 一条通知。`id` 相同表示「同一个事情的后续」,原地更新而不是再叠一张。 */
export interface ToastRequest {
  readonly title: string;
  readonly kind?: ToastKind;
  readonly description?: string;
  /** 毫秒;缺省 4000。`Infinity` 表示不自动消失。 */
  readonly duration?: number;
  readonly id?: string;
}

/** store 里的一条通知。 */
export interface ToastItem {
  readonly id: string;
  readonly kind: ToastKind;
  readonly title: string;
  readonly description?: string;
  readonly duration: number;
}

/** 同时可见的条数;第 4 条挤掉最早的一条。 */
const MAX_VISIBLE = 3;
const DEFAULT_DURATION = 4000;

let items: readonly ToastItem[] = [];
let sequence = 0;
const timers = new Map<string, ReturnType<typeof setTimeout>>();
const listeners = new Set<() => void>();

function publish(next: readonly ToastItem[]): void {
  items = next;
  for (const listener of listeners) listener();
}

/** 订阅通知列表。 */
export function subscribeToasts(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

/** 当前通知列表;没有变化时返回同一个引用。 */
export function currentToasts(): readonly ToastItem[] {
  return items;
}

function clearTimer(id: string): void {
  const timer = timers.get(id);
  if (timer === undefined) return;
  clearTimeout(timer);
  timers.delete(id);
}

function remove(id: string): void {
  clearTimer(id);
  if (!items.some((one) => one.id === id)) return;
  publish(items.filter((one) => one.id !== id));
}

function schedule(item: ToastItem): void {
  clearTimer(item.id);
  if (!Number.isFinite(item.duration)) return;
  timers.set(item.id, setTimeout(() => { remove(item.id); }, item.duration));
}

/** 发一条通知。 */
export function showToast(request: ToastRequest): void {
  const id = request.id ?? `toast-${String(++sequence)}`;
  const item: ToastItem = {
    id,
    kind: request.kind ?? 'info',
    title: request.title,
    ...(request.description === undefined ? {} : { description: request.description }),
    duration: request.duration ?? DEFAULT_DURATION,
  };
  const existing = items.findIndex((one) => one.id === id);
  if (existing >= 0) {
    publish(items.map((one) => (one.id === id ? item : one)));
    schedule(item);
    return;
  }
  let next = [...items, item];
  while (next.length > MAX_VISIBLE) {
    const oldest = next[0]!;
    clearTimer(oldest.id);
    next = next.slice(1);
  }
  publish(next);
  schedule(item);
}

/** 关掉一条按 id 发出去的通知(例如那次失败已经自愈)。 */
export function dismissToast(id: string): void {
  remove(id);
}

/**
 * 标的详情页的 `ctx.toast` 落到同一面。
 * 一条 id:详情页的失败通常成串出现(取数 + 补数据),不该一人一张卡。
 */
export function showDetailToast(message: string, kind: 'info' | 'success' | 'error' = 'info'): void {
  showToast({
    kind,
    title: message,
    duration: kind === 'error' ? 6000 : 4000,
    id: 'detail',
  });
}

/** 清空并停掉全部计时器;宿主卸载时调用。 */
export function clearToasts(): void {
  for (const timer of timers.values()) clearTimeout(timer);
  timers.clear();
  if (items.length > 0) publish([]);
}
