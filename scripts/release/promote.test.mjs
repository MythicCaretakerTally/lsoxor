/**
 * 晋升命令:把 next 上的同一版本搬到 latest,再删 next;全程用注入的假 registry。
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { promoteRelease } from './promote.mjs';

/** 打包目录里的成员(不读真 tarball)。 */
const MEMBERS = [
  { tarball: '/p/a.tgz', name: 'a', version: '0.6.0', registry: 'https://registry.npmjs.org/' },
  { tarball: '/p/b.tgz', name: 'b', version: '0.6.0', registry: 'https://registry.npmjs.org/' },
];

/**
 * 造一套注入点:`tables` 是「包名 → tag 表」,`tags()` 每次读当前值,`execute()`
 * 直接改这张表,于是回读校验走的是同一条路。
 * @param overrides - 覆盖项。
 * @returns 传给 promoteRelease 的选项与调用记录。
 */
function harness(overrides = {}) {
  const tables = overrides.tables ?? new Map([
    ['a', new Map([['latest', '0.5.0'], ['next', '0.6.0']])],
    ['b', new Map([['latest', '0.5.0'], ['next', '0.6.0']])],
  ]);
  const calls = { executed: [], logged: [] };
  const options = {
    members: overrides.members ?? MEMBERS,
    npm: 'npm',
    dryRun: false,
    log: (line) => calls.logged.push(line),
    integrity: (tarball) => `sha512-${tarball}`,
    registry: (name) => ({ kind: 'present', integrity: `sha512-/p/${name}.tgz` }),
    tags: (name) => new Map(tables.get(name) ?? []),
    execute: (args) => {
      calls.executed.push(args);
      const name = args[1] === 'add' ? args[2].split('@')[0] : args[2];
      const table = tables.get(name);
      if (table === undefined) return;
      if (args[1] === 'add') table.set('latest', args[2].split('@')[1]);
      if (args[1] === 'rm') table.delete(args[3]);
    },
    ...overrides.options,
  };
  return { options, calls, tables };
}

test('晋升:先 add latest,再 rm next,并回读确认', async () => {
  const { options, calls, tables } = harness();
  const result = await promoteRelease('/packed', options);
  assert.deepEqual(result, { promoted: 2, skipped: 0 });
  assert.deepEqual(calls.executed.map((args) => args.slice(0, 3)), [
    ['dist-tag', 'add', 'a@0.6.0'],
    ['dist-tag', 'rm', 'a'],
    ['dist-tag', 'add', 'b@0.6.0'],
    ['dist-tag', 'rm', 'b'],
  ]);
  for (const table of tables.values()) {
    assert.equal(table.get('latest'), '0.6.0');
    assert.equal(table.get('next'), undefined);
  }
});

test('演练只打印计划,不碰 registry', async () => {
  const { options, calls } = harness({ options: { dryRun: true } });
  const result = await promoteRelease('/packed', options);
  assert.equal(result.promoted, 2);
  assert.deepEqual(calls.executed, []);
  assert.ok(calls.logged.some((line) => line.includes('演练')));
});

test('不在 next 上的成员跳过(目录里通常还有全量成员)', async () => {
  const { options, calls } = harness({
    members: [MEMBERS[0]],
    tables: new Map([['a', new Map([['latest', '0.5.0'], ['next', '0.5.9']])]]),
  });
  const result = await promoteRelease('/packed', options);
  assert.deepEqual(result, { promoted: 0, skipped: 1 });
  assert.deepEqual(calls.executed, []);
});

test('--only 点名的成员不在 next 上:拒绝而不是静默跳过', async () => {
  const { options } = harness({
    members: [MEMBERS[0]],
    tables: new Map([['a', new Map([['latest', '0.5.0'], ['next', '0.5.9']])]]),
    options: { only: ['a'] },
  });
  await assert.rejects(() => promoteRelease('/packed', options), /不在 next 上/u);
});

test('--only 只晋升点名的成员', async () => {
  const { options, calls, tables } = harness({
    options: { only: ['a'] },
  });
  const result = await promoteRelease('/packed', options);
  assert.deepEqual(result, { promoted: 1, skipped: 0 });
  assert.deepEqual(calls.executed.map((args) => args.slice(0, 3)), [
    ['dist-tag', 'add', 'a@0.6.0'],
    ['dist-tag', 'rm', 'a'],
  ]);
  assert.equal(tables.get('a').get('latest'), '0.6.0');
  assert.equal(tables.get('b').get('latest'), '0.5.0');
});

test('依赖仍是 next 候选时,先晋升依赖', async () => {
  const { options } = harness({
    members: [
      { ...MEMBERS[0], manifest: { dependencies: { b: 'workspace:*' } } },
      MEMBERS[1],
    ],
    options: { only: ['a'] },
  });
  await assert.rejects(() => promoteRelease('/packed', options), /依赖的 b 仍是预发布/u);
});

test('目录标记不是 next 时拒绝', async () => {
  const { options } = harness({ options: { marker: { channel: 'latest', excluded: [] } } });
  await assert.rejects(() => promoteRelease('/packed', options), /只从 next 的候选目录搬/u);
});

test('registry 上的字节与打包目录不一致:拒绝晋升', async () => {
  const { options } = harness({
    members: [MEMBERS[0]],
    options: { registry: () => ({ kind: 'present', integrity: 'sha512-别的' }) },
  });
  await assert.rejects(() => promoteRelease('/packed', options), /字节/u);
});

test('已经是正式版:幂等跳过,不重复搬', async () => {
  const { options, calls } = harness({
    members: [MEMBERS[0]],
    tables: new Map([['a', new Map([['latest', '0.6.0']])]]),
  });
  const result = await promoteRelease('/packed', options);
  assert.deepEqual(result, { promoted: 0, skipped: 1 });
  assert.deepEqual(calls.executed, []);
});

test('搬到一半(next 与 latest 都指向它):补删 next', async () => {
  const { options, calls, tables } = harness({
    members: [MEMBERS[0]],
    tables: new Map([['a', new Map([['latest', '0.6.0'], ['next', '0.6.0']])]]),
  });
  await promoteRelease('/packed', options);
  assert.deepEqual(calls.executed.map((args) => args[1]), ['add', 'rm']);
  assert.equal(tables.get('a').get('next'), undefined);
});
