import { describe, it } from 'vitest';
import { describeVenue, type ExistingVenue } from 'dsh-invest/testing';
import { fortytwoManifests } from '../src/shared/manifest.ts';

const manifests = fortytwoManifests();
const existing: ExistingVenue[] = [];
for (const manifest of manifests) {
  const known = [...existing];
  for (const check of describeVenue(manifest, { existing: known })) {
    it(`${manifest.id} · ${check.name}`, check.run);
  }
  existing.push({ id: manifest.id, markets: [] });
}
