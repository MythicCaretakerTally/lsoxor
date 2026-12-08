// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
import { it } from 'vitest';
import { describeVenue } from 'dsh-invest/testing';
import { createTokenGate } from '../src/host/gate.ts';
import { finnhubManifests } from '../src/shared/manifest.ts';

const auth = { environment: () => ({ FINNHUB_API_KEY: 'test-key-not-real' }) };
const gate = createTokenGate({ limit: 1, windowMs: 60_000, now: () => 0, waitMs: 0 });

for (const manifest of finnhubManifests({ auth, gate })) {
  for (const check of describeVenue(manifest)) it(`${manifest.id} · ${check.name}`, check.run);
}
