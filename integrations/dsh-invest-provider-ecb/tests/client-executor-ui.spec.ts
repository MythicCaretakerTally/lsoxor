// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
import { expect, it } from 'vitest';
import { resolveExecutorUi } from 'dsh-invest-executor-ui';
import { registerEcbExecutorUi } from '../src/client/executor-ui.tsx';

it('registerEcbExecutorUi 注册 Ticket / PositionCard / OrderCard', () => {
  let dispose: (() => void) | undefined;
  registerEcbExecutorUi({ effect: (fn) => { dispose = fn(); } });
  try {
    for (const pluginId of ['ecb.fx']) {
      const ui = resolveExecutorUi(pluginId, 'stock');
      expect(ui.Ticket, pluginId).toBeTypeOf('function');
      expect(ui.PositionCard, pluginId).toBeTypeOf('function');
      expect(ui.OrderCard, pluginId).toBeTypeOf('function');
    }
  } finally {
    dispose?.();
  }
  for (const pluginId of ['ecb.fx']) {
    expect(resolveExecutorUi(pluginId, 'stock').Ticket, pluginId).toBeUndefined();
  }
});
