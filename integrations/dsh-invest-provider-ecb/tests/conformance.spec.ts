import { describeVenue, type ExistingVenue } from 'dsh-invest/testing';
import { it } from 'vitest';
import { ecbManifests } from '../src/shared/manifest.ts';

/*
 * ECB 只有一份 manifest；走核心的一致性套件，assetClass/marketType 与 caps 由它守。
 * 数据源自己的一致性在 fx.spec.ts 里测，这里只回答「声明是否自洽」。
 */
const existing: ExistingVenue[] = [];
for (const manifest of ecbManifests()) {
  const known = [...existing];
  for (const check of describeVenue(manifest, { existing: known })) {
    it(`${manifest.id} · ${check.name}`, check.run);
  }
  existing.push({ id: manifest.id, markets: [] });
}
