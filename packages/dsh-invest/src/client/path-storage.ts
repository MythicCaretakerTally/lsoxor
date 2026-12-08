// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 「这个 agent session 上次停在哪个一级页面」的浏览器落盘。
 *
 * 与导航偏好（`dsh-invest:nav:v1`）同一层：这是「我这次怎么看」，丢了不致命。
 * 键名带 `v1`，以后换形状时换键而不是猜旧 JSON。
 *
 * **按 agent session 分片**：工作区 A 的会话 a 记的是 A 里的页面；切到工作区 B
 * 的会话 b 时必须读 b 自己那份，否则会把 a 的页面（例如策略页里某条执行会话）
 * 恢复进 B 的壳 —— 壳路由是全局的，B 的工作区根却找不到 A 的执行会话文件。
 *
 * 没有会话 id 时退回无后缀的旧键（旧宿主/服务晚到），有 id 的会话不读兜底键，
 * 所以不会跨会话串。
 *
 * 三处访问都包 try/catch：隐私模式下连读都可能抛 `SecurityError`。读不到就按
 * 「没有记录」处理，落点回导航第一项；写不进去也不该让切页失败。
 *
 * @module dsh-invest/client/path-storage
 */

import { sessionScopedKey } from './session-key.ts';

/** 上次路径的 localStorage 键（无会话时的兜底键；有会话时再加 `:<sessionId>`）。 */
export const PATH_STORAGE_KEY = 'dsh-invest:path:v1';

/**
 * 某个 agent session 的路径键。
 * @param sessionId - agent session id；缺席时为兜底键。
 * @returns localStorage 键。
 */
export function pathStorageKey(sessionId?: string): string {
  return sessionScopedKey(PATH_STORAGE_KEY, sessionId);
}

/**
 * 读某个 agent session 上次的页面路径。
 * @param sessionId - agent session id；缺席时读兜底键。
 * @returns 非空路径；没有记录或存储不可用时 undefined。
 */
export function readLastPath(sessionId?: string): string | undefined {
  try {
    const raw = globalThis.localStorage?.getItem(pathStorageKey(sessionId));
    return typeof raw === 'string' && raw.trim() !== '' ? raw : undefined;
  } catch {
    return undefined;
  }
}

/**
 * 记住某个 agent session 当前页面路径。
 * @param path - 页面 id（同时是路由路径）。
 * @param sessionId - agent session id；缺席时写兜底键。
 */
export function writeLastPath(path: string, sessionId?: string): void {
  try {
    globalThis.localStorage?.setItem(pathStorageKey(sessionId), path);
  } catch {
    // 写不进去只影响「下次打开停在哪」，不该打断切页。
  }
}
