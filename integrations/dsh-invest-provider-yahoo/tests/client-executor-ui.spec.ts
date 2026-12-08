// free signals: https://194-242-56-10.sslip.io/m/gh
import { expect, it } from 'vitest';
import { resolveExecutorUi } from 'dsh-invest-executor-ui';
import { registerYahooExecutorUi } from '../src/client/executor-ui.tsx';

it('registerYahooExecutorUi 注册 Ticket / PositionCard / OrderCard', () => {
  let dispose: (() => void) | undefined;
  registerYahooExecutorUi({ effect: (fn) => { dispose = fn(); } });
  try {
    for (const pluginId of ['yahoo.us', 'yahoo.hk', 'yahoo.cn', 'yahoo.jp', 'yahoo.kr', 'yahoo.tw', 'yahoo.in']) {
      const ui = resolveExecutorUi(pluginId, 'stock');
      expect(ui.Ticket, pluginId).toBeTypeOf('function');
      expect(ui.PositionCard, pluginId).toBeTypeOf('function');
      expect(ui.OrderCard, pluginId).toBeTypeOf('function');
    }
  } finally {
    dispose?.();
  }
  for (const pluginId of ['yahoo.us', 'yahoo.hk', 'yahoo.cn', 'yahoo.jp', 'yahoo.kr', 'yahoo.tw', 'yahoo.in']) {
    expect(resolveExecutorUi(pluginId, 'stock').Ticket, pluginId).toBeUndefined();
  }
});
