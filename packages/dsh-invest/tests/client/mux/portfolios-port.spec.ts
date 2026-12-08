// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 组合端口与 `ctx.invest.portfolios` 门面：有端口就订阅，没端口就明确说不支持。
 * @module tests/client/mux/portfolios-port
 */

import { describe, expect, test } from 'vitest';
import {
  createMuxPortfoliosPort,
  installMuxPortfoliosPort,
  muxPortfoliosPort,
} from '../../../src/client/mux/port.ts';
import { createInvestPortfoliosApi } from '../../../src/client/portfolios-api.ts';
import type { MuxClient, MuxHandlers, MuxNeed, MuxStreamStatus, MuxSubscription } from '../../../src/client/mux/client.ts';
import type { PortfolioView } from '../../../src/shared/trading/portfolio.ts';

class FakeClient implements MuxClient {
  pushVisibility(): void {}
  onConnError(): () => void { return () => {}; }
  onConnStatus(): () => void { return () => {}; }

  connected = true;
  readonly subs: Array<{ need: MuxNeed; handlers: MuxHandlers }> = [];
  readonly calls: string[] = [];
  private seq = 0;
  get ready(): boolean { return this.connected; }

  subscribe(need: MuxNeed, handlers: MuxHandlers): MuxSubscription {
    this.seq += 1;
    this.subs.push({ need, handlers });
    return {
      id: `${need.kind}:${this.seq}`,
      stop: () => { this.calls.push('stop'); },
      refresh: () => { this.calls.push('refresh'); },
      get status(): MuxStreamStatus { return 'live'; },
    };
  }

  onStatus(callback: (connected: boolean) => void): () => void { callback(this.connected); return () => {}; }
  dispose(): void {}
  last(): { need: MuxNeed; handlers: MuxHandlers } {
    const entry = this.subs.at(-1);
    if (entry === undefined) throw new Error('还没有订阅');
    return entry;
  }
}

const PORTFOLIO = { id: 'acct:a', label: 'A' } as unknown as PortfolioView;

describe('端口', () => {
  test('key 带 refreshSec 与 workspace，kind 是 portfolios', () => {
    const client = new FakeClient();
    createMuxPortfoliosPort(client).subscribe(
      { refreshSec: 30, workspace: '/work/demo' },
      { onPortfolios: () => {} },
    );
    expect(client.last().need).toEqual({
      kind: 'portfolios',
      key: { refreshSec: 30, workspace: '/work/demo' },
    });
  });

  test('{ portfolios, failures } 交给回调；形状不符就丢掉', () => {
    const client = new FakeClient();
    const seen: Array<{ portfolios: readonly PortfolioView[]; failures: readonly { id: string; message: string }[] }> = [];
    createMuxPortfoliosPort(client).subscribe({}, {
      onPortfolios: (frame) => { seen.push(frame); },
    });
    const handlers = client.last().handlers;
    handlers.onFrame({ portfolios: [PORTFOLIO], failures: [{ id: 'acct:a', message: 'x' }] }, { asOf: 1 });
    handlers.onFrame({ portfolios: 'nope' }, {});
    handlers.onFrame(PORTFOLIO, {});
    expect(seen).toEqual([{ portfolios: [PORTFOLIO], failures: [{ id: 'acct:a', message: 'x' }] }]);
  });

  test('refresh 透传到订阅', () => {
    const client = new FakeClient();
    const handle = createMuxPortfoliosPort(client).subscribe({}, { onPortfolios: () => {} });
    handle.refresh();
    handle.stop();
    expect(client.calls).toEqual(['refresh', 'stop']);
  });
});

describe('门面', () => {
  test('没有端口时返回 undefined，不返回空订阅', () => {
    expect(createInvestPortfoliosApi({ port: () => undefined }).subscribe({}, { onPortfolios: () => {} }))
      .toBeUndefined();
  });

  test('装上端口后门面按参数订阅', () => {
    const client = new FakeClient();
    const remove = installMuxPortfoliosPort(createMuxPortfoliosPort(client));
    try {
      const seen: unknown[] = [];
      const sub = createInvestPortfoliosApi({ port: () => muxPortfoliosPort() }).subscribe(
        { delta: true },
        { onPortfolios: (frame) => { seen.push(frame); } },
      );
      expect(sub).toBeDefined();
      expect(client.last().need).toEqual({ kind: 'portfolios', key: { delta: true } });
      client.last().handlers.onFrame({ portfolios: [PORTFOLIO], failures: [] }, {});
      expect(seen).toEqual([{ portfolios: [PORTFOLIO], failures: [] }]);
    } finally {
      remove();
    }
    expect(muxPortfoliosPort()).toBeUndefined();
  });
});
