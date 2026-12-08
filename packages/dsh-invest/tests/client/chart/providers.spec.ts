// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * Vela 的数据源表：注册表里的 `create` 优先，其余交给宿主适配器。
 *
 * 为什么这条要钉：核心不自带任何交易所，`ctx.invest.charts.register({ create })`
 * 是插件声明「这个源由我喂给 Vela」的唯一入口；没有 `create` 的源必须落在宿主
 * `/data` 路由上（代理、gzip、行情湖、计量都在那一侧）。写错方向的表现是：插件
 * 给了实现却永远用不到，或者前端又去直连交易所。
 *
 * @module tests/client/chart/providers
 */

import { describe, expect, it } from 'vitest';
import { createVelaProviders, hostProviderFor } from '../../../src/client/chart/vela-controller.ts';

describe('createVelaProviders', () => {
  it('注册了 create 的源用它,没注册的源回退宿主适配器', () => {
    const sentinel = { sentinel: true, listSymbols: async () => [] };
    const providers = createVelaProviders(['binance', 'coinbase'], [
      { id: 'coinbase', create: () => sentinel as never },
    ]);
    expect(Object.keys(providers).sort()).toEqual(['binance', 'coinbase']);
    // 注册表优先：插件声明的实现赢过宿主回退。
    expect(providers['coinbase']!()).toBe(sentinel);
    expect(providers['binance']!()).toBe(hostProviderFor('binance'));
  });

  it('create 是每次调用都造的工厂:表里存的是工厂,不是实例', () => {
    let created = 0;
    const providers = createVelaProviders(['myapi'], [
      { id: 'myapi', create: () => { created += 1; return { n: created }; } },
    ]);
    expect(providers['myapi']!()).toEqual({ n: 1 });
    expect(providers['myapi']!()).toEqual({ n: 2 });
    expect(created).toBe(2);
  });

  it('缺省不建任何源:客户端不再自带 venue 名单', () => {
    expect(createVelaProviders()).toEqual({});
  });

  it('没有列进 providerIds 的源不在表里;注册表里有 create 也不例外', () => {
    const providers = createVelaProviders(['binance'], [
      { id: 'kraken', create: () => ({ kind: 'fake' }) },
    ]);
    expect(Object.keys(providers)).toEqual(['binance']);
  });

  it('注册名按 id 大小写不敏感地匹配 create,但 key 原样保留调用方的写法', () => {
    const sentinel = { sentinel: true };
    const providers = createVelaProviders(['BINANCE'], [
      { id: 'binance', create: () => sentinel as never },
    ]);
    expect(Object.keys(providers)).toEqual(['BINANCE']);
    expect(providers['BINANCE']!()).toBe(sentinel);
  });
});
