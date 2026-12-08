// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
import { describe, expect, it } from 'vitest';
import type { DetailPorts } from 'dsh-invest';
import { createPolymarketDetail } from '../src/host/detail.ts';
import { gammaMarket } from './helpers.ts';

/**
 * 造一个 DetailPorts 替身。
 * @param status - 上游状态。
 * @param body - 上游正文。
 */
function portsOf(status: number, body: unknown): DetailPorts {
  return {
    fetchJson: async () => ({ status, body }),
    now: () => 1_794_000_000_000,
    warn: () => { /* 用例里不需要诊断 */ },
  };
}

describe('详情 provider', () => {
  it('只认本 venue 的 ticker', () => {
    const detail = createPolymarketDetail();
    expect(detail.accepts({ venue: 'polymarket', symbol: '559652.1' })).toBe(true);
    expect(detail.accepts({ venue: 'binance', symbol: '559652' })).toBe(false);
    expect(detail.accepts({ venue: 'polymarket', symbol: 'BTCUSDT' })).toBe(false);
  });

  it('caps 只声明 profile,且与实现一一对应', () => {
    const detail = createPolymarketDetail();
    expect(detail.caps.sections).toEqual(['profile']);
    expect(typeof detail.profile).toBe('function');
  });

  it('简况:结果 / 概率 / 结算时间 / 全部 outcome / 结算规则', async () => {
    const detail = createPolymarketDetail({ now: () => 1_794_000_000_000 });
    const result = await detail.profile!({
      venue: 'polymarket',
      ticker: '559652.1',
      locale: 'zh',
    }, portsOf(200, gammaMarket()));
    expect(result.ok).toBe(true);
    if (!result.ok) return;

    const document = result.data;
    expect(document.title).toBe('Will Gavin Newsom win the 2028 Democratic presidential nomination?');
    expect(document.subtitle).toContain('No');

    const facts = document.sections.find((section) => section.id === 'facts');
    expect(facts?.kind).toBe('facts');
    if (facts?.kind !== 'facts') return;
    const labels = facts.facts.map((fact) => fact.label);
    expect(labels).toContain('结果');
    expect(labels).toContain('当前概率');
    expect(labels).toContain('结算时间');
    // ticker 是 .1 → 面板显示 No 一侧的概率。
    expect(facts.facts.find((fact) => fact.label === '当前概率')?.value).toBe('89.75%');

    const table = document.sections.find((section) => section.id === 'outcomes');
    expect(table?.kind).toBe('table');
    if (table?.kind === 'table') {
      expect(table.rows).toEqual([['Yes', '10.25%'], ['No', '89.75%']]);
    }

    const rules = document.sections.find((section) => section.id === 'rules');
    expect(rules?.kind).toBe('text');
    if (rules?.kind === 'text') expect(rules.text).toContain('Gavin Newsom');
  });

  it('英文界面给英文标签', async () => {
    const detail = createPolymarketDetail();
    const result = await detail.profile!({ venue: 'polymarket', ticker: '559652', locale: 'en' }, portsOf(200, gammaMarket()));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.data.sections[0]!.title).toBe('Market');
  });

  it('404 是 not-covered(不是「稍后重试」)', async () => {
    const detail = createPolymarketDetail();
    const result = await detail.profile!({ venue: 'polymarket', ticker: '559652', locale: 'zh' }, portsOf(404, null));
    expect(result).toMatchObject({ ok: false, code: 'not-covered' });
  });

  it('429 是 rate-limited(可重试)', async () => {
    const detail = createPolymarketDetail();
    const result = await detail.profile!({ venue: 'polymarket', ticker: '559652', locale: 'zh' }, portsOf(429, { error: 'slow' }));
    expect(result).toMatchObject({ ok: false, code: 'rate-limited', retryable: true });
  });

  it('形状不符的正文是 upstream-error,不是空面板', async () => {
    const detail = createPolymarketDetail();
    const result = await detail.profile!({ venue: 'polymarket', ticker: '559652', locale: 'zh' }, portsOf(200, { id: null }));
    expect(result).toMatchObject({ ok: false, code: 'upstream-error' });
  });
});
