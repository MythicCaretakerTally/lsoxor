import { describe, it } from 'vitest';
import { describeVenue } from 'dsh-invest/testing';
import { cninfoManifest } from '../src/shared/manifest.ts';

/*
 * 每个 manifest 都跑一遍核心的一致性套件（`dsh-invest/testing`）。
 * 这同时钉住 detail-only manifest 的合法性：`markets` 为空、只有 `detail` 切面。
 */
for (const check of describeVenue(cninfoManifest())) {
  it(`cninfo · ${check.name}`, check.run);
}
