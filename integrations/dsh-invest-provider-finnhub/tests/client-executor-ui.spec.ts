import { expect, it } from 'vitest';
import { resolveExecutorUi } from 'dsh-invest-executor-ui';
import { registerFinnhubExecutorUi } from '../src/client/executor-ui.tsx';

it('registerFinnhubExecutorUi 注册 Ticket / PositionCard / OrderCard', () => {
  let dispose: (() => void) | undefined;
  registerFinnhubExecutorUi({ effect: (fn) => { dispose = fn(); } });
  try {
    for (const pluginId of ['finnhub', 'finnhub.crypto', 'finnhub.forex']) {
      const ui = resolveExecutorUi(pluginId, 'stock');
      expect(ui.Ticket, pluginId).toBeTypeOf('function');
      expect(ui.PositionCard, pluginId).toBeTypeOf('function');
      expect(ui.OrderCard, pluginId).toBeTypeOf('function');
    }
  } finally {
    dispose?.();
  }
  for (const pluginId of ['finnhub', 'finnhub.crypto', 'finnhub.forex']) {
    expect(resolveExecutorUi(pluginId, 'stock').Ticket, pluginId).toBeUndefined();
  }
});
