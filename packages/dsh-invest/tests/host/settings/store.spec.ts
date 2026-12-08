// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 设置文件存储:读的降级链与原子写。
 *
 * 每条用例都用一个临时目录 —— 断言的是**磁盘上的事实**(文件在不在、内容是什么、
 * 临时文件有没有留下),而不是 store 的内存视图。
 * @module tests/host/settings/store
 */

import { mkdir, mkdtemp, readFile, readdir, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createSettingsStore, createSplitSettingsStore, type SettingsStore } from '../../../src/host/settings/store.ts';
import {
  DEFAULT_SETTINGS,
  normalizeSettings,
  type InvestSettings,
} from '../../../src/shared/settings.ts';

/** 用例的临时工作区。 */
let root = '';

/** 设置文件路径。 */
function file(): string {
  return join(root, '.dsh', 'invest', 'settings.json');
}

/** 造一个带告警收集的 store。 */
function makeStore(): { store: SettingsStore; warnings: string[] } {
  const warnings: string[] = [];
  return {
    store: createSettingsStore({ file: file(), warn: (message) => { warnings.push(message); } }),
    warnings,
  };
}

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'dsh-invest-settings-'));
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

describe('读', () => {
  it('文件不存在 → 出厂设置,并且不建文件(第一次用工作区不是错误)', async () => {
    const { store, warnings } = makeStore();
    await expect(store.read()).resolves.toEqual(DEFAULT_SETTINGS);
    expect(warnings).toEqual([]);
    await expect(readdir(join(root, '.dsh', 'invest'))).rejects.toThrow();
  });

  it('读到合法文件 → 规整后的设置', async () => {
    await mkdir(join(root, '.dsh', 'invest'), { recursive: true });
    await writeFile(file(), JSON.stringify({
      schemaVersion: 1,
      custom: [{ id: 'myapi', urlTemplate: 'https://example.test/bars' }],
      proxy: { enabled: true, url: 'http://127.0.0.1:7890' },
    }), 'utf8');
    const { store } = makeStore();
    const settings = await store.read();
    expect(settings.custom[0]!.id).toBe('myapi');
    expect(settings.custom).toHaveLength(1);
    expect(settings.proxy).toEqual({ enabled: true, url: 'http://127.0.0.1:7890' });
  });

  it('坏 JSON → 出厂设置 + 一条告警,文件原样留着', async () => {
    await mkdir(join(root, '.dsh', 'invest'), { recursive: true });
    await writeFile(file(), '{ 这不是 JSON', 'utf8');
    const { store, warnings } = makeStore();
    await expect(store.read()).resolves.toEqual(DEFAULT_SETTINGS);
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toContain('已用默认设置');
    // 坏文件不能被一次读覆盖掉:用户可能还想手工修它。
    expect(await readFile(file(), 'utf8')).toBe('{ 这不是 JSON');
  });

  it('读不出来(路径是目录)→ 出厂设置 + 告警', async () => {
    await mkdir(file(), { recursive: true });
    const { store, warnings } = makeStore();
    await expect(store.read()).resolves.toEqual(DEFAULT_SETTINGS);
    expect(warnings).toHaveLength(1);
  });

  it('第二次读走内存(外部改动要等进程重启)', async () => {
    const { store } = makeStore();
    await store.read();
    await mkdir(join(root, '.dsh', 'invest'), { recursive: true });
    await writeFile(file(), JSON.stringify({ proxy: { enabled: true, url: 'http://127.0.0.1:7890' } }), 'utf8');
    // 内存是权威:第一次读之后的文件变化不会在本进程内被看见。
    await expect(store.read()).resolves.toEqual(DEFAULT_SETTINGS);
  });
});

describe('写', () => {
  it('建目录、原子落盘,并返回规整后的那份', async () => {
    const { store } = makeStore();
    const input = {
      proxy: { enabled: true, url: ' http://127.0.0.1:7890 ' },
      custom: [{ id: 'mine', label: 'Mine', urlTemplate: 'https://mirror.test/{ticker}', enabled: false }],
    };
    const saved = await store.write(input);
    expect(saved).toEqual(normalizeSettings(input));
    expect(saved.proxy).toEqual({ enabled: true, url: 'http://127.0.0.1:7890' });
    expect(saved.custom[0]).toMatchObject({ id: 'mine', enabled: false, urlTemplate: 'https://mirror.test/{ticker}' });
    // 磁盘上是同一份(带缩进与结尾换行,便于人读 diff)。
    const onDisk = await readFile(file(), 'utf8');
    expect(onDisk.endsWith('\n')).toBe(true);
    expect(JSON.parse(onDisk)).toEqual(saved);
    // 没有留下临时文件。
    const names = await readdir(join(root, '.dsh', 'invest'));
    expect(names.filter((name) => name.endsWith('.tmp'))).toEqual([]);
  });

  it('写到一半失败:不留下半份文件,临时文件被清掉', async () => {
    // 目标路径被一个目录占着 → rename 失败;这条走的是 catch 里的清理路径。
    await mkdir(file(), { recursive: true });
    const { store } = makeStore();
    await expect(store.write({})).rejects.toThrow();
    const names = await readdir(join(root, '.dsh', 'invest'));
    expect(names.filter((name) => name.endsWith('.tmp'))).toEqual([]);
    expect(names).toEqual(['settings.json']);
  });

  it('写成功之后内存里是新值(内存是权威)', async () => {
    const { store } = makeStore();
    await store.read();
    const saved = await store.write({ proxy: { enabled: false, url: '' } });
    await expect(store.read()).resolves.toEqual(saved);
  });

  it('非对象输入也能写(规整成出厂值),不抛错', async () => {
    const { store } = makeStore();
    const saved: InvestSettings = await store.write('nope');
    expect(saved).toEqual(DEFAULT_SETTINGS);
  });

  it('并发写按调用顺序落盘', async () => {
    const { store } = makeStore();
    const first = store.write({ proxy: { enabled: true, url: 'http://127.0.0.1:7891' } });
    const second = store.write({ proxy: { enabled: true, url: 'http://127.0.0.1:7892' } });
    await Promise.all([first, second]);
    expect(JSON.parse(await readFile(file(), 'utf8')).proxy.url).toBe('http://127.0.0.1:7892');
    await expect(store.read()).resolves.toMatchObject({ proxy: { url: 'http://127.0.0.1:7892' } });
  });
});

describe('全局 + 工作区拆分', () => {
  /** 全局 store 的投影：proxy 不进全局文件。 */
  const globalOnly = (settings: InvestSettings): unknown => {
    const { proxy: _proxy, ...rest } = settings;
    return rest;
  };

  it('把旧的整份工作区设置拆成全局字段 + 工作区 proxy', async () => {
    await mkdir(join(root, '.dsh', 'invest'), { recursive: true });
    await writeFile(file(), JSON.stringify({
      schemaVersion: 1,
      proxy: { enabled: true, url: 'http://127.0.0.1:4780' },
      general: { compact: true },
    }, null, 2), 'utf8');
    const globalFile = join(root, 'global-settings.json');
    const globalStore = createSettingsStore({ file: globalFile, projectWrite: globalOnly });
    const split = createSplitSettingsStore({
      globalFile,
      globalStore,
      workspaceFile: file(),
      warn: () => {},
    });

    const settings = await split.read();
    expect(settings.proxy).toEqual({ enabled: true, url: 'http://127.0.0.1:4780' });
    expect(settings.general.compact).toBe(true);

    const workspaceRaw = JSON.parse(await readFile(file(), 'utf8')) as Record<string, unknown>;
    expect(Object.keys(workspaceRaw).sort()).toEqual(['proxy', 'schemaVersion']);
    const globalRaw = JSON.parse(await readFile(globalFile, 'utf8')) as Record<string, unknown>;
    expect('proxy' in globalRaw).toBe(false);
    expect(globalRaw['general']).toEqual({ compact: true });
    expect(JSON.parse(await readFile(`${file()}.bak`, 'utf8')) as Record<string, unknown>).toMatchObject({
      general: { compact: true },
    });
  });

  it('只写 proxy 不会冲掉全局字段，第二个工作区也不会覆盖全局', async () => {
    const globalFile = join(root, 'global-settings.json');
    const globalStore = createSettingsStore({ file: globalFile, projectWrite: globalOnly });
    const firstFile = join(root, 'first', 'settings.json');
    const first = createSplitSettingsStore({ globalFile, globalStore, workspaceFile: firstFile, warn: () => {} });
    await first.write({ general: { compact: true }, proxy: { enabled: true, url: 'http://127.0.0.1:4780' } });

    await first.write({ proxy: { enabled: false, url: 'http://127.0.0.1:7890' } });
    expect((await first.read()).general.compact).toBe(true);
    expect((await first.read()).proxy.enabled).toBe(false);

    const secondFile = join(root, 'second', 'settings.json');
    const second = createSplitSettingsStore({ globalFile, globalStore, workspaceFile: secondFile, warn: () => {} });
    await second.write({ proxy: { enabled: true, url: 'http://127.0.0.1:8888' } });
    expect((await second.read()).general.compact).toBe(true);
    expect((await second.read()).proxy.url).toBe('http://127.0.0.1:8888');
    expect((await first.read()).proxy.url).toBe('http://127.0.0.1:7890');
  });

  it('全局文件与工作区文件是同一个文件时:一次写不会把连接冲成只剩 proxy', async () => {
    const invest = join(root, '.dsh', 'invest');
    await mkdir(invest, { recursive: true });
    const file = join(invest, 'settings.json');
    const globalStore = createSettingsStore({ file, projectWrite: globalOnly });
    // 工作区根来自客户端头,可能是符号链接路径;判据必须落在真实文件上。
    const alias = join(root, 'invest-alias');
    await symlink(invest, alias);
    const split = createSplitSettingsStore({
      globalFile: file,
      globalStore,
      workspaceFile: join(alias, 'settings.json'),
      warn: () => {},
    });

    await split.write({
      proxy: { enabled: true, url: 'http://127.0.0.1:4780' },
      exchanges: [{
        id: 'binance-live-12345678',
        exchangeId: 'binance',
        mode: 'live',
        label: 'Binance live',
        accountIds: ['binance-live-12345678-spot'],
        sourceIds: [],
      }],
    });

    const raw = JSON.parse(await readFile(file, 'utf8')) as Record<string, unknown>;
    expect(raw['proxy']).toEqual({ enabled: true, url: 'http://127.0.0.1:4780' });
    expect(Array.isArray(raw['exchanges'])).toBe(true);
    expect((raw['exchanges'] as unknown[])).toHaveLength(1);
    expect((await split.read()).exchanges).toHaveLength(1);
    expect((await split.read()).proxy.url).toBe('http://127.0.0.1:4780');
  });
});
