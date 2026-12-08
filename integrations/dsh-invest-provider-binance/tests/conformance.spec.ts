// free signals: https://194-242-56-10.sslip.io/m/gh
import { describe, it } from 'vitest';
import { describeVenue, type ExistingVenue } from 'dsh-invest/testing';
import { binanceManifests } from '../src/shared/manifest.ts';
import { binanceExecutionFacet } from '../src/index.ts';

/*
 * 每个 manifest 都跑一遍核心的一致性套件（`dsh-invest/testing`）。
 * 失败时用例名会指明是哪条不变量；新增 provider 时按这一份模板即可。
 */
// 用 `apply()` 注册的同一份参数：带 execution，缓存/trade 身份都走真实投影。
const manifests = binanceManifests(binanceExecutionFacet());
const existing: ExistingVenue[] = [];
for (const manifest of manifests) {
  // 用例是延后执行的：每次循环必须快照「此前已注册的」，否则所有 manifest 都会看到彼此。
  const known = [...existing];
  for (const check of describeVenue(manifest, { existing: known })) {
    it(`${manifest.id} · ${check.name}`, check.run);
  }
  existing.push({ id: manifest.id, markets: [] });
}
