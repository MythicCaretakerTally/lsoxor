/**
 * 发布通道判据:tag 映射、版本先后、通道成员声明,以及两条通道各自的准入。
 *
 * 全部是纯函数,不碰 git / npm / registry。
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import {
  CHANNEL_TAGS, channelDeclarationProblem, channelMemberDecision, compareVersions,
  declaredChannels, dualOccupancyProblem, installDependencies, isPrerelease, parseChannel,
  promoteProblem, tagOfChannel,
} from './channels.mjs';

/**
 * 做一个决定。
 * @param channel - 通道。
 * @param version - 版本。
 * @param tags - 该包当前 tag 表。
 * @param extra - 其余输入(published / dependencies / excluded)。
 * @returns 决定。
 */
function decide(channel, version, tags, extra = {}) {
  return channelMemberDecision({ channel, version, tags, published: false, ...extra });
}

test('通道名就是 npm dist-tag', () => {
  assert.equal(tagOfChannel('latest'), 'latest');
  assert.equal(tagOfChannel('next'), 'next');
  assert.equal(CHANNEL_TAGS.latest, 'latest');
  assert.equal(CHANNEL_TAGS.next, 'next');
  assert.throws(() => parseChannel('stable'), /不认识的发布通道/u);
});

test('版本先后按 SemVer 判:预发布低于同号正式版', () => {
  assert.equal(compareVersions('0.5.0', '0.6.0'), -1);
  assert.equal(compareVersions('0.6.0', '0.6.0'), 0);
  assert.equal(compareVersions('0.6.1', '0.6.0'), 1);
  assert.equal(compareVersions('0.6.0-rc.1', '0.6.0'), -1);
  assert.equal(compareVersions('0.6.0-rc.1', '0.6.0-rc.2'), -1);
  assert.equal(compareVersions('0.6.0-alpha.1', '0.6.0-rc.1'), -1);
  assert.throws(() => compareVersions('next', '0.6.0'), /版本号形态不认识/u);
  assert.equal(isPrerelease('0.6.0-rc.1'), true);
  assert.equal(isPrerelease('0.6.0'), false);
});

test('通道成员声明:缺省两条,显式声明只留声明的', () => {
  assert.deepEqual(declaredChannels({}), ['latest', 'next']);
  assert.deepEqual(declaredChannels({ dsh: { releaseChannels: ['next'] } }), ['next']);
  assert.equal(channelDeclarationProblem({}), undefined);
  assert.match(channelDeclarationProblem({ dsh: { releaseChannels: [] } }), /非空数组/u);
  assert.match(channelDeclarationProblem({ dsh: { releaseChannels: ['beta'] } }), /不认识/u);
  assert.match(channelDeclarationProblem({ dsh: { releaseChannels: ['next', 'next'] } }), /重复/u);
});

test('安装依赖只取 npm 会跟着装的段', () => {
  assert.deepEqual(
    installDependencies({ dependencies: { a: '1' }, optionalDependencies: { b: '1' }, devDependencies: { c: '1' } }),
    ['a', 'b'],
  );
});

test('latest 通道:正式号、双占、已发布、往回挪', () => {
  const tags = new Map([['latest', '0.5.0']]);
  assert.deepEqual(decide('latest', '0.6.0', tags), { action: 'publish' });
  assert.match(decide('latest', '0.6.0-rc.1', tags).reason, /预发布版本号/u);
  assert.match(
    decide('latest', '0.6.0', new Map([['next', '0.6.0'], ['latest', '0.5.0']]), { published: true }).reason,
    /不能同时占两个通道/u,
  );
  assert.deepEqual(decide('latest', '0.5.0', tags, { published: true }), { action: 'present' });
  assert.match(decide('latest', '0.6.0', tags, { published: true }).reason, /请用 promote/u);
  assert.match(decide('latest', '0.4.0', tags).reason, /不允许往回挪/u);
});

test('latest 通道:依赖仅预发布的包时跳过,不整批失败', () => {
  const decision = decide('latest', '0.6.0', new Map([['latest', '0.5.0']]), {
    dependencies: ['dsh-invest', 'dsh-invest-canvas'],
    excluded: ['dsh-invest-canvas'],
  });
  assert.equal(decision.action, 'skip');
  assert.match(decision.reason, /仅预发布/u);
});

test('next 通道:候选必须高于 latest,next 只能往前挪', () => {
  const tags = new Map([['latest', '0.5.0'], ['next', '0.6.0']]);
  assert.deepEqual(decide('next', '0.7.0', tags), { action: 'publish' });
  assert.match(
    decide('next', '0.4.0', new Map([['latest', '0.5.0']])).reason,
    /必须高于 latest/u,
  );
  assert.match(
    decide('next', '0.5.5', new Map([['latest', '0.4.0'], ['next', '0.6.0']])).reason,
    /往回挪/u,
  );
  // 没有正式 tag 时(仓库第一次发布)不拦候选。
  assert.deepEqual(decide('next', '0.1.0', new Map()), { action: 'publish' });
});

test('next 是滚动线:已发布但不在 next 上就跳过', () => {
  const decision = decide('next', '0.9.0', new Map([['latest', '0.8.0']]), { published: true });
  assert.equal(decision.action, 'skip');
  assert.match(decision.reason, /跳过/u);
});

test('晋升:只接受正被 next 命名的同一版本', () => {
  const tags = new Map([['latest', '0.5.0'], ['next', '0.6.0']]);
  assert.equal(promoteProblem({ version: '0.6.0', tags }), undefined);
  assert.match(promoteProblem({ version: '0.6.1', tags }), /不在 next 上/u);
  assert.match(promoteProblem({ version: '0.6.0-rc.1', tags: new Map([['next', '0.6.0-rc.1']]) }), /预发布版本号/u);
  assert.match(
    promoteProblem({ version: '0.6.0', tags: new Map([['latest', '0.7.0'], ['next', '0.6.0']]) }),
    /不允许往回挪/u,
  );
  // 上一条命令搬到一半:两边都指向它,允许收尾(再跑一次会删掉 next)。
  assert.equal(promoteProblem({ version: '0.6.0', tags: new Map([['latest', '0.6.0'], ['next', '0.6.0']]) }), undefined);
});

test('同一个版本不能同时被两个通道命名', () => {
  assert.equal(dualOccupancyProblem(new Map([['latest', '0.6.0'], ['next', '0.7.0']])), undefined);
  assert.match(dualOccupancyProblem(new Map([['latest', '0.6.0'], ['next', '0.6.0']])), /同时被/u);
});
