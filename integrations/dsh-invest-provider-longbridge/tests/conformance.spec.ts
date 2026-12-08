// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
import { describe, expect, it } from 'vitest';
import type { ExecutorScope } from 'dsh-invest';
import { describeVenue, type ExistingVenue } from 'dsh-invest/testing';
import { longbridgeExecutionFacet, longbridgeDetailFacet } from '../src/index.ts';
import { longbridgeManifests } from '../src/shared/manifest.ts';

/*
 * 每个 manifest 都跑一遍核心的一致性套件（`dsh-invest/testing`）。
 * 失败时用例名会指明是哪条不变量；新增 provider 时按这一份模板即可。
 *
 * 传**运行时真实参数**（execution + detail）：空构造会让 V6（adapter 声明的
 * 执行器）与 detail sections 的检查空转成永远绿。
 */
const manifests = longbridgeManifests({ env: {} }, longbridgeExecutionFacet(), longbridgeDetailFacet());
const existing: ExistingVenue[] = [];
for (const manifest of manifests) {
  // 用例是延后执行的：每次循环必须快照「此前已注册的」，否则所有 manifest 都会看到彼此。
  const known = [...existing];
  for (const check of describeVenue(manifest, { existing: known })) {
    it(`${manifest.id} · ${check.name}`, check.run);
  }
  existing.push({ id: manifest.id, markets: [] });
}

/** 执行器只用到 `now` 与按需解析的 `egress`；创建执行器本身不发请求。 */
const scope = {
  root: '/tmp/ws',
  now: () => 1_700_000_000_000,
  egress: async () => async () => ({ status: 200, text: async () => '' }),
} as unknown as ExecutorScope;

describe('longbridge execution 一致性', () => {
  it('caps.methods 只声明执行器真的实现了的方法', () => {
    const execution = manifests[0]!.facets.execution!;
    expect(execution.caps.methods).toEqual([
      'createOrder', 'cancelOrder', 'fetchBalance', 'fetchPositions',
    ]);
    // 两边都没实现：声明它们会让账户页出现点不动的入口。
    expect(execution.caps.methods).not.toContain('fetchOrders');
    expect(execution.caps.methods).not.toContain('fetchMyTrades');

    const executor = execution.create!('live', scope);
    expect(typeof executor.place).toBe('function');        // createOrder
    expect(typeof executor.cancel).toBe('function');       // cancelOrder
    expect(typeof executor.snapshot).toBe('function');     // fetchBalance + fetchPositions
    // 核心没有「成交列表」语义，执行器也就没有这个方法。
    expect(executor).not.toHaveProperty('fetchMyTrades');
  });
});
