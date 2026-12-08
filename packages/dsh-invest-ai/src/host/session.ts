/**
 * 登录会话:内存是唯一真源,宿主凭据域是持久层。
 *
 * 三种值分开存:
 *  - **API key**(`sk-…`,模型请求用)→ 凭据域的引用 `DSH_INVEST_AI_TOKEN`;
 *  - **refresh token + session id**(续期用)→ 凭据域的记录 `dsh-invest-ai/session`;
 *  - **access token**(15 分钟 JWT)→ 只活在本进程内存,重启后靠 refresh 换。
 *
 * 凭据域缺席时全部退化为内存,并在状态里标 `credentials: 'memory'`;本包不往
 * workspace 写任何明文。
 *
 * @module dsh-invest-ai/host/session
 */

import { API_KEY_REF, SESSION_RECORD_KEY } from '../shared/descriptor.ts';
import type { AiUser } from '../shared/wire.ts';

/** 凭据域里那条记录的 payload。 */
export interface StoredSession {
  readonly refreshToken: string;
  readonly sessionId?: string;
  readonly accessToken?: string;
  readonly accessExpiresAt?: number;
  readonly user?: AiUser;
}

/** 会话快照(内存)。 */
export interface SessionState {
  readonly apiKey?: string;
  readonly refreshToken?: string;
  readonly sessionId?: string;
  readonly accessToken?: string;
  readonly accessExpiresAt?: number;
  readonly user?: AiUser;
}

/** 凭据域的最小面(结构重述,不 value-import DSH)。 */
export interface CredentialsLike {
  resolve?(ref: string): Promise<{ value: string } | undefined>;
  set?(ref: string, value: string): Promise<void>;
  unset?(ref: string): Promise<void>;
  readRecord?(key: string): Promise<unknown>;
  modifyRecord?(
    key: string,
    mutate: (current: unknown) => Promise<unknown>,
  ): Promise<unknown>;
  deleteRecord?(key: string): Promise<void>;
}

/** 会话存储面。 */
export interface SessionStore {
  attach(face: CredentialsLike | undefined): void;
  /** 从凭据域恢复一次;重复调用是幂等的。 */
  load(): Promise<void>;
  get(): SessionState;
  set(next: SessionState): Promise<void>;
  patch(next: Partial<SessionState>): Promise<void>;
  clear(): Promise<void>;
  /** 当前凭据落点。 */
  mode(): 'host' | 'memory';
  /** 只返回后四位,给界面说明「已配置」。 */
  keyLast4(): string | undefined;
  subscribe(listener: () => void): () => void;
}

/** 把未知值收窄成普通对象。 */
function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null;
}

/** 读一个非空字符串。 */
function textOf(value: unknown): string | undefined {
  return typeof value === 'string' && value !== '' ? value : undefined;
}

/** 读一个有限数字。 */
function numberOf(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

/** 读一条凭据记录的 payload。 */
function payloadOf(record: unknown): StoredSession | undefined {
  const outer = asRecord(record);
  if (outer === null) return undefined;
  const payload = asRecord(outer['payload']);
  if (payload === null) return undefined;
  const refreshToken = textOf(payload['refreshToken']);
  if (refreshToken === undefined) return undefined;
  return {
    refreshToken,
    ...(textOf(payload['sessionId']) === undefined ? {} : { sessionId: textOf(payload['sessionId'])! }),
    ...(textOf(payload['accessToken']) === undefined ? {} : { accessToken: textOf(payload['accessToken'])! }),
    ...(numberOf(payload['accessExpiresAt']) === undefined ? {} : { accessExpiresAt: numberOf(payload['accessExpiresAt'])! }),
    ...(asRecord(payload['user']) === null ? {} : { user: payload['user'] as unknown as AiUser }),
  };
}

/** 造一个会话存储。 */
export function createSessionStore(): SessionStore {
  let face: CredentialsLike | undefined;
  let state: SessionState = {};
  let loaded = false;
  const listeners = new Set<() => void>();

  const notify = (): void => {
    for (const listener of [...listeners]) {
      try {
        listener();
      } catch {
        /* 订阅者抛错不影响会话 */
      }
    }
  };

  const write = async (next: SessionState): Promise<void> => {
    state = next;
    notify();
    const current = face;
    if (current === undefined) return;
    try {
      if (next.apiKey === undefined) await current.unset?.(API_KEY_REF);
      else await current.set?.(API_KEY_REF, next.apiKey);
      const payload: StoredSession | undefined = next.refreshToken === undefined
        ? undefined
        : {
          refreshToken: next.refreshToken,
          ...(next.sessionId === undefined ? {} : { sessionId: next.sessionId }),
          ...(next.accessToken === undefined ? {} : { accessToken: next.accessToken }),
          ...(next.accessExpiresAt === undefined ? {} : { accessExpiresAt: next.accessExpiresAt }),
          ...(next.user === undefined ? {} : { user: next.user }),
        };
      if (payload === undefined) {
        await current.deleteRecord?.(SESSION_RECORD_KEY);
      } else {
        await current.modifyRecord?.(SESSION_RECORD_KEY, async () => ({
          kind: 'grant',
          payload,
        }));
      }
    } catch {
      /* 凭据域写失败不改变内存会话;下一次登录会再试 */
    }
  };

  const load = async (): Promise<void> => {
    const current = face;
    if (current === undefined) return;
    try {
      const [key, record] = await Promise.all([
        current.resolve?.(API_KEY_REF),
        current.readRecord?.(SESSION_RECORD_KEY),
      ]);
      const payload = payloadOf(record);
      state = {
        ...(key?.value === undefined || key.value === '' ? {} : { apiKey: key.value }),
        ...(payload === undefined ? {} : payload),
      };
      notify();
    } catch {
      /* 读失败按未登录处理,但不清盘 */
    }
  };

  return {
    attach(next) {
      face = next;
      if (next !== undefined && !loaded) {
        loaded = true;
        void load();
      }
    },
    load,
    get: () => state,
    async set(next) {
      await write(next);
    },
    async patch(next) {
      await write({ ...state, ...next });
    },
    async clear() {
      await write({});
    },
    mode: () => (face === undefined ? 'memory' : 'host'),
    keyLast4() {
      const key = state.apiKey;
      return key === undefined || key.length < 4 ? undefined : key.slice(-4);
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
  };
}
