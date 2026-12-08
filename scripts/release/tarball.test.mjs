/**
 * tarball 判据：`bin` 的落地检查。
 *
 * 用 node 自带的 test runner（零依赖，和发布脚本一样只读文件）：
 *   node --test scripts/release/
 */
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { declaredBins, readChannelMarker, validateBins, writeChannelMarker } from './tarball.mjs';

/** 只有 `bin` 的包，和 CLI 同形。 */
function cli(bin) {
  return { name: 'dsh-invest-cli', version: '0.1.0', bin };
}

const FILES = ['package/package.json', 'package/bin/dsh-invest.js'];
const READ = (inside) => `#!/usr/bin/env node\n// ${inside}\n`;

test('bin 在 tarball 里、带 shebang：通过', () => {
  assert.doesNotThrow(() => validateBins(FILES, cli({ 'dsh-invest': './bin/dsh-invest.js' }), READ, 'dsh-invest-cli'));
});

test('没有 bin 的包不受影响', () => {
  assert.doesNotThrow(() => validateBins(['package/package.json'], { name: 'core' }, READ, 'core'));
});

test('bin 不在 tarball 里：报出是哪一条、怎么办', () => {
  assert.throws(
    () => validateBins(['package/package.json'], cli({ 'dsh-invest': './bin/dsh-invest.js' }), READ, 'dsh-invest-cli'),
    /dsh-invest-cli 声明的 bin dsh-invest → \.\/bin\/dsh-invest\.js 不在 tarball 里/u,
  );
});

test('bin 在 tarball 里但没有 shebang：装上也执行不了', () => {
  assert.throws(
    () => validateBins(FILES, cli({ 'dsh-invest': './bin/dsh-invest.js' }), () => 'console.log(1)\n', 'dsh-invest-cli'),
    /第一行不是 shebang/u,
  );
});

test('bin 写成字符串形态：命令名取包名', () => {
  assert.deepEqual(declaredBins(cli('./bin/dsh-invest.js')), { 'dsh-invest-cli': './bin/dsh-invest.js' });
  assert.deepEqual(declaredBins({ name: 'core' }), {});
});

test('channel.json 往返:目录属于哪条通道、排除了谁', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'dsh-invest-channel-marker-'));
  try {
    const marker = { channel: 'next', members: ['a@1.0.0'], excluded: ['b'] };
    writeChannelMarker(directory, marker);
    assert.deepEqual(readChannelMarker(directory), marker);
    assert.equal(readChannelMarker(join(directory, 'missing')), undefined);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
