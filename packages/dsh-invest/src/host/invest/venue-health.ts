// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 按 venue 记「最近一次读上游成功/失败」。
 *
 * 只记最近一次，不记历史、不落盘：这是界面上一行状态，不是账本。键是 venue
 * id，数量由注册面决定（有界）；provider 撤销时由调用方 `forget` 掉，避免重装后
 * 还挂着上一份的错误。
 *
 * 失败信息来自 provider 自己抛的错（`describeError`），截断到 400 字：它会被送到
 * 浏览器，不该因为一条超长上游响应把响应撑大。密钥不进错误信息是 provider 的纪律
 * （见 AGENTS「日志与遥测」），这里再做一次长度上限。
 *
 * @module dsh-invest/host/invest/venue-health
 */

import { describeError } from '../../shared/errors.ts';

/** 一条 venue 的最近记录。 */
export interface VenueHealthRecord {
  /** 最近一次成功的时间（epoch ms）。 */
  readonly lastSuccess?: number;
  /** 最近一次失败。 */
  readonly lastError?: {
    readonly at: number;
    readonly message: string;
  };
}

/** 读路径记录口（`projectVenue` 用）。 */
export interface VenueReadHooks {
  success?(venue: string): void;
  failure?(venue: string, error: unknown): void;
}

/** 账本。 */
export interface VenueHealth {
  success(venue: string): void;
  failure(venue: string, error: unknown): void;
  snapshot(): Readonly<Record<string, VenueHealthRecord>>;
  forget(venue: string): void;
}

/** 错误信息上限：够看清原因，又不至于把整段 HTML 塞进状态表。 */
const MAX_MESSAGE = 400;

/**
 * 造一个账本。
 * @param now - 时钟（测试注入）。
 * @returns 账本。
 */
export function createVenueHealth(now: () => number = () => Date.now()): VenueHealth {
  const records = new Map<string, { lastSuccess?: number; lastError?: { at: number; message: string } }>();
  const bucket = (venue: string): { lastSuccess?: number; lastError?: { at: number; message: string } } => {
    const existing = records.get(venue);
    if (existing !== undefined) return existing;
    const created: { lastSuccess?: number; lastError?: { at: number; message: string } } = {};
    records.set(venue, created);
    return created;
  };
  return {
    success(venue) {
      bucket(venue).lastSuccess = now();
    },
    failure(venue, error) {
      const message = describeError(error);
      bucket(venue).lastError = {
        at: now(),
        message: message.length > MAX_MESSAGE ? `${message.slice(0, MAX_MESSAGE)}…` : message,
      };
    },
    snapshot() {
      return Object.fromEntries([...records.entries()].map(([venue, record]) => [venue, {
        ...(record.lastSuccess === undefined ? {} : { lastSuccess: record.lastSuccess }),
        ...(record.lastError === undefined ? {} : { lastError: { ...record.lastError } }),
      }]));
    },
    forget(venue) {
      records.delete(venue);
    },
  };
}
