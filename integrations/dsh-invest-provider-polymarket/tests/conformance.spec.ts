// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
import { describe, it } from 'vitest';
import { describeVenue } from 'dsh-invest/testing';
import { polymarketManifests } from '../src/shared/manifest.ts';

// 与本包 `apply()` 注册的是同一份 manifest；execution 现在同时投影 paper + live。
for (const manifest of polymarketManifests()) {
  describe(`${manifest.id} 一致性套件`, () => {
    for (const check of describeVenue(manifest)) it(check.name, check.run);
  });
}
