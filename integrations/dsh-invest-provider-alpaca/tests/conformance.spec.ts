// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
import { it } from 'vitest';
import { describeVenue } from 'dsh-invest/testing';
import { alpacaManifests } from '../src/shared/manifest.ts';
import { alpacaExecutionFacet } from '../src/index.ts';

const auth = { headers: () => ({ 'APCA-API-KEY-ID': 'id', 'APCA-API-SECRET-KEY': 'secret' }) };
for (const manifest of alpacaManifests({ auth })) {
  for (const check of describeVenue(manifest)) it(`${manifest.id} · ${check.name}`, check.run);
}
for (const manifest of alpacaManifests({ auth, execution: alpacaExecutionFacet() })) {
  for (const check of describeVenue(manifest)) it(`${manifest.id}(live) · ${check.name}`, check.run);
}
