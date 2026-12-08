// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
import { describe, expect, it } from 'vitest';
import { createInvestWorkbenchService } from '../../src/client/invest/service.ts';
import { createOnboardingRequest } from '../../src/client/onboarding-request.ts';
import { createSlotRegistry } from '../../src/client/instrument/registry.ts';

const slots = createSlotRegistry({ warn: () => {}, features: [] });

function service(onboarding?: ReturnType<typeof createOnboardingRequest>) {
  return createInvestWorkbenchService({
    warn: () => {},
    instrumentDetail: { slots } as never,
    ...(onboarding === undefined ? {} : { onboarding }),
  });
}

describe('引导请求面', () => {
  it('request() 每次都通知；快照引用稳定', () => {
    const store = createOnboardingRequest();
    const seen: unknown[] = [];
    const off = store.subscribe(() => seen.push(store.getSnapshot()));
    store.request();
    store.request();
    expect(seen).toHaveLength(2);
    expect(seen[0]).toBe(seen[1]);
    expect(store.getSnapshot()).toEqual({ open: true });
    off();
    store.request();
    expect(seen).toHaveLength(2);
  });

  it('服务面带 onboarding 成员与能力标记', () => {
    const store = createOnboardingRequest();
    const face = service(store);
    expect(face.features).toContain('onboarding');
    expect(face.onboarding).toBe(store);
    face.onboarding.request();
    expect(store.getSnapshot()).toEqual({ open: true });
  });

  it('不传时服务自己造一个，子插件仍有请求入口', () => {
    const face = service();
    expect(typeof face.onboarding.request).toBe('function');
  });
});
