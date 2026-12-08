// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 内置事件源：标的公告/资讯、巨潮公告全文检索、东财业绩预告与财经日历。
 *
 * 每个源只做「从一份既有只读数据里挑出候选」，判定与投递都归运行时。源不覆盖
 * 的标的通过 `note()` 报 `not-covered`，运行时写进任务状态并告警，不静默丢。
 *
 * @module dsh-invest-schedule/host/event/sources
 */

import type { EventCandidate, EventSourceInfo, EventWatchSpec } from '../../shared/event-alert.ts';
import type { InvestReadDetailQuery, InvestReadsService } from 'dsh-invest';

/** 一个事件源。 */
export interface EventSource {
  readonly id: string;
  readonly title: { readonly zh: string; readonly en: string };
  /** 这个源能回看的最长时间；运行时不会向它要更早的数据。 */
  readonly windowMs?: number;
  search(input: EventSourceSearchInput): Promise<readonly EventCandidate[]>;
}

/** 一次检索的输入。 */
export interface EventSourceSearchInput {
  readonly spec: EventWatchSpec;
  /** 已按 cursor/回看窗口算好的下界（规范 UTC）。 */
  readonly since: string;
  readonly signal: AbortSignal;
  /** 订阅绑定的工作区；读代理/凭据按它解析。 */
  readonly workspace?: string;
  /** 记一条「这个标的/源没覆盖」或「这次取数失败」，不打断其它标的。 */
  note?(message: string): void;
}

/** 源的展示信息。 */
export function sourceInfo(source: EventSource): EventSourceInfo {
  return {
    id: source.id,
    title: source.title,
    ...(source.windowMs === undefined ? {} : { windowMs: source.windowMs }),
  };
}

/** 标的公告与资讯（detail 的 announcements/news）。 */
export const DETAIL_SOURCE_ID = 'dsh-invest:detail';
/** 巨潮公告全文检索。 */
export const CNINFO_SOURCE_ID = 'cninfo:announcement-search';
/** 东财业绩预告 + 财经日历。 */
export const EASTMONEY_SOURCE_ID = 'eastmoney:events';

const DAY_MS = 86_400_000;
const SHANGHAI_OFFSET_MS = 8 * 60 * 60_000;

function recordOf(value: unknown): Record<string, unknown> | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : undefined;
}

function arrayOf(value: unknown): readonly unknown[] {
  return Array.isArray(value) ? value : [];
}

function textOf(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() !== '' ? value : undefined;
}

function numberOf(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

/** 上海日界 `YYYY-MM-DD`。 */
function shanghaiDay(iso: string): string {
  const at = Date.parse(iso);
  return new Date(Number.isFinite(at) ? at + SHANGHAI_OFFSET_MS : Date.now() + SHANGHAI_OFFSET_MS)
    .toISOString()
    .slice(0, 10);
}

/** 上海本地日期（+可选 HH:MM）→ 规范 UTC。 */
function shanghaiInstant(day: string, time?: string): string | undefined {
  const stamp = Date.parse(`${day}T${time ?? '00:00'}:00+08:00`);
  return Number.isFinite(stamp) ? new Date(stamp).toISOString() : undefined;
}

/** detail 的 feed 载荷 → 候选。 */
function feedCandidates(
  data: unknown,
  subject: { venue: string; ticker: string; market?: string },
  sinceMs: number,
): readonly EventCandidate[] {
  const feed = recordOf(data);
  if (feed === undefined) return [];
  const items = arrayOf(feed['items']);
  const out: EventCandidate[] = [];
  for (const raw of items) {
    const item = recordOf(raw);
    if (item === undefined) continue;
    const id = textOf(item['id']);
    const title = textOf(item['title']);
    const publishedAt = numberOf(item['publishedAt']);
    if (id === undefined || title === undefined || publishedAt === undefined) continue;
    if (publishedAt < sinceMs) continue;
    const summary = textOf(item['summary']);
    const url = textOf(item['url']);
    out.push({
      id,
      at: new Date(publishedAt).toISOString(),
      title,
      ...(summary === undefined ? {} : { summary }),
      ...(url === undefined ? {} : { url }),
      subjects: [{ ...subject }],
    });
  }
  return out;
}

/**
 * 内置源。
 * @param reads - 只读取数面；缺席时每个源都报 unavailable。
 * @returns 三个源。
 */
export function builtinEventSources(reads: () => InvestReadsService | undefined): readonly EventSource[] {
  const detail: EventSource = {
    id: DETAIL_SOURCE_ID,
    title: { zh: '标的公告与资讯', en: 'Instrument filings and news' },
    windowMs: 7 * DAY_MS,
    async search({ spec, since, signal, workspace, note = () => {} }) {
      const subjects = spec.subjects ?? [];
      // 全市场订阅只给 query：这个源不适用，不算「未覆盖」。
      if (subjects.length === 0) return [];
      const service = reads();
      if (service === undefined) {
        note('unavailable: 只读取数面未就绪');
        return [];
      }
      const sinceMs = Date.parse(since);
      const out: EventCandidate[] = [];
      for (const subject of subjects) {
        // 身份字段全部原样带回读面；provider 的 accepts 会看 assetClass / family。
        const ref: InvestReadDetailQuery = {
          venue: subject.venue,
          ticker: subject.ticker,
          ...(subject.market === undefined ? {} : { market: subject.market }),
          ...(subject.assetClass === undefined ? {} : { assetClass: subject.assetClass as NonNullable<InvestReadDetailQuery['assetClass']> }),
          ...(subject.family === undefined ? {} : { family: subject.family as NonNullable<InvestReadDetailQuery['family']> }),
        };
        for (const section of ['announcements', 'news'] as const) {
          const result = await service.detail(
            section,
            { ...ref, locale: spec.locale ?? 'zh', limit: 20 },
            { ...(workspace === undefined ? {} : { workspace }), signal },
          );
          if (!result.ok) {
            if (result.code === 'not-covered') {
              note(`not-covered: ${subject.venue}:${subject.ticker} 没有 ${section} 覆盖`);
            } else {
              note(`unavailable: ${subject.venue}:${subject.ticker} ${section} ${result.code}`);
            }
            continue;
          }
          out.push(...feedCandidates(result.data, ref, sinceMs));
        }
      }
      return out;
    },
  };

  const cninfo: EventSource = {
    id: CNINFO_SOURCE_ID,
    title: { zh: '巨潮公告全文检索', en: 'CNINFO filing full-text search' },
    windowMs: 30 * DAY_MS,
    async search({ spec, since, signal, workspace, note = () => {} }) {
      const service = reads();
      if (service === undefined) {
        note('unavailable: 只读取数面未就绪');
        return [];
      }
      if (!service.hasDataset(CNINFO_SOURCE_ID)) {
        note(`not-covered: dataset ${CNINFO_SOURCE_ID} 未注册`);
        return [];
      }
      // 全文检索只吃一个短关键词：优先判定关键词，其次查询首词。
      const keyword = (spec.judge?.keywords?.[0] ?? spec.query.split(/[\s,，、]+/).find((one) => one.trim() !== ''))
        ?.trim()
        .slice(0, 40);
      if (keyword === undefined || keyword === '') {
        note('bad-query: 巨潮检索需要一个短关键词');
        return [];
      }
      const result = await service.dataset(
        CNINFO_SOURCE_ID,
        { keyword, limit: 50 },
        { ...(workspace === undefined ? {} : { workspace }), signal },
      );
      if (!result.ok) {
        note(`unavailable: 巨潮检索 ${result.code}`);
        return [];
      }
      const payload = recordOf(result.data);
      const rows = payload === undefined ? [] : arrayOf(payload['rows']);
      const sinceDay = shanghaiDay(since);
      const subjectsByTicker = new Map((spec.subjects ?? []).map((subject) => [subject.ticker, subject] as const));
      const out: EventCandidate[] = [];
      for (const raw of rows) {
        const row = recordOf(raw);
        if (row === undefined) continue;
        const id = textOf(row['id']);
        const ticker = textOf(row['ticker']);
        const subject = ticker === undefined ? undefined : subjectsByTicker.get(ticker);
        if (subjectsByTicker.size > 0 && subject === undefined) continue;
        const name = textOf(row['name']);
        const title = textOf(row['title']);
        const publishedAt = textOf(row['publishedAt']);
        if (id === undefined || title === undefined || publishedAt === undefined) continue;
        if (publishedAt < sinceDay) continue;
        const at = shanghaiInstant(publishedAt);
        if (at === undefined) continue;
        const url = textOf(row['url']);
        out.push({
          id,
          at,
          title: ticker === undefined || name === undefined ? title : `${name}(${ticker}) ${title}`,
          summary: ['巨潮公告', name, ticker].filter((one): one is string => one !== undefined).join(' · '),
          ...(subject === undefined ? {} : { subjects: [subject] }),
          ...(url === undefined ? {} : { url }),
        });
      }
      return out;
    },
  };

  const eastmoney: EventSource = {
    id: EASTMONEY_SOURCE_ID,
    title: { zh: '东财业绩预告与财经日历', en: 'Eastmoney forecasts and calendar' },
    windowMs: 30 * DAY_MS,
    async search({ spec, since, signal, workspace, note = () => {} }) {
      const service = reads();
      if (service === undefined) {
        note('unavailable: 只读取数面未就绪');
        return [];
      }
      const options = { ...(workspace === undefined ? {} : { workspace }), signal };
      const sinceDay = shanghaiDay(since);
      const sinceMs = Date.parse(since);
      const nowMs = Date.now();
      const subjectsByTicker = new Map((spec.subjects ?? []).map((subject) => [subject.ticker, subject] as const));
      const out: EventCandidate[] = [];

      if (service.hasDataset('eastmoney:earnings-forecast')) {
        const result = await service.dataset('eastmoney:earnings-forecast', { limit: 200 }, options);
        if (!result.ok) {
          note(`unavailable: 业绩预告 ${result.code}`);
        } else {
          const rows = arrayOf(recordOf(result.data)?.['rows']);
          for (const raw of rows) {
            const row = recordOf(raw);
            if (row === undefined) continue;
            const ticker = textOf(row['ticker']);
            const subject = ticker === undefined ? undefined : subjectsByTicker.get(ticker);
            if (subjectsByTicker.size > 0 && subject === undefined) continue;
            const name = textOf(row['name']);
            const noticeDate = textOf(row['noticeDate']);
            const forecastType = textOf(row['forecastType']);
            const indicator = textOf(row['indicator']);
            if (ticker === undefined || noticeDate === undefined || noticeDate < sinceDay) continue;
            const at = shanghaiInstant(noticeDate);
            if (at === undefined) continue;
            const range = [numberOf(row['amountLower']), numberOf(row['amountUpper'])]
              .filter((one): one is number => one !== undefined);
            const reason = textOf(row['reason']);
            const title = `${name ?? ticker}(${ticker}) 业绩预告${forecastType === undefined ? '' : `：${forecastType}`}`;
            const details = [
              indicator,
              range.length === 2 ? `金额 ${range[0]!.toLocaleString('zh-CN')}–${range[1]!.toLocaleString('zh-CN')}` : undefined,
              reason,
            ].filter((one): one is string => one !== undefined);
            out.push({
              id: `forecast:${ticker}:${noticeDate}:${indicator ?? ''}`,
              at,
              title,
              ...(details.length === 0 ? {} : { summary: details.join(' · ') }),
              ...(subject === undefined ? {} : { subjects: [subject] }),
            });
          }
        }
      } else {
        note('not-covered: dataset eastmoney:earnings-forecast 未注册');
      }

      if (service.hasDataset('eastmoney:calendar')) {
        const result = await service.dataset('eastmoney:calendar', { limit: 200 }, options);
        if (!result.ok) {
          note(`unavailable: 财经日历 ${result.code}`);
        } else {
          const rows = arrayOf(recordOf(result.data)?.['rows']);
          for (const raw of rows) {
            const row = recordOf(raw);
            if (row === undefined) continue;
            const date = textOf(row['date']);
            const event = textOf(row['event']);
            if (date === undefined || event === undefined) continue;
            const at = shanghaiInstant(date, textOf(row['time']));
            if (at === undefined) continue;
            const atMs = Date.parse(at);
            // 财经日历的「命中」是发布时刻落在回看窗口内；未来的事件还不算。
            if (atMs > nowMs || atMs < sinceMs) continue;
            const country = textOf(row['country']);
            const actual = textOf(row['actual']);
            const forecast = textOf(row['forecast']);
            const previous = textOf(row['previous']);
            const url = textOf(row['url']);
            out.push({
              id: `calendar:${date}:${textOf(row['time']) ?? ''}:${event}`,
              at,
              title: country === undefined ? event : `${country} ${event}`,
              summary: [actual === undefined ? undefined : `公布 ${actual}`, forecast === undefined ? undefined : `预期 ${forecast}`, previous === undefined ? undefined : `前值 ${previous}`]
                .filter((one): one is string => one !== undefined)
                .join(' · '),
              ...(url === undefined ? {} : { url }),
            });
          }
        }
      } else {
        note('not-covered: dataset eastmoney:calendar 未注册');
      }

      return out;
    },
  };

  return [detail, cninfo, eastmoney];
}
