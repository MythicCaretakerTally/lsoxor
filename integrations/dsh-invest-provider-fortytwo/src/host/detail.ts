// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 简况：42 市场的规则、结果、价格与结算时间。
 *
 * 一个市场有多种 outcome；ticker 的 token id 决定选中的那一个。没有公司资料这回事，
 * 面板里有用的是问题、各 outcome 的价格/当前 payout、成交量与结算时间。
 *
 * @module dsh-invest-provider-fortytwo/host/detail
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
import { BASE, DETAIL_LABEL, DETAIL_PRIORITY, USER_AGENT, VENUE_ID } from '../shared/descriptor.ts';
import { FortyTwoError } from './errors.ts';
import { parseMarket, type MarketRecord, type OutcomeRecord } from './parse.ts';
import { acceptsFortytwoTicker, parseTicker } from './ticker.ts';
import { marketUrl } from './urls.ts';

/** 构造参数。 */
export interface DetailOptions {
  readonly base?: string;
  readonly now?: () => number;
}

type Failure = Extract<DetailResult<never>, { readonly ok: false }>;

function say(locale: 'zh' | 'en', zh: string, en: string): string {
  return locale === 'en' ? en : zh;
}

function formatNumber(value: number | undefined): string | undefined {
  if (value === undefined || !Number.isFinite(value)) return undefined;
  if (value === 0) return '0';
  return Number(value.toPrecision(6)).toString();
}

function when(iso: string | undefined, locale: 'zh' | 'en'): string | undefined {
  if (iso === undefined) return undefined;
  const time = Date.parse(iso);
  if (!Number.isFinite(time)) return iso;
  return new Intl.DateTimeFormat(locale === 'en' ? 'en-US' : 'zh-CN', {
    dateStyle: 'medium',
    timeStyle: 'short',
    timeZone: 'UTC',
  }).format(time) + ' UTC';
}

/**
 * 把一条市场记录折成简况文档。
 * @param market - 解析后的市场。
 * @param selected - 选中 token 对应的 outcome（调用方已核对存在）。
 * @param locale - 界面语言。
 * @param updatedAt - 文档生成时刻。
 * @returns `ProfileDocument`。
 */
export function profileOf(
  market: MarketRecord,
  selected: OutcomeRecord,
  locale: 'zh' | 'en',
  updatedAt: number = Date.now(),
): ProfileDocument {
  const facts: ProfileFact[] = [];
  const push = (label: string, value: string | undefined): void => {
    if (value === undefined) return;
    facts.push({ label, value });
  };
  push(say(locale, '结果', 'Outcome'), selected.name);
  push(say(locale, '价格（USDT）', 'Price (USDT)'), formatNumber(selected.price));
  push(say(locale, '当前 payout', 'Current payout'), formatNumber(selected.payout));
  push(say(locale, '状态', 'Status'), market.status);
  push(say(locale, '结算时间', 'Settlement time'), when(market.endDate, locale));
  push(say(locale, '成交量', 'Volume'), formatNumber(market.volume));
  push(say(locale, '总市值', 'Total market cap'), formatNumber(market.totalMarketCap));
  push(say(locale, '市场合约', 'Market contract'), market.address);
  push(say(locale, 'Token ID', 'Token ID'), selected.tokenId);

  const sections: ProfileSection[] = [{
    id: 'facts',
    title: say(locale, '结果代币', 'Outcome token'),
    kind: 'facts',
    facts,
  }];

  if (market.outcomes.length > 0) {
    sections.push({
      id: 'outcomes',
      title: say(locale, '全部结果', 'All outcomes'),
      kind: 'table',
      columns: [
        say(locale, '结果', 'Outcome'),
        say(locale, '价格', 'Price'),
        say(locale, 'Payout', 'Payout'),
        say(locale, '成交量', 'Volume'),
      ],
      rows: market.outcomes.map((outcome) => [
        outcome.name,
        formatNumber(outcome.price) ?? '—',
        formatNumber(outcome.payout) ?? '—',
        formatNumber(outcome.volume) ?? '—',
      ]),
    });
  }

  if (market.description !== undefined) {
    sections.push({
      id: 'description',
      title: say(locale, '说明', 'Description'),
      kind: 'text',
      text: market.description,
    });
  }

  const end = market.endDate === undefined ? undefined : Date.parse(market.endDate);
  return {
    title: market.title,
    subtitle: `${selected.name} · ${DETAIL_LABEL[locale]}`,
    updatedAt,
    sections,
    prediction: {
      ...(end === undefined || !Number.isFinite(end) ? {} : { endDate: end }),
      closed: market.status !== undefined && market.status !== 'live',
    },
  };
}

function failure(code: Failure['code'], message: string, retryable?: boolean): Failure {
  return { ok: false, code, message, ...(retryable === undefined ? {} : { retryable }) };
}

/** 造简况切面。 */
export function createFortytwoDetail(options: DetailOptions = {}): DetailFacet {
  const base = options.base ?? BASE;
  const now = options.now ?? (() => Date.now());
  return {
    caps: { sections: ['profile'] },
    priority: DETAIL_PRIORITY,
    accepts(ref) {
      return ref.venue === VENUE_ID && acceptsFortytwoTicker(ref.symbol);
    },
    async profile(q: DetailQuery, ports: DetailPorts) {
      const ticker = parseTicker(q.ticker);
      if (ticker === undefined) {
        return failure('not-covered', say(q.locale, '不是 42.space 标的。', 'Not a 42.space instrument.'));
      }
      const port: EgressPort = { fetchJson: (url, init) => ports.fetchJson(url, init) };
      let market: MarketRecord | undefined;
      try {
        const response = await port.fetchJson(marketUrl(ticker.market, base, q.locale), {
          headers: { 'user-agent': USER_AGENT },
        });
        if (response.status === 404) {
          return failure('not-covered', say(q.locale, `42.space 没有 ${ticker.market} 这个市场。`, `42.space has no market ${ticker.market}.`));
        }
        if (response.status === 429) {
          return failure('rate-limited', say(q.locale, '42.space 限流（429），稍后重试。', '42.space rate-limited (429); retry later.'), true);
        }
        if (response.status !== 200) {
          return failure('upstream-error', `42.space /api/v1/markets 上游返回 ${String(response.status)}`);
        }
        market = parseMarket(response.body);
      } catch (error) {
        if (error instanceof FortyTwoError) {
          return failure(error.code === 'bad-args' ? 'not-covered' : error.code, error.message, error.code === 'rate-limited');
        }
        return failure('upstream-error', error instanceof Error ? error.message : String(error));
      }
      if (market === undefined) {
        return failure('upstream-error', say(q.locale, '上游市场记录的形状变了。', 'The upstream market record changed shape.'));
      }
      const selected = market.outcomes.find((one) => one.tokenId === ticker.tokenId);
      if (selected === undefined) {
        return failure('not-covered', say(q.locale, `42.space 这个市场没有 token ${ticker.tokenId}。`, `42.space market has no token ${ticker.tokenId}.`));
      }
      return { ok: true, data: profileOf(market, selected, q.locale, now()), asOf: now() };
    },
  };
}
