// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 详情 kind：按 `(venue, ticker, section, locale)` 订阅一份 section 快照。
 *
 * 与旧 `/detail/ws` 的推送中心同一条分工：**首屏仍走 HTTP**，这里只负责后续快照；
 * 上游都是 REST，所以由宿主按 section 的节奏轮询，浏览器只看结果。
 *
 * 共享与去重交给 broker：同一身份（含工作区）只起一个轮询器，多个订阅者共用一帧。
 * 这里只关心「读一次、推一帧、失败发错误帧」。
 *
 * @module dsh-invest/host/mux/kinds/detail
 */

import { DETAIL_SECTIONS, type DetailQuery, type DetailResponse, type DetailSection } from '../../../shared/detail.ts';
import type { WorkspaceHints } from '../../workspace.ts';
import type { MuxPlanner } from '../broker.ts';
import type { MuxSink } from '../server.ts';

/** 各 section 的轮询节奏。 */
export const DETAIL_POLL_MS: Readonly<Record<DetailSection, number>> = {
  news: 5 * 60_000,
  announcements: 5 * 60_000,
  profile: 5 * 60_000,
};

/** 读取一个 section 的最小面；生产实现是 `DetailService.read`。 */
export type DetailStreamRead = (
  section: DetailSection,
  query: Pick<DetailQuery, 'venue' | 'ticker' | 'locale' | 'assetClass' | 'market' | 'family'>,
  hints: WorkspaceHints,
) => Promise<DetailResponse<unknown>>;

/** 构造参数。 */
export interface DetailPlannerOptions {
  /** 生产实现是 `DetailService.read`。 */
  readonly read: DetailStreamRead;
  /** 浏览器会话 → 工作区根；进身份，也进读请求的 hints。 */
  readonly resolveRoot: (sessionId?: string) => Promise<string>;
  /** 轮询节奏；缺省 news/announcements/profile 5min。 */
  readonly pollMs?: Partial<Record<DetailSection, number>>;
}

/** 一条订阅的 key。 */
interface DetailKey {
  readonly venue: string;
  readonly ticker: string;
  readonly section: DetailSection;
  readonly locale: 'zh' | 'en';
  readonly assetClass?: string;
  readonly market?: string;
  readonly family?: string;
}

/** `bad-args`。 */
function badArgs(message: string): never {
  throw Object.assign(new Error(message), { code: 'bad-args' });
}

/** 非空字符串。 */
function text(value: unknown, name: string): string {
  if (typeof value !== 'string' || value.trim() === '') badArgs(`${name} 必须是非空字符串`);
  return value.trim();
}

/**
 * 归一 key。
 * @param raw - 客户端给的原始值。
 * @returns 规整后的 key。
 */
export function normalizeDetailKey(raw: unknown): DetailKey {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) badArgs('key 必须是对象');
  const row = raw as Record<string, unknown>;
  const section = row['section'];
  if (typeof section !== 'string' || !(DETAIL_SECTIONS as readonly string[]).includes(section)) {
    badArgs(`section 只能是 ${DETAIL_SECTIONS.join(' / ')}`);
  }
  const locale = row['locale'];
  if (locale !== 'zh' && locale !== 'en') badArgs("locale 只能是 'zh' 或 'en'");
  const optional = (name: string): string | undefined => {
    const value = row[name];
    if (value === undefined) return undefined;
    return text(value, name);
  };
  return {
    venue: text(row['venue'], 'venue'),
    ticker: text(row['ticker'], 'ticker'),
    section: section as DetailSection,
    locale,
    ...(optional('assetClass') === undefined ? {} : { assetClass: optional('assetClass') }),
    ...(optional('market') === undefined ? {} : { market: optional('market') }),
    ...(optional('family') === undefined ? {} : { family: optional('family') }),
  };
}

/** 从异常里取稳定错误码。 */
function codeOf(error: unknown): string {
  const code = (error as { code?: unknown } | null)?.code;
  return typeof code === 'string' && code !== '' ? code : 'upstream-error';
}

/** 失败消息的文本投影。 */
function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * 造详情 kind 的规划器。
 * @param options - 读面、工作区解析与节奏。
 * @returns 规划器。
 */
export function createDetailPlanner(options: DetailPlannerOptions): MuxPlanner {
  const pollMs = { ...DETAIL_POLL_MS, ...options.pollMs };
  return async (request) => {
    const key = normalizeDetailKey(request.key);
    const root = await options.resolveRoot(request.sessionId);
    const hints: WorkspaceHints = { workspace: root };
    const identity = [root, key.venue, key.ticker, key.section, key.locale].join('\u0000');
    const intervalMs = pollMs[key.section] ?? 300_000;

    return {
      identity,
      open: async (sink: MuxSink) => {
        let stopped = false;
        let inFlight = false;
        let timer: ReturnType<typeof setInterval> | undefined;

        const readOnce = async (): Promise<void> => {
          if (stopped || inFlight) return;
          inFlight = true;
          try {
            const response = await options.read(
              key.section,
              {
                venue: key.venue,
                ticker: key.ticker,
                locale: key.locale,
                ...(key.assetClass === undefined ? {} : { assetClass: key.assetClass as DetailQuery['assetClass'] }),
                ...(key.market === undefined ? {} : { market: key.market }),
                ...(key.family === undefined ? {} : { family: key.family as DetailQuery['family'] }),
              },
              hints,
            );
            if (!stopped) sink.push(response satisfies DetailResponse<unknown>, { asOf: Date.now() });
          } catch (error) {
            // 读失败是一条可重试的帧：订阅还在，下一拍可能就恢复。
            if (!stopped) sink.error(codeOf(error), messageOf(error));
          } finally {
            inFlight = false;
          }
        };

        // 先读一次（首屏已经由 HTTP 给过，这一帧是订阅后的第一份后续快照），再按节奏轮询。
        void readOnce();
        timer = setInterval(() => { void readOnce(); }, intervalMs);
        (timer as { unref?: () => void }).unref?.();

        return {
          stop: () => {
            if (stopped) return;
            stopped = true;
            if (timer !== undefined) clearInterval(timer);
            timer = undefined;
          },
          refresh: () => { void readOnce(); },
          mode: 'poll',
          intervalMs,
        };
      },
    };
  };
}
