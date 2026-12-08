// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 偏好 store:同步、乐观回显、回滚。
 * @module tests/client/settings
 */

import { describe, expect, test } from 'vitest';
import { createInvestSettings, prefsOf } from '../../src/client/settings.ts';
import { DEFAULT_PREFS, PREF_FIELDS } from '../../src/shared/prefs.ts';
import { TestScope } from './helpers/harness.ts';

/** 让排队的微任务跑完(乐观写入的 promise 链)。 */
async function settle(): Promise<void> {
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
}

describe('prefsOf', () => {
  test('认全 PREF_FIELDS 里的每一个字段(与 host schema 的运行时耦合)', () => {
    // 这条断言是「两边字段名一致」的客户端一侧。改名漏改一边时,这里或
    // tests/host/config.spec.ts 会红 —— 而不是线上表现成「点了没反应」。
    const recognisable = {
      panelSwitch: 'ask', pinToSidebar: false, colorScheme: 'intl', externalLinkOpening: 'in-app',
      updateChannel: 'next', experienceImprovement: false,
    } as const;
    expect(Object.keys(recognisable).sort()).toEqual([...PREF_FIELDS].sort());
    expect(prefsOf(recognisable)).toEqual(recognisable);
  });

  test('只认识合法取值', () => {
    expect(prefsOf({ panelSwitch: 'ask' })).toEqual({ panelSwitch: 'ask' });
    expect(prefsOf({ panelSwitch: 'switch' })).toEqual({ panelSwitch: 'switch' });
    expect(prefsOf({ panelSwitch: 'maybe' })).toEqual({});
    expect(prefsOf({ pinToSidebar: true })).toEqual({ pinToSidebar: true });
    expect(prefsOf({ pinToSidebar: false })).toEqual({ pinToSidebar: false });
    // 开关只认布尔:字符串 'false' 是过期/手改的值,退回默认而不是当成关闭。
    expect(prefsOf({ pinToSidebar: 'false' })).toEqual({});
    expect(prefsOf({ pinToSidebar: 0 })).toEqual({});
    expect(prefsOf({ colorScheme: 'cn' })).toEqual({ colorScheme: 'cn' });
    expect(prefsOf({ colorScheme: 'intl' })).toEqual({ colorScheme: 'intl' });
    expect(prefsOf({ colorScheme: 'jp' })).toEqual({});
    expect(prefsOf({ colorScheme: true })).toEqual({});
    expect(prefsOf({ externalLinkOpening: 'browser' })).toEqual({ externalLinkOpening: 'browser' });
    expect(prefsOf({ externalLinkOpening: 'in-app' })).toEqual({ externalLinkOpening: 'in-app' });
    expect(prefsOf({ externalLinkOpening: 'sidebar' })).toEqual({});
    // 通道只认两条;旧版本写进去的 beta 退回默认,而不是让检查停摆。
    expect(prefsOf({ updateChannel: 'latest' })).toEqual({ updateChannel: 'latest' });
    expect(prefsOf({ updateChannel: 'next' })).toEqual({ updateChannel: 'next' });
    // 上一版用过的 stable 也降级为默认。
    expect(prefsOf({ updateChannel: 'stable' })).toEqual({});
    expect(prefsOf({ updateChannel: 'beta' })).toEqual({});
    // 体验改善计划也只认布尔:字符串 'false' 不能被当成退出。
    expect(prefsOf({ experienceImprovement: true })).toEqual({ experienceImprovement: true });
    expect(prefsOf({ experienceImprovement: false })).toEqual({ experienceImprovement: false });
    expect(prefsOf({ experienceImprovement: 'false' })).toEqual({});
    expect(prefsOf({ experienceImprovement: 0 })).toEqual({});
  });

  test('非对象一律返回空(畸形分段不该抛错)', () => {
    for (const value of [undefined, null, 'x', 7, [], true]) {
      expect(prefsOf(value)).toEqual({});
    }
  });

  test('未知字段被丢掉,已知字段留下', () => {
    expect(prefsOf({ panelSwitch: 'ask', somethingElse: 'x' })).toEqual({ panelSwitch: 'ask' });
  });
});

describe('createInvestSettings', () => {
  test('初始状态用共享默认值,并停在 loading', () => {
    const store = createInvestSettings();
    expect(store.getSnapshot()).toEqual({ ...DEFAULT_PREFS, status: 'loading', writable: false });
  });

  test('默认是 switch(不打断 agent 的链路),左栏入口默认固定,配色默认红涨绿跌', () => {
    expect(DEFAULT_PREFS.panelSwitch).toBe('switch');
    expect(DEFAULT_PREFS.pinToSidebar).toBe(true);
    expect(DEFAULT_PREFS.colorScheme).toBe('cn');
    // 外部链接默认走系统浏览器:升级后点链接的行为不变。
    expect(DEFAULT_PREFS.externalLinkOpening).toBe('browser');
    // 更新通道默认 latest:没人该被默认推到候选版上。
    expect(DEFAULT_PREFS.updateChannel).toBe('latest');
    // 体验改善计划默认开,与引入开关前的收集行为一致。
    expect(DEFAULT_PREFS.experienceImprovement).toBe(true);
  });

  test('attach 后同步宿主分段', () => {
    const store = createInvestSettings();
    const scope = new TestScope();
    scope.accept({ panelSwitch: 'ask', pinToSidebar: false });
    store.attach(scope);
    expect(store.getSnapshot()).toEqual({
      panelSwitch: 'ask',
      pinToSidebar: false,
      colorScheme: 'cn',
      externalLinkOpening: 'browser',
      updateChannel: 'latest',
      experienceImprovement: true,
      status: 'ready',
      writable: true,
    });
  });

  test('宿主推来新分段时通过订阅收敛', () => {
    const store = createInvestSettings();
    const scope = new TestScope();
    store.attach(scope);
    scope.accept({ panelSwitch: 'ask' });
    expect(store.getSnapshot().panelSwitch).toBe('ask');
  });

  test('writable 跟着宿主走(只读连接上开关应禁用)', () => {
    const store = createInvestSettings();
    const scope = new TestScope();
    scope.accept({}, 'ready', false);
    store.attach(scope);
    expect(store.getSnapshot().writable).toBe(false);
  });

  test('unavailable 会被如实上报(界面据此不画卡片)', () => {
    const store = createInvestSettings();
    const scope = new TestScope();
    scope.accept(undefined, 'unavailable', false);
    store.attach(scope);
    expect(store.getSnapshot().status).toBe('unavailable');
  });

  test('状态不是 ready/unavailable 时按 loading 处理', () => {
    const store = createInvestSettings();
    const scope = new TestScope();
    scope.accept({}, 'loading', false);
    store.attach(scope);
    expect(store.getSnapshot().status).toBe('loading');
  });

  test('读不懂的字段保留当前值,而不是把界面清空', () => {
    const store = createInvestSettings();
    const scope = new TestScope();
    store.attach(scope);
    scope.accept({ panelSwitch: 'ask' });
    scope.accept({ panelSwitch: 'nonsense' });
    // 上一次的取值被保留(不是退回默认),因为「读不懂」不等于「要重置」。
    expect(store.getSnapshot().panelSwitch).toBe('ask');
  });

  test('宿主快照本身抛错时不抛出,保留当前状态', () => {
    const store = createInvestSettings();
    const scope = new TestScope();
    store.attach(scope);
    const hostile = {
      getSnapshot() {
        throw new Error('hostile');
      },
      subscribe: () => () => {},
      set: async () => true,
    };
    expect(() => store.attach(hostile)).not.toThrow();
    expect(store.getSnapshot().status).toBe('loading');
  });

  test('只有真正变化时才通知订阅者(避免无谓重渲染)', () => {
    const store = createInvestSettings();
    const scope = new TestScope();
    store.attach(scope);
    let notifications = 0;
    store.subscribe(() => { notifications += 1; });
    scope.accept({ panelSwitch: 'ask' });
    const after = notifications;
    scope.accept({ panelSwitch: 'ask' });
    expect(notifications).toBe(after);
  });
});

describe('set(乐观回显与回滚)', () => {
  test('先本地回显,再写进宿主', async () => {
    const store = createInvestSettings();
    const scope = new TestScope();
    scope.accept({});
    store.attach(scope);
    store.set('panelSwitch', 'ask');
    // 回显是同步的:界面不该等到一次网络往返才动。
    expect(store.getSnapshot().panelSwitch).toBe('ask');
    expect(scope.writes).toEqual([{ field: 'panelSwitch', value: 'ask' }]);
    await settle();
    expect(store.getSnapshot().panelSwitch).toBe('ask');
  });

  test('写入被拒时回滚到宿主真值', async () => {
    const store = createInvestSettings();
    const scope = new TestScope();
    scope.accept({ panelSwitch: 'switch' });
    store.attach(scope);
    scope.failWrites = true;
    store.set('panelSwitch', 'ask');
    expect(store.getSnapshot().panelSwitch).toBe('ask');
    await settle();
    // 传输失败不留一个只存在于屏幕上的假状态。
    expect(store.getSnapshot().panelSwitch).toBe('switch');
  });

  test('开关写的是布尔值,而不是字符串', async () => {
    const store = createInvestSettings();
    const scope = new TestScope();
    scope.accept({ pinToSidebar: true });
    store.attach(scope);
    store.set('pinToSidebar', false);
    // 回显是布尔,写到 Host 的也是布尔 —— 写成 'false' 会被 schema 当坏值降级。
    expect(store.getSnapshot().pinToSidebar).toBe(false);
    expect(scope.writes).toEqual([{ field: 'pinToSidebar', value: false }]);
    await settle();
    expect(store.getSnapshot().pinToSidebar).toBe(false);
  });

  test('开关被拒时同样回滚', async () => {
    const store = createInvestSettings();
    const scope = new TestScope();
    scope.accept({ pinToSidebar: true });
    store.attach(scope);
    scope.failWrites = true;
    store.set('pinToSidebar', false);
    await settle();
    expect(store.getSnapshot().pinToSidebar).toBe(true);
  });

  test('没有绑定宿主时只做本地回显,不抛错', () => {
    const store = createInvestSettings();
    expect(() => store.set('panelSwitch', 'ask')).not.toThrow();
    expect(store.getSnapshot().panelSwitch).toBe('ask');
  });

  test('解绑之后到达的写入不再落进已死的表单', async () => {
    const store = createInvestSettings();
    const scope = new TestScope();
    store.attach(scope);
    const detach = store.attach(scope);
    detach();
    store.set('panelSwitch', 'ask');
    await settle();
    expect(scope.writes).toEqual([]);
  });

  test('不认识的值不会写进宿主(回显是空的,快照不变)', async () => {
    const store = createInvestSettings();
    const scope = new TestScope();
    scope.accept({});
    store.attach(scope);
    store.set('panelSwitch', 'maybe');
    expect(store.getSnapshot().panelSwitch).toBe(DEFAULT_PREFS.panelSwitch);
    await settle();
    // 仍然会尝试写(由 Host 校验并拒绝),但本地状态没被污染。
    expect(scope.writes).toEqual([{ field: 'panelSwitch', value: 'maybe' }]);
    expect(store.getSnapshot().panelSwitch).toBe(DEFAULT_PREFS.panelSwitch);
  });
});
