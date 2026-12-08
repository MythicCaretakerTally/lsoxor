// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
import { describeVenue, type ExistingVenue } from 'dsh-invest/testing';
import { it } from 'vitest';
import { sinaManifests } from '../src/shared/manifest.ts';

/*
 * 新浪的 A 股与期货两份 manifest；走核心的一致性套件，assetClass/marketType 与 caps 由它守。
 * 取数行为在各自的 history/quote/stream 用例里测。
 */
const existing: ExistingVenue[] = [];
for (const manifest of sinaManifests()) {
  const known = [...existing];
  for (const check of describeVenue(manifest, { existing: known })) {
    it(`${manifest.id} · ${check.name}`, check.run);
  }
  existing.push({ id: manifest.id, markets: [] });
}
