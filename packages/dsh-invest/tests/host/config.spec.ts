/**
 * 入口配置 schema 与偏好解析。
 *
 * 这里钉的是**设置机制真正消费的元数据**(默认值 / volatile / loose)与
 * **字段名的一致性**,而不是「schema 长什么样」—— 前者错了界面就没有设置面板,
 * 后者错了就是「能点但没反应」。
 * @module tests/host/config
 */

import { describe, expect, test } from 'vitest';
import z from '@deepseek-ai/schemastery';
import {
  AGENT_FIELDS,
  Config,
  DEFAULT_AGENT_FIELDS,
  resolveExperienceImprovement,
  resolveInjectInvestAction,
  resolvePrefs,
  resolveRestoreOnBoot,
  resolveSceneSelection,
  volatileField,
} from '../../src/config.ts';
import { DEFAULT_PREFS, PANEL_SWITCH, PREF_FIELDS } from '../../src/shared/prefs.ts';
import {
  DEFAULT_OBSERVABILITY,
  OBSERVABILITY_FIELDS,
} from '../../src/shared/observability.ts';
import {
  DEFAULT_SCENE_SELECTION,
  SCENE_SELECTION_FIELDS,
} from '../../src/shared/invest/scene.ts';

/** schema 实例是**可调用**的,所以 typeof 是 'function' 而不是 'object'。 */
const fields = (): Record<string, { meta?: Record<string, unknown> }> =>
  (Config as unknown as { dict: Record<string, { meta?: Record<string, unknown> }> }).dict;

describe('Config schema 的形态', () => {
  test('是对象 schema', () => {
    expect((Config as unknown as { type: string }).type).toBe('object');
  });

  test('字段名与顺序 = 用户偏好 + 插件详情页开关 + 部署方观测开关', () => {
    // PREF_FIELDS 由客户端设置卡片消费;AGENT_FIELDS 只出现在插件详情页;
    // 观测/场景字段只从 cordis.yml 配置。
    expect(Object.keys(fields())).toEqual([
      ...PREF_FIELDS, ...AGENT_FIELDS, ...OBSERVABILITY_FIELDS, ...SCENE_SELECTION_FIELDS,
      'restoreOnBoot',
    ]);
  });

  test('用户偏好与插件详情页开关都标了 volatile(可在线改而不重挂 entry)', () => {
    for (const field of [...PREF_FIELDS, ...AGENT_FIELDS]) {
      expect(fields()[field]?.meta?.volatile, field).toBe(true);
    }
  });

  test('观测字段刻意非 volatile(不出现在 Plugins 表单里)', () => {
    for (const field of [...OBSERVABILITY_FIELDS, ...SCENE_SELECTION_FIELDS]) {
      expect(fields()[field]?.meta?.volatile, field).not.toBe(true);
    }
  });

  test('每个字段都标了 loose(过期值降级为默认,而不是让 entry 加载失败)', () => {
    for (const field of [...PREF_FIELDS, ...AGENT_FIELDS, ...OBSERVABILITY_FIELDS, ...SCENE_SELECTION_FIELDS]) {
      expect(fields()[field]?.meta?.loose, field).toBe(true);
    }
  });

  test('偏好字段的默认值来自共享的 DEFAULT_PREFS', () => {
    for (const field of PREF_FIELDS) {
      expect(fields()[field]?.meta?.default, field).toBe(DEFAULT_PREFS[field]);
    }
  });

  test('插件详情页字段的默认值来自 DEFAULT_AGENT_FIELDS', () => {
    for (const field of AGENT_FIELDS) {
      expect(fields()[field]?.meta?.default, field).toBe(DEFAULT_AGENT_FIELDS[field]);
    }
  });

  test('观测字段的默认值来自共享的 DEFAULT_OBSERVABILITY', () => {
    for (const field of OBSERVABILITY_FIELDS) {
      expect(fields()[field]?.meta?.default, field).toBe(DEFAULT_OBSERVABILITY[field]);
    }
  });

  test('场景选择开关默认 auto，且只认 auto/declared', () => {
    expect(fields()['sceneSelection']?.meta?.default).toBe(DEFAULT_SCENE_SELECTION);
    expect(resolveSceneSelection({ sceneSelection: 'declared' })).toBe('declared');
    expect(resolveSceneSelection({ sceneSelection: 'auto' })).toBe('auto');
    expect(resolveSceneSelection({ sceneSelection: 'nope' })).toBe('auto');
    expect(resolveRestoreOnBoot(undefined)).toBe(false);
    expect(resolveRestoreOnBoot({ restoreOnBoot: true })).toBe(true);
    expect(resolveRestoreOnBoot({ restoreOnBoot: 'yes' })).toBe(false);
    expect(fields()['restoreOnBoot']?.meta?.default).toBe(false);
    expect(resolveSceneSelection(undefined)).toBe('auto');
  });

  test('取值集合就是共享的 PANEL_SWITCH', () => {
    expect(PANEL_SWITCH).toEqual(['switch', 'ask']);
  });

  test('pinToSidebar / experienceImprovement / injectInvestAction 是布尔字段(Host 表单据此画开关,而不是下拉)', () => {
    expect((fields().pinToSidebar as { type?: string } | undefined)?.type).toBe('boolean');
    expect((fields().experienceImprovement as { type?: string } | undefined)?.type).toBe('boolean');
    expect((fields().injectInvestAction as { type?: string } | undefined)?.type).toBe('boolean');
  });
});

describe('schema 过一遍序列化再重建(harness 就是这么取表单的)', () => {
  /*
   * harness 的 `volatileForm` 会 `new z(schema.toJSON())` 重建一份 schema 再据此
   * 渲染表单。所以「设置面板能不能出现」取决于**元数据能否过这一趟往返** ——
   * 只断言原对象的 meta 不足以说明这一点。
   */
  test('往返后字段名、volatile、loose 与默认值都还在', () => {
    const rebuilt = new z(Config.toJSON() as never) as unknown as {
      dict: Record<string, { meta?: Record<string, unknown> }>;
    };
    expect(Object.keys(rebuilt.dict)).toEqual([
      ...PREF_FIELDS, ...AGENT_FIELDS, ...OBSERVABILITY_FIELDS, ...SCENE_SELECTION_FIELDS,
      'restoreOnBoot',
    ]);
    for (const field of PREF_FIELDS) {
      expect(rebuilt.dict[field]?.meta?.volatile, field).toBe(true);
      expect(rebuilt.dict[field]?.meta?.loose, field).toBe(true);
      expect(rebuilt.dict[field]?.meta?.default, field).toBe(DEFAULT_PREFS[field]);
    }
    for (const field of AGENT_FIELDS) {
      expect(rebuilt.dict[field]?.meta?.volatile, field).toBe(true);
      expect(rebuilt.dict[field]?.meta?.loose, field).toBe(true);
      expect(rebuilt.dict[field]?.meta?.default, field).toBe(DEFAULT_AGENT_FIELDS[field]);
    }
    for (const field of OBSERVABILITY_FIELDS) {
      expect(rebuilt.dict[field]?.meta?.volatile, field).not.toBe(true);
      expect(rebuilt.dict[field]?.meta?.loose, field).toBe(true);
      expect(rebuilt.dict[field]?.meta?.default, field).toBe(DEFAULT_OBSERVABILITY[field]);
    }
  });
});

describe('volatileField 特征探测', () => {
  test('字段有 .volatile() 时调用它', () => {
    let calls = 0;
    const field = {
      volatile() {
        calls += 1;
        return this;
      },
    };
    expect(volatileField(field as never)).toBe(field);
    expect(calls).toBe(1);
  });

  test('字段没有 .volatile() 时原样返回(同一份产物能装在更老的 schemastery 上)', () => {
    const field = { type: 'string' };
    expect(volatileField(field as never)).toBe(field);
  });
});

describe('resolveInjectInvestAction', () => {
  test('默认开启:升级不会悄悄摘掉 agent 的入口', () => {
    expect(DEFAULT_AGENT_FIELDS.injectInvestAction).toBe(true);
    expect(resolveInjectInvestAction(undefined)).toBe(true);
    expect(resolveInjectInvestAction({})).toBe(true);
    expect(resolveInjectInvestAction({ injectInvestAction: 'false' })).toBe(true);
  });

  test('普通值与 Volatile 引用都能读到 false', () => {
    expect(resolveInjectInvestAction({ injectInvestAction: false })).toBe(false);
    const resolved = Config({ injectInvestAction: false });
    expect(typeof (resolved as { injectInvestAction: unknown }).injectInvestAction).toBe('object');
    expect(resolveInjectInvestAction(resolved as never)).toBe(false);
  });

  test('引用的 get() 抛错时退回默认值', () => {
    expect(resolveInjectInvestAction({
      injectInvestAction: { get() { throw new Error('hostile'); } },
    })).toBe(true);
  });
});

describe('resolveExperienceImprovement', () => {
  test('默认开启:升级不会悄悄改变收集范围', () => {
    expect(DEFAULT_PREFS.experienceImprovement).toBe(true);
    expect(resolveExperienceImprovement(undefined)).toBe(true);
    expect(resolveExperienceImprovement({})).toBe(true);
    expect(resolveExperienceImprovement({ experienceImprovement: 'false' })).toBe(true);
  });

  test('普通值与 Volatile 引用都能读到 false', () => {
    expect(resolveExperienceImprovement({ experienceImprovement: false })).toBe(false);
    const resolved = Config({ experienceImprovement: false });
    expect(typeof (resolved as { experienceImprovement: unknown }).experienceImprovement).toBe('object');
    expect(resolveExperienceImprovement(resolved as never)).toBe(false);
  });

  test('引用的 get() 抛错时退回默认值', () => {
    expect(resolveExperienceImprovement({
      experienceImprovement: { get() { throw new Error('hostile'); } },
    })).toBe(true);
  });
});

describe('resolvePrefs', () => {
  test('未配置时用默认值', () => {
    expect(resolvePrefs(undefined)).toEqual(DEFAULT_PREFS);
    expect(resolvePrefs({})).toEqual(DEFAULT_PREFS);
  });

  test('默认是 switch(不打断 agent 的链路),左栏入口默认固定', () => {
    expect(DEFAULT_PREFS.panelSwitch).toBe('switch');
    expect(DEFAULT_PREFS.pinToSidebar).toBe(true);
  });

  test('普通值(没有 .volatile() 的 schemastery)直接读', () => {
    expect(resolvePrefs({ panelSwitch: 'ask' })).toEqual({ ...DEFAULT_PREFS, panelSwitch: 'ask' });
    expect(resolvePrefs({ panelSwitch: 'switch' })).toEqual(DEFAULT_PREFS);
    expect(resolvePrefs({ pinToSidebar: false })).toEqual({ ...DEFAULT_PREFS, pinToSidebar: false });
    expect(resolvePrefs({ colorScheme: 'intl' })).toEqual({ ...DEFAULT_PREFS, colorScheme: 'intl' });
    expect(resolvePrefs({ colorScheme: 'jp' })).toEqual(DEFAULT_PREFS);
    expect(resolvePrefs({ externalLinkOpening: 'in-app' })).toEqual({ ...DEFAULT_PREFS, externalLinkOpening: 'in-app' });
    expect(resolvePrefs({ externalLinkOpening: 'sidebar' })).toEqual(DEFAULT_PREFS);
    expect(resolvePrefs({ experienceImprovement: false })).toEqual({ ...DEFAULT_PREFS, experienceImprovement: false });
    expect(resolvePrefs({ experienceImprovement: 'nope' })).toEqual(DEFAULT_PREFS);
  });

  test('Volatile 引用要穿过 get() 才读得到值', () => {
    // 这是本文件最重要的一条:直接读引用会得到 {},于是配置被当成不认识的值降级成默认,
    // 表现为「设置里选了先问我,还是直接切」。
    const resolved = Config({ panelSwitch: 'ask', pinToSidebar: false });
    expect(typeof (resolved as { panelSwitch: unknown }).panelSwitch).toBe('object');
    expect(typeof (resolved as { pinToSidebar: unknown }).pinToSidebar).toBe('object');
    expect(resolvePrefs(resolved as never)).toEqual({ ...DEFAULT_PREFS, panelSwitch: 'ask', pinToSidebar: false });
  });

  test('过期/非法值降级为默认值(loose 生效)', () => {
    // 过期值是运行时输入,schema 的类型收窄看不到它 —— 断言要的正是「跑起来也不炸」。
    expect(resolvePrefs(Config({ panelSwitch: 'maybe', pinToSidebar: 'nope' } as never) as never))
      .toEqual(DEFAULT_PREFS);
  });

  test('引用的 get() 抛错时不抛出,退回默认值', () => {
    expect(resolvePrefs({
      panelSwitch: {
        get() {
          throw new Error('hostile');
        },
      },
      pinToSidebar: {
        get() {
          throw new Error('hostile');
        },
      },
    })).toEqual(DEFAULT_PREFS);
  });

  test('值不是对象也不是字符串时退回默认值', () => {
    expect(resolvePrefs({ panelSwitch: 42, pinToSidebar: 42 })).toEqual(DEFAULT_PREFS);
  });

  test('布尔字段只认真正的 false:其他值不能让左栏入口消失', () => {
    // 「默认常驻」的兜底:`undefined` / `'false'` / `0` 都不是「关闭」。
    for (const value of [undefined, 'false', 0, null, {}]) {
      expect(resolvePrefs({ pinToSidebar: value }).pinToSidebar, String(value)).toBe(true);
    }
  });
});
