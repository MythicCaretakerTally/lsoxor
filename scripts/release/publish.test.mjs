/**
 * 上传的三种状态、重试与 tag 归属 —— 全部用注入的假 registry / 假 npm 验,
 * 不碰真的 registry,也不需要 token。
 *
 *   node --test scripts/release/
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import {
  PUBLISH_SPACING_MS, isTransientFailure, publishRelease, validateDistTag,
} from './publish.mjs';

/** 一次要发的成员。 */
const MEMBERS = [
  { tarball: '/p/a.tgz', name: 'a', version: '1.0.0' },
  { tarball: '/p/b.tgz', name: 'b', version: '1.0.0' },
];

/**
 * 造一套注入点。
 * @param overrides - 覆盖项。
 * @returns 传给 publishRelease 的选项与调用记录。
 */
function harness(overrides = {}) {
  const calls = { published: [], slept: [], logged: [] };
  const states = overrides.states ?? new Map();
  const options = {
    members: MEMBERS,
    npm: 'npm',
    dryRun: false,
    log: (line) => calls.logged.push(line),
    sleep: async (ms) => { calls.slept.push(ms); },
    integrity: (tarball) => `sha512-${tarball}`,
    registry: (name, version) => states.get(`${name}@${version}`) ?? { kind: 'absent' },
    publish: async (member) => { calls.published.push(member.name); },
    ...overrides.options,
  };
  return { options, calls, states };
}

test('registry 没有的版本:按顺序发', async () => {
  const { options, calls } = harness();
  const result = await publishRelease('/packed', options);
  assert.deepEqual(calls.published, ['a', 'b']);
  assert.deepEqual(result, { published: 2, skipped: 0 });
});

test('已在 registry 且 integrity 相同:跳过,不算发布也不等待', async () => {
  const states = new Map([
    ['a@1.0.0', { kind: 'present', integrity: 'sha512-/p/a.tgz' }],
    ['b@1.0.0', { kind: 'present', integrity: 'sha512-/p/b.tgz' }],
  ]);
  const { options, calls } = harness({ states });
  const result = await publishRelease('/packed', options);
  assert.deepEqual(calls.published, []);
  assert.deepEqual(calls.slept, []);
  assert.deepEqual(result, { published: 0, skipped: 2 });
});

test('已发布但内容不同:失败,并把两个 integrity 都写出来', async () => {
  const states = new Map([['a@1.0.0', { kind: 'present', integrity: 'sha512-别的' }]]);
  const { options } = harness({ states });
  await assert.rejects(() => publishRelease('/packed', options), (error) => {
    assert.match(error.message, /a@1\.0\.0 已发布,但内容不同/u);
    assert.match(error.message, /registry: sha512-别的/u);
    assert.match(error.message, /packed:   sha512-\/p\/a\.tgz/u);
    return true;
  });
});

test('两次真发布之间才等待,只跳过的一轮一秒都不等', async () => {
  const states = new Map([['a@1.0.0', { kind: 'present', integrity: 'sha512-/p/a.tgz' }]]);
  const { options, calls } = harness({ states });
  await publishRelease('/packed', options);
  assert.deepEqual(calls.published, ['b']);
  assert.deepEqual(calls.slept, [], '第一个真发布之前不该等');
});

test('演练只报告会发什么,不上传也不等待', async () => {
  const { options, calls } = harness({ options: { dryRun: true } });
  const result = await publishRelease('/packed', options);
  assert.deepEqual(calls.published, []);
  assert.deepEqual(calls.slept, []);
  assert.equal(result.published, 2);
  assert.ok(calls.logged.some((line) => line.includes('会发布(演练,没上传)')));
});

test('失败的写入若其实已落地,按成功处理', async () => {
  let asked = 0;
  const { options } = harness({
    options: {
      members: [MEMBERS[0]],
      // 不注入 publish:这一步要验的正是 publishTarball 内部的重试判断。
      publish: undefined,
      attempt: () => ({ status: 1, stdout: '', stderr: 'npm error code E409' }),
      // 第一次问"在不在"说没有(于是去发),报失败后再问就说有了、integrity 一致。
      registry: () => {
        asked += 1;
        return asked === 1 ? { kind: 'absent' } : { kind: 'present', integrity: 'sha512-/p/a.tgz' };
      },
      sleep: async () => { throw new Error('不该重试'); },
    },
  });
  const result = await publishRelease('/packed', options);
  assert.deepEqual(result, { published: 1, skipped: 0 });
});

test('临时故障重试,退避加倍,次数用完才失败', async () => {
  const attempts = [];
  const slept = [];
  const options = harness({
    options: {
      members: [MEMBERS[0]],
      publish: undefined,
      attempt: () => {
        attempts.push(1);
        return { status: 1, stdout: '', stderr: 'npm error code E409' };
      },
      registry: () => ({ kind: 'absent' }),
      sleep: async (ms) => { slept.push(ms); },
    },
  }).options;
  await assert.rejects(() => publishRelease('/packed', options), /npm publish a@1\.0\.0 失败/u);
  assert.equal(attempts.length, 4);
  assert.deepEqual(slept, [PUBLISH_SPACING_MS, PUBLISH_SPACING_MS * 2, PUBLISH_SPACING_MS * 4]);
});

test('不可重试的失败立刻抛出,不浪费重试', async () => {
  let attempts = 0;
  const options = harness({
    options: {
      members: [MEMBERS[0]],
      publish: undefined,
      attempt: () => {
        attempts += 1;
        return { status: 1, stdout: '', stderr: 'npm error code E403' };
      },
      registry: () => ({ kind: 'absent' }),
    },
  }).options;
  await assert.rejects(() => publishRelease('/packed', options), /E403/u);
  assert.equal(attempts, 1);
});

test('dist-tag 的判据:空、选项、需编码、版本范围都不许', () => {
  for (const good of ['next', 'alpha', 'canary']) assert.doesNotThrow(() => validateDistTag(good));
  for (const bad of ['', '-x', '1.2.3', 'v1', 'a b', '^1.0.0', 'next|other']) {
    assert.throws(() => validateDistTag(bad), /dist-tag/u, bad);
  }
});

test('tag 已绑在别的版本上:一个包都不发', async () => {
  const { options, calls } = harness({
    options: {
      distTag: 'next',
      tags: () => new Map([['next', '0.9.0']]),
    },
  });
  await assert.rejects(() => publishRelease('/packed', options), /next 已指向 0\.9\.0/u);
  assert.deepEqual(calls.published, []);
});

test('已发布的版本不能顺手绑到新 channel', async () => {
  const states = new Map([['a@1.0.0', { kind: 'present', integrity: 'sha512-/p/a.tgz' }]]);
  const { options, calls } = harness({
    states,
    options: { distTag: 'next', tags: () => new Map() },
  });
  await assert.rejects(() => publishRelease('/packed', options), /不能把已发布的版本绑到新 channel/u);
  assert.deepEqual(calls.published, []);
});

test('通道发布:latest 通道拒绝预发布版本号', async () => {
  const { options, calls } = harness({
    options: {
      members: [{ tarball: '/p/a.tgz', name: 'a', version: '1.0.0-rc.1' }],
      channel: 'latest',
    },
  });
  await assert.rejects(() => publishRelease('/packed', options), /latest 通道不接受预发布版本号/u);
  assert.deepEqual(calls.published, []);
});

test('通道发布:只存在于另一条通道的版本不能顺手发', async () => {
  const { options, calls } = harness({
    options: {
      channel: 'latest',
      tags: (name) => new Map(name === 'a' ? [['next', '1.0.0']] : []),
    },
  });
  await assert.rejects(() => publishRelease('/packed', options), /不能同时占两个通道/u);
  assert.deepEqual(calls.published, []);
});

test('通道发布:候选版必须高于正式 tag', async () => {
  const { options, calls } = harness({
    options: {
      channel: 'next',
      tags: () => new Map([['latest', '1.1.0']]),
    },
  });
  await assert.rejects(() => publishRelease('/packed', options), /必须高于 latest/u);
  assert.deepEqual(calls.published, []);
});

test('通道发布:上次晋升搬到一半(两个 tag 同名)时先收尾', async () => {
  const { options, calls } = harness({
    options: {
      channel: 'latest',
      tags: () => new Map([['latest', '0.5.0'], ['next', '0.5.0']]),
    },
  });
  await assert.rejects(() => publishRelease('/packed', options), /同时被.*命名/u);
  assert.deepEqual(calls.published, []);
});

test('next 滚动线:已发布但不在 next 上的成员跳过,不按内容不同报错', async () => {
  const states = new Map([['a@0.9.0', { kind: 'present', integrity: 'sha512-别的' }]]);
  const { options, calls } = harness({
    states,
    options: {
      members: [{ tarball: '/p/a.tgz', name: 'a', version: '0.9.0' }],
      channel: 'next',
      tags: () => new Map([['latest', '0.8.0']]),
    },
  });
  const result = await publishRelease('/packed', options);
  assert.deepEqual(calls.published, []);
  assert.deepEqual(result, { published: 0, skipped: 1 });
});

test('latest 通道:已发布但不在 latest 上的成员拒绝(换通道走 promote)', async () => {
  const states = new Map([['a@0.9.0', { kind: 'present', integrity: 'sha512-/p/a.tgz' }]]);
  const { options, calls } = harness({
    states,
    options: {
      members: [{ tarball: '/p/a.tgz', name: 'a', version: '0.9.0' }],
      channel: 'latest',
      tags: () => new Map([['latest', '0.8.0']]),
    },
  });
  await assert.rejects(() => publishRelease('/packed', options), /请用 promote/u);
  assert.deepEqual(calls.published, []);
});

test('latest 通道:依赖仅预发布包的成员跳过,不把实验包带上正式线', async () => {
  const { options, calls } = harness({
    options: {
      members: [{
        tarball: '/p/a.tgz',
        name: 'a',
        version: '1.1.0',
        manifest: { dependencies: { 'dsh-invest-canvas': 'workspace:*' } },
      }],
      channel: 'latest',
      marker: { channel: 'latest', excluded: ['dsh-invest-canvas'] },
      tags: () => new Map([['latest', '1.0.0']]),
    },
  });
  const result = await publishRelease('/packed', options);
  assert.deepEqual(calls.published, []);
  assert.deepEqual(result, { published: 0, skipped: 1 });
});

test('目录的通道与 --channel 不一致:拒绝', async () => {
  const { options, calls } = harness({
    options: {
      channel: 'latest',
      marker: { channel: 'next', excluded: [] },
    },
  });
  await assert.rejects(() => publishRelease('/packed', options), /这个目录属于 "next" 通道/u);
  assert.deepEqual(calls.published, []);
});

test('channel 与 dist-tag 互斥', async () => {
  const { options } = harness({ options: { channel: 'latest', distTag: 'next' } });
  await assert.rejects(() => publishRelease('/packed', options), /不能同时用/u);
});

test('哪些退出码值得重试', () => {
  assert.equal(isTransientFailure('npm error code E409'), true);
  assert.equal(isTransientFailure('npm error code E403'), false);
  assert.equal(isTransientFailure('nothing here'), false);
});
