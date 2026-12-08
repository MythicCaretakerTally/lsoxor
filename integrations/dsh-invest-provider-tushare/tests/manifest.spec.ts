// free signals: https://194-242-56-10.sslip.io/m/gh
import { describe, expect, it } from 'vitest';
import { assertVenue, describeVenue } from 'dsh-invest/testing';
import { tushareManifests } from '../src/shared/manifest.ts';

describe('tushare manifest', () => {
  const manifests = tushareManifests();
  const manifest = manifests.find((one) => one.id === 'tushare.sh.stock')!;

  it('按交易所三份 venue，id 形如 <provider>.<exchange>.<kind>', () => {
    expect(manifests.map((one) => one.id)).toEqual([
      'tushare.sh.stock',
      'tushare.sz.stock',
      'tushare.bj.stock',
    ]);
    for (const one of manifests) {
      expect(one.assetClass).toBe('equity');
      expect(one.marketType).toBe('stock');
      expect(one.markets).toHaveLength(1);
      expect(one.markets[0]!.family).toBe('stock');
      expect(one.defaultMarket).toBe('stock');
      expect(one.defaultInstrument?.ticker).toMatch(/^\d{6}$/);
    }
  });

  it('一份 manifest：一个 A 股市场 + catalog / history / paper', () => {
    expect(manifest!.facets.catalog).toBeDefined();
    expect(manifest!.facets.history).toBeDefined();
    // 没有的面不要声明：声明了界面就会画一个点不动的入口。
    expect(manifest!.facets.snapshot).toBeUndefined();
    expect(manifest!.facets.stream).toBeUndefined();
    expect(manifest!.facets.detail).toBeUndefined();
    expect(manifest!.facets.lake).toBeUndefined();
    expect(manifest!.facets.execution?.caps.modes).toEqual(['paper']);
  });

  it('周期是契约写法，页宽是上游真实上限，复权只声明兑现得了的两档', () => {
    const caps = manifest.facets.history!.caps;
    expect(caps.timeframes).toEqual(['1d', '1w', '1M', '1m', '5m', '15m', '30m', '1h']);
    expect(caps.adjust).toEqual(['qfq', 'hfq']);
    // 三档周期共用一个 pageSize，取最小（monthly 4500），否则 monthly 的翻页会错一页。
    expect(caps.pageSize).toBe(4500);
    expect(caps.markets).toBeUndefined();
  });

  it('目录声明带名字，且只有 stock 一个市场', () => {
    const caps = manifest.facets.catalog!.caps;
    expect(caps.names).toBe(true);
    expect(caps.markets).toEqual(['stock']);
  });

  it('符号语法认裸码，且只认自己那个交易所的号段', () => {
    const grammar = manifest.markets[0]!.symbols;
    if (!('matches' in grammar)) throw new Error('tushare 的符号语法应该是谓词');
    expect(grammar.matches('600519')).toBe(true);
    // 上游写法也认（用户会粘 ts_code），但不是目录产出的规范写法。
    expect(grammar.matches('600519.SH')).toBe(true);
    // 深市代码不在沪市 venue 里 —— 它属于 tushare.sz.stock。
    expect(grammar.matches('000001')).toBe(false);
    expect(grammar.matches('920982')).toBe(false);
    expect(grammar.matches('BTCUSDT')).toBe(false);
  });

  it('时钟是 A 股两段 + 法定休市日（周末由宿主跳过）', () => {
    const clock = manifest.markets[0]!.clock!;
    expect(clock.timezone).toBe('Asia/Shanghai');
    expect(clock.sessions).toEqual([
      { open: '09:30', close: '11:30' },
      { open: '13:00', close: '15:00' },
    ]);
    expect(clock.holidays).toContain('2026-10-01');
    // 周末不重复列。
    for (const holiday of clock.holidays ?? []) {
      const weekday = new Date(`${holiday}T00:00:00Z`).getUTCDay();
      expect(weekday).not.toBe(0);
      expect(weekday).not.toBe(6);
    }
  });

  it('需要凭据（宿主才会按工作区注入 q.credentials）', () => {
    expect(manifest.requiresApiKey).toBe(true);
  });

  it('三份都过一致性套件（V1–V7，含「同 id 不可重复」）', () => {
    for (const one of manifests) {
      // 另外两份当作「已注册」传给校验器，顺便证明三个 id 互不冲突。
      const existing = manifests
        .filter((other) => other !== one)
        .map((other) => ({ id: other.id, markets: ['stock' as const] }));
      assertVenue(one, { existing });
      expect(describeVenue(one).length).toBeGreaterThan(0);
    }
  });
});
