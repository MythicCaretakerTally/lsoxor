import { it } from 'vitest';
import { describeVenue } from 'dsh-invest/testing';
import { createTokenGate } from '../src/host/gate.ts';
import { polygonManifests } from '../src/shared/manifest.ts';

const auth = { resolve: async () => 'k' };
const gate = createTokenGate({ limit: 1, windowMs: 60_000, now: () => 0, waitMs: 0 });
for (const manifest of polygonManifests({ auth, gate })) {
  for (const check of describeVenue(manifest)) it(`${manifest.id} · ${check.name}`, check.run);
}
