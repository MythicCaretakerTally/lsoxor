// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 会话存储:进程内是唯一真源,携带凭据的会话额外落一份到本地缓存。
 *
 * 两种凭据:
 *  - `bearer`:浏览器 OAuth 回调拿到的 JWE session,直接作为 `Authorization` 发给上游;
 *  - `cookie`:旧的邮箱登录路径(仍有 host 路由与测试),只活在本进程内存里。
 *
 * 只有 bearer 会写盘 —— 它是用户明确在浏览器完成登录后的会话,DSH 重启后应该还在;
 * cookie 不落盘,避免把另一种长期凭据也留在本机。缓存不可用时两者都退化为内存。
 *
 * @module dsh-invest-provider-viben/host/session
 */

import type { CachedSession, VibenCache } from './cache.ts';
import type { VibenUser } from '../shared/wire.ts';

/** 会话凭据。 */
export type HostSessionAuth =
  | { readonly kind: 'bearer'; readonly token: string }
  | { readonly kind: 'cookie'; readonly cookie: string };

/** 一条活着的会话。 */
export interface HostSession {
  readonly auth: HostSessionAuth;
  readonly user: VibenUser;
}

/** 会话存储面。 */
export interface SessionStore {
  get(): HostSession | undefined;
  set(session: HostSession): void;
  clear(): void;
}

/** 把持久会话恢复成存储形状。 */
function restore(saved: CachedSession | undefined): HostSession | undefined {
  if (saved === undefined) return undefined;
  return { auth: { kind: 'bearer', token: saved.token }, user: saved.user };
}

/**
 * 造一个会话存储。
 * @param options - 本地缓存(可缺)与 warn。
 */
export function createSessionStore(options: {
  readonly cache?: VibenCache | undefined;
  readonly warn?: (message: string) => void;
} = {}): SessionStore {
  let current: HostSession | undefined = restore(options.cache?.readSession());
  return {
    get: () => current,
    set(session) {
      current = session;
      if (session.auth.kind === 'bearer') {
        options.cache?.writeSession(session.auth.token, session.user);
      } else {
        // 同一进程里从 bearer 切到 cookie 时,别留下旧 bearer。
        options.cache?.clearSession();
      }
    },
    clear() {
      current = undefined;
      options.cache?.clearSession();
    },
  };
}
