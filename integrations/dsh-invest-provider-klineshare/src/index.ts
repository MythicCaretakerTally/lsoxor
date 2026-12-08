import type { InvestHostCtx } from 'dsh-invest';
import { readConfig, type ConfigInput } from './config.ts';
import { createAuth } from './host/auth.ts';
import { registerProviderConfig } from './host/provider-config.ts';
import { klineShareManifests } from './shared/manifest.ts';
import { PLUGIN_NAME } from './shared/descriptor.ts';

export { Config, readConfig, type ConfigInput } from './config.ts';
export const name = PLUGIN_NAME;
export const inject = ['invest'];

function credentialsOf(ctx: { get?(name: string): unknown; invest?: { credentials?: unknown } }): unknown {
  const seam = ctx.invest?.credentials;
  if (seam !== undefined) return seam;
  return typeof ctx.get === 'function' ? ctx.get('credentials') : undefined;
}

export function apply(ctx: InvestHostCtx & { get?(name: string): unknown }, config?: ConfigInput): void {
  const options = (): ReturnType<typeof readConfig> => readConfig(config);
  const auth = createAuth({
    options,
    credentials: () => credentialsOf(ctx),
    environment: () => process.env,
  });
  ctx.effect(() => ctx.invest.provideVenues(
    klineShareManifests(auth).map((manifest) => ({ ...manifest, plugin: PLUGIN_NAME })),
  ), 'klineshare:venues');
  registerProviderConfig(ctx, options, (message) => console.warn(`[${PLUGIN_NAME}] ${message}`));
}
