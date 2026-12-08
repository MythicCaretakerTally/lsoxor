import { describe, expect, it } from 'vitest';
import { executorSchedulesDeclaration } from '../../src/host/trading/executor-schedule.ts';
import { lakeScheduleDeclaration } from '../../src/host/lake/schedule.ts';
import type { LakeRuntime } from '../../src/host/lake/index.ts';

const T0 = Date.parse('2026-11-30T01:00:00Z');

describe('执行会话调度声明', () => {
  it('把每个会话的 nextAt / lastAt / schedule 折成子项', () => {
    const declaration = executorSchedulesDeclaration(() => [
      ['/tmp/ws', {
        host: {
          schedulerStatuses: () => [
            {
              executorSessionId: 'exec-1',
              label: 'momentum',
              status: 'running',
              nextAt: T0 + 60_000,
              lastAt: T0,
              schedule: { kind: 'every', everyMs: 60_000 },
            },
            {
              executorSessionId: 'exec-2',
              label: 'mean-revert',
              status: 'stopped',
              nextAt: T0 + 120_000,
              schedule: { kind: 'cron', expression: '*/5 * * * *', timeZone: 'Asia/Shanghai' },
            },
          ],
        },
      }],
    ]);
    expect(declaration.children?.()).toHaveLength(2);
    expect(declaration.nextAt()).toBe('2026-11-30T01:01:00.000Z');
    expect(declaration.lastRun?.()?.at).toBe('2026-11-30T01:00:00.000Z');
    const children = declaration.children?.() ?? [];
    expect(children[0]?.status).toBe('active');
    expect(children[0]?.executorSessionId).toBe('exec-1');
    expect(children[1]?.executorSessionId).toBe('exec-2');
    expect(children[0]?.cadence?.en).toContain('1 min');
    expect(children[1]?.status).toBe('ended');
    expect(children[1]?.cadence?.zh).toContain('*/5 * * * *');
  });
});

describe('行情湖同步声明', () => {
  it('started / readOnly / 下一拍 / 上一拍', () => {
    const runtime = {
      schedule: () => ({
        started: true,
        readOnly: false,
        nextAt: T0 + 60_000,
        lastRun: { at: T0, ok: false, error: 'upstream 429' },
      }),
    } as unknown as LakeRuntime;
    const declaration = lakeScheduleDeclaration(() => runtime);
    expect(declaration.status()).toBe('active');
    expect(declaration.nextAt()).toBe('2026-11-30T01:01:00.000Z');
    expect(declaration.lastRun?.()).toMatchObject({ ok: false, error: 'upstream 429' });
  });

  it('没有运行时为 disabled，只读实例为 paused', () => {
    expect(lakeScheduleDeclaration(() => undefined).status()).toBe('disabled');
    const readOnly = {
      schedule: () => ({ started: true, readOnly: true }),
    } as unknown as LakeRuntime;
    expect(lakeScheduleDeclaration(() => readOnly).status()).toBe('paused');
  });
});

