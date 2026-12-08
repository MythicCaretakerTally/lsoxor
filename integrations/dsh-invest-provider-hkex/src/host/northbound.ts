// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * `hkex:northbound` / `hkex:southbound`：港交所每日市场统计里的两张跨市场表。
 *
 * 两个 dataset 读**同一个日度文件**：一天四块市场（北向两块、南向两块）。分开是因为
 * 单位不同（北向人民币、南向港元）且南向汇总多了买/卖分项 —— 合成一条序列一定会
 * 在某个消费方那里变成「把港元当人民币」。
 *
 * 上游只有按日发布的静态文件（`data_tab_daily_YYYYMMDDc.js`），没有 API，所以
 * 「最近一个已发布的交易日」要自己往回找：默认从北京时间今天起，最多退
 * {@link LOOKBACK_DAYS} 天，找不到才是 `not-covered`。
 *
 * @module dsh-invest-provider-hkex/host/northbound
 */

import type { DatasetProvider, EgressPort } from 'dsh-invest';
import {
  HKEX_BASE,
  LOOKBACK_DAYS,
  MIN_INTERVAL_MS,
  NORTHBOUND_DATASET,
  USER_AGENT,
} from '../shared/northbound.ts';
import { HkexError, parseNorthbound, parseSouthbound } from './parse.ts';
import { SOUTHBOUND_DATASET, type SouthboundPayload } from '../shared/southbound.ts';

/** 出站面只用到 fetchJson。 */
type Port = Pick<EgressPort, 'fetchJson'>;

/** 北京时间的今天。宿主的进程时区不可信（可能是 UTC），必须显式换算。 */
export function beijingToday(nowMs: number): string {
  return new Date(nowMs + 8 * 60 * 60 * 1000).toISOString().slice(0, 10);
}

/** `YYYY-MM-DD` 加减天数。 */
export function shiftDay(date: string, days: number): string {
  const at = Date.parse(`${date}T00:00:00Z`);
  return new Date(at + days * 86_400_000).toISOString().slice(0, 10);
}

/** 合法且真实存在的 `YYYY-MM-DD`。 */
function isDay(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const at = Date.parse(`${value}T00:00:00Z`);
  return !Number.isNaN(at) && new Date(at).toISOString().slice(0, 10) === value;
}

/** 日期参数：缺省 = 往回找。 */
export function dateOf(value: unknown): string | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== 'string' || !isDay(value)) {
    throw new HkexError('bad-args', 'date 必须是 YYYY-MM-DD。');
  }
  return value;
}

/** 某天的每日市场统计文件；北向与南向都在里面。 */
export function northboundUrl(date: string): string {
  return `${HKEX_BASE}/chi/csm/DailyStat/data_tab_daily_${date.replaceAll('-', '')}c.js`;
}

/** 从今天往回找，最多 {@link LOOKBACK_DAYS} 天。 */
function candidatesOf(date: string | undefined, nowMs: number): readonly string[] {
  if (date !== undefined) return [date];
  const today = beijingToday(nowMs);
  return Array.from({ length: LOOKBACK_DAYS + 1 }, (_, back) => shiftDay(today, -back));
}

/** 非交易日 / 站点错误页：跟随到 HTML 或空体时，这一天就是没有文件。 */
function isHtml(text: string): boolean {
  const head = text.trimStart().slice(0, 160).toLowerCase();
  return head.startsWith('<!doctype') || head.startsWith('<html');
}

/**
 * 读一个文件。
 *
 * 非交易日上游直接 404（响应体是一页 HTML），也有文件存在但 `tradingDay = 0` 的情况
 * —— 后者由解析层折成「这一天没有数据」。把这两种都当 `upstream-error` 会让卡片
 * 一直重试。
 * @param port - 出站面。
 * @param url - 文件地址。
 * @param what - 诊断用。
 * @returns 原文；这一天没有文件时 undefined。
 * @throws HkexError `rate-limited` / `upstream-error`。
 */
export async function fetchTab(port: Port, url: string, what: string): Promise<string | undefined> {
  let response: Awaited<ReturnType<EgressPort['fetchJson']>>;
  try {
    response = await port.fetchJson(url, {
      headers: { 'user-agent': USER_AGENT, accept: 'application/javascript,text/plain,*/*' },
    });
  } catch (error) {
    throw new HkexError('upstream-error', `${what}请求失败：${error instanceof Error ? error.message : String(error)}`);
  }
  if (response.status === 429) throw new HkexError('rate-limited', `${what}被限流（HTTP 429），请稍后再读。`);
  if (response.status === 404) return undefined;
  if (response.status < 200 || response.status >= 300) {
    throw new HkexError('upstream-error', `${what}返回 HTTP ${response.status}。`);
  }
  if (response.body === undefined) return undefined;
  if (typeof response.body !== 'string') {
    throw new HkexError('upstream-error', `${what}返回的不是文本。`);
  }
  const text = response.body;
  if (text.trim() === '' || isHtml(text)) return undefined;
  return text;
}

/** 没找到数据时的说明：是「你给的那天没有」还是「这几天都没有」。 */
function notCoveredMessage(date: string | undefined): string {
  if (date !== undefined) return `港交所 ${date} 没有北向统计：非交易日，或尚未发布。`;
  return `从北京时间今天往回 ${LOOKBACK_DAYS} 天都没有港交所的北向统计（连休，或上游尚未发布）。`;
}

/**
 * 造 `hkex:northbound` 这个数据面。
 * @param options - 时钟与出站可注入（测试）。
 * @returns dataset 列表。
 */
export function hkexDatasets(
  options: {
    readonly fetch?: EgressPort['fetchJson'];
    readonly now?: () => number;
  } = {},
): readonly DatasetProvider[] {
  const now = options.now ?? (() => Date.now());
  const portOf = (port: Port): Port => (options.fetch === undefined ? port : { fetchJson: options.fetch });

  const northbound: DatasetProvider = {
    id: NORTHBOUND_DATASET,
    title: { zh: '沪深股通北向每日统计', en: 'Stock Connect northbound daily' },
    description: {
      zh: '港交所每日市场统计的北向表：沪股通/深股通的成交额、成交笔数、ETF 成交额与十大成交活跃股（人民币元）',
      en: 'HKEX daily northbound table: SSE/SZSE Connect turnover, trade count, ETF turnover and the top-10 active stocks, in CNY',
    },
    minIntervalMs: MIN_INTERVAL_MS,
    cacheTtlMs: MIN_INTERVAL_MS,
    params: {
      date: { type: 'string', description: '交易日 YYYY-MM-DD，缺省从北京时间今天往回找最近一个已发布的交易日' },
    },
    async read(ctx) {
      const date = dateOf(ctx.params['date']);
      const port = portOf(ctx.port);
      for (const day of candidatesOf(date, now())) {
        const text = await fetchTab(port, northboundUrl(day), '港交所北向每日统计');
        if (text === undefined) continue;
        const payload = parseNorthbound(text);
        if (payload === undefined) continue;
        if (payload.date !== day) {
          throw new HkexError('upstream-error', `请求 ${day} 的港交所北向统计，却拿到 ${payload.date} 的文件。`);
        }
        return payload;
      }
      throw new HkexError('not-covered', notCoveredMessage(date));
    },
  };

  const southbound: DatasetProvider = {
    id: SOUTHBOUND_DATASET,
    title: { zh: '港股通南向每日统计', en: 'Stock Connect southbound daily' },
    description: {
      zh: '港交所每日市场统计的南向表：港股通（沪/深）的成交额与买/卖分项、成交笔数、ETF 成交额与十大成交活跃股（港元）',
      en: 'HKEX daily southbound table: Shanghai/Shenzhen Connect turnover with buy/sell split, trade counts, ETF turnover and the top-10 active stocks, in HKD',
    },
    minIntervalMs: MIN_INTERVAL_MS,
    cacheTtlMs: MIN_INTERVAL_MS,
    params: {
      date: { type: 'string', description: '交易日 YYYY-MM-DD，缺省从北京时间今天往回找最近一个已发布的交易日' },
    },
    async read(ctx) {
      const date = dateOf(ctx.params['date']);
      const port = portOf(ctx.port);
      for (const day of candidatesOf(date, now())) {
        const text = await fetchTab(port, northboundUrl(day), '港交所南向每日统计');
        if (text === undefined) continue;
        const payload: SouthboundPayload | undefined = parseSouthbound(text);
        if (payload === undefined) continue;
        if (payload.date !== day) {
          throw new HkexError('upstream-error', `请求 ${day} 的港交所南向统计，却拿到 ${payload.date} 的文件。`);
        }
        return payload;
      }
      throw new HkexError(
        'not-covered',
        date === undefined
          ? `从北京时间今天往回 ${LOOKBACK_DAYS} 天都没有港交所的南向统计（连休，或上游尚未发布）。`
          : `港交所 ${date} 没有南向统计：非交易日，或尚未发布。`,
      );
    },
  };

  return [northbound, southbound];
}
