// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/** 令牌闸：滑窗内至多 `limit` 次；满了最多等 `waitMs`，仍不够就抛。 */

export interface TokenGate {
  take(): Promise<void>;
}

export function createTokenGate(input: {
  readonly limit: number;
  readonly windowMs: number;
  readonly now: () => number;
  readonly waitMs: number;
  readonly sleep?: (ms: number) => Promise<void>;
}): TokenGate {
  const calls: number[] = [];
  const sleep = input.sleep ?? ((ms: number) => new Promise<void>((resolve) => { setTimeout(resolve, ms); }));
  const prune = (at: number): void => {
    while (calls.length > 0 && at - calls[0]! >= input.windowMs) calls.shift();
  };
  return {
    async take() {
      const deadline = input.now() + input.waitMs;
      for (;;) {
        const at = input.now();
        prune(at);
        if (calls.length < input.limit) {
          calls.push(at);
          return;
        }
        const oldest = calls[0]!;
        const wait = oldest + input.windowMs - at;
        if (at + wait > deadline) throw new Error('rate-limited: twelvedata 配额已用完');
        await sleep(Math.max(1, wait));
      }
    },
  };
}
