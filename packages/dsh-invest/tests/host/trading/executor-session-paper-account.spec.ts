// free signals: https://194-242-56-10.sslip.io/m/gh
import { expect, test } from 'vitest';
import type { ComposedAccount } from 'dsh-invest-executor-session-format';
import {
  PAPER_DEFAULT_INITIAL_CASH,
  paperTradingAccountOf,
} from '../../../src/host/trading/executor-session-paper-account.ts';

const ACCOUNT: ComposedAccount = {
  executorId: 'paper:binance:linear-usdt',
  pluginId: 'binance',
  kind: 'perp',
  mode: 'paper',
  venue: 'binance',
  accountId: 'paper:es_1:linear-usdt',
  accountRef: 'paper:es_1:linear-usdt',
  instruments: [],
};

test('takes the paper birth facts from the header account', () => {
  const account = paperTradingAccountOf({ ...ACCOUNT, initialCash: 2500, leverage: 3 });

  expect(account).toMatchObject({
    id: 'paper:es_1:linear-usdt',
    label: 'binance/perp paper',
    executorId: 'paper:binance:linear-usdt',
    mode: 'paper',
    defaultRiskRuleId: 'full-access',
    balance: 2500,
    leverage: 3,
  });
});

test('falls back to the paper default cash and leaves leverage unset', () => {
  const account = paperTradingAccountOf(ACCOUNT);

  expect(account.balance).toBe(PAPER_DEFAULT_INITIAL_CASH);
  expect(PAPER_DEFAULT_INITIAL_CASH).toBe(10_000);
  // 现货账户没有杠杆这回事；写一个默认倍数会让界面与下单都假装它是衍生品。
  expect('leverage' in account).toBe(false);
  expect(account.leverage).toBeUndefined();
});

test('keeps an explicit zero starting cash', () => {
  // 0 是「只观察」的纸面账户，不能被 ?? 当成缺省值换成 10_000。
  expect(paperTradingAccountOf({ ...ACCOUNT, initialCash: 0 }).balance).toBe(0);
});
