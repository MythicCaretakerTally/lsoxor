/**
 * 详情内容 section 的 core-owned dataset：news / announcements / profile。
 *
 * `DetailService` 仍是 resolver（候选、`accepts`、`profile` 合并、缓存）；
 * 这里只把一次读取包成 `DatasetProvider`，让 mux 的 dataset kind、目录与组合订阅
 * 能像普通 dataset 一样消费它。depth 不在这里，它是 market 的 `orderbook`。
 *
 * @module dsh-invest/host/detail/datasets
 */

import type { DatasetProvider } from '../../shared/invest/dataset.ts';
import {
  DETAIL_DATASET_IDS,
  type DetailQuery,
  type DetailResponse,
  type DetailSection,
} from '../../shared/detail.ts';
import type { DetailService } from './service.ts';

type ContentSection = 'news' | 'announcements' | 'profile';

interface SectionSpec {
  readonly section: ContentSection;
  readonly id: string;
  readonly title: { readonly zh: string; readonly en: string };
  readonly description: { readonly zh: string; readonly en: string };
  readonly minIntervalMs: number;
}

const SECTIONS: readonly SectionSpec[] = [
  {
    section: 'news',
    id: DETAIL_DATASET_IDS.news,
    title: { zh: '个股资讯', en: 'Stock news' },
    description: { zh: '按标的最新资讯', en: 'Latest news for an instrument' },
    minIntervalMs: 60_000,
  },
  {
    section: 'announcements',
    id: DETAIL_DATASET_IDS.announcements,
    title: { zh: '公告', en: 'Announcements' },
    description: { zh: '按标的公告与披露', en: 'Filings and disclosures for an instrument' },
    minIntervalMs: 300_000,
  },
  {
    section: 'profile',
    id: DETAIL_DATASET_IDS.profile,
    title: { zh: '简况', en: 'Profile' },
    description: { zh: '标的简况（多源合并）', en: 'Instrument profile (merged providers)' },
    minIntervalMs: 600_000,
  },
];

function text(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined;
}

function localeOf(value: unknown): 'zh' | 'en' {
  return value === 'en' ? 'en' : 'zh';
}

function queryOf(params: Readonly<Record<string, unknown>>): DetailQuery | string {
  const venue = text(params['venue']);
  const ticker = text(params['ticker']);
  if (venue === undefined) return 'venue 必须是非空字符串';
  if (ticker === undefined) return 'ticker 必须是非空字符串';
  const rawLimit = params['limit'];
  const limit = rawLimit === undefined
    ? undefined
    : typeof rawLimit === 'number' && Number.isSafeInteger(rawLimit) && rawLimit > 0
      ? rawLimit
      : null;
  if (limit === null) return 'limit 必须是正整数';
  const cursor = text(params['cursor']);
  return {
    venue,
    ticker,
    locale: localeOf(params['locale']),
    ...(limit === undefined ? {} : { limit }),
    ...(cursor === undefined ? {} : { cursor }),
  };
}

function failureOf(response: DetailResponse<unknown>): Error | undefined {
  if (response.ok) return undefined;
  return Object.assign(new Error(response.message), { code: response.code, retryable: response.retryable });
}

/**
 * 造三个详情 dataset。
 * @param options - `DetailService`（只取 `read`）。
 * @returns dataset provider 数组。
 */
export function createDetailDatasets(options: {
  readonly service: Pick<DetailService, 'read'>;
}): readonly DatasetProvider[] {
  return SECTIONS.map((spec) => ({
    id: spec.id,
    plugin: 'dsh-invest',
    title: spec.title,
    description: spec.description,
    minIntervalMs: spec.minIntervalMs,
    cacheTtlMs: spec.minIntervalMs,
    async read(ctx) {
      const query = queryOf(ctx.params);
      if (typeof query === 'string') {
        throw Object.assign(new Error(query), { code: 'bad-args' });
      }
      const response = await options.service.read(
        spec.section as DetailSection,
        query,
        ctx.workspace === undefined ? {} : { workspace: ctx.workspace },
      );
      const failure = failureOf(response);
      if (failure !== undefined) throw failure;
      return response;
    },
  }));
}
