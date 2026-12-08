import { expect, it } from 'vitest';
import { resolveExecutorUi } from 'dsh-invest-executor-ui';
import { registerTushareExecutorUi } from '../src/client/executor-ui.tsx';

it('registerTushareExecutorUi 注册 Ticket / PositionCard / OrderCard', () => {
  let dispose: (() => void) | undefined;
  registerTushareExecutorUi({ effect: (fn) => { dispose = fn(); } });
  try {
    for (const pluginId of ['tushare.sh.stock', 'tushare.sz.stock', 'tushare.bj.stock']) {
      const ui = resolveExecutorUi(pluginId, 'stock');
      expect(ui.Ticket, pluginId).toBeTypeOf('function');
      expect(ui.PositionCard, pluginId).toBeTypeOf('function');
      expect(ui.OrderCard, pluginId).toBeTypeOf('function');
    }
  } finally {
    dispose?.();
  }
  for (const pluginId of ['tushare.sh.stock', 'tushare.sz.stock', 'tushare.bj.stock']) {
    expect(resolveExecutorUi(pluginId, 'stock').Ticket, pluginId).toBeUndefined();
  }
});
