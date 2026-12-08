// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 执行切面：每个东财 venue 都有本地模拟盘，id 的第三段是**湖的市场键**。
 *
 * 单独成文件是为了让「manifest 暴露了 execution」与「模拟盘 id 拼法」在失败的
 * 用例名里一眼可读；paper 账本的行为在 `tests/paper.spec.ts`。
 */

import { describe, expect, it } from 'vitest';
import type { ExecutorScope } from 'dsh-invest';
import { eastmoneyExecutionFacet } from '../src/host/execution.ts';
import { lakeMarketTypeOf } from '../src/host/lake.ts';
import { VENUES } from '../src/shared/descriptor.ts';
import { eastmoneyManifests } from '../src/shared/manifest.ts';

/** `createIn` 只需要把 scope 原样交给执行器，取数要到 place/snapshot 才发生。 */
const scope = {} as unknown as ExecutorScope;

describe('eastmoneyExecutionFacet', () => {
  it('只声明 paper，市场键与湖一致，且不要凭据', () => {
    const facet = eastmoneyExecutionFacet('eastmoney.sh.etf', 'etf');
    expect(facet.caps.modes).toEqual(['paper']);
    expect(facet.caps.markets).toEqual(['etf']);
    expect(facet.caps.methods).toContain('createOrder');
    expect(facet.credential).toEqual([]);
    expect(facet.perMarket).toBe(true);
    expect(facet.modesFor!('etf')).toEqual(['paper']);
    // 本地模拟盘不挂交易所适配器（没有凭据/探针可连）。
    expect(facet.adapter).toBeUndefined();
  });

  it('executorId / createIn 用同一个拼法：paper:<venue>:<market>', () => {
    const facet = eastmoneyExecutionFacet('eastmoney.sz.stock', 'stock');
    expect(facet.executorId!('paper', 'stock')).toBe('paper:eastmoney.sz.stock:stock');
    const executor = facet.createIn!('paper', 'stock', scope);
    expect(executor.id).toBe('paper:eastmoney.sz.stock:stock');
    expect(executor.venue).toBe('eastmoney.sz.stock');
    // `market` 是核心的现货/衍生品轴；湖的市场键只进 id。
    expect(executor.market).toBe('spot');
    expect(executor.mode).toBe('paper');
    expect(executor.modes).toEqual(['paper']);
    expect(executor.orderTypes).toEqual(['limit', 'market']);
    expect(executor.credentialFields).toBeUndefined();
  });

  it('五个 venue 的执行器 id 与湖市场类型一一对应', () => {
    const ids = VENUES.map((venue) => {
      const facet = eastmoneyExecutionFacet(venue.id, lakeMarketTypeOf(venue.id));
      return facet.executorId!('paper', lakeMarketTypeOf(venue.id));
    });
    expect(ids).toEqual([
      'paper:eastmoney.sh.etf:etf',
      'paper:eastmoney.sh.stock:stock',
      'paper:eastmoney.sz.etf:etf',
      'paper:eastmoney.sz.stock:stock',
      'paper:eastmoney.bj.stock:stock',
    ]);
  });
});

describe('manifests', () => {
  it('可交易的场内 venue 都暴露 execution，市场键是它的湖市场类型', () => {
    // 指数/板块是 history-only venue，不挂执行切面；其余五个场内 venue 必须有。
    const executable = eastmoneyManifests().filter((manifest) => manifest.facets.execution !== undefined);
    expect(executable).toHaveLength(5);
    for (const manifest of executable) {
      const execution = manifest.facets.execution;
      expect(execution, `${manifest.id} 缺 execution 切面`).toBeDefined();
      const market = lakeMarketTypeOf(manifest.id);
      expect(execution!.caps.markets).toEqual([market]);
      expect(execution!.caps.modes).toEqual(['paper']);
      expect(execution!.executorId!('paper', market)).toBe(`paper:${manifest.id}:${market}`);
    }
  });
});
