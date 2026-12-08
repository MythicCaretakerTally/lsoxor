// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
import { describe, expect, it } from 'vitest';
import { describeVenue, type ExistingVenue } from 'dsh-invest/testing';
import { infowayManifests } from '../src/shared/manifest.ts';

/*
 * 九份 manifest 一起过一致性套件。跨 manifest 的撞 id 检查要靠 `existing`:
 * 用例是延后执行的,所以每次循环必须快照「此前已注册的」。
 */
const existing: ExistingVenue[] = [];
for (const manifest of infowayManifests()) {
  const known = [...existing];
  for (const check of describeVenue(manifest, { existing: known })) {
    it(`${manifest.id} · ${check.name}`, check.run);
  }
  existing.push({ id: manifest.id, markets: [] });
}

describe('infoway manifests', () => {
  it('九个 venue,id 唯一且只用小写与点', () => {
    const manifests = infowayManifests();
    expect(manifests.map((manifest) => manifest.id)).toEqual([
      'infoway.us',
      'infoway.hk',
      'infoway.cn',
      'infoway.jp',
      'infoway.in',
      'infoway.kr',
      'infoway.tw',
      'infoway.crypto',
      'infoway.fx',
    ]);
    for (const manifest of manifests) expect(manifest.id).toMatch(/^[a-z][a-z0-9.]*$/);
  });
});
