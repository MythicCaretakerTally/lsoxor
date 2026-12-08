import { expect, it } from 'vitest';
import { resolveExecutorUi } from 'dsh-invest-executor-ui';
import { registerTwelveDataExecutorUi } from '../src/client/executor-ui.tsx';

it('registerTwelveDataExecutorUi 注册 Ticket / PositionCard / OrderCard', () => {
  let dispose: (() => void) | undefined;
  registerTwelveDataExecutorUi({ effect: (fn) => { dispose = fn(); } });
  try {
    for (const pluginId of ['twelvedata', 'twelvedata.fx']) {
      const ui = resolveExecutorUi(pluginId, 'stock');
      expect(ui.Ticket, pluginId).toBeTypeOf('function');
      expect(ui.PositionCard, pluginId).toBeTypeOf('function');
      expect(ui.OrderCard, pluginId).toBeTypeOf('function');
    }
  } finally {
    dispose?.();
  }
  for (const pluginId of ['twelvedata', 'twelvedata.fx']) {
    expect(resolveExecutorUi(pluginId, 'stock').Ticket, pluginId).toBeUndefined();
  }
});
