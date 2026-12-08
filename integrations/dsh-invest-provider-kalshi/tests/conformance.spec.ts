// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
import { describe, it } from 'vitest';
import { describeVenue, type ExistingVenue } from 'dsh-invest/testing';
import { kalshiExecutionFacet } from '../src/host/execution.ts';
import { kalshiManifests } from '../src/shared/manifest.ts';

/*
 * 每个 manifest 都跑一遍核心的一致性套件（`dsh-invest/testing`）。
 * 失败时用例名会指明是哪条不变量。
 *
 * 12 条纯数据检查：注册期校验（V1–V7）、marketKey 可重现且不重复、双语 display、
 * caps ⊆ markets、history 周期可翻 Vela、stream 的 connKey/unwatch、detail sections、
 * lake ⊆ history、execution adapter、图标 sanitize、caps 可序列化。
 * 不建连接、不打网络、不造定时器。
 */
const manifests = kalshiManifests({ execution: kalshiExecutionFacet() });
const existing: ExistingVenue[] = [];
for (const manifest of manifests) {
  // 用例是延后执行的：每次循环必须快照「此前已注册的」，否则所有 manifest 都会看到彼此。
  const known = [...existing];
  for (const check of describeVenue(manifest, { existing: known })) {
    it(`${manifest.id} · ${check.name}`, check.run);
  }
  existing.push({ id: manifest.id, markets: [] });
}
