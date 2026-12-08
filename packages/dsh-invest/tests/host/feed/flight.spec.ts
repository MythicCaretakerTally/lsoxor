// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
import { describe, expect, it, vi } from 'vitest';
import { createFlightLedger } from '../../../src/host/feed/flight.ts';

describe('FlightLedger', () => {
  it('同一把键并发只跑一次，后来者标记 joined', async () => {
    const ledger = createFlightLedger();
    let release!: (value: number) => void;
    const work = vi.fn(() => new Promise<number>((resolve) => { release = resolve; }));
    const first = ledger.run('k', work);
    const second = ledger.run('k', work);
    expect(first.joined).toBe(false);
    expect(second.joined).toBe(true);
    expect(work).toHaveBeenCalledTimes(1);
    release(7);
    expect(await first.promise).toBe(7);
    expect(await second.promise).toBe(7);
    await Promise.resolve();
    expect(ledger.stats()).toMatchObject({ inflight: 0, joined: 1, completed: 1 });
  });

  it('不同键互不搭车；失败之后同一把键会重新发起', async () => {
    const ledger = createFlightLedger();
    await expect(ledger.run('a', async () => { throw new Error('boom'); }).promise).rejects.toThrow('boom');
    const retry = ledger.run('a', async () => 1);
    expect(retry.joined).toBe(false);
    expect(await retry.promise).toBe(1);
    expect(ledger.stats().completed).toBe(2);
  });
});
