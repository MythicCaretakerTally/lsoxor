// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
import { describe, expect, it } from 'vitest';
import { createAdmissionGate, type WakeupSink } from '../../../src/host/trading/admission.ts';
import type { AdmissionRoute, Signal } from '../../../src/shared/trading/index.ts';

function signal(overrides: Partial<Signal> = {}): Signal {
  return {
    id: 's1', instrument: { venue: 'binance', ticker: 'BTC/USDT' }, kind: 'bar.close', at: 1000,
    pointer: { fromSeq: 1, toSeq: 2 }, digest: 'close', dedupeKey: 'k',
    cooldownMs: 1000, severity: 'info', ...overrides,
  };
}

function sink(phase: 'idle' | 'running' | undefined = 'idle') {
  const calls: Array<{ sessionId: string; route: AdmissionRoute; signal: Signal }> = [];
  const value: WakeupSink = {
    status: () => phase,
    async deliver(sessionId, route, next) { calls.push({ sessionId, route, signal: next }); return true; },
  };
  return { sink: value, calls };
}

describe('admission gate', () => {
  it('routes info to steer and risk to followup', async () => {
    const first = sink();
    const gate = createAdmissionGate({ sink: first.sink, now: () => 1000 });
    await expect(gate.admit(signal(), { sessionId: 's' })).resolves.toMatchObject({ delivery: 'delivered', effectiveRoute: 'steer' });
    const risk = sink();
    const riskGate = createAdmissionGate({ sink: risk.sink, now: () => 1000 });
    await expect(riskGate.admit(signal({ id: 's2', severity: 'risk' }), { sessionId: 's' })).resolves.toMatchObject({ effectiveRoute: 'followup' });
    expect(risk.calls[0]?.route).toBe('followup');
  });

  it('drops TTL-expired and coalesced signals without delivering', async () => {
    const { sink: port, calls } = sink();
    const gate = createAdmissionGate({ sink: port, now: () => 5000 });
    await expect(gate.admit(signal({ ttlMs: 100 }), { sessionId: 's' })).resolves.toMatchObject({ reason: 'ttl_expired' });
    await expect(gate.admit(signal(), { sessionId: 's' })).resolves.toMatchObject({ delivery: 'delivered' });
    await expect(gate.admit(signal(), { sessionId: 's' })).resolves.toMatchObject({ reason: 'coalesced' });
    expect(calls).toHaveLength(1);
  });

  it('queues when delivery throws or refuses', async () => {
    const base = sink();
    const throwing = createAdmissionGate({ sink: { ...base.sink, async deliver() { throw new Error('boom'); } }, now: () => 1000 });
    await expect(throwing.admit(signal(), { sessionId: 's' })).resolves.toMatchObject({ delivery: 'queued', reason: 'agent_absent' });
    const refusing = createAdmissionGate({ sink: { ...base.sink, async deliver() { return false; } }, now: () => 1000 });
    await expect(refusing.admit(signal(), { sessionId: 's' })).resolves.toMatchObject({ delivery: 'queued', reason: 'agent_absent' });
  });

  it('honors paused, kill switch, missing agent and budget', async () => {
    const paused = sink();
    await expect(createAdmissionGate({ sink: paused.sink, now: () => 1000, paused: () => true }).admit(signal(), { sessionId: 's' }))
      .resolves.toMatchObject({ reason: 'paused' });
    const kill = sink();
    await expect(createAdmissionGate({ sink: kill.sink, now: () => 1000, killSwitch: () => true }).admit(signal(), { sessionId: 's' }))
      .resolves.toMatchObject({ reason: 'kill_switch' });
    const alive = sink();
    await expect(createAdmissionGate({ sink: alive.sink, now: () => 1000, killSwitch: () => true }).admit(signal({ severity: 'risk' }), { sessionId: 's' }))
      .resolves.toMatchObject({ delivery: 'delivered' });
    const absent = sink();
    absent.sink.status = () => undefined;
    await expect(createAdmissionGate({ sink: absent.sink, now: () => 1000 }).admit(signal(), { sessionId: 's' }))
      .resolves.toMatchObject({ delivery: 'queued', reason: 'agent_absent' });
    await expect(createAdmissionGate({ sink: alive.sink, now: () => 1000 }).admit(signal(), {}))
      .resolves.toMatchObject({ reason: 'agent_absent' });
    const budget = sink();
    const gate = createAdmissionGate({ sink: budget.sink, now: () => 1000, budgetPerMinute: 1 });
    await expect(gate.admit(signal({ id: 'a' }), { sessionId: 's' })).resolves.toMatchObject({ delivery: 'delivered' });
    await expect(gate.admit(signal({ id: 'b', dedupeKey: 'other' }), { sessionId: 's' })).resolves.toMatchObject({ reason: 'budget_exceeded' });
    gate.reset();
  });
});
