// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
import { describe, expect, it } from 'vitest';
import type { DetailPorts } from 'dsh-invest';
import { createKalshiDetail, profileOf } from '../src/host/detail.ts';
import { parseMarketRecord } from '../src/host/parse.ts';
import { BTC_DETAIL, BTC_MARKET, fakePort, NOT_FOUND_BODY } from './helpers.ts';

const NOW = Date.UTC(2026, 10, 28, 4, 45);
const TICKER = 'KXBTCD-26NOV2817-T58999.99';
/** 真实记录折成的 `MarketRecord`（profileOf 的内部形状）。 */
const RECORD = parseMarketRecord(BTC_MARKET)!;

/** 造一份详情端口（DetailPorts 只要 fetchJson / now / warn）。 */
function portsOf(respond: Parameters<typeof fakePort>[0]): DetailPorts {
  const port = fakePort(respond);
  return {
    fetchJson: (url, init) => port.fetchJson(url, init),
    now: () => NOW,
    warn: () => undefined,
  };
}

describe('kalshi detail accepts', () => {
  it('只认本 venue 的合法 ticker', () => {
    const detail = createKalshiDetail();
    expect(detail.accepts({ venue: 'kalshi', symbol: TICKER })).toBe(true);
    expect(detail.accepts({ venue: 'kalshi', symbol: 'kxbtcd-26nov2817-t58999.99' })).toBe(true);
    expect(detail.accepts({ venue: 'polymarket', symbol: TICKER })).toBe(false);
    expect(detail.accepts({ venue: 'kalshi', symbol: '' })).toBe(false);
  });
});

describe('kalshi detail profile', () => {
  it('规则、结算时间、行权价都在；概率来自买卖一中间价', async () => {
    const detail = createKalshiDetail({ now: () => NOW });
    const result = await detail.profile!(
      { venue: 'kalshi', ticker: TICKER, locale: 'zh' },
      portsOf(() => ({ status: 200, body: BTC_DETAIL })),
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.asOf).toBe(NOW);
    expect(result.data.title).toBe('Bitcoin price on Nov 28, 2026?');
    expect(result.data.subtitle).toBe('$59,000 or above · Kalshi');
    expect(result.data.updatedAt).toBe(NOW);

    const facts = result.data.sections.find((section) => section.id === 'facts');
    expect(facts?.kind).toBe('facts');
    if (facts?.kind !== 'facts') return;
    const byLabel = new Map(facts.facts.map((fact) => [fact.label, fact.value]));
    expect(byLabel.get('行权价')).toBe('≥ 58999.99');
    expect(byLabel.get('当前概率')).toBe('90.50%（$0.9050）');
    expect(byLabel.get('买一 / 卖一')).toBe('$0.9000 / $0.9100');
    expect(byLabel.get('状态')).toBe('可交易');
    expect(byLabel.get('成交量（张）')).toBe('60,453.5');
    expect(byLabel.get('持仓量（张）')).toBe('28,274.34');
    expect(byLabel.get('结算时间')).toContain('UTC');
    expect(byLabel.get('代码')).toBe(TICKER);

    const rules = result.data.sections.find((section) => section.id === 'rules');
    expect(rules?.kind).toBe('text');
    if (rules?.kind !== 'text') return;
    expect(rules.text).toBe(BTC_MARKET.rules_primary);
  });

  it('英文界面用英文标签', async () => {
    const result = await createKalshiDetail({ now: () => NOW }).profile!(
      { venue: 'kalshi', ticker: TICKER, locale: 'en' },
      portsOf(() => ({ status: 200, body: BTC_DETAIL })),
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.data.subtitle).toBe('$59,000 or above · Kalshi');
    const facts = result.data.sections[0]!;
    if (facts.kind !== 'facts') throw new Error('第一段应该是 facts');
    const labels = facts.facts.map((fact) => fact.label);
    expect(labels).toContain('Settlement time');
    expect(labels).toContain('Strike');
    expect(labels).toContain('Bid / ask');
  });

  it('没有 rules_primary 时省略规则段；没有 strike 时省略那一行', () => {
    const document = profileOf(
      { ...RECORD, rulesPrimary: undefined, floorStrike: undefined, capStrike: undefined },
      'zh',
      NOW,
    );
    expect(document.sections.map((section) => section.id)).toEqual(['facts']);
    const facts = document.sections[0]!;
    if (facts.kind !== 'facts') throw new Error('第一段应该是 facts');
    expect(facts.facts.some((fact) => fact.label === '行权价')).toBe(false);
  });

  it('区间合约两个行权价都显示', () => {
    const document = profileOf(
      { ...RECORD, ticker: 'KXBTC-26NOV28-B60000', floorStrike: 58_000, capStrike: 60_000 },
      'zh',
      NOW,
    );
    const facts = document.sections[0]!;
    if (facts.kind !== 'facts') throw new Error('第一段应该是 facts');
    expect(facts.facts.find((fact) => fact.label === '行权价')?.value).toBe('58000 – 60000');
  });

  it('404 / 429 / 5xx / 形状坏都折成结果对象，不抛', async () => {
    const cases = [
      [{ status: 404, body: NOT_FOUND_BODY }, 'not-covered'],
      [{ status: 429, body: NOT_FOUND_BODY }, 'rate-limited'],
      [{ status: 500, body: NOT_FOUND_BODY }, 'upstream-error'],
      [{ status: 200, body: { nope: true } }, 'upstream-error'],
    ] as const;
    for (const [reply, code] of cases) {
      const result = await createKalshiDetail({ now: () => NOW }).profile!(
        { venue: 'kalshi', ticker: TICKER, locale: 'zh' },
        portsOf(() => reply),
      );
      expect(result.ok).toBe(false);
      if (result.ok) continue;
      expect(result.code).toBe(code);
    }
    const rateLimited = await createKalshiDetail({ now: () => NOW }).profile!(
      { venue: 'kalshi', ticker: TICKER, locale: 'zh' },
      portsOf(() => ({ status: 429, body: NOT_FOUND_BODY })),
    );
    expect(rateLimited.ok).toBe(false);
    if (rateLimited.ok) return;
    expect(rateLimited.retryable).toBe(true);
  });

  it('坏 ticker 是 not-covered，且不打网络', async () => {
    const port = fakePort(() => ({ status: 200, body: BTC_DETAIL }));
    const result = await createKalshiDetail().profile!(
      { venue: 'kalshi', ticker: 'not a ticker', locale: 'zh' },
      { fetchJson: (url, init) => port.fetchJson(url, init), now: () => NOW, warn: () => undefined },
    );
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.code).toBe('not-covered');
    expect(port.calls).toEqual([]);
  });
});
