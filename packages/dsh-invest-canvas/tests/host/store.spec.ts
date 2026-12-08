// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 画布存储:一张画布一个目录、原子写、CAS、坏文件只读成不可读、删除进 .trash。
 */

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, rm, writeFile, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createCanvasStore, CanvasStoreError } from '../../src/host/store.ts';

let workspace = '';

beforeEach(async () => {
  workspace = await mkdtemp(join(tmpdir(), 'dsh-canvas-'));
});

afterEach(async () => {
  await rm(workspace, { recursive: true, force: true });
});

describe('画布存储', () => {
  it('读不造东西:没有目录时 load 回 not-found 且不创建画布根', async () => {
    const store = createCanvasStore();
    await expect(store.load(workspace, 'missing')).rejects.toMatchObject({ code: 'not-found' });
    expect(existsSync(join(workspace, '.dsh', 'invest', 'canvas'))).toBe(false);
    expect(await store.list(workspace)).toEqual([]);
    expect(existsSync(join(workspace, '.dsh', 'invest', 'canvas'))).toBe(false);
  });

  it('新建落在 <workspace>/.dsh/invest/canvas/<slug>/layout.json,重名加后缀', async () => {
    const store = createCanvasStore();
    const first = await store.create(workspace, { name: 'My Map' });
    expect(first.slug).toBe('my-map');
    const second = await store.create(workspace, { name: 'My Map' });
    expect(second.slug).toBe('my-map-2');
    const file = join(workspace, '.dsh', 'invest', 'canvas', 'my-map', 'layout.json');
    expect(existsSync(file)).toBe(true);
    const parsed = JSON.parse(await readFile(file, 'utf8')) as { name: string; revision: number };
    expect(parsed.name).toBe('My Map');
    expect(parsed.revision).toBe(1);
    const list = await store.list(workspace);
    expect(list.map((one) => one.slug).sort()).toEqual(['my-map', 'my-map-2']);
  });

  it('保存是 CAS:旧 revision 抛 stale 并带上当前值;成功后 revision +1', async () => {
    const store = createCanvasStore();
    const { slug, document } = await store.create(workspace, { name: 'Map' });
    const saved = await store.save(workspace, slug, { ...document, name: 'Map 2' }, document.revision);
    expect(saved.revision).toBe(2);
    expect(saved.name).toBe('Map 2');
    await expect(store.save(workspace, slug, document, 1)).rejects.toMatchObject({
      code: 'stale-revision',
      revision: 2,
    });
  });

  it('坏 JSON:list 标不可读、load 抛 corrupt,原文件一个字节不动', async () => {
    const { slug } = await createCanvasStore().create(workspace, { name: 'Broken' });
    const file = join(workspace, '.dsh', 'invest', 'canvas', slug, 'layout.json');
    await writeFile(file, '{ not json', 'utf8');
    const store = createCanvasStore();
    const list = await store.list(workspace);
    expect(list[0]?.summary).toBeUndefined();
    expect(list[0]?.detail).toContain('JSON');
    await expect(store.load(workspace, slug)).rejects.toBeInstanceOf(CanvasStoreError);
    expect(await readFile(file, 'utf8')).toBe('{ not json');
  });

  it('改显示名不动目录 slug', async () => {
    const store = createCanvasStore();
    const { slug } = await store.create(workspace, { name: 'Old' });
    const renamed = await store.rename(workspace, slug, '新名字', 1);
    expect(renamed.name).toBe('新名字');
    expect(existsSync(join(workspace, '.dsh', 'invest', 'canvas', slug))).toBe(true);
    expect((await store.load(workspace, slug)).name).toBe('新名字');
  });

  it('删除把目录移进 .trash,不真删', async () => {
    const store = createCanvasStore();
    const { slug } = await store.create(workspace, { name: 'Gone' });
    expect(await store.remove(workspace, slug)).toBe(true);
    await expect(store.load(workspace, slug)).rejects.toMatchObject({ code: 'not-found' });
    expect(existsSync(join(workspace, '.dsh', 'invest', 'canvas', '.trash'))).toBe(true);
    expect(await store.list(workspace)).toEqual([]);
    expect(await store.remove(workspace, slug)).toBe(false);
  });

  it('非法 slug 与空工作区都是 bad-args', async () => {
    const store = createCanvasStore();
    await expect(store.load(workspace, '../etc')).rejects.toMatchObject({ code: 'bad-args' });
    await expect(store.load('', 'x')).rejects.toMatchObject({ code: 'bad-args' });
  });

  it('list 跳过点号目录与非目录', async () => {
    const store = createCanvasStore();
    await store.create(workspace, { name: 'A' });
    await mkdir(join(workspace, '.dsh', 'invest', 'canvas', '.hidden'), { recursive: true });
    const list = await store.list(workspace);
    expect(list.map((one) => one.slug)).toEqual(['a']);
  });
});
