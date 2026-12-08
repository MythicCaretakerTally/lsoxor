// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 简况：一条事件合约的规则、结算时间与行权价。
 *
 * 预测市场没有「公司概况」，面板里有用的东西是另一组：问题原文、合约条件
 * （`yes_sub_title`）、当前概率、结算时间、行权价与**结算规则**（`rules_primary`）。
 * 这些都在 `/markets/{ticker}` 一条记录里，所以一次请求就够。
 *
 * 失败是结果对象，不是异常：404 → `not-covered`（这个合约不值得重试），
 * 429 → `rate-limited`，5xx/形状坏 → `upstream-error`。面板永远拿得到一个可显示的
 * 状态，不会永恒转圈。
 *
 * @module dsh-invest-provider-kalshi/host/detail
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
import { KalshiError } from './errors.ts';
import { parseMarketDetail, type MarketRecord } from './parse.ts';
import { priceOf } from './quote.ts';
import { acceptsKalshiTicker, parseTicker } from './ticker.ts';
import { marketUrl } from './urls.ts';

/** 构造参数。 */
export interface DetailOptions {
  /** 上游 origin（测试/镜像可换）。 */
  readonly base?: string;
  /** 时钟；测试注入固定值。 */
  readonly now?: () => number;
}

/** 一个失败结果。 */
type Failure = Extract<DetailResult<never>, { readonly ok: false }>;

/** 按界面语言选一句。 */
function say(locale: 'zh' | 'en', zh: string, en: string): string {
  return locale === 'en' ? en : zh;
}

/** 概率（0–1）→ 百分比文本；上游的美元价与这里同一个数。 */
function probability(value: number | undefined): string | undefined {
  if (value === undefined) return undefined;
  return `${(value * 100).toFixed(2)}%`;
}

/** 价格 → `$0.9100`（保留上游的四位小数口径）。 */
function dollars(value: number | undefined): string | undefined {
  return value === undefined ? undefined : `$${value.toFixed(4)}`;
}

/** 张数 → 千分位。 */
function contracts(value: number | undefined, locale: 'zh' | 'en'): string | undefined {
  if (value === undefined) return undefined;
  return new Intl.NumberFormat(locale === 'en' ? 'en-US' : 'zh-CN', { maximumFractionDigits: 2 }).format(value);
}

/**
 * ISO 串 → 可读时间（固定 UTC）。
 *
 * 结算时间是全球用户看的一个时刻，按宿主时区渲染会让同一条合约在两个人的面板上
 * 显示成两个时间，而且没有一处能看出是哪个时区。解析不了就原样给回。
 * @param iso - 上游时间串。
 * @param locale - 界面语言。
 * @returns 可读文本，或 undefined。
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
 * 行权价。
 *
 * Kalshi 用 `floor_strike`（「≥ X」）与 `cap_strike`（「≤ X」）两种写在同一批
 * 合约上：区间合约两个都有，单边合约只有一个（见 2026-11-28 的 BTC 日线）。
 * @param market - 市场记录。
 * @returns 一行文本，或 undefined。
 */
function strikeOf(market: MarketRecord): string | undefined {
  const floor = market.floorStrike;
  const cap = market.capStrike;
  if (floor !== undefined && cap !== undefined) return `${String(floor)} – ${String(cap)}`;
  if (floor !== undefined) return `≥ ${String(floor)}`;
  if (cap !== undefined) return `≤ ${String(cap)}`;
  return undefined;
}

/** 市场状态 → 一句人话。 */
function statusOf(market: MarketRecord, locale: 'zh' | 'en'): string | undefined {
  const status = market.status;
  if (status === undefined) return undefined;
  const result = market.result;
  if (status === 'settled' || status === 'finalized') {
    const outcome = result === 'yes' ? say(locale, '是', 'Yes') : result === 'no' ? say(locale, '否', 'No') : result;
    return outcome === undefined || outcome === ''
      ? say(locale, '已结算', 'Settled')
      : say(locale, `已结算：${outcome}`, `Settled: ${outcome}`);
  }
  if (status === 'closed') return say(locale, '已关闭（等待结算）', 'Closed (awaiting settlement)');
  if (status === 'active') return say(locale, '可交易', 'Trading');
  return status;
}

/**
 * 把一条市场记录折成简况文档。
 * @param market - 解析后的记录。
 * @param locale - 界面语言。
 * @param updatedAt - 文档的生成时刻。
 * @returns `ProfileDocument`。
 */
export function profileOf(market: MarketRecord, locale: 'zh' | 'en', updatedAt: number = Date.now()): ProfileDocument {
  const facts: ProfileFact[] = [];
  const push = (label: string, value: string | undefined): void => {
    if (value === undefined) return;
    facts.push({ label, value });
  };

  const price = priceOf(market);
  const percent = probability(price);
  push(say(locale, '合约', 'Contract'), market.yesSubTitle ?? market.title);
  push(
    say(locale, '当前概率', 'Probability'),
    percent === undefined ? undefined : `${percent}（${dollars(price)}）`,
  );
  push(
    say(locale, '买一 / 卖一', 'Bid / ask'),
    market.yesBid === undefined || market.yesAsk === undefined
      ? undefined
      : `${dollars(market.yesBid)} / ${dollars(market.yesAsk)}`,
  );
  push(say(locale, '行权价', 'Strike'), strikeOf(market));
  push(say(locale, '结算时间', 'Settlement time'), when(market.closeTime, locale));
  push(say(locale, '状态', 'Status'), statusOf(market, locale));
  push(say(locale, '成交量（张）', 'Volume (contracts)'), contracts(market.volume, locale));
  push(say(locale, '持仓量（张）', 'Open interest (contracts)'), contracts(market.openInterest, locale));
  push(say(locale, '市场类型', 'Market type'), market.marketType);
  push(say(locale, '代码', 'Ticker'), market.ticker);

  const sections: ProfileSection[] = [{
    id: 'facts',
    title: say(locale, '合约', 'Contract'),
    kind: 'facts',
    facts,
  }];

  const rules = market.rulesPrimary;
  if (rules !== undefined) {
    sections.push({
      id: 'rules',
      title: say(locale, '结算规则', 'Settlement rules'),
      kind: 'text',
      text: rules,
    });
  }

  return {
    title: market.title ?? market.ticker,
    ...(market.yesSubTitle === undefined ? {} : { subtitle: `${market.yesSubTitle} · ${DETAIL_LABEL[locale]}` }),
    updatedAt,
    sections,
  };
}

/**
 * 造一个失败结果。
 * @param code - 封闭集合里的一档。
 * @param message - 给人看的说明。
 * @param retryable - 是否值得重试；给了就覆盖核心的缺省。
 * @returns 失败结果。
 */
function failure(code: Failure['code'], message: string, retryable?: boolean): Failure {
  return { ok: false, code, message, ...(retryable === undefined ? {} : { retryable }) };
}

/**
 * 简况切面。
 * @param options - 上游 origin。
 * @returns `detail` 切面（只实现 profile）。
 */
export function createKalshiDetail(options: DetailOptions = {}): DetailFacet {
  const base = options.base ?? BASE;
  const now = options.now ?? (() => Date.now());
  return {
    caps: { sections: ['profile'] },
    priority: DETAIL_PRIORITY,
    accepts(ref) {
      return ref.venue === VENUE_ID && acceptsKalshiTicker(ref.symbol);
    },
    async profile(q: DetailQuery, ports: DetailPorts) {
      const ticker = parseTicker(q.ticker);
      if (ticker === undefined) {
        return failure('not-covered', say(q.locale, '不是 Kalshi 标的。', 'Not a Kalshi instrument.'));
      }
      // DetailPorts 与 EgressPort 只共用 fetchJson 的形状；包一层，只用它。
      const port: EgressPort = { fetchJson: (url, init) => ports.fetchJson(url, init) };
      let market: MarketRecord | undefined;
      try {
        const response = await port.fetchJson(marketUrl(ticker, base), {
          headers: { 'user-agent': USER_AGENT },
        });
        if (response.status === 404) {
          return failure('not-covered', say(q.locale, `Kalshi 没有 ${ticker} 这个合约。`, `Kalshi has no market ${ticker}.`));
        }
        if (response.status === 429) {
          return failure('rate-limited', say(q.locale, 'Kalshi 限流（429），稍后重试。', 'Kalshi rate-limited (429); retry later.'), true);
        }
        if (response.status !== 200) {
          return failure('upstream-error', `kalshi /markets/${ticker} 上游返回 ${String(response.status)}`);
        }
        market = parseMarketDetail(response.body);
      } catch (error) {
        if (error instanceof KalshiError) {
          return failure(error.code === 'bad-args' ? 'not-covered' : error.code, error.message, error.code === 'rate-limited');
        }
        return failure('upstream-error', error instanceof Error ? error.message : String(error));
      }
      if (market === undefined) {
        return failure('upstream-error', say(q.locale, '上游市场记录的形状变了。', 'The upstream market record changed shape.'));
      }
      return { ok: true, data: profileOf(market, q.locale, now()), asOf: now() };
    },
  };
}
