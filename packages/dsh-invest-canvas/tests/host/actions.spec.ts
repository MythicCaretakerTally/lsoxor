/**
 * canvas.* 宿主动作:与界面同一条编辑路径,工作区来自调用上下文。
 */

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { ActionRegistry, InvestAction } from 'dsh-invest';
import { registerCanvasActions } from '../../src/host/actions.ts';
import { createCanvasStore } from '../../src/host/store.ts';

let workspace = '';
let actions: Map<string, InvestAction>;
let dispose: () => void;

beforeEach(async () => {
  workspace = await mkdtemp(join(tmpdir(), 'dsh-canvas-actions-'));
  actions = new Map();
  const registry = {
    register(action: InvestAction) {
      actions.set(action.name, action);
      return () => { actions.delete(action.name); };
    },
  } as unknown as ActionRegistry;
  dispose = registerCanvasActions(registry, { store: createCanvasStore(), env: () => undefined });
});

afterEach(async () => {
  dispose();
  await rm(workspace, { recursive: true, force: true });
});

async function run(name: string, args: unknown): Promise<Record<string, unknown>> {
  const action = actions.get(name);
  if (action === undefined) throw new Error(`没有注册动作 ${name}`);
  return await action.run(args, { cwd: workspace }) as Record<string, unknown>;
}

describe('canvas.* 动作', () => {
  it('注册了全部动作,撤销一次全摘掉', () => {
    expect([...actions.keys()].sort()).toEqual([
      'canvas.add_card',
      'canvas.apply_ops',
      'canvas.connect',
      'canvas.create',
      'canvas.delete',
      'canvas.disconnect',
      'canvas.get',
      'canvas.list',
      'canvas.move_card',
      'canvas.remove_card',
      'canvas.rename',
      'canvas.resize_card',
      'canvas.set_subscription',
      'canvas.update_card',
    ]);
    dispose();
    expect(actions.size).toBe(0);
  });

  it('create → add_card → connect → move/resize → set_subscription', async () => {
    const created = await run('canvas.create', { name: 'Logic' });
    const slug = created['slug'] as string;
    expect(slug).toBe('logic');

    const added = await run('canvas.add_card', {
      canvas: slug,
      type: 'quote',
      x: 10,
      y: 20,
      subscription: { id: 'sina:global', scene: 'market:global' },
    });
    expect((added['document'] as { cards: unknown[] }).cards).toHaveLength(1);

    const second = await run('canvas.add_card', { canvas: slug, type: 'note', x: 300, y: 40 });
    const cardIds = (second['document'] as { cards: Array<{ id: string }> }).cards.map((one) => one.id);
    const connected = await run('canvas.connect', { canvas: slug, from: cardIds[0], to: cardIds[1], label: 'then' });
    expect((connected['document'] as { edges: Array<{ label?: string }> }).edges[0]?.label).toBe('then');

    const moved = await run('canvas.move_card', { canvas: slug, card: cardIds[0], x: 64, y: 96 });
    const card = (moved['document'] as { cards: Array<{ id: string; x: number; y: number }> }).cards
      .find((one) => one.id === cardIds[0]);
    expect(card).toMatchObject({ x: 64, y: 96 });

    const resized = await run('canvas.resize_card', { canvas: slug, card: cardIds[0], w: 10, h: 10 });
    const resizedCard = (resized['document'] as { cards: Array<{ id: string; w: number; h: number }> }).cards
      .find((one) => one.id === cardIds[0]);
    expect(resizedCard?.w).toBeGreaterThanOrEqual(240);
    expect(resizedCard?.h).toBeGreaterThanOrEqual(140);

    const subscribed = await run('canvas.set_subscription', {
      canvas: slug,
      card: cardIds[0],
      subscription: { id: 'eastmoney:hot-stocks', params: { limit: 5 } },
    });
    const subscribedCard = (subscribed['document'] as { cards: Array<{ id: string; subscription?: { id: string } }> }).cards
      .find((one) => one.id === cardIds[0]);
    expect(subscribedCard?.subscription?.id).toBe('eastmoney:hot-stocks');
  });

  it('apply_ops 一批只写一次盘,并回报变化摘要', async () => {
    const { slug } = await run('canvas.create', { name: 'Batch' }) as { slug: string };
    const applied = await run('canvas.apply_ops', {
      canvas: slug,
      ops: [
        { type: 'add_card', cardType: 'note', id: 'c-1', x: 0, y: 0 },
        { type: 'add_card', cardType: 'quote', id: 'c-2', x: 300, y: 0 },
        { type: 'connect', from: 'c-1', to: 'c-2' },
        { type: 'set_subscription', card: 'c-2', subscription: { id: 'sina:global' } },
      ],
    });
    expect((applied['document'] as { revision: number }).revision).toBe(2);
    expect((applied['document'] as { cards: unknown[] }).cards).toHaveLength(2);
    expect((applied['summary'] as { addedEdgeIds: string[] }).addedEdgeIds).toHaveLength(1);
    const read = await run('canvas.get', { canvas: slug });
    expect((read['document'] as { edges: unknown[] }).edges).toHaveLength(1);
  });

  it('apply_ops 里任何一条失败都不写盘', async () => {
    const { slug } = await run('canvas.create', { name: 'Atomic' }) as { slug: string };
    await run('canvas.add_card', { canvas: slug, type: 'note', id: 'c-1' });
    const before = await run('canvas.get', { canvas: slug });
    await expect(run('canvas.apply_ops', {
      canvas: slug,
      ops: [
        { type: 'add_card', cardType: 'note' },
        { type: 'connect', from: 'c-1', to: 'missing' },
      ],
    })).rejects.toMatchObject({ code: 'bad-args' });
    const after = await run('canvas.get', { canvas: slug });
    expect((after['document'] as { revision: number }).revision)
      .toBe((before['document'] as { revision: number }).revision);
    expect((after['document'] as { cards: unknown[] }).cards).toHaveLength(1);
  });

  it('删卡连带删线;断线只删线', async () => {
    const { slug } = await run('canvas.create', { name: 'x' }) as { slug: string };
    const first = await run('canvas.add_card', { canvas: slug, type: 'note' });
    const second = await run('canvas.add_card', { canvas: slug, type: 'note' });
    const ids = (second['document'] as { cards: Array<{ id: string }> }).cards.map((one) => one.id);
    const connected = await run('canvas.connect', { canvas: slug, from: ids[0], to: ids[1] });
    const edgeId = connected['edgeId'] as string;

    const disconnected = await run('canvas.disconnect', { canvas: slug, edge: edgeId });
    expect((disconnected['document'] as { edges: unknown[] }).edges).toHaveLength(0);

    await run('canvas.connect', { canvas: slug, from: ids[0], to: ids[1] });
    const removed = await run('canvas.remove_card', { canvas: slug, card: ids[0] });
    expect((removed['document'] as { edges: unknown[] }).edges).toHaveLength(0);
    expect((removed['removedEdges'] as string[]).length).toBe(1);
    expect((first['document'] as { cards: unknown[] }).cards).toHaveLength(1);
  });

  it('update_card 改标题 / 停用 / 层叠', async () => {
    const { slug } = await run('canvas.create', { name: 'x' }) as { slug: string };
    const added = await run('canvas.add_card', { canvas: slug, type: 'note' });
    const cardId = (added['card'] as { id: string }).id;
    const updated = await run('canvas.update_card', { canvas: slug, card: cardId, title: '判断', enabled: false, z: 9 });
    const card = (updated['document'] as { cards: Array<{ id: string; title?: string; enabled: boolean; z: number }> }).cards[0];
    expect(card).toMatchObject({ title: '判断', enabled: false, z: 9 });
    const cleared = await run('canvas.update_card', { canvas: slug, card: cardId, title: null });
    expect((cleared['document'] as { cards: Array<{ title?: string }> }).cards[0]?.title).toBeUndefined();
  });

  it('改名的目录不变;删除移进 .trash;list 反映出来', async () => {
    const { slug } = await run('canvas.create', { name: 'Old' }) as { slug: string };
    const renamed = await run('canvas.rename', { canvas: slug, name: 'New' });
    expect((renamed['document'] as { name: string }).name).toBe('New');
    const list = await run('canvas.list', {});
    expect((list['canvases'] as Array<{ slug: string }>).map((one) => one.slug)).toEqual([slug]);
    await run('canvas.delete', { canvas: slug });
    const after = await run('canvas.list', {});
    expect(after['canvases']).toEqual([]);
  });

  it('没有 cwd 与 env 时是 bad-args;自环连线也是', async () => {
    const action = actions.get('canvas.list')!;
    await expect(action.run({}, {})).rejects.toMatchObject({ code: 'bad-args' });

    const { slug } = await run('canvas.create', { name: 'x' }) as { slug: string };
    const added = await run('canvas.add_card', { canvas: slug, type: 'note' });
    const cardId = (added['card'] as { id: string }).id;
    await expect(run('canvas.connect', { canvas: slug, from: cardId, to: cardId }))
      .rejects.toMatchObject({ code: 'bad-args' });
  });

  it('读一份不存在的画布是 bad-args(对 agent 是「参数里那个 slug 不对」)', async () => {
    await expect(run('canvas.get', { canvas: 'nope' })).rejects.toMatchObject({ code: 'bad-args' });
  });

  it('坏文件是 not-implemented,不是 bad-args(改参数没用)', async () => {
    const { slug } = await run('canvas.create', { name: 'Broken' }) as { slug: string };
    const file = join(workspace, '.dsh', 'invest', 'canvas', slug, 'layout.json');
    await writeFile(file, '{ nope', 'utf8');
    await expect(run('canvas.get', { canvas: slug })).rejects.toMatchObject({ code: 'not-implemented' });
    // 动作没有把原文件改掉。
    expect(await readFile(file, 'utf8')).toBe('{ nope');
  });
});
