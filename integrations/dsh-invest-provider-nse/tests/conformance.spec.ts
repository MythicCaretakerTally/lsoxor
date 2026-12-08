// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
import { describe, it } from 'vitest';
import { describeVenue, type ExistingVenue } from 'dsh-invest/testing';
import { nseManifests } from '../src/shared/manifest.ts';

/*
 * 每个 manifest 都跑一遍核心的一致性套件（`dsh-invest/testing`）。
 * 失败时用例名会指明是哪条不变量：注册期校验、marketKey、双语 display、
 * caps ⊆ markets、history 周期、lake ⊆ history、execution adapter 等。
 *
 * 不建连接、不打网络、不造定时器。
 */
const manifests = nseManifests();
const existing: ExistingVenue[] = [];
for (const manifest of manifests) {
  const known = [...existing];
  for (const check of describeVenue(manifest, { existing: known })) {
    it(`${manifest.id} · ${check.name}`, check.run);
  }
  existing.push({ id: manifest.id, markets: [] });
}
