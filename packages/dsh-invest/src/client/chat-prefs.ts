// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 执行会话对话页显示偏好的浏览器落盘（`localStorage`）。
 *
 * 键是全局一份，不按 session 分片；`v1` 让下次换 payload 形状时能干净地换键。
 * 读/写各自 try/catch：隐私模式连读都可能抛，读不到就默认、写不进不假装成功。
 *
 * @module dsh-invest/client/chat-prefs
 */

import { normalizeChatDisplayPrefs, type ChatDisplayPrefs } from '../shared/chat-prefs.ts';

/** 全局对话显示偏好的 localStorage 键。 */
export const CHAT_DISPLAY_PREFS_KEY = 'dsh-invest:chat-prefs:v1';

/** 一次读取的结果。`available: false` 表示这个浏览器不让我们读/写存储。 */
export interface ChatDisplayPrefsRead {
  readonly prefs: ChatDisplayPrefs;
  readonly available: boolean;
}

/**
 * 读对话显示偏好。
 * @returns 归一后的偏好与存储是否可用。
 */
export function readChatDisplayPrefs(): ChatDisplayPrefsRead {
  let storage: Storage;
  try {
    storage = globalThis.localStorage;
  } catch {
    return { prefs: normalizeChatDisplayPrefs(undefined), available: false };
  }
  if (storage === undefined) return { prefs: normalizeChatDisplayPrefs(undefined), available: false };
  try {
    const raw = storage.getItem(CHAT_DISPLAY_PREFS_KEY);
    if (raw === null || raw === '') return { prefs: normalizeChatDisplayPrefs(undefined), available: true };
    return { prefs: normalizeChatDisplayPrefs(JSON.parse(raw)), available: true };
  } catch {
    /* getItem 抛或 JSON 坏了：写一次探针区分「存储不可用」与「值坏了」。 */
    try {
      storage.setItem(`${CHAT_DISPLAY_PREFS_KEY}:probe`, '1');
      storage.removeItem(`${CHAT_DISPLAY_PREFS_KEY}:probe`);
      return { prefs: normalizeChatDisplayPrefs(undefined), available: true };
    } catch {
      return { prefs: normalizeChatDisplayPrefs(undefined), available: false };
    }
  }
}

/**
 * 写对话显示偏好。
 * @param prefs - 完整偏好。
 * @returns 是否真的写进去了。
 */
export function writeChatDisplayPrefs(prefs: ChatDisplayPrefs): boolean {
  try {
    globalThis.localStorage.setItem(CHAT_DISPLAY_PREFS_KEY, JSON.stringify(prefs));
    return true;
  } catch {
    return false;
  }
}
