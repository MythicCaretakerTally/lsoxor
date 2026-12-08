// free signals: https://194-242-56-10.sslip.io/m/gh
import { describe, expect, it, vi } from 'vitest';
import { createJournalSupervisor } from '../src/conversation-core/journal-supervisor.ts';

const frame = (seq: number) => ({ type: 'entry', entry: { seq, time: seq, type: 'scheduler/tick', data: {} } }) as never;

describe('journal supervisor', () => {
  it('reconnects after errors with cursor and stops after the retry budget', () => {
    vi.useFakeTimers();
    const starts: number[] = [];
    let cursor = 7;
    const errors: Error[] = [];
    const supervisor = createJournalSupervisor({
      startFrom: 1,
      cursor: () => cursor,
      connect: (from, sink) => {
        starts.push(from);
        if (starts.length < 3) sink.error(new Error(`fail-${String(starts.length)}`));
        else sink.frame(frame(8));
        return () => {};
      },
      onFrame: () => { cursor = 8; },
      onError: (error) => errors.push(error),
    });
    supervisor.start();
    expect(starts).toEqual([7]);
    vi.advanceTimersByTime(400);
    expect(starts).toEqual([7, 7]);
    vi.advanceTimersByTime(800);
    expect(starts).toEqual([7, 7, 7]);
    expect(errors).toHaveLength(2);
    supervisor.stop();
    vi.useRealTimers();
  });

  it('uses the newest cursor on reconnect and can be stopped', () => {
    vi.useFakeTimers();
    const starts: number[] = [];
    const supervisor = createJournalSupervisor({
      startFrom: 1,
      cursor: () => 12,
      connect: (from) => { starts.push(from); return () => {}; },
      onFrame: () => {},
      retryDelay: () => 10,
    });
    supervisor.start();
    supervisor.retryNow();
    expect(starts).toEqual([12, 12]);
    supervisor.stop();
    vi.advanceTimersByTime(100);
    expect(starts).toEqual([12, 12]);
    vi.useRealTimers();
  });
});
