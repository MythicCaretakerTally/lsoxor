// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
import { describe, expect, it } from 'vitest';
import type { ExchangeProbeInput } from 'dsh-invest';
import { responseFrame } from '../src/host/frame.ts';
import { Writer } from '../src/host/proto.ts';
import {
  FUTU_ACCOUNT_CAPABILITY,
  FUTU_CAPABILITIES,
  FUTU_CREDENTIAL_FIELDS_UI,
  FUTU_NATIVE_EXECUTOR_IDS,
  FUTU_PAPER_EXECUTOR_ID,
  createFutuExchange,
  futuExecutorIds,
} from '../src/host/exchange.ts';
import { fakeOpenD } from './fake-opend.ts';

function accList(accounts: readonly { env: number; acc: bigint; markets: readonly number[]; status?: number }[]): Uint8Array {
  const s2c = new Writer();
  for (const account of accounts) {
    const w = new Writer().int(1, account.env).int(2, account.acc);
    for (const market of account.markets) w.int(3, market);
    if (account.status !== undefined) w.int(9, account.status);
    s2c.bytes(1, w.finish());
  }
  return new Writer().int(1, 0).bytes(4, s2c.finish()).finish();
}

function probeInput(over: Partial<ExchangeProbeInput> = {}): ExchangeProbeInput {
  return {
    mode: 'testnet',
    credentials: {},
    fetch: (async () => { throw new Error('不应走 HTTP'); }) as never,
    proxy: { enabled: false, url: '' },
    now: () => 1_700_000_000_000,
    ...over,
  };
}

const accounts = [
  { env: 0, acc: 12345n, markets: [1] },
  { env: 0, acc: 67890n, markets: [1, 3] },
  { env: 1, acc: 111n, markets: [2] },
];

describe('Futu 交易所适配器', () => {
  it('身份与执行器 id 集合（含 paper：V6 闭集要求）', () => {
    const adapter = createFutuExchange();
    expect(adapter.id).toBe('futu');
    expect(adapter.label).toBe('Futu 富途');
    expect(adapter.modes).toEqual(['live', 'testnet']);
    expect(adapter.executorIds).toEqual([FUTU_PAPER_EXECUTOR_ID, ...FUTU_NATIVE_EXECUTOR_IDS]);
    expect(adapter.executorIds).toEqual(futuExecutorIds());
    expect(adapter.capabilities).toEqual(FUTU_CAPABILITIES);
    expect(FUTU_ACCOUNT_CAPABILITY).toEqual({ id: 'futu-account', label: 'Futu trading accounts (HK/US/CN)', kind: 'account', market: 'stock' });
    expect(adapter.credentialFields).toBe(FUTU_CREDENTIAL_FIELDS_UI);
    expect(adapter.credentialFields.map((one) => one.key)).toEqual(['opendUrl', 'accId', 'trdMarket']);
    expect(adapter.credentialFields.some((one) => /password|secret/i.test(one.key))).toBe(false);
    expect(adapter.venue({} as never)).toBeUndefined();
  });

  it('probe 只读 Trd_GetAccList；返回能力和 meta（仅包含所选环境的证券账户）', async () => {
    const server = fakeOpenD({
      connId: 4n,
      onSend(cmd, _fields, socket) {
        if (cmd === 2001) socket.push(responseFrame({ cmd, body: accList(accounts) }));
      },
    });
    const adapter = createFutuExchange({ openWebSocket: server.opener });
    const result = await adapter.probe(probeInput());
    expect(result.capabilities).toEqual([{ id: 'futu-account', available: true, state: 'connected' }]);
    expect(result.meta).toMatchObject({ accounts: expect.arrayContaining([
      expect.objectContaining({ trdEnv: 0, accId: '12345', trdMarketAuthList: [1] }),
      expect.objectContaining({ trdEnv: 0, accId: '67890', trdMarketAuthList: [1, 3] }),
    ]) });
    expect(result.meta).not.toMatchObject({ accounts: expect.arrayContaining([expect.objectContaining({ trdEnv: 1 })]) });
    expect(server.sockets[0]!.sent.map((one) => one.cmd)).toEqual([1001, 2001]);
  });

  it('实盘仅使用 HKCC 权限交易 A 股，过滤停用和其他账户', async () => {
    const server = fakeOpenD({
      onSend(cmd, _fields, socket) {
        socket.push(responseFrame({ cmd, body: accList([
          { env: 1, acc: 1n, markets: [1], status: 1 },
          { env: 1, acc: 2n, markets: [3] },
          { env: 1, acc: 3n, markets: [4] },
        ]) }));
      },
    });
    const result = await createFutuExchange({ openWebSocket: server.opener }).probe(probeInput({ mode: 'live' }));
    expect(result.meta).toEqual({ accounts: [{ trdEnv: 1, accId: '3', trdMarketAuthList: [4] }] });
  });

  it('probe：解锁错误 → unauthorized；连不上 → unreachable', async () => {
    const locked = fakeOpenD({
      onSend(cmd, _fields, socket) {
        if (cmd === 2001) socket.push(responseFrame({ cmd, body: new Writer().int(1, -1).string(2, '请先解锁交易').finish() }));
      },
    });
    const lockedResult = await createFutuExchange({ openWebSocket: locked.opener }).probe(probeInput());
    expect(lockedResult.capabilities[0]).toMatchObject({ id: 'futu-account', available: false, state: 'unauthorized' });

    const down = fakeOpenD({ onSend() {}, failOpen: new Error('ECONNREFUSED') });
    const downResult = await createFutuExchange({ openWebSocket: down.opener }).probe(probeInput());
    expect(downResult.capabilities[0]).toMatchObject({ id: 'futu-account', available: false, state: 'unreachable' });
  });

  it('cards：每个 TrdAcc × 已授权市场一张卡，market token 带 accID/市场，按模式过滤', async () => {
    const server = fakeOpenD({
      onSend(cmd, _fields, socket) {
        if (cmd === 2001) socket.push(responseFrame({ cmd, body: accList(accounts) }));
      },
    });
    const adapter = createFutuExchange({ openWebSocket: server.opener });
    const result = await adapter.probe(probeInput());
    const cards = adapter.cards({
      connectionId: 'conn-1',
      label: '我的富途',
      mode: 'testnet',
      capabilities: result.capabilities.map((one) => ({
        id: one.id, label: FUTU_ACCOUNT_CAPABILITY.label, kind: 'account' as const,
        market: 'stock', available: one.available, ...(one.state === undefined ? {} : { state: one.state }),
      })),
      probeMeta: result.meta,
    });
    expect(cards.sources).toEqual([]);
    expect(cards.accounts.map((one) => one.market)).toEqual(['hk-12345', 'hk-67890', 'cn-67890']);
    expect(cards.accounts.every((one) => one.executorId === 'testnet:futu:stock')).toBe(true);
    expect(cards.accounts.every((one) => one.state === 'connected')).toBe(true);
    expect(cards.accounts[0]!.label).toContain('12345');
    expect(cards.accounts[0]!.label).toContain('HK');
    expect(cards.accounts[2]!.label).toContain('CN');
  });

  it('cards：能力不可用或没有 probeMeta 时不出卡', async () => {
    const adapter = createFutuExchange({ openWebSocket: fakeOpenD({ onSend() {} }).opener });
    const base = { connectionId: 'c', label: 'Futu', mode: 'testnet' as const };
    expect(adapter.cards({ ...base, capabilities: [{ id: 'futu-account', label: 'x', kind: 'account', market: 'stock', available: false, state: 'unreachable' }] }))
      .toEqual({ accounts: [], sources: [] });
    expect(adapter.cards({ ...base, capabilities: [{ id: 'futu-account', label: 'x', kind: 'account', market: 'stock', available: true, state: 'connected' }] }))
      .toEqual({ accounts: [], sources: [] });
  });
});
