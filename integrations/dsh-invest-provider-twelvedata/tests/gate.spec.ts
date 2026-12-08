import { describe, expect, it } from 'vitest';
import { createTokenGate } from '../src/host/gate.ts';

describe('createTokenGate', () => {
  it('滑窗内放行 limit 次，超出且等不到就抛 rate-limited', async () => {
    let clock = 0;
    const gate = createTokenGate({ limit: 2, windowMs: 60_000, now: () => clock, waitMs: 0 });
    await gate.take();
    await gate.take();
    await expect(gate.take()).rejects.toThrow(/rate-limited/);
    clock += 60_000;
    await expect(gate.take()).resolves.toBeUndefined();
  });
});
