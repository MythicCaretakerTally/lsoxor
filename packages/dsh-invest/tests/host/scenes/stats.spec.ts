// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 场景样本账本：内存投影 + 全局 sqlite 的批量落盘、保留与坏库重建。
 *
 * 每条用例对应一条真实故障：重启后统计归零（持久化）、一张卡片刷爆库（保留上限）、
 * 一条坏库让整个插件起不来（重建）、一个只读目录把选择层拖死（内存降级）。
 *
 * @module tests/host/scenes/stats
 */

import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, describe, expect, it } from 'vitest';
import { createSceneStatsStore } from '../../../src/host/invest/scenes/stats.ts';
import type { SceneSample } from '../../../src/shared/invest/scene.ts';

const DAY = 24 * 60 * 60 * 1_000;
const dirs: string[] = [];

/** 一个临时目录。 */
function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-scene-stats-'));
  dirs.push(dir);
  return dir;
}

/** 一条样本。 */
function sample(at: number, outcome: SceneSample['outcome'] = 'ok', ms = 100): SceneSample {
  return { at, ms, outcome };
}

afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe('createSceneStatsStore', () => {
  it('记录后按时间顺序返回窗口，内存即可读', () => {
    const store = createSceneStatsStore({ file: ':memory:', now: () => 10_000 });
    store.record('market:global', 1, 'sina:global', sample(2_000));
    store.record('market:global', 1, 'sina:global', sample(1_000));
    store.record('market:global', 1, 'sina:global', sample(3_000));
    expect(store.window('market:global', 1, 'sina:global', 10, 0)).toEqual([
      sample(1_000), sample(2_000), sample(3_000),
    ]);
    store.dispose();
  });

  it('窗口只取最近 N 条并保留 stale/malformed 字段', () => {
    const store = createSceneStatsStore({ file: ':memory:', maxPerPair: 2, now: () => 10_000 });
    store.record('s:g', 1, 'a:x', { at: 1, ms: 10, outcome: 'error', stale: true });
    store.record('s:g', 1, 'a:x', { at: 2, ms: 20, outcome: 'malformed' });
    store.record('s:g', 1, 'a:x', sample(3, 'ok', 30));
    expect(store.window('s:g', 1, 'a:x', 10, 0)).toEqual([
      { at: 2, ms: 20, outcome: 'malformed' },
      { at: 3, ms: 30, outcome: 'ok' },
    ]);
    store.dispose();
  });

  it('since 之前的样本不进窗口', () => {
    const store = createSceneStatsStore({ file: ':memory:', now: () => 10_000 });
    store.record('s:g', 1, 'a:x', sample(1_000));
    store.record('s:g', 1, 'a:x', sample(2_000));
    expect(store.window('s:g', 1, 'a:x', 10, 1_500)).toEqual([sample(2_000)]);
    store.dispose();
  });

  it('flushed 后重启仍然读得到', () => {
    const file = join(tempDir(), 'selection.sqlite');
    const first = createSceneStatsStore({ file, now: () => 10_000 });
    first.record('market:global', 1, 'sina:global', sample(1_000));
    first.record('market:global', 1, 'sina:global', sample(2_000));
    first.flush();
    expect(first.stats().rows).toBe(2);
    first.dispose();

    const second = createSceneStatsStore({ file, now: () => 10_000 });
    expect(second.window('market:global', 1, 'sina:global', 10, 0)).toEqual([
      sample(1_000), sample(2_000),
    ]);
    second.dispose();
  });

  it('每对只保留最新 N 条，落盘后也裁', () => {
    const file = join(tempDir(), 'selection.sqlite');
    const store = createSceneStatsStore({ file, maxPerPair: 3, now: () => 10_000 });
    for (let i = 1; i <= 6; i += 1) store.record('s:g', 1, 'a:x', sample(i * 1_000));
    store.flush();
    expect(store.window('s:g', 1, 'a:x', 10, 0)).toEqual([
      sample(4_000), sample(5_000), sample(6_000),
    ]);
    store.dispose();

    const reopened = createSceneStatsStore({ file, maxPerPair: 3, now: () => 10_000 });
    expect(reopened.window('s:g', 1, 'a:x', 10, 0)).toEqual([
      sample(4_000), sample(5_000), sample(6_000),
    ]);
    reopened.dispose();
  });

  it('总行数上限按最老优先裁', () => {
    const store = createSceneStatsStore({ file: ':memory:', maxRows: 4, maxPerPair: 10, now: () => 10_000 });
    for (let i = 1; i <= 3; i += 1) store.record('s:g', 1, 'a:x', sample(i));
    for (let i = 4; i <= 6; i += 1) store.record('s:g', 1, 'b:x', sample(i));
    store.flush();
    expect(store.stats().rows).toBe(4);
    // 最老的两条（a:x 的 1、2）被裁掉。
    expect(store.window('s:g', 1, 'a:x', 10, 0)).toEqual([sample(3)]);
    expect(store.window('s:g', 1, 'b:x', 10, 0)).toEqual([sample(4), sample(5), sample(6)]);
    store.dispose();
  });

  it('超过 TTL 的样本落盘时清理', () => {
    const now = 30 * DAY;
    const store = createSceneStatsStore({ file: ':memory:', now: () => now, ttlMs: 14 * DAY });
    store.record('s:g', 1, 'a:x', sample(now - 15 * DAY));
    store.record('s:g', 1, 'a:x', sample(now - DAY));
    store.flush();
    expect(store.stats().rows).toBe(1);
    expect(store.window('s:g', 1, 'a:x', 10, 0)).toEqual([sample(now - DAY)]);
    store.dispose();
  });

  it('坏库改名后重建，不挡启动', () => {
    const file = join(tempDir(), 'selection.sqlite');
    writeFileSync(file, 'not a sqlite database at all');
    const warnings: string[] = [];
    const store = createSceneStatsStore({ file, now: () => 10_000, warn: (message) => warnings.push(message) });
    expect(store.mode).toBe('sqlite');
    expect(existsSync(`${file}.bad`)).toBe(true);
    store.record('s:g', 1, 'a:x', sample(1_000));
    store.flush();
    expect(store.window('s:g', 1, 'a:x', 10, 0)).toEqual([sample(1_000)]);
    expect(warnings.length).toBeGreaterThan(0);
    store.dispose();
  });

  it('打不开库时降级为内存模式，读写仍然可用', () => {
    const dir = tempDir();
    const blocker = join(dir, 'blocker');
    writeFileSync(blocker, 'x');
    const store = createSceneStatsStore({ file: join(blocker, 'selection.sqlite'), now: () => 10_000 });
    expect(store.mode).toBe('memory');
    store.record('s:g', 1, 'a:x', sample(1_000));
    expect(store.window('s:g', 1, 'a:x', 10, 0)).toEqual([sample(1_000)]);
    store.flush();
    store.dispose();
  });
});

describe('overrides', () => {
  it('exclude 按工作区持久化，取消后消失', () => {
    const file = join(tempDir(), 'selection.sqlite');
    const first = createSceneStatsStore({ file, now: () => 10_000 });
    first.setExcluded('ws-a', 'market:global', 'sina:global', true);
    expect(first.excluded('ws-a', 'market:global')).toEqual(['sina:global']);
    expect(first.excluded('ws-b', 'market:global')).toEqual([]);
    first.flush();
    first.dispose();

    const second = createSceneStatsStore({ file, now: () => 10_000 });
    expect(second.excluded('ws-a', 'market:global')).toEqual(['sina:global']);
    second.setExcluded('ws-a', 'market:global', 'sina:global', false);
    expect(second.excluded('ws-a', 'market:global')).toEqual([]);
    second.dispose();
  });
});

describe('pins', () => {
  it('手动指定按工作区持久化，清掉后消失', () => {
    const file = join(tempDir(), 'selection.sqlite');
    const first = createSceneStatsStore({ file, now: () => 10_000 });
    expect(first.pinned('ws-a', 'market:global')).toBeUndefined();
    first.setPinned('ws-a', 'market:global', 'sina:global');
    expect(first.pinned('ws-a', 'market:global')).toBe('sina:global');
    expect(first.pinned('ws-b', 'market:global')).toBeUndefined();
    first.dispose();

    const second = createSceneStatsStore({ file, now: () => 10_000 });
    expect(second.pinned('ws-a', 'market:global')).toBe('sina:global');
    second.setPinned('ws-a', 'market:global', null);
    expect(second.pinned('ws-a', 'market:global')).toBeUndefined();
    second.dispose();
  });

  it('旧库（user_version=1、没有 pins 表）打开后样本还在，并自动补出 pins', () => {
    const file = join(tempDir(), 'selection.sqlite');
    const raw = new DatabaseSync(file);
    raw.exec(`
      CREATE TABLE samples(
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        scene TEXT NOT NULL, scene_version INTEGER NOT NULL, source TEXT NOT NULL,
        at INTEGER NOT NULL, ms INTEGER NOT NULL, outcome TEXT NOT NULL,
        code TEXT, stale INTEGER NOT NULL DEFAULT 0
      );
      CREATE INDEX samples_pair ON samples(scene, scene_version, source, at DESC);
      CREATE TABLE overrides(
        workspace TEXT NOT NULL, scene TEXT NOT NULL, source TEXT NOT NULL,
        PRIMARY KEY(workspace, scene, source)
      ) WITHOUT ROWID;
    `);
    raw.prepare(
      'INSERT INTO samples(scene, scene_version, source, at, ms, outcome, code, stale) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
    ).run('s:g', 1, 'a:x', 1_000, 10, 'ok', null, 0);
    raw.exec('PRAGMA user_version = 1;');
    raw.close();

    const store = createSceneStatsStore({ file, now: () => 10_000 });
    expect(store.mode).toBe('sqlite');
    expect(existsSync(`${file}.bad`)).toBe(false);
    expect(store.window('s:g', 1, 'a:x', 10, 0)).toEqual([{ at: 1_000, ms: 10, outcome: 'ok' }]);
    store.setPinned('ws-a', 's:g', 'a:x');
    expect(store.pinned('ws-a', 's:g')).toBe('a:x');
    store.dispose();
  });
});
