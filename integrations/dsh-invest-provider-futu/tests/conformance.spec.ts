// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
import { it } from 'vitest';
import { describeVenue } from 'dsh-invest/testing';
import { futuManifests } from '../src/shared/manifest.ts';

for (const manifest of futuManifests()) {
  for (const check of describeVenue(manifest)) it(`${manifest.id} · ${check.name}`, check.run);
}
