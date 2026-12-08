// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 更新请求与远端安装口:形状校验与应答翻译。
 * @module tests/client/update/transport
 */

import { describe, expect, it, vi } from 'vitest';
import { createUpdateRequest, DEFAULT_UPDATE_TIMEOUT_MS } from '../../../src/client/update/request.ts';
import { createUpdateInstallPort, outcomeOf, requestIdOf } from '../../../src/client/update/remote.ts';

/** 一个成功响应。 */
function ok(body: unknown): { ok: boolean; status: number; json(): Promise<unknown> } {
  return { ok: true, status: 200, async json() { return body; } };
}

/** 一个失败响应。 */
function fail(status: number, body: unknown): { ok: boolean; status: number; json(): Promise<unknown> } {
  return { ok: false, status, async json() { return body; } };
}

const SNAPSHOT = {
  check: { state: 'available', bundle: { name: 'dsh-invest-workbench', installed: '0.2.0' }, latest: '0.2.1' },
  channel: 'latest',
  checkedAt: 5,
  cached: false,
};

describe('createUpdateRequest', () => {
  it('force 加 ?force=1,并把响应折成快照', async () => {
    const fetchImpl = vi.fn(async (_input: string, _init?: unknown) => ok(SNAPSHOT));
    const request = createUpdateRequest({ fetchImpl });
    await expect(request(true)).resolves.toEqual(SNAPSHOT);
    expect(fetchImpl.mock.calls[0]?.[0]).toBe('/dsh-invest/update-check?force=1');
    await request(false);
    expect(fetchImpl.mock.calls[1]?.[0]).toBe('/dsh-invest/update-check');
    expect(DEFAULT_UPDATE_TIMEOUT_MS).toBeGreaterThan(10_000);
  });

  it('响应里的通道被认出来;老宿主没有这个字段时按 latest', async () => {
    const next = createUpdateRequest({ fetchImpl: async () => ok({ ...SNAPSHOT, channel: 'next' }) });
    await expect(next(false)).resolves.toMatchObject({ channel: 'next' });
    const legacy = createUpdateRequest({ fetchImpl: async () => ok({ check: SNAPSHOT.check, checkedAt: 5, cached: false }) });
    await expect(legacy(false)).resolves.toMatchObject({ channel: 'latest' });
  });

  it('非 2xx → 带 status 的可读错误', async () => {
    const request = createUpdateRequest({ fetchImpl: async () => fail(503, { message: '没有接上 update-check' }) });
    await expect(request(false)).rejects.toThrow('没有接上 update-check');
  });

  it('形状不认识 → 明确说形状不对,而不是把 undefined 当结论', async () => {
    const request = createUpdateRequest({ fetchImpl: async () => ok({ check: { state: 'weird' } }) });
    await expect(request(false)).rejects.toThrow(/形状不认识/);
    const notJson = createUpdateRequest({ fetchImpl: async () => ({ ok: true, status: 200, async json(): Promise<unknown> { throw new Error('no body'); } }) });
    await expect(notJson(false)).rejects.toThrow(/不是 JSON 对象/);
  });
});

describe('outcomeOf', () => {
  it('applied / overridden 都算装好了', () => {
    expect(outcomeOf({ ok: true, value: { result: { application: 'applied' } } })).toEqual({ kind: 'applied' });
    expect(outcomeOf({ result: { application: 'overridden' } })).toEqual({ kind: 'applied' });
  });

  it('restart-required 是成功但需要重启', () => {
    expect(outcomeOf({ ok: true, value: { result: { application: 'restart-required' } } })).toEqual({ kind: 'restart-required' });
  });

  it('失败带 restore:旧版本已经装回来了', () => {
    expect(outcomeOf({
      ok: true,
      value: { result: { application: 'failed', error: { diagnostic: 'registry reset' } }, restore: { application: 'applied' } },
    })).toEqual({ kind: 'failed', message: 'registry reset', restored: true });
  });

  it('远端包络失败与形状不认识都折成可读失败', () => {
    expect(outcomeOf({ ok: false, error: { message: '连接中断' } }))
      .toEqual({ kind: 'failed', message: '连接中断', restored: false });
    expect(outcomeOf(undefined)).toMatchObject({ kind: 'failed' });
    expect(outcomeOf({ ok: true, value: {} })).toMatchObject({ kind: 'failed' });
  });
});

describe('createUpdateInstallPort', () => {
  it('同一 requestId 的 update-state 才映射成步骤,结束时退订', async () => {
    const steps: string[] = [];
    const off = vi.fn();
    const updateBundle = vi.fn(async (_name: string, _version: string, options: { requestId?: string }) => {
      listener?.({ requestId: options.requestId, step: 'removing' });
      listener?.({ requestId: 'other', step: 'installing' });
      listener?.({ requestId: options.requestId, step: 'installing' });
      return { ok: true, value: { result: { application: 'applied' } } };
    });
    let listener: ((payload: unknown) => void) | undefined;
    const port = createUpdateInstallPort(() => ({
      $on: (event: string, callback: (payload: unknown) => void) => {
        expect(event).toBe('plugin-manager/update-state');
        listener = callback;
        return off;
      },
      pluginManager: { updateBundle },
    }));
    expect(port.canInstall()).toBe(true);
    await expect(port.install({ name: 'dsh-invest-workbench', version: '0.2.1', onStep: (step) => { steps.push(step); } }))
      .resolves.toEqual({ kind: 'applied' });
    expect(steps).toEqual(['removing', 'installing']);
    expect(updateBundle.mock.calls[0]?.[0]).toBe('dsh-invest-workbench');
    expect(updateBundle.mock.calls[0]?.[1]).toBe('0.2.1');
    expect(off).toHaveBeenCalledOnce();
  });

  it('没有远端/没有插件管理器 → 一次可读失败', async () => {
    expect(createUpdateInstallPort(undefined).canInstall()).toBe(false);
    await expect(createUpdateInstallPort(undefined).install({
      name: 'x', version: '1.0.0', onStep: () => {},
    })).resolves.toMatchObject({ kind: 'failed' });
  });

  it('updateBundle 抛错 → 失败,不 reject', async () => {
    const port = createUpdateInstallPort(() => ({
      pluginManager: { updateBundle: async () => { throw new Error('lock timeout'); } },
    }));
    await expect(port.install({ name: 'x', version: '1.0.0', onStep: () => {} }))
      .resolves.toMatchObject({ kind: 'failed', message: expect.stringContaining('lock timeout') });
  });

  it('requestId 有稳定形状', () => {
    expect(requestIdOf()).toMatch(/^[0-9a-zA-Z-]+$/);
  });
});
