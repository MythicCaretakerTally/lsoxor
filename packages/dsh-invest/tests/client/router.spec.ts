// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 路径路由表:插入有序、路径唯一、disposer 只撤自己那一项。
 * @module tests/client/router
 */

import { describe, expect, test } from 'vitest';
import { createRouter } from '../../src/client/router.ts';

describe('createRouter', () => {
  test('注册后能按路径取到组件,能回答 has', () => {
    const router = createRouter();
    const chart = { name: 'ChartPage' };
    router.register('chart', chart);

    expect(router.resolve('chart')).toBe(chart);
    expect(router.has('chart')).toBe(true);
    expect(router.has('backtest/1')).toBe(false);
    expect(router.resolve('backtest/1')).toBeUndefined();
  });

  test('paths() 按注册顺序返回,且同一路径只出现一次', () => {
    const router = createRouter();
    router.register('chart', 'chart-v1');
    router.register('backtest/1', 'bt');
    router.register('chart', 'chart-v2');

    expect(router.paths()).toEqual(['chart', 'backtest/1']);
    // 后注册的同路径覆盖组件,但不移动位置。
    expect(router.resolve('chart')).toBe('chart-v2');
  });

  test('paths() 返回副本(调用方改不动注册表)', () => {
    const router = createRouter();
    router.register('chart', 'chart');
    const paths = router.paths();
    paths.push('rogue');
    expect(router.paths()).toEqual(['chart']);
  });

  test('replace 更新已有路径而不改变顺序', () => {
    const router = createRouter();
    router.register('chart', 'v1');
    router.register('backtest/1', 'bt');
    router.replace('chart', 'v2');
    expect(router.resolve('chart')).toBe('v2');
    expect(router.paths()).toEqual(['chart', 'backtest/1']);
  });

  test('replace 也能装一个新路径(追加在末尾)', () => {
    const router = createRouter();
    router.register('chart', 'chart');
    router.replace('backtest/1', 'bt');
    expect(router.resolve('backtest/1')).toBe('bt');
    expect(router.paths()).toEqual(['chart', 'backtest/1']);
  });

  test('register 返回幂等 disposer,只撤自己注册的那一项', () => {
    const router = createRouter();
    const dispose = router.register('chart', 'v1');
    dispose();
    expect(router.resolve('chart')).toBeUndefined();
    expect(() => dispose()).not.toThrow();
    expect(router.paths()).toEqual([]);
  });

  test('旧 disposer 不会撤掉后来替换的条目(身份检查)', () => {
    const router = createRouter();
    const dispose = router.register('chart', 'v1');
    router.replace('chart', 'v2');
    dispose();
    expect(router.resolve('chart')).toBe('v2');
  });

  test('注册空路径也照常工作(路径集合由调用方定义)', () => {
    const router = createRouter();
    router.register('', 'root');
    expect(router.paths()).toEqual(['']);
    expect(router.resolve('')).toBe('root');
  });
});
