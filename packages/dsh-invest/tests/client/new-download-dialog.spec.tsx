/**
 * 下载弹窗的日期输入：原生 `<input type="date">` 的值、预设联动与提交口径。
 *
 * 这里刻意不测「日历怎么画」：控件是浏览器原生的，项目的契约只有「读回本地零点」
 * 与「预设/自定义互斥」两条。
 * @module tests/client/new-download-dialog
 */

import { describe, expect, it, vi } from 'vitest';
import { NewDownloadDialog } from '../../src/client/components/downloads/new-download-dialog.tsx';
import { addDays, endOfDay, formatDay, startOfDay } from '../../src/client/components/downloads/date.ts';
import type { CreateDownloadInput, DownloadsApi, MarketView } from '../../src/client/downloads-api.ts';
import type { ExecutorInfo } from '../../src/client/trading-api.ts';
import type { Translate } from '../../src/client/i18n.ts';
import { interpolate } from '../../src/client/i18n.ts';
import { DICT_ZH } from '../../src/client/i18nZh.ts';
import { flush, mount } from './helpers/kit.ts';

const t: Translate = (key, params) => interpolate(DICT_ZH[key as keyof typeof DICT_ZH] ?? key, params);

/** 本地时间 2026-11-22 12:00；所有断言都按本地日算。 */
const NOW = new Date(2026, 10, 22, 12, 0, 0).getTime();
const TODAY = startOfDay(NOW);

const MARKET: MarketView = {
  venue: 'binance',
  marketType: 'usdm',
  label: 'Binance · USDM',
  symbols: 2,
  symbolsIndexed: true,
  kinds: ['trade'],
  timeframes: ['1d'],
  enabled: true,
  calendar: { timezone: 'UTC', sessions: [{ open: '00:00', close: '24:00' }], holidays: [] },
  health: {
    state: 'idle', backoffUntil: null, lastError: null, lastClosedBar: null, lagMs: null,
    pendingJobs: 0, rate: { barsPerMinute: null, requestsPerMinute: null, weightPerMinute: 60 },
  },
};

const EXECUTOR: ExecutorInfo = {
  id: 'paper:binance:linear-usdt',
  modes: ['paper'],
  venue: 'binance',
  marketType: 'usdm',
};

const API = {
  listSymbols: async () => ({ readOnly: false, revision: 1, symbols: [], total: 0, nextCursor: null }),
} as unknown as DownloadsApi;

/** React 受控 input 需要走原型 setter，再派发 input 事件。 */
function setInput(input: HTMLInputElement, value: string): void {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
  setter?.call(input, value);
  input.dispatchEvent(new Event('input', { bubbles: true }));
  input.dispatchEvent(new Event('change', { bubbles: true }));
}

async function mountDialog(onSubmit = vi.fn()) {
  const view = mount(
    <NewDownloadDialog
      t={t}
      api={API}
      markets={[MARKET]}
      executors={[EXECUTOR]}
      now={() => NOW}
      onCancel={vi.fn()}
      onSubmit={onSubmit}
    />,
  );
  await flush(async () => { await Promise.resolve(); await Promise.resolve(); });
  const from = document.querySelector('[data-testid="downloads-new-from-date"]') as HTMLInputElement | null;
  const to = document.querySelector('[data-testid="downloads-new-to-date"]') as HTMLInputElement | null;
  expect(from).not.toBeNull();
  expect(to).not.toBeNull();
  return { view, from: from!, to: to!, onSubmit };
}

describe('NewDownloadDialog / 原生日期输入', () => {
  it('默认值、预设与自定义起点互斥', async () => {
    const { view, from, to } = await mountDialog();
    expect(from.type).toBe('date');
    expect(to.type).toBe('date');
    // 默认近 30 天；结束日期是今天。
    expect(from.value).toBe(formatDay(addDays(TODAY, -30)));
    expect(to.value).toBe(formatDay(TODAY));

    await flush(() => { (document.querySelector('[data-action="from-7d"]') as HTMLButtonElement).click(); });
    expect(from.value).toBe(formatDay(addDays(TODAY, -7)));

    const custom = new Date(2026, 9, 1).getTime();
    await flush(() => { setInput(from, formatDay(custom)); });
    // 一改自定义日期，预设就不再是高亮项（值以 fromDay 为准）。
    expect(from.value).toBe('2026-10-01');
    expect(document.querySelector('[data-action="from-7d"]')?.getAttribute('aria-pressed')).toBe('false');
    view.unmount();
  });

  it('latest/follow 不渲染结束日期；切回 static 又出现', async () => {
    const { view } = await mountDialog();
    await flush(() => { (document.querySelector('[data-action="action-latest"]') as HTMLButtonElement).click(); });
    expect(document.querySelector('[data-testid="downloads-new-to-date"]')).toBeNull();
    await flush(() => { (document.querySelector('[data-action="action-static"]') as HTMLButtonElement).click(); });
    expect(document.querySelector('[data-testid="downloads-new-to-date"]')).not.toBeNull();
    view.unmount();
  });

  it('提交的是本地零点与日界，不是 UTC 解析结果', async () => {
    const { view, from, to, onSubmit } = await mountDialog();
    const fromDay = new Date(2026, 9, 1).getTime();
    const toDay = new Date(2026, 9, 15).getTime();
    await flush(() => { setInput(from, formatDay(fromDay)); });
    await flush(() => { setInput(to, formatDay(toDay)); });
    await flush(() => { (document.querySelector('[data-testid="downloads-new-submit"]') as HTMLButtonElement).click(); });

    const input = onSubmit.mock.calls[0]?.[0] as CreateDownloadInput;
    expect(input.from).toBe(fromDay);
    // 结束日期按那天的日界提交；过去的日期不会被 now 截断。
    expect(input.to).toBe(endOfDay(toDay));
    expect(input.kinds).toEqual(['trade']);
    expect(input.tfs).toEqual(['1d']);
    view.unmount();
  });

  it('未来起点在表单层被挡住，不会交给 host 去回 400', async () => {
    const { view, from, onSubmit } = await mountDialog();
    await flush(() => { setInput(from, formatDay(addDays(TODAY, 1))); });
    await flush(() => { (document.querySelector('[data-testid="downloads-new-submit"]') as HTMLButtonElement).click(); });
    expect(onSubmit).not.toHaveBeenCalled();
    expect(document.querySelector('[data-testid="downloads-new-error"]')?.textContent).toContain('起点');
    view.unmount();
  });
});
