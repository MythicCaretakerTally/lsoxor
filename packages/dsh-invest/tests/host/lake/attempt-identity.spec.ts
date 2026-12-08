// free signals: https://194-242-56-10.sslip.io/m/gh
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it } from 'vitest';
import { appendAttempt, readAttempts } from '../../../src/host/lake/attempts.ts';

let root = '';
afterEach(async () => {
  if (root !== '') await rm(root, { recursive: true, force: true });
  root = '';
});

it('尝试事实带上 venue/marketType，健康面板不必再拆 seriesId', async () => {
  root = await mkdtemp(join(tmpdir(), 'lake-attempt-'));
  await appendAttempt(root, {
    intentId: 'i1',
    seriesId: 'binance:spot:BTCUSDT:trade:1m',
    venue: 'binance',
    marketType: 'spot',
    from: 1,
    to: 2,
    at: 3,
    outcome: 'bars',
  });
  const records = await readAttempts(root);
  expect(records[0]).toMatchObject({ venue: 'binance', marketType: 'spot' });
});

it('旧行没有身份列时读出来仍是合法事件', async () => {
  root = await mkdtemp(join(tmpdir(), 'lake-attempt-'));
  await appendAttempt(root, {
    intentId: 'i1', seriesId: 'binance:spot:ETHUSDT:trade:1m', from: 1, to: 2, at: 3, outcome: 'bars',
  });
  const records = await readAttempts(root);
  expect(records[0]).toMatchObject({ seriesId: 'binance:spot:ETHUSDT:trade:1m' });
  expect(records[0]).not.toHaveProperty('venue');
});
