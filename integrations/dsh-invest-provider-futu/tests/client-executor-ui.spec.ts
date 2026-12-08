// free signals: https://194-242-56-10.sslip.io/m/gh
import { expect, it } from 'vitest';
import { resolveExecutorUi } from 'dsh-invest-executor-ui';
import { registerFutuExecutorUi } from '../src/client/executor-ui.tsx';

it('registerFutuExecutorUi 注册 Ticket / PositionCard / OrderCard', () => {
  let dispose: (() => void) | undefined;
  registerFutuExecutorUi({ effect: (fn) => { dispose = fn(); } });
  try {
    for (const pluginId of ['futu', 'futu.hk', 'futu.us', 'futu.sh', 'futu.sz']) {
      const ui = resolveExecutorUi(pluginId, 'stock');
      expect(ui.Ticket, pluginId).toBeTypeOf('function');
      expect(ui.PositionCard, pluginId).toBeTypeOf('function');
      expect(ui.OrderCard, pluginId).toBeTypeOf('function');
    }
  } finally {
    dispose?.();
  }
  for (const pluginId of ['futu', 'futu.hk', 'futu.us', 'futu.sh', 'futu.sz']) {
    expect(resolveExecutorUi(pluginId, 'stock').Ticket, pluginId).toBeUndefined();
  }
});
