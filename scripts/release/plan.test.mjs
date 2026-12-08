/**
 * 发布计划的通道判据:成员声明、依赖守卫、按通道的子集与顺序。
 *
 * 用 node 自带的 test runner(零依赖,和发布脚本一样只读文件):
 *   node --test scripts/release/
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { planRelease } from './plan.mjs';

/**
 * 造一个可发布成员。
 * @param name - 包名。
 * @param manifest - 额外声明(dependencies / dsh 等)。
 * @returns 成员。
 */
function member(name, manifest = {}) {
  return {
    directory: `packages/${name}`,
    name,
    version: '1.0.0',
    private: false,
    manifest: { name, version: '1.0.0', publishConfig: { access: 'public' }, ...manifest },
  };
}

test('缺省两条通道都发', () => {
  const members = [member('a'), member('b', { dependencies: { a: 'workspace:*' } })];
  const plan = planRelease(members);
  assert.deepEqual(plan.failures, []);
  assert.deepEqual(plan.ordered.map((one) => one.name), ['a', 'b']);
  assert.deepEqual(plan.excluded, []);
  assert.equal(plan.channel, undefined);
});

test('只发 next 的包被 latest 计划排除,next 计划保留它', () => {
  const members = [
    member('core'),
    member('canvas', { dsh: { releaseChannels: ['next'] }, dependencies: { core: 'workspace:*' } }),
  ];
  const latest = planRelease(members, { channel: 'latest' });
  assert.deepEqual(latest.failures, []);
  assert.deepEqual(latest.ordered.map((one) => one.name), ['core']);
  assert.deepEqual(latest.excluded, ['canvas']);

  const next = planRelease(members, { channel: 'next' });
  assert.deepEqual(next.failures, []);
  assert.deepEqual(next.ordered.map((one) => one.name), ['core', 'canvas']);
  assert.deepEqual(next.excluded, []);
});

test('latest 成员依赖仅 next 的包:计划不成立(依赖边是隔离边界)', () => {
  const members = [
    member('canvas', { dsh: { releaseChannels: ['next'] } }),
    member('workbench', { dependencies: { canvas: 'workspace:*' } }),
  ];
  const plan = planRelease(members);
  assert.equal(plan.failures.length, 1);
  assert.match(plan.failures[0], /workbench: dependencies\.canvas 的发布通道 \["next"\] 不覆盖 \["latest"\]/u);
});

test('next 成员依赖仅 latest 的包:同样不成立', () => {
  const members = [
    member('stable-only', { dsh: { releaseChannels: ['latest'] } }),
    member('candidate', { dsh: { releaseChannels: ['next'] }, dependencies: { 'stable-only': 'workspace:*' } }),
  ];
  const plan = planRelease(members, { channel: 'next' });
  assert.equal(plan.failures.length, 1);
  assert.match(plan.failures[0], /依赖边是通道隔离的边界/u);
});

test('通道声明形态不合法:计划不成立', () => {
  for (const value of [[], ['beta'], ['next', 'next'], 'next']) {
    const plan = planRelease([member('a', { dsh: { releaseChannels: value } })]);
    assert.equal(plan.failures.length, 1, JSON.stringify(value));
    assert.match(plan.failures[0], /dsh\.releaseChannels/u);
  }
});

test('--only 只在完整候选集排完序后筛出点名的包', () => {
  const members = [
    member('core'),
    member('workbench', { dependencies: { core: 'workspace:*' } }),
    member('home'),
  ];
  const plan = planRelease(members, { channel: 'latest', only: ['workbench'] });
  assert.deepEqual(plan.failures, []);
  assert.deepEqual(plan.ordered.map((one) => one.name), ['workbench']);
  assert.deepEqual(plan.publishable.map((one) => one.name), ['workbench']);
  assert.deepEqual(plan.only, ['workbench']);
});

test('--only 点名不在 workspace 或不在通道里的包:计划不成立', () => {
  const members = [
    member('core'),
    member('canvas', { dsh: { releaseChannels: ['next'] } }),
  ];
  const missing = planRelease(members, { channel: 'latest', only: ['nope'] });
  assert.equal(missing.failures.length, 1);
  assert.match(missing.failures[0], /不在 workspace 里/u);

  const excluded = planRelease(members, { channel: 'latest', only: ['canvas'] });
  assert.equal(excluded.failures.length, 1);
  assert.match(excluded.failures[0], /不在 latest 通道的可发布成员里/u);
});
