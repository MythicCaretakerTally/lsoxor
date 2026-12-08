// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 有界 JSONL sink。
 *
 * 这里钉的是三条**不能抛**的路径:正常写、超上限轮转、目录建不出来。日志写失败
 * 只该变成计数,绝不该冒到调用点 —— 那会把一次诊断变成一次业务失败。
 * @module tests/host/observability/sink
 */

import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createJsonlSink } from '../../../src/host/observability/sink.ts';

let dir: string | undefined;

afterEach(async () => {
  if (dir !== undefined) await rm(dir, { recursive: true, force: true });
  dir = undefined;
});

describe('createJsonlSink', () => {
  it('串行写入 JSONL,文件权限是 0600', async () => {
    dir = await mkdtemp(join(tmpdir(), 'dsh-invest-sink-'));
    const file = join(dir, 'nested', 'host.log');
    const sink = createJsonlSink({ file });
    sink.write('{"a":1}');
    sink.write('{"b":2}\n');
    await sink.flush();

    expect(await readFile(file, 'utf8')).toBe('{"a":1}\n{"b":2}\n');
    expect((await stat(file)).mode & 0o777).toBe(0o600);
    expect(sink.writeErrors).toBe(0);
  });

  it('超过上限时轮转到 .1,旧 .1 被替换', async () => {
    dir = await mkdtemp(join(tmpdir(), 'dsh-invest-sink-'));
    const file = join(dir, 'host.log');
    const sink = createJsonlSink({ file, maxBytes: 20 });
    sink.write('1234567890');
    sink.write('abcdefghij');
    sink.write('ABCDEFGHIJ');
    await sink.flush();

    // 每次超限都把当前文件挪到 .1;旧的 .1 被替换,所以第一批已经不在磁盘上了。
    expect(await readFile(`${file}.1`, 'utf8')).toBe('abcdefghij\n');
    expect(await readFile(file, 'utf8')).toBe('ABCDEFGHIJ\n');
    expect(sink.writeErrors).toBe(0);
  });

  it('目录建不出来时只计数,不抛', async () => {
    dir = await mkdtemp(join(tmpdir(), 'dsh-invest-sink-'));
    const blocker = join(dir, 'blocker');
    await writeFile(blocker, 'not a directory');
    const sink = createJsonlSink({ file: join(blocker, 'nested', 'host.log') });

    expect(() => sink.write('{"a":1}')).not.toThrow();
    await expect(sink.flush()).resolves.toBeUndefined();
    expect(sink.writeErrors).toBeGreaterThan(0);
  });

  it('dispose 之后不再接收新行', async () => {
    dir = await mkdtemp(join(tmpdir(), 'dsh-invest-sink-'));
    const file = join(dir, 'host.log');
    const sink = createJsonlSink({ file });
    sink.write('before');
    await sink.dispose();
    sink.write('after');

    expect(await readFile(file, 'utf8')).toBe('before\n');
  });
});
