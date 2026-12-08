/**
 * `latest` 的来源 tag:核心版本或单个非核心包自己的版本。
 *
 * 用 node 自带的 test runner(零依赖,和发布脚本一样只读文件):
 *   node --test scripts/release/
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { latestSourceTag } from './source-tag.mjs';

test('包含核心时 tag 用核心版本', () => {
  const tag = latestSourceTag([
    { name: 'dsh-invest-workbench', version: '1.0.0' },
    { name: 'dsh-invest', version: '0.10.0' },
  ]);
  assert.equal(tag, 'v0.10.0');
});

test('只发单个非核心包时 tag 用包名与版本', () => {
  assert.equal(
    latestSourceTag([{ name: 'dsh-invest-workbench', version: '1.0.0' }]),
    'dsh-invest-workbench-v1.0.0',
  );
});

test('非核心组合里有 workbench 时 tag 用 workbench 版本', () => {
  assert.equal(
    latestSourceTag([
      { name: 'dsh-invest-provider-cnindex', version: '0.6.3' },
      { name: 'dsh-invest-workbench', version: '1.0.0' },
    ]),
    'dsh-invest-workbench-v1.0.0',
  );
});

test('没有核心又不止一个包:拒绝,因为没有唯一的版本名', () => {
  assert.throws(
    () => latestSourceTag([
      { name: 'dsh-invest-home', version: '0.8.2' },
      { name: 'dsh-invest-provider-cnindex', version: '0.6.3' },
    ]),
    /包级 tag 只支持单个包的发布/u,
  );
});
