import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { bar } from '../../../src/host/lake/types.ts';
import { appendTail, clearTail, readTail, tailFacts } from '../../../src/host/lake/tail.ts';

let root = '';
afterEach(async () => {
  if (root !== '') await rm(root, { recursive: true, force: true });
  root = '';
});

async function paths(): Promise<string> {
  root = await mkdtemp(join(tmpdir(), 'lake-tail-'));
  return join(root, 'tail.jsonl');
}

describe('lake tail', () => {
  it('追加前截断半行，不会吃掉下一根', async () => {
    const p = await paths();
    await writeFile(p, '{"eventTime":1000,"open":1,"high":1,"low":1,"close":1}\n{"eventTime":2000');
    await appendTail(p, [bar(3000, 2, 2, 2, 2), bar(4000, 3, 3, 3, 3)]);
    const bars = await readTail(p);
    expect(bars.map((b) => b.eventTime)).toEqual([1000, 3000, 4000]);
    const raw = await readFile(p, 'utf8');
    expect(raw.includes('{"eventTime":2000{"eventTime":3000')).toBe(false);
  });

  it('坏行只丢自己，重复 eventTime 后写优先', async () => {
    const p = await paths();
    await writeFile(p, [
      '{"eventTime":1000,"open":1,"high":1,"low":1,"close":1}',
      'not json',
      '{"eventTime":1000,"open":9,"high":9,"low":9,"close":9}',
      '',
    ].join('\n'));
    const bars = await readTail(p);
    expect(bars).toHaveLength(1);
    expect(bars[0]?.close).toBe(9);
  });

  it('空数组不建文件', async () => {
    const p = await paths();
    await appendTail(p, []);
    const info = await stat(p).catch(() => undefined);
    expect(info).toBeUndefined();
  });

  it('tailFacts 给出首尾/行数/字节', async () => {
    const p = await paths();
    await appendTail(p, [bar(1000, 1, 1, 1, 1), bar(3000, 1, 1, 1, 1)]);
    const facts = await tailFacts(p);
    expect(facts?.first).toBe(1000);
    expect(facts?.last).toBe(3000);
    expect(facts?.rows).toBe(2);
    expect(facts?.bytes).toBeGreaterThan(0);
    expect(await tailFacts(join(root, 'missing.jsonl'))).toBeUndefined();
  });

  it('clearTail 幂等', async () => {
    const p = await paths();
    await appendTail(p, [bar(1000, 1, 1, 1, 1)]);
    await clearTail(p);
    expect(await readTail(p)).toEqual([]);
    await clearTail(p);
    expect((await stat(p)).size).toBe(0);
  });
});
