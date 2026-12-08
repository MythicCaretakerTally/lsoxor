// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 共用状态件：页头「更新于」的上报只在时间真的变了时发生。
 *
 * @module dsh-invest-market/tests/client/modules/shared
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { createElement } from 'react';
import { latestAsOf, useReportDataTime } from '../../../src/client/components/modules/shared.tsx';
import type { DatasetState } from '../../../src/client/use-dataset.ts';
import { flush, mount, type Mounted } from '../helpers/kit.ts';

let mounted: Mounted | undefined;

afterEach(() => {
  mounted?.unmount();
  mounted = undefined;
});

/** 一条 ready 状态。 */
function ready(asOf: number): DatasetState<unknown> {
  return { status: 'ready', value: {}, asOf, stale: false, cached: false, retry: () => undefined };
}

/** 一条 loading 状态。 */
function loading(): DatasetState<unknown> {
  return { status: 'loading', retry: () => undefined };
}

/** 只调用 hook 的探针组件。 */
function Probe(props: {
  readonly states: readonly DatasetState<unknown>[];
  readonly report?: (asOf: number | undefined) => void;
}): null {
  useReportDataTime(props.states, props.report);
  return null;
}

describe('latestAsOf', () => {
  it('只看 ready，取最大值', () => {
    expect(latestAsOf([ready(10), loading(), ready(30)])).toBe(30);
    expect(latestAsOf([loading()])).toBeUndefined();
    expect(latestAsOf([])).toBeUndefined();
  });
});

describe('useReportDataTime', () => {
  it('把最新一帧的时间报给壳', async () => {
    const report = vi.fn();
    mounted = mount(createElement(Probe, { states: [ready(10), ready(40)], report }));
    await flush();
    expect(report).toHaveBeenLastCalledWith(40);
  });

  it('没有 ready 时报 undefined（页头显示等待数据）', async () => {
    const report = vi.fn();
    mounted = mount(createElement(Probe, { states: [loading()], report }));
    await flush();
    expect(report).toHaveBeenLastCalledWith(undefined);
  });

  it('时间没变时不重复上报；变了才报', async () => {
    const report = vi.fn();
    mounted = mount(createElement(Probe, { states: [ready(10)], report }));
    await flush();
    expect(report).toHaveBeenCalledTimes(1);
    mounted.rerender(createElement(Probe, { states: [ready(10), loading()], report }));
    await flush();
    expect(report).toHaveBeenCalledTimes(1);
    mounted.rerender(createElement(Probe, { states: [ready(25)], report }));
    await flush();
    expect(report).toHaveBeenCalledTimes(2);
    expect(report).toHaveBeenLastCalledWith(25);
  });

  it('上报函数的身份变化不额外触发（壳每次渲染都会新建闭包）', async () => {
    mounted = mount(createElement(Probe, { states: [ready(10)], report: () => undefined }));
    await flush();
    const next = vi.fn();
    mounted.rerender(createElement(Probe, { states: [ready(10)], report: next }));
    await flush();
    expect(next).not.toHaveBeenCalled();
  });
});
