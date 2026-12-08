/**
 * 发布顺序与计划的判据。
 *
 * 用 node 自带的 test runner(零依赖,和发布脚本一样只读文件):
 *   node --test scripts/release/
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { publishOrder } from './order.mjs';
import { planRelease } from './plan.mjs';

/**
 * 造一个成员。
 * @param name - 包名。
 * @param manifest - 额外声明的段。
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

/** 名字 → 成员。 */
function index(members) {
  return new Map(members.map((one) => [one.name, one]));
}

test('安装边决定次序:先被依赖的先发', () => {
  const a = member('a');
  const b = member('b', { dependencies: { a: 'workspace:*' } });
  const c = member('c', { dependencies: { b: 'workspace:*' } });
  const { ordered, dropped } = publishOrder([a, b, c], index([a, b, c]));
  assert.deepEqual(ordered.map((one) => one.name), ['a', 'b', 'c']);
  assert.deepEqual(dropped, []);
});

test('平局按包名排,顺序可复现', () => {
  const zeta = member('zeta');
  const alpha = member('alpha');
  const { ordered } = publishOrder([zeta, alpha], index([zeta, alpha]));
  assert.deepEqual(ordered.map((one) => one.name), ['alpha', 'zeta']);
});

test('安装边成环是缺陷:报出环的路径', () => {
  const a = member('a', { dependencies: { b: 'workspace:*' } });
  const b = member('b', { dependencies: { a: 'workspace:*' } });
  assert.throws(() => publishOrder([a, b], index([a, b])), /安装依赖成环:a -> b -> a/u);
});

test('与安装边矛盾的 peer 被丢弃,而且逐条报出', () => {
  // core 依赖 p(安装边:p 先发),而 p 把 core 当 peer(core 先发)—— 只能丢。
  const p = member('p', { peerDependencies: { core: 'workspace:*' } });
  const core = member('core', { dependencies: { p: 'workspace:*' } });
  const { ordered, dropped } = publishOrder([core, p], index([core, p]));
  assert.deepEqual(ordered.map((one) => one.name), ['p', 'core']);
  assert.deepEqual(dropped, [{ consumer: 'p', peer: 'core' }]);
});

test('计划:内部依赖必须用 workspace: 协议', () => {
  const a = member('a');
  const b = member('b', { dependencies: { a: '^1.0.0' } });
  const plan = planRelease([a, b]);
  assert.equal(plan.failures.length, 1);
  assert.match(plan.failures[0], /dependencies\.a 没写 workspace: 协议\(\^1\.0\.0\)/u);
});

test('计划:可发布成员必须声明 publishConfig.access: public', () => {
  const a = member('a');
  a.manifest.publishConfig = {};
  const plan = planRelease([a]);
  assert.match(plan.failures[0], /publishConfig\.access: public/u);
});

test('计划:private 包不能被人安装依赖', () => {
  const a = member('a');
  a.private = true;
  const b = member('b', { dependencies: { a: 'workspace:*' } });
  const plan = planRelease([a, b]);
  assert.equal(plan.failures.length, 1);
  assert.match(plan.failures[0], /a: 是 private,却仍被 b 安装依赖/u);
});

test('计划:组合包排在它的全部组件之后', () => {
  const core = member('core');
  const one = member('one', { peerDependencies: { core: 'workspace:*' } });
  const two = member('two', { peerDependencies: { core: 'workspace:*' } });
  const bundle = member('bundle', {
    dependencies: { core: 'workspace:^', one: 'workspace:^', two: 'workspace:^' },
  });
  const plan = planRelease([core, one, two, bundle]);
  assert.deepEqual(plan.failures, []);
  assert.equal(plan.ordered.at(-1).name, 'bundle');
});
