// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
import { describe, expect, it } from 'vitest';
import { createTradingApi } from '../../src/client/trading-api.ts';
import type { FetchInitLike, FetchLike, FetchResponseLike } from '../../src/client/shell.ts';

interface Call { url: string; init?: FetchInitLike }

function apiWith(body: unknown, options: { ok?: boolean; status?: number } = {}) {
  const calls: Call[] = [];
  const fetchImpl: FetchLike = async (url, init) => {
    calls.push({ url, ...(init === undefined ? {} : { init }) });
    return { ok: options.ok ?? true, status: options.status ?? 200, json: async () => body } as FetchResponseLike;
  };
  return { api: createTradingApi({ fetchImpl }), calls };
}

describe('trading api', () => {
  it('reads state and validates its shape', async () => {
    const { api, calls } = apiWith({ accounts: { items: [], revision: 0 }, strategies: { items: [], revision: 0 }, executorSessions: [] });
    await expect(api.readState()).resolves.toMatchObject({ executorSessions: [] });
    expect(calls[0]?.url).toBe('/dsh-invest/trading/state');
    const bad = apiWith({ accounts: {}, executorSessions: [] }).api;
    await expect(bad.readState()).rejects.toThrow('形状不符');
    const array = apiWith({ accounts: [], strategies: [], executorSessions: [] }).api;
    await expect(array.readState()).rejects.toThrow('形状不符');
  });


  it('probes the egress IP on the path the form selected', async () => {
    const global = apiWith({ ip: '203.0.113.7', ipv4: '203.0.113.7', ipv6: '2001:db8::1', source: 'ipify', at: 1 });
    await expect(global.api.egressIp?.()).resolves.toEqual({
      ip: '203.0.113.7', ipv4: '203.0.113.7', ipv6: '2001:db8::1', source: 'ipify', at: 1,
    });
    expect(global.calls[0]?.url).toBe('/dsh-invest/trading/egress-ip');
    expect(global.calls[0]?.init?.method).toBeUndefined();

    // 空字符串不是地址:不能画出一行空气。
    const empty = apiWith({ ip: '203.0.113.7', ipv4: '', ipv6: '  ' });
    await expect(empty.api.egressIp?.()).resolves.toEqual({ ip: '203.0.113.7' });

    const direct = apiWith({ ip: '198.51.100.4' });
    await expect(direct.api.egressIp?.({ mode: 'none' })).resolves.toEqual({ ip: '198.51.100.4' });
    expect(direct.calls[0]?.init?.method).toBe('POST');
    expect(direct.calls[0]?.init?.body).toBe(JSON.stringify({ proxy: { mode: 'none' } }));

    const custom = apiWith({ ip: '198.51.100.8' });
    await expect(custom.api.egressIp?.({ mode: 'custom', url: 'http://127.0.0.1:7890' })).resolves.toMatchObject({ ip: '198.51.100.8' });
    // 代理地址可能带凭据,走 body 而不是 query string。
    expect(custom.calls[0]?.init?.body).toBe(JSON.stringify({ proxy: { mode: 'custom', url: 'http://127.0.0.1:7890' } }));

    // 空 IP 不是成功:白名单里填一个空值只会让 Key 全部被拒。
    await expect(apiWith({ ip: '  ' }).api.egressIp?.()).rejects.toThrow('出口 IP 响应不完整');
  });

  it('lists backtest engines and validates the response shape', async () => {
    const { api, calls } = apiWith({ engines: [{ id: 'builtin:simple' }] });
    await expect(api.listBacktestEngines?.()).resolves.toEqual([{ id: 'builtin:simple' }]);
    expect(calls[0]?.url).toBe('/dsh-invest/trading/backtest-engines');
    await expect(apiWith({ engines: {} }).api.listBacktestEngines?.()).rejects.toThrow('回测引擎响应形状不符');
  });

  it('runs a backtest and validates the response shape', async () => {
    const { api, calls } = apiWith({ result: { engineId: 'builtin:simple' } });
    const input = { sources: ['BINANCE'], initialCash: 1000, bars: [{ time: 1, open: 1, high: 1, low: 1, close: 1 }] };
    await expect(api.runBacktest?.(input)).resolves.toMatchObject({ engineId: 'builtin:simple' });
    expect(calls[0]?.url).toBe('/dsh-invest/trading/backtest/run');
    expect(calls[0]?.init?.method).toBe('POST');
    await expect(apiWith({ result: null }).api.runBacktest?.(input)).rejects.toThrow('回测响应形状不符');
  });


  it('estimates backtest costs and validates the response shape', async () => {    const { api, calls } = apiWith({ estimate: { feeBps: 10, slippageBps: 5, fundingBps: 0, asOf: 1 } });
    await expect(api.estimateBacktest?.({ sources: ['BINANCE'] })).resolves.toMatchObject({ feeBps: 10, slippageBps: 5 });
    expect(calls[0]?.url).toBe('/dsh-invest/trading/backtest/estimate');
    expect(calls[0]?.init?.method).toBe('POST');
    expect(calls[0]?.init?.body).toBe(JSON.stringify({ sources: ['BINANCE'] }));
    // 缺 estimate 与 feeBps 不是数字都算形状不符,不能把 undefined 当成 0 画出去。
    await expect(apiWith({}).api.estimateBacktest?.({ sources: ['BINANCE'] })).rejects.toThrow('回测估算响应形状不符');
    await expect(apiWith({ estimate: { feeBps: 'x', slippageBps: 5 } }).api.estimateBacktest?.({ sources: ['BINANCE'] })).rejects.toThrow('回测估算响应形状不符');
  });

  it('reads bars from the data route and validates the response', async () => {
    const { api, calls } = apiWith({ bars: [{ time: 1, open: 1, high: 1, low: 1, close: 1 }] });
    await expect(api.readBars?.({ venue: 'binance', ticker: 'BTCUSDT', timeframe: '1h', limit: 5 })).resolves.toHaveLength(1);
    expect(calls[0]?.url).toContain('/dsh-invest/data/binance/bars?');
    // 回测 UI 用契约写法，legacy /data 走 Vela 写法。
    expect(new URL(calls[0]?.url ?? '', 'http://localhost').searchParams.get('timeframe')).toBe('60');
    // 回测取 K 线是历史读取:必须带 observe=0,否则最后一根收盘价会被当成现价喂给运行时。
    expect(new URL(calls[0]?.url ?? '', 'http://localhost').searchParams.get('observe')).toBe('0');
    await expect(apiWith({ bars: null }).api.readBars?.({ venue: 'binance', ticker: 'BTCUSDT', timeframe: '1h', limit: 5 })).rejects.toThrow('行情响应形状不符');
  });

  it('reads and writes the strategy document endpoint', async () => {
    const { api, calls } = apiWith({ path: 'strategies/main/strategy.md', markdown: '# Main\n' });
    await expect(api.readStrategyDocument?.('p1')).resolves.toEqual({ path: 'strategies/main/strategy.md', markdown: '# Main\n' });
    expect(calls[0]?.url).toBe('/dsh-invest/trading/strategies/p1/document');
    await expect(api.writeStrategyDocument?.('p1', '# Next')).resolves.toEqual({ path: 'strategies/main/strategy.md', markdown: '# Main\n' });
    expect(calls[1]?.init?.method).toBe('PUT');
    const bad = apiWith({ path: 1 }).api;
    await expect(bad.readStrategyDocument?.('p1')).rejects.toThrow('策略文档响应形状不符');
  });

    it('deletes a strategy with the revision in the query', async () => {
    const { api, calls } = apiWith({ revision: 5 });
    await expect(api.deleteStrategy?.('p 1', 4)).resolves.toMatchObject({ revision: 5 });
    expect(calls[0]?.url).toBe('/dsh-invest/trading/strategies/p%201?baseRevision=4');
    expect(calls[0]?.init?.method).toBe('DELETE');
  });







  it('reads the strategy directory listing and drops malformed rows', async () => {
    const { api, calls } = apiWith({
      path: 'strategies/main',
      files: [
        { name: 'sessions/', kind: 'directory', size: 0, entries: 2, updatedAt: 10 },
        { name: 'strategy.md', kind: 'file', size: 12, updatedAt: 11 },
        { name: 'bad.md', kind: 'symlink', size: 1, updatedAt: 12 },
        { name: 'no-size.md', kind: 'file', updatedAt: 13 },
      ],
    });
    await expect(api.readStrategyFiles?.('p1')).resolves.toEqual({
      path: 'strategies/main',
      files: [
        { name: 'sessions/', kind: 'directory', size: 0, entries: 2, updatedAt: 10 },
        { name: 'strategy.md', kind: 'file', size: 12, updatedAt: 11 },
      ],
    });
    expect(calls[0]?.url).toBe('/dsh-invest/trading/strategies/p1/files');
    await expect(apiWith({ path: 'strategies/main' }).api.readStrategyFiles?.('p1')).rejects.toThrow('策略文件响应形状不符');
    await expect(apiWith({ files: [] }).api.readStrategyFiles?.('p1')).rejects.toThrow('策略文件响应形状不符');
  });

  it('reads the strategy signal script; configured:false is a state, not a failure', async () => {
    const script = {
      configured: true,
      path: 'strategies/main/signal.pine',
      script: 'plot(close > open ? 1 : -1, title="signal")\n',
      config: { timeframe: '5', plot: 'signal' },
    };
    const { api, calls } = apiWith(script);
    await expect(api.readStrategySignal?.('p1')).resolves.toEqual(script);
    expect(calls[0]?.url).toBe('/dsh-invest/trading/strategies/p1/signal');

    await expect(apiWith({ configured: false }).api.readStrategySignal?.('p1'))
      .resolves.toEqual({ configured: false });
    await expect(apiWith({ configured: true, path: 'x' }).api.readStrategySignal?.('p1'))
      .rejects.toThrow('策略信号脚本响应形状不符');
    await expect(apiWith({}).api.readStrategySignal?.('p1'))
      .rejects.toThrow('策略信号脚本响应形状不符');
  });













  it('lists risk rules with their labels and drops malformed entries', async () => {
    const { api } = apiWith({ rules: [
      { id: 'full-access', label: 'Full access', builtin: true },
      { id: 'human-approval', label: 'Human approval', builtin: true },
      { id: 7, label: 'bad' },
      { id: 'bad:fields', version: 2, label: 7 },
      null,
      [],
    ] });
    await expect(api.listRiskRules()).resolves.toEqual([
      { id: 'full-access', label: 'Full access', builtin: true },
      { id: 'human-approval', label: 'Human approval', builtin: true },
      { id: 'bad:fields' },
    ]);
    await expect(apiWith({}).api.listRiskRules()).resolves.toEqual([]);
  });







});
