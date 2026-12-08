// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 指标库索引：形状校验、本地 fixture、外置 Pine 与 hash。
 */

import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import {
  IndicatorIndexError,
  parseIndicatorIndex,
  sha256Hex,
} from '../../src/host/schema.ts';
import { loadIndex } from '../../src/host/fetch.ts';

const ROOT = new URL('../fixtures/official/', import.meta.url);
const E2E = { DSH_E2E_ALLOW_LOOPBACK_SOURCES: '1' } as NodeJS.ProcessEnv;
const dirs: string[] = [];

afterEach(async () => {
  await Promise.all(dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

function minimal(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    format: 'dsh-invest-indicators',
    formatVersion: 1,
    slug: 'acme-indicators',
    version: '1.0.0',
    revision: 1,
    title: { zh: 'Acme', en: 'Acme' },
    description: { zh: '测试', en: 'Test' },
    indicators: [{
      key: 'trend/ema',
      title: { zh: '均线', en: 'EMA' },
      description: { zh: '指数均线', en: 'Exponential average' },
      family: 'trend',
      overlay: true,
      plots: [{ id: 'ema', title: { zh: 'EMA', en: 'EMA' } }],
      version: '1.0.0',
      source: { type: 'inline', pine: '//@version=6\nplot(close)' },
    }],
    ...overrides,
  };
}

describe('指标库索引校验', () => {
  it('接受本地官方与第三方 fixture', async () => {
    const official = parseIndicatorIndex(await readFile(new URL('index.json', ROOT), 'utf8'), { allowOfficialSlug: true });
    expect(official.slug).toBe('dsh-invest-official-indicators');
    expect(official.indicators).toHaveLength(143);
    const openmarket = parseIndicatorIndex(await readFile(new URL('openmarket/index.json', ROOT), 'utf8'));
    expect(openmarket.indicators).toHaveLength(28);
    const tradingview = parseIndicatorIndex(await readFile(new URL('tradingview/index.json', ROOT), 'utf8'));
    expect(tradingview.indicators).toHaveLength(5);
  });

  it('拒绝未知格式版本、重复 key、缺双语说明与非法来源', () => {
    expect(() => parseIndicatorIndex(minimal({ formatVersion: 2 }))).toThrow(/formatVersion/);
    const duplicate = minimal();
    const indicators = duplicate['indicators'] as Record<string, unknown>[];
    duplicate['indicators'] = [indicators[0], { ...indicators[0] }];
    expect(() => parseIndicatorIndex(duplicate)).toThrow(/key 重复/);
    const noEn = minimal();
    const first = (noEn['indicators'] as Record<string, unknown>[])[0]!;
    first['description'] = { zh: '只有中文' };
    expect(() => parseIndicatorIndex(noEn)).toThrow(/description.en/);
    const badSource = minimal();
    (badSource['indicators'] as Record<string, unknown>[])[0]!['source'] = { type: 'file', url: './x.pine' };
    expect(() => parseIndicatorIndex(badSource)).toThrow(/sha256/);
  });

  it('拒绝官方保留名与超限条目', () => {
    expect(() => parseIndicatorIndex(minimal({ slug: 'dsh-invest-official-indicators' }))).toThrow(/保留名/);
    expect(() => parseIndicatorIndex(minimal({ slug: 'my' }))).toThrow(/保留名/);
    expect(() => parseIndicatorIndex(minimal({ indicators: [] }))).toThrow(/1–500/);
    expect(() => parseIndicatorIndex(minimal({ indicators: Array.from({ length: 501 }, () => ({})) }))).toThrow(/1–500/);
  });
});

describe('指标库读取', () => {
  it('读取官方 fixture 的全部外置 Pine', async () => {
    const loaded = await loadIndex({
      url: pathToFileURL(new URL('index.json', ROOT).pathname).toString(),
      official: true,
    }, E2E);
    expect(loaded.indicators).toHaveLength(143);
    expect(loaded.indicators[0]?.pine.length).toBeGreaterThan(0);
    expect(loaded.indicators[0]?.sourceHash).toMatch(/^[0-9a-f]{64}$/);
  });

  it('读取第三方 fixture 并保留来源信息', async () => {
    const loaded = await loadIndex({
      url: pathToFileURL(new URL('openmarket/index.json', ROOT).pathname).toString(),
    }, E2E);
    expect(loaded.slug).toBe('openmarket-indicators');
    expect(loaded.indicators).toHaveLength(28);
    expect(loaded.indicators.every((entry) => entry.sourceHash.length === 64)).toBe(true);
  });

  it('外置 Pine 的 sha256 不匹配时整份拒绝', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'dsh-indicator-'));
    dirs.push(dir);
    await writeFile(join(dir, 'x.pine'), '//@version=6\nplot(close)\n', 'utf8');
    const index = minimal();
    (index['indicators'] as Record<string, unknown>[])[0]!['source'] = {
      type: 'file', url: './x.pine', sha256: '0'.repeat(64),
    };
    await writeFile(join(dir, 'index.json'), JSON.stringify(index), 'utf8');
    await expect(loadIndex({
      url: pathToFileURL(join(dir, 'index.json')).toString(),
    }, E2E)).rejects.toThrow(/sha256 不匹配/);
  });

  it('生产环境拒绝 file: 地址', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'dsh-indicator-'));
    dirs.push(dir);
    await writeFile(join(dir, 'index.json'), JSON.stringify(minimal()), 'utf8');
    await expect(loadIndex({
      url: pathToFileURL(join(dir, 'index.json')).toString(),
    }, {})).rejects.toBeInstanceOf(IndicatorIndexError);
  });

  it('接受 inline 源码并算 hash', async () => {
    const loaded = await loadIndex({
      url: pathToFileURL(new URL('openmarket/index.json', ROOT).pathname).toString(),
    }, E2E);
    const inline = loaded.indicators.find((entry) => entry.source.type === 'inline');
    if (inline !== undefined) expect(inline.sourceHash).toBe(sha256Hex(inline.pine));
  });
});
