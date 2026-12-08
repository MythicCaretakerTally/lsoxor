// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
import { expect, it } from 'vitest';
import * as bridgeModule from '../src/index.ts';
import { createExecutorBridge } from '../src/bridge.ts';
import { fakeCompose } from './helpers/fake-compose.ts';
import { call } from './helpers/fixtures.ts';

it('redacts a generic thrown error', async () => {
  const bridge = createExecutorBridge(fakeCompose({ submitError: new Error('secret token=abc') }));
  const result = await bridge.submit(call());
  expect(result).toEqual({ ok: false, code: 'rejected', message: 'submit failed' });
  expect(JSON.stringify(result)).not.toContain('secret');
  expect(JSON.stringify(result)).not.toContain('token');
});

it('redacts an unknown error code', async () => {
  const bridge = createExecutorBridge(fakeCompose({ submitError: Object.assign(new Error('ENOENT'), { code: 'ENOENT' }) }));
  expect(await bridge.submit(call())).toEqual({ ok: false, code: 'rejected', message: 'submit failed' });
});

it('reports a closed compose distinctly and never rejects', async () => {
  const bridge = createExecutorBridge(fakeCompose({ submitError: Object.assign(new Error('writer closed'), { code: 'closed' }) }));
  await expect(bridge.submit(call())).resolves.toEqual({ ok: false, code: 'closed', message: 'compose is closed' });
});

it('maps a duplicate action to rejected, not closed', async () => {
  const bridge = createExecutorBridge(fakeCompose({ submitError: Object.assign(new Error('duplicate'), { code: 'duplicate' }) }));
  expect(await bridge.submit(call())).toEqual({ ok: false, code: 'rejected', message: 'submit failed' });
});

it('exports the bridge surface', () => {
  expect(bridgeModule.createExecutorBridge).toBeTypeOf('function');
});
