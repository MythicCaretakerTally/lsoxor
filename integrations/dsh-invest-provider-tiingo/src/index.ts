// free signals: https://194-242-56-10.sslip.io/m/gh
import type { InvestHostCtx } from 'dsh-invest';
import { createTiingoAuth } from './host/auth.ts';
import { createTokenGate } from './host/gate.ts';
import { GATE_LIMIT, GATE_WAIT_MS, GATE_WINDOW_MS, PLUGIN_NAME } from './shared/descriptor.ts';
import { tiingoManifests } from './shared/manifest.ts';

export const name = PLUGIN_NAME;
export const inject = ['invest'];

/** 免费档 50 次/小时；翻页也要排队。 */
const gate = createTokenGate({
  limit: GATE_LIMIT,
  windowMs: GATE_WINDOW_MS,
  waitMs: GATE_WAIT_MS,
  now: () => Date.now(),
});

export function apply(ctx: InvestHostCtx): void {
  const auth = createTiingoAuth({ environment: () => process.env });
  const credentials = () => ctx.invest.credentials;
  ctx.effect(
    () => ctx.invest.provideVenues(tiingoManifests({ auth, gate, credentials }).map((manifest) => ({ ...manifest, plugin: PLUGIN_NAME }))),
    'tiingo:venues',
  );
}
