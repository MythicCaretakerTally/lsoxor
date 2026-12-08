import { describe, expect, it } from 'vitest';
import { createBroadcastPool } from '../../../../src/host/invest/hub/topics.ts';
import { pumpDriver } from '../../../../src/host/invest/hub/pump.ts';

const stream = (frames: unknown[]) => (async function* () { for (const f of frames) yield f; })();

describe('pumpDriver', () => {
  it('frame 按 key 投递，保留 closed；status 广播给所有 sink', async () => {
    const pool = createBroadcastPool();
    const got: unknown[] = [];
    const states: string[] = [];
    pool.subscribe({ key: 't1', delivery: 'latest' }, { push: (f) => { got.push(f); }, status: (s) => states.push(s) });
    const driver = {
      ready: Promise.resolve(), subscribe: () => {}, unsubscribe: () => {},
      frames: stream([
        { kind: 'frame', key: 't1', payload: { n: 1 }, closed: true },
        { kind: 'status', state: 'retrying' },
      ]),
      close: async () => {},
    };
    await pumpDriver(driver as never, pool);
    expect(got).toEqual([{ payload: { n: 1 }, closed: true }]);
    expect(states).toEqual(['retrying']);
  });
});
