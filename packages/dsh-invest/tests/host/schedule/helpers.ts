// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
export function manualClock(start = 1_000_000) {
  let now = start;
  let seq = 0;
  const pending = new Map<number, { at: number; run: () => void }>();
  return {
    get now() { return now; },
    timers: {
      setTimer(run: () => void, delayMs: number) {
        const id = ++seq;
        pending.set(id, { at: now + delayMs, run });
        return id;
      },
      clearTimer(handle: unknown) { pending.delete(handle as number); },
    },
    advance(ms: number) {
      now += ms;
      for (const [id, entry] of [...pending]) {
        if (entry.at > now) continue;
        pending.delete(id);
        entry.run();
      }
    },
    pendingAt: () => [...pending.values()][0]?.at,
  };
}

export const flush = (): Promise<void> => new Promise((resolve) => { setImmediate(resolve); });
