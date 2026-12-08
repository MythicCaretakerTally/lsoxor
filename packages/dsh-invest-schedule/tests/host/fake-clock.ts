/**
 * 测试用的可推进时钟与定时器。
 *
 * `advance` 只跑到期的 timer,并按到期顺序执行;timer 回调里启动的异步调度由
 * 调用方用 `service.whenIdle()` 等。
 */

interface Timer {
  readonly at: number;
  readonly run: () => void;
}

export class FakeClock {
  now: number;
  private readonly timers: Timer[] = [];

  constructor(now: number) {
    this.now = now;
  }

  readonly timersPort = {
    set: (run: () => void, delayMs: number): unknown => {
      const timer: Timer = { at: this.now + Math.max(0, delayMs), run };
      this.timers.push(timer);
      return timer;
    },
    clear: (handle: unknown): void => {
      const index = this.timers.indexOf(handle as Timer);
      if (index >= 0) this.timers.splice(index, 1);
    },
  };

  /** 推进时间并执行所有到期 timer。 */
  advance(ms: number): void {
    this.now += ms;
    for (;;) {
      const due = this.timers
        .filter((timer) => timer.at <= this.now)
        .sort((left, right) => left.at - right.at)[0];
      if (due === undefined) return;
      const index = this.timers.indexOf(due);
      if (index >= 0) this.timers.splice(index, 1);
      due.run();
    }
  }

  /** 还有没有待执行的 timer。 */
  get pending(): number {
    return this.timers.length;
  }
}

/** 让所有微任务与一轮宏任务跑完。 */
export async function flush(): Promise<void> {
  await new Promise<void>((resolve) => { setTimeout(resolve, 0); });
}
