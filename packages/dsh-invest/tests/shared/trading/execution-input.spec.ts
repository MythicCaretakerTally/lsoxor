// free signals: https://194-242-56-10.sslip.io/m/gh
import { expect, it } from 'vitest';
import { parseExecutionInput } from '../../../src/shared/trading/schema.ts';

it('保留浏览器已经发出的 venue/kind/pluginId', () => {
  const parsed = parseExecutionInput({
    kind: 'paper',
    accounts: [{
      executorId: 'paper:binance:spot',
      initialCash: 1000,
      venue: 'binance',
      kind: 'spot',
      pluginId: 'binance',
    }],
  });
  expect(parsed.ok).toBe(true);
  if (!parsed.ok || parsed.value.kind !== 'paper') throw new Error('unexpected shape');
  expect(parsed.value.accounts[0]).toMatchObject({ venue: 'binance', kind: 'spot', pluginId: 'binance' });
});

it('缺字段的旧请求仍然只保留必需项', () => {
  const parsed = parseExecutionInput({ kind: 'paper', accounts: [{ executorId: 'paper:binance:spot', initialCash: 10 }] });
  expect(parsed.ok).toBe(true);
  if (!parsed.ok || parsed.value.kind !== 'paper') throw new Error('unexpected shape');
  expect(parsed.value.accounts[0]).toEqual({ executorId: 'paper:binance:spot', initialCash: 10 });
});
