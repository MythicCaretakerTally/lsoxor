// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 简况:一个问题 + 它的结算规则。
 *
 * 预测市场没有「公司概况」,面板里有用的东西是另一组:问题原文、各 outcome 的
 * 概率、结算时间、成交量/流动性、以及上游给的**结算规则**(description)。这些
 * 恰好是 Gamma `/markets/<id>` 一条记录里的字段,所以一次请求就够。
 *
 * 失败是结果对象,不是异常:404 → `not-covered`(这个市场不值得重试),
 * 429 → `rate-limited`,5xx/网络 → `upstream-error`。面板永远拿得到一个可显示的
 * 状态,不会永恒转圈。
 *
 * @module dsh-invest-provider-polymarket/host/detail
 */

import type {
  DetailFacet,
  DetailPorts,
  DetailQuery,
  DetailResult,
  EgressPort,
  ProfileDocument,
  ProfileFact,
  ProfileSection,
} from 'dsh-invest';
import {
  DETAIL_LABEL,
  DETAIL_PRIORITY,
  GAMMA_BASE,
  VENUE_ID,
} from '../shared/descriptor.ts';
import { PolymarketError } from './errors.ts';
import { factsOfMarket, type MarketFacts } from './parse.ts';
import { parseTicker } from './symbol.ts';
import { marketRecordOf } from './tokens.ts';

/** 构造参数。 */
export interface DetailOptions {
  /** Gamma origin(测试/镜像可换)。 */
  readonly base?: string;
  /** 时钟;测试注入固定值。 */
  readonly now?: () => number;
}

/** 一个失败结果。 */
type Failure = Extract<DetailResult<never>, { readonly ok: false }>;

/** 按界面语言选一句。 */
function say(locale: 'zh' | 'en', zh: string, en: string): string {
  return locale === 'en' ? en : zh;
}

/** 数字 → 可读(大数用千分位,概率保留 4 位)。 */
function money(value: number | undefined, locale: 'zh' | 'en'): string | undefined {
  if (value === undefined) return undefined;
  return new Intl.NumberFormat(locale === 'en' ? 'en-US' : 'zh-CN', { maximumFractionDigits: 0 }).format(value);
}

/** 概率 → 百分比(两位小数)。 */
function probability(value: number | undefined): string | undefined {
  if (value === undefined) return undefined;
  return `${(value * 100).toFixed(2)}%`;
}

/**
 * ISO 串 → 可读时间。
 *
 * 固定按 UTC 显示并带后缀:结算时间是全球用户都看的一个时刻,按宿主时区渲染会让
 * 同一条市场在两个人的面板上显示成两个时间,而且没有一处能看出这是哪个时区。
 * 解析不了就原样给回(上游换格式时至少还能读到原文)。
 */
function when(iso: string | undefined, locale: 'zh' | 'en'): string | undefined {
  if (iso === undefined) return undefined;
  const time = Date.parse(iso);
  if (!Number.isFinite(time)) return iso;
  const text = new Intl.DateTimeFormat(locale === 'en' ? 'en-US' : 'zh-CN', {
    dateStyle: 'medium',
    timeStyle: 'short',
    timeZone: 'UTC',
  }).format(time);
  return `${text} UTC`;
}

/**
 * 把一份市场事实折成简况文档。
 * @param facts - 解析后的字段。
 * @param outcomeIndex - 这次打开的 outcome(图表 ticker 的后半段)。
 * @param locale - 界面语言。
 * @returns `ProfileDocument`。
 */
export function profileOf(facts: MarketFacts, outcomeIndex: number, locale: 'zh' | 'en'): ProfileDocument {
  const outcome = facts.outcomes[outcomeIndex] ?? facts.outcomes[0];
  const price = facts.prices[outcomeIndex] ?? facts.prices[0];
  const factsList: ProfileFact[] = [];
  const push = (label: string, value: string | undefined): void => {
    if (value === undefined) return;
    factsList.push({ label, value });
  };

  push(say(locale, '结果', 'Outcome'), outcome);
  push(say(locale, '当前概率', 'Probability'), probability(price));
  push(say(locale, '市场状态', 'Status'), facts.closed
    ? say(locale, '已关闭(等待或已完成结算)', 'Closed (settled or awaiting resolution)')
    : say(locale, '可交易', 'Trading'));
  push(say(locale, '结算时间', 'Resolution time'), when(facts.endDate, locale));
  push(say(locale, '24 小时成交额', '24h volume'), money(facts.volume24hr, locale));
  push(say(locale, '累计成交额', 'Total volume'), money(facts.volume, locale));
  push(say(locale, '流动性', 'Liquidity'), money(facts.liquidity, locale));
  push(say(locale, '市场 ID', 'Market ID'), facts.marketId);

  const sections: ProfileSection[] = [{
    id: 'facts',
    title: say(locale, '市场', 'Market'),
    kind: 'facts',
    facts: factsList,
  }];

  if (facts.outcomes.length > 1) {
    sections.push({
      id: 'outcomes',
      title: say(locale, '全部结果', 'All outcomes'),
      kind: 'table',
      columns: [say(locale, '结果', 'Outcome'), say(locale, '概率', 'Probability')],
      rows: facts.outcomes.map((label, index) => [label, probability(facts.prices[index]) ?? '—']),
      note: say(locale, '概率来自 Polymarket 的最新中间价(0–1 之间的数)。', 'Probabilities come from Polymarket’s latest mid price (between 0 and 1).'),
    });
  }

  if (facts.description !== undefined) {
    sections.push({
      id: 'rules',
      title: say(locale, '结算规则', 'Resolution rules'),
      kind: 'text',
      text: facts.description,
    });
  }

  const endDate = facts.endDate === undefined ? undefined : Date.parse(facts.endDate);
  return {
    title: facts.question,
    ...(outcome === undefined ? {} : { subtitle: `${outcome} · ${DETAIL_LABEL[locale]}` }),
    updatedAt: Date.now(),
    sections,
    prediction: {
      ...(endDate === undefined || !Number.isFinite(endDate) ? {} : { endDate }),
      closed: facts.closed,
    },
  };
}

/**
 * 简况切面。
 * @param options - Gamma origin 与时钟。
 * @returns `detail` 切面(只实现 profile)。
 */
export function createPolymarketDetail(options: DetailOptions = {}): DetailFacet {
  const base = options.base ?? GAMMA_BASE;
  return {
    caps: { sections: ['profile'] },
    priority: DETAIL_PRIORITY,
    accepts(ref) {
      return ref.venue === VENUE_ID && parseTicker(ref.symbol) !== undefined;
    },
    async profile(q: DetailQuery, ports: DetailPorts) {
      const parts = parseTicker(q.ticker);
      if (parts === undefined) return failure('not-covered', say(q.locale, '不是 Polymarket 标的。', 'Not a Polymarket instrument.'));
      // DetailPorts 与 EgressPort 只共用 fetchJson 的形状;包一层,只用它。
      const port: EgressPort = { fetchJson: (url) => ports.fetchJson(url) };
      let record;
      try {
        record = await marketRecordOf(port, parts.marketId, base);
      } catch (error) {
        if (error instanceof PolymarketError) {
          return failure(error.code === 'bad-args' ? 'not-covered' : error.code, error.message, error.code === 'rate-limited');
        }
        return failure('upstream-error', error instanceof Error ? error.message : String(error));
      }
      if (record === undefined) {
        return failure('not-covered', say(q.locale, `Polymarket 没有市场 ${parts.marketId}。`, `Polymarket has no market ${parts.marketId}.`));
      }
      const facts = factsOfMarket(record);
      if (facts === undefined) {
        return failure('upstream-error', say(q.locale, '上游市场记录的形状变了。', 'The upstream market record changed shape.'));
      }
      const now = options.now ?? Date.now;
      return { ok: true, data: profileOf(facts, parts.outcomeIndex, q.locale), asOf: now() };
    },
  };
}

/**
 * 造一个失败结果。
 * @param code - 封闭集合里的一档。
 * @param message - 给人看的说明。
 * @param retryable - 是否值得重试;缺省按核心的规则。
 * @returns 失败结果。
 */
function failure(code: Failure['code'], message: string, retryable?: boolean): Failure {
  return { ok: false, code, message, ...(retryable === undefined ? {} : { retryable }) };
}
