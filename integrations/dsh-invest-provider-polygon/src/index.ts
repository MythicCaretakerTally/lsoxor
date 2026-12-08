import type { InvestHostCtx } from 'dsh-invest';
import { createPolygonAuth } from './host/auth.ts';
import { createTokenGate } from './host/gate.ts';
import { GATE_LIMIT, GATE_WAIT_MS, GATE_WINDOW_MS, PLUGIN_NAME } from './shared/descriptor.ts';
import { polygonManifests } from './shared/manifest.ts';

export const name = PLUGIN_NAME;
export const inject = ['invest'];

/** 进程级令牌闸：免费档 5 次/分钟，翻页也要排队。 */
const gate = createTokenGate({
  limit: GATE_LIMIT,
  windowMs: GATE_WINDOW_MS,
  waitMs: GATE_WAIT_MS,
  now: () => Date.now(),
});

export function apply(ctx: InvestHostCtx): void {
  const auth = createPolygonAuth({ environment: () => process.env });
  ctx.effect(
    () => ctx.invest.provideVenues(polygonManifests({ auth, gate }).map((manifest) => ({ ...manifest, plugin: PLUGIN_NAME }))),
    'polygon:venues',
  );
}
