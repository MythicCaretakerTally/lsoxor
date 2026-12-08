/**
 * 标的详情的纯模型：section 状态与三个读取器。
 *
 * 这里不 import React、不 import 组件。`instrument/*` 从这一份读，避免
 * controller 反向依赖一个组件文件。
 *
 * @module dsh-invest/client/detail-model
 */

import type {
  DetailSection,
  DetailSource,
  NewsFeed,
  ProfileDocument,
} from '../shared/detail.ts';
import type { InstrumentDetailTarget } from './instrument/types.ts';

/** 把双语常量取成当前语言。 */
export function copy(locale: 'zh' | 'en', zh: string, en: string): string {
  return locale === 'en' ? en : zh;
}

/** 一个 tab 的状态。 */
export interface DetailSectionState {
  readonly status: 'loading' | 'ready' | 'empty' | 'error';
  readonly data?: unknown;
  readonly source?: DetailSource;
  readonly asOf?: number;
  readonly fetchedAt?: number;
  readonly stale?: boolean;
  readonly message?: string;
  readonly code?: string;
  readonly retryable?: boolean;
  readonly nextCursor?: string;
}

/**
 * 标的详情目标的结构化身份。
 *
 * 只读结构字段；`ticker` 由入口保证存在，这里不再从 `instrumentId` 解析。
 * @param target - 详情目标。
 * @returns venue（小写）与 ticker。
 */
export function detailIdentityOf(target: InstrumentDetailTarget | undefined): { venue: string; ticker: string } {
  if (target === undefined) return { venue: '', ticker: '' };
  return {
    venue: (target.venue ?? '').trim().toLowerCase(),
    ticker: target.ticker.trim(),
  };
}

export function initialDetailState(): Record<DetailSection, DetailSectionState> {
  return {
    news: { status: 'loading' },
    announcements: { status: 'loading' },
    profile: { status: 'loading' },
  };
}

/** 取已读到的资讯;还没读到或 section 不匹配时 undefined。 */
export function newsOf(state: DetailSectionState): NewsFeed | undefined {
  return state.data as NewsFeed | undefined;
}

/** 取已读到的简况。 */
export function profileOf(state: DetailSectionState): ProfileDocument | undefined {
  return state.data as ProfileDocument | undefined;
}
