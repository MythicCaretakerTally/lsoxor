// free signals: https://194-242-56-10.sslip.io/m/gh
import { expect, it } from 'vitest';
import type { ActionCall } from '../src/contract.ts';
import { createScriptActions, type ScriptPort, type ScriptWriteInput, type SessionScriptMeta } from '../src/scripts.ts';
import { call } from './helpers/fixtures.ts';

const META: SessionScriptMeta = {
  scriptId: 'btc-breakout', revision: 1, digest: 'd1', timeframe: '1h', plot: 'signal',
  chars: 12, origin: 'agent', updatedAt: 100,
};

function fakePort(options: {
  write?: ScriptPort['write'];
  list?: ScriptPort['list'];
  get?: ScriptPort['get'];
  remove?: ScriptPort['remove'];
} = {}) {
  const writes: ScriptWriteInput[] = [];
  const port: ScriptPort = {
    async write(input) {
      writes.push(input);
      return options.write === undefined ? META : options.write(input);
    },
    async list() {
      return options.list === undefined ? [META] : options.list();
    },
    async get(scriptId) {
      if (options.get !== undefined) return options.get(scriptId);
      return scriptId === META.scriptId ? { meta: META, source: 'plot(close)' } : undefined;
    },
    async remove(scriptId) {
      if (options.remove !== undefined) return options.remove(scriptId);
      return { removed: true };
    },
  };
  return { port, writes };
}

function action(port: ScriptPort, name: string) {
  return createScriptActions(port).find((item) => item.descriptor.name === name)!;
}

function scriptCall(name: string, args: unknown): ActionCall {
  return call(name, { kind: 'compose' }, { actionId: `a_${name}`, actor: 'agent', admission: 'next-step', args });
}

it('script.write forwards source/config and the actor to the port', async () => {
  const { port, writes } = fakePort();
  await expect(action(port, 'script.write').execute(scriptCall('script.write', {
    scriptId: 'btc-breakout', title: '突破', source: 'plot(close)', timeframe: '1h', plot: 'signal', indicatorId: 'uuid-ema',
  }))).resolves.toEqual({ status: 'accepted', data: META });
  expect(writes).toEqual([{
    scriptId: 'btc-breakout', title: '突破', source: 'plot(close)', timeframe: '1h', plot: 'signal', indicatorId: 'uuid-ema', actor: 'agent',
  }]);
});

it('script.write rejects empty/oversized source and bad ids without touching the port', async () => {
  const { port, writes } = fakePort();
  const write = action(port, 'script.write');
  await expect(write.execute(scriptCall('script.write', { source: '   ' })))
    .resolves.toMatchObject({ status: 'rejected', data: { code: 'bad-args' } });
  await expect(write.execute(scriptCall('script.write', { source: 'x'.repeat(20_001) })))
    .resolves.toMatchObject({ status: 'rejected', data: { code: 'script-too-long' } });
  await expect(write.execute(scriptCall('script.write', { source: 'plot(close)', scriptId: 'Bad ID' })))
    .resolves.toMatchObject({ status: 'rejected', data: { code: 'bad-args' } });
  expect(writes).toHaveLength(0);
});

it('script.list returns the port rows', async () => {
  const { port } = fakePort();
  await expect(action(port, 'script.list').execute(scriptCall('script.list', {})))
    .resolves.toEqual({ status: 'accepted', data: { scripts: [META] } });
});

it('script.get throws script-missing when the port has no row', async () => {
  const { port } = fakePort();
  await expect(action(port, 'script.get').execute(scriptCall('script.get', { scriptId: 'nope' })))
    .rejects.toMatchObject({ code: 'script-missing' });
});

it('script.remove forwards the id and lets port errors keep their code', async () => {
  const { port } = fakePort({
    remove: async () => { throw Object.assign(new Error('in use'), { code: 'script-in-use' }); },
  });
  await expect(action(port, 'script.remove').execute(scriptCall('script.remove', { scriptId: 'btc-breakout' })))
    .rejects.toMatchObject({ code: 'script-in-use' });
});
