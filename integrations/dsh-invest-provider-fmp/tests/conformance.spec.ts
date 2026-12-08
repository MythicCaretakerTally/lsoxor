import { describe, it } from 'vitest';
import { describeVenue, type ExistingVenue } from 'dsh-invest/testing';
import { fmpManifests } from '../src/shared/manifest.ts';
import { fixedAuth } from './helpers.ts';

/*
 * `intraday` 决定 caps 的周期表，两种取值都是可发布的配置，所以两份都要过
 * 一致性套件。两次是互斥部署，不能把上一份算进 `existing`（那会撞 id）。
 */
for (const intraday of [true, false] as const) {
  const existing: ExistingVenue[] = [];
  for (const manifest of fmpManifests({ auth: fixedAuth(), intraday })) {
    // 用例是延后执行的：每次循环必须快照「此前已注册的」，否则所有 manifest 都会看到彼此。
    const known = [...existing];
    for (const check of describeVenue(manifest, { existing: known })) {
      it(`${manifest.id} · intraday=${String(intraday)} · ${check.name}`, check.run);
    }
    existing.push({ id: manifest.id, markets: [] });
  }
}
