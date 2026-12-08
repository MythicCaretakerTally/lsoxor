// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
import { it } from 'vitest';
import { describeVenue } from 'dsh-invest/testing';
import { tickDbManifests } from '../src/shared/manifest.ts';
import { auth } from './helpers.ts';

const [manifest] = tickDbManifests(auth);
for (const check of describeVenue(manifest!, { existing: [] })) it(check.name, check.run);
