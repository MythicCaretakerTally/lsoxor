// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 公司公告（`lixinger:company-announcement`）。
 *
 * 只做 A 股与港股：美股公告上游没实现（调用 500），`market: 'us'` 直接回
 * `not-covered`，不去撞那个错误。
 *
 * 一条公告只有一个标题 + 原文链接（PDF 居多），没有正文 —— 正文归巨潮那类 provider。
 *
 * @module dsh-invest-provider-lixinger/host/company-announcement
 */

import type { DatasetProvider, DatasetReadContext } from 'dsh-invest';
import { AREA_PATHS, PLUGIN_NAME } from '../shared/descriptor.ts';
import {
  COMPANY_ANNOUNCEMENT_DATASET,
  type AnnouncementRow,
  type CompanyAnnouncementPayload,
} from '../shared/dataset.ts';
import { latestWindow } from './clock.ts';
import { LixingerError, classifyLixingerError } from './errors.ts';
import { callLixinger } from './http.ts';
import { dateOf, isRecord, numberOf, textOf } from './parse.ts';
import { areaOf, tickerHintOf, tickerOf } from './ticker.ts';

/** 默认回溯自然日；上限一年。 */
const DEFAULT_DAYS = 90;
const MAX_DAYS = 365;

/**
 * 天数：缺省 90，夹在 1–365。
 * @param value - `ctx.params.days`。
 * @returns 整数天。
 */
function daysOf(value: unknown): number {
  const parsed = numberOf(value);
  if (parsed === undefined) return DEFAULT_DAYS;
  return Math.min(MAX_DAYS, Math.max(1, Math.round(parsed)));
}

/**
 * 上游的一行 → 载荷行。
 * @param value - `data[]` 的一项。
 * @returns 行；缺日期或标题时 undefined（宁可少一条，也不画空行）。
 */
function rowOf(value: unknown): AnnouncementRow | undefined {
  if (!isRecord(value)) return undefined;
  const date = dateOf(value['date']);
  const title = textOf(value['linkText']);
  if (date === undefined || title === undefined) return undefined;
  const url = textOf(value['linkUrl']);
  const kind = textOf(value['linkType']);
  const types = Array.isArray(value['types'])
    ? value['types'].filter((one): one is string => typeof one === 'string')
    : undefined;
  return {
    date,
    title,
    ...(url === undefined ? {} : { url }),
    ...(kind === undefined ? {} : { kind }),
    ...(types === undefined || types.length === 0 ? {} : { types }),
  };
}

/**
 * 造 `lixinger:company-announcement`。
 * @param token - 每次读取现解一次 Token。
 * @param now - 毫秒时间戳（测试注入）。
 * @returns dataset。
 */
export function companyAnnouncementDataset(token: () => Promise<string>, now: () => number): DatasetProvider {
  return {
    id: COMPANY_ANNOUNCEMENT_DATASET,
    plugin: PLUGIN_NAME,
    title: { zh: '公司公告', en: 'Announcements' },
    description: {
      zh: '理杏仁公司公告标题与原文链接（A 股与港股；美股不覆盖；需 Token）',
      en: 'Lixinger announcement titles with source links (CN and HK; US unsupported; token required)',
    },
    params: {
      ticker: { type: 'string', description: '代码：A 股 6 位 / 港股 5 位' },
      market: { type: 'string', description: '市场：cn（默认）/ hk（us 不覆盖）' },
      days: { type: 'number', description: `回溯自然日（默认 ${DEFAULT_DAYS}，上限 ${MAX_DAYS}）` },
    },
    minIntervalMs: 3_600_000,
    cacheTtlMs: 6 * 3_600_000,
    classifyError: classifyLixingerError,
    async read(ctx: DatasetReadContext): Promise<CompanyAnnouncementPayload> {
      const area = areaOf(ctx.params['market']);
      if (area === undefined) {
        throw new LixingerError('bad-args', 'market 只能是 cn / hk / us。');
      }
      if (area === 'us') {
        throw new LixingerError('not-covered', '理杏仁没有美股的公告端点。');
      }
      const ticker = tickerOf(area, ctx.params['ticker']);
      if (ticker === undefined) throw new LixingerError('bad-args', tickerHintOf(area));
      const days = daysOf(ctx.params['days']);
      const data = await callLixinger(ctx, {
        path: AREA_PATHS[area].announcement,
        body: { stockCode: ticker, ...latestWindow(now(), days) },
        token: await token(),
        what: '理杏仁公告',
      });
      if (!Array.isArray(data)) {
        throw new LixingerError('upstream-error', '理杏仁公告缺少 data 数组。');
      }
      const rows = data
        .map(rowOf)
        .filter((row): row is AnnouncementRow => row !== undefined)
        .sort((a, b) => b.date.localeCompare(a.date));
      return { market: area, ticker, rows };
    },
  };
}
