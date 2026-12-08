import { execFileSync } from 'node:child_process';
import { mkdtemp, mkdir, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { migrateInstrument, migrateValue } from '../../scripts/migrate-binance-identity.mjs';

describe('一次性 Binance 身份迁移', () => {
  it('三种旧写法都折成「市场键 + 规范标的」', () => {
    expect(migrateInstrument('BINANCEFUTURES:BTCUSDT')).toBe('BINANCE:linear-usdt:BTC/USDT:USDT');
    expect(migrateInstrument('binancefutures:ethusdt')).toBe('BINANCE:linear-usdt:ETH/USDT:USDT');
    expect(migrateInstrument('BINANCE:BTCUSDT.P')).toBe('BINANCE:linear-usdt:BTC/USDT:USDT');
    expect(migrateInstrument('BINANCECOINM:BTCUSD_PERP')).toBe('BINANCE:inverse-btc:BTC/USD:BTC');
    expect(migrateInstrument('BINANCE:BTCUSDT')).toBe('BINANCE:spot:BTC/USDT');
    expect(migrateInstrument('BINANCE:linear-usdt:BTCUSDT')).toBe('BINANCE:linear-usdt:BTC/USDT:USDT');
    expect(migrateInstrument('BINANCE:BTCUSD_PERP')).toBe('BINANCE:inverse-btc:BTC/USD:BTC');
    expect(migrateInstrument('BINANCE:BTCUSD_250926')).toBe('BINANCE:inverse-btc:BTC/USD:BTC-250926');
    expect(migrateInstrument('510050')).toBe('510050');
    expect(migrateInstrument('TENCENT:600519')).toBe('TENCENT:600519');
  });

  it('幂等：已经是新形状时原样返回', () => {
    for (const ticker of ['BINANCE:spot:BTC/USDT', 'BINANCE:linear-usdt:BTC/USDT:USDT', 'BINANCE:inverse-btc:BTC/USD:BTC']) {
      expect(migrateInstrument(ticker)).toBe(ticker);
    }
  });

  it('只改值，不改键与其它字符串', () => {
    const next = migrateValue({ symbol: 'BINANCEFUTURES:BTCUSDT', label: 'BINANCEFUTURES', list: ['BINANCE:BTCUSDT.P'] });
    expect(next).toEqual({
      symbol: 'BINANCE:linear-usdt:BTC/USDT:USDT',
      label: 'BINANCEFUTURES',
      list: ['BINANCE:linear-usdt:BTC/USDT:USDT'],
    });
  });

  it('真实 chart.json 会被改写并留备份', async () => {
    const root = await mkdtemp(join(tmpdir(), 'dsh-migrate-'));
    const dir = join(root, '.dsh', 'invest', 'charts', 'demo');
    await mkdir(dir, { recursive: true });
    const file = join(dir, 'chart.json');
    await writeFile(file, JSON.stringify({ symbol: 'BINANCEFUTURES:BTCUSDT', workspace: { symbol: 'BINANCE:BTCUSDT.P' } }));
    const { collectFiles } = await import('../../scripts/migrate-binance-identity.mjs');
    expect((await collectFiles(root)).length).toBe(1);
    execFileSync(process.execPath, ['scripts/migrate-binance-identity.mjs', root, '--write'], {
      cwd: new URL('../..', import.meta.url).pathname,
      stdio: 'ignore',
    });
    const migrated = JSON.parse(await readFile(file, 'utf8'));
    expect(migrated).toMatchObject({
      symbol: 'BINANCE:linear-usdt:BTC/USDT:USDT',
      workspace: { symbol: 'BINANCE:linear-usdt:BTC/USDT:USDT' },
    });
    expect(await readFile(`${file}.bak-identity`, 'utf8')).toContain('BINANCEFUTURES');
  });
});
