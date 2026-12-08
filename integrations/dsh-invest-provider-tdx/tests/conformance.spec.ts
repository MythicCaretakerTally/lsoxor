import { describe, it } from 'vitest';
import { describeVenue } from 'dsh-invest/testing';
import { TdxDays } from '../src/host/days.ts';
import { tdxVenue } from '../src/shared/manifest.ts';

const manifest = tdxVenue({ days: new TdxDays({ now: () => Date.now() }) });

for (const check of describeVenue(manifest)) {
  it(`tdx · ${check.name}`, check.run);
}
