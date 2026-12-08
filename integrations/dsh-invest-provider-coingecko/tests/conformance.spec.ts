import { describe, it } from 'vitest';
import { describeVenue, type ExistingVenue } from 'dsh-invest/testing';
import { coingeckoManifest } from '../src/shared/manifest.ts';
import { fixedAuth } from './helpers.ts';

/*
 * 每个 manifest 都跑一遍核心的一致性套件（`dsh-invest/testing`）。
 * 这同时钉住 detail-only manifest 的合法性：`markets` 为空、只有 `detail` 切面。
 */
// 传显式的凭据解析器：provider 不再自己读 env，空构造也不再是合法用法。
for (const check of describeVenue(coingeckoManifest({ auth: fixedAuth(undefined) }))) {
  it(`coingecko · ${check.name}`, check.run);
}
