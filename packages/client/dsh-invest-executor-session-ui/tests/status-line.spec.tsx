// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { translatorFor } from '../src/i18n.ts';
import { SessionStatusLine, type SessionFootIcons } from '../src/SessionStatusLine.tsx';
import { flush, mount, sessionView } from './helpers.ts';

function Icon({ size = 13 }: { readonly size?: number | string }) {
  return <svg data-icon="foot" width={size} height={size} aria-hidden="true" />;
}
const icons: SessionFootIcons = { gauge: Icon, clock: Icon, trend: Icon };

function viewWithTurns() {
  const base = sessionView();
  return {
    ...base,
    portfolio: { ...base.portfolio, currency: 'USDT', byAccount: base.portfolio.byAccount.slice(0, 1) },
    turns: [
      { turn: 1, anchorSeq: 1, turnSeq: 2, tickSeq: 1, endSeq: 4, time: 1_000_000, endTime: 1_010_000, status: 'closed' as const, reason: 'completed', steps: 2 },
      { turn: 2, anchorSeq: 5, turnSeq: 6, tickSeq: 5, time: 1_020_000, status: 'open' as const, steps: 1 },
    ],
    clock: { ...base.clock, status: 'running' as const, nextAt: 1_272_000 },
  };
}
const stats = { a1: { equity: 11000, pnl: 1000, dayPnl: 0, positionsValue: 4000, startingEquity: 10000 } };

it('shows third-party icons, turns/steps, the countdown, pnl/return and the exposure ring', () => {
  const html = renderToStaticMarkup(
    <SessionStatusLine t={translatorFor('zh')} view={viewWithTurns()} tradeStats={stats} icons={icons} now={() => 1_000_000} />,
  );
  expect((html.match(/data-icon="foot"/g) ?? []).length).toBe(3);
  expect(html).toContain('2 轮 · 3 步');
  expect(html).toContain('04:32');
  expect(html).toContain('+1,000.00');
  expect(html).toContain('+10.00%');
  expect(html).toContain('36%');
  for (const foot of ['counts', 'clock', 'pnl', 'exposure']) expect(html).toContain(`data-foot="${foot}"`);
});

it('opens a detail dialog for every footer item and closes it', async () => {
  const view = mount(
    <SessionStatusLine t={translatorFor('zh')} view={viewWithTurns()} tradeStats={stats} icons={icons} now={() => 1_000_000} />,
  );
  const dialog = (): HTMLElement | null => document.body.querySelector('[role="dialog"]');
  const close = async (): Promise<void> => {
    await flush(() => { (dialog()!.querySelector('button[aria-label="关闭"]') as HTMLButtonElement).click(); });
  };

  await flush(() => { (view.query('[data-foot="counts"]') as HTMLButtonElement).click(); });
  expect(dialog()?.textContent).toContain('轮次与步数');
  expect(dialog()?.textContent).toContain('已完成轮次');
  expect(dialog()?.textContent).toContain('进行中轮次');
  expect(dialog()?.textContent).toContain('平均步/轮');
  expect(dialog()?.textContent).toContain('1.5');
  expect(dialog()?.textContent).not.toContain('第 1 轮');
  await close();

  await flush(() => { (view.query('[data-foot="clock"]') as HTMLButtonElement).click(); });
  expect(dialog()?.textContent).toContain('调度详情');
  expect(dialog()?.textContent).toContain('运行中');
  expect(dialog()?.textContent).toContain('每 1 分钟');
  expect(dialog()?.textContent).toContain('下次调度');
  await close();

  await flush(() => { (view.query('[data-foot="pnl"]') as HTMLButtonElement).click(); });
  expect(dialog()?.textContent).toContain('盈亏构成');
  expect(dialog()?.textContent).toContain('+1,000.00');
  expect(dialog()?.textContent).toContain('+10.00%');
  await close();

  await flush(() => { (view.query('[data-foot="exposure"]') as HTMLButtonElement).click(); });
  expect(dialog()?.textContent).toContain('仓位构成');
  expect(dialog()?.textContent).toContain('36%');
  expect(dialog()?.textContent).toContain('现金');
  await close();
  expect(dialog()).toBeNull();
  view.unmount();
});

it('still answers every slot when the clock is stopped and no summary has arrived', () => {
  const base = sessionView();
  const view = {
    ...base,
    activity: [],
    clock: { ...base.clock, status: 'stopped' as const, nextAt: null },
  };
  const html = renderToStaticMarkup(<SessionStatusLine t={translatorFor('zh')} view={view} />);
  expect(html).toContain('0 轮 · 0 步');
  expect(html).toContain('—');
  expect(html).not.toContain('NaN');
});


it('floors the clock reading and rolls past a missed next tick', () => {
  const base = viewWithTurns();
  const closeView = { ...base, clock: { ...base.clock, nextAt: 1_000_500 } };
  const close = mount(<SessionStatusLine t={translatorFor('zh')} view={closeView} now={() => 1_000_000} />);
  expect(close.query('[data-foot="clock"]')?.textContent).toBe('00:00');
  close.unmount();

  const missedView = { ...base, clock: { ...base.clock, nextAt: 999_000 } };
  const missed = mount(<SessionStatusLine t={translatorFor('zh')} view={missedView} now={() => 1_000_000} />);
  expect(missed.query('[data-foot="clock"]')?.textContent).toBe('00:59');
  missed.unmount();
});


it('infers the every interval from nextAt and lastTickAt for older views', async () => {
  const base = viewWithTurns();
  const view = { ...base, clock: { ...base.clock, schedule: undefined, nextAt: 1_060_000, lastTickAt: 1_000_000 } };
  const foot = mount(<SessionStatusLine t={translatorFor('zh')} view={view} now={() => 1_000_000} />);
  expect(foot.query('[data-foot="clock"]')?.textContent).toBe('01:00');
  await flush(() => { (foot.query('[data-foot="clock"]') as HTMLButtonElement).click(); });
  expect(document.body.querySelector('[role="dialog"]')?.textContent).toContain('每 1 分钟');
  foot.unmount();
});

it('shows the attention count only when something is unresolved', () => {
  const base = sessionView();
  const none = renderToStaticMarkup(
    <SessionStatusLine t={translatorFor('zh')} view={base} now={() => 1_000_000} />,
  );
  expect(none).not.toContain('data-foot="attention"');

  const html = renderToStaticMarkup(
    <SessionStatusLine
      t={translatorFor('zh')}
      view={{
        ...base,
        attention: [
          { kind: 'approval', id: 'a1', since: 1, actionId: 'act-1' },
          { kind: 'drift', id: 'd1', since: 2 },
        ],
      }}
      now={() => 1_000_000}
    />,
  );
  expect(html).toContain('data-foot="attention"');
  expect(html).toContain('2 项待处理');
});

it('does not add PnL across settlement currencies', () => {
  const html = renderToStaticMarkup(<SessionStatusLine view={sessionView()}
    tradeStats={{ ...stats, a2: stats.a1, a3: stats.a1 }} />);
  expect(html).not.toContain('+3,000.00');
  expect(html).not.toContain('+104.56');
});
