// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 端点记录:CLI 找运行中宿主的唯一入口。
 *
 * 每条用例都在临时目录里断言**磁盘上的事实**(路径、权限、删没删),因为这份记录
 * 的价值全在「另一个进程读得到」;内存视图再正确也不算数。存活探测一律注入,
 * 用例不会去 kill 真实 pid。
 * @module tests/host/cli-endpoint
 */

import { mkdir, mkdtemp, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { hostsDir, pruneEndpoints, removeEndpoint, waitForOrigin, writeEndpoint } from '../../src/host/cli-endpoint.ts';

/** 用例的临时 DSH_HOME。 */
let home = '';

/** 端点目录(与实现无关,由 `$DSH_HOME/invest/hosts` 推出)。 */
function dir(): string {
  return join(home, 'invest', 'hosts');
}

function record(pid: number) {
  return {
    apiVersion: 1, origin: `http://127.0.0.1:${4000 + pid}`, pid, token: 'a'.repeat(32),
    workspace: '/tmp/ws', startedAt: Date.now(), version: '0.0.0-test', build: 'b',
  };
}

beforeEach(async () => {
  home = await mkdtemp(join(tmpdir(), 'dsh-cli-'));
});

afterEach(async () => {
  await rm(home, { recursive: true, force: true });
});

describe('端点文件', () => {
  it('写到 $DSH_HOME/invest/hosts/<pid>.json 且权限是 0600', async () => {
    // hostsDir 读 env.DSH_HOME
    expect(hostsDir({ DSH_HOME: home } as NodeJS.ProcessEnv)).toBe(dir());
    const file = await writeEndpoint(record(12345), { DSH_HOME: home } as NodeJS.ProcessEnv);
    expect(file).toBe(join(dir(), '12345.json'));
    expect((await stat(file)).mode & 0o777).toBe(0o600);
    expect(JSON.parse(await readFile(file, 'utf8')).token).toBe('a'.repeat(32));
  });

  it('写入时清掉 pid 已死的记录,保留活着的', async () => {
    await mkdir(dir(), { recursive: true });
    await writeFile(join(dir(), '1.json'), JSON.stringify(record(1)));
    await writeFile(join(dir(), '2.json'), JSON.stringify(record(2)));
    await writeEndpoint(record(3), { DSH_HOME: home } as NodeJS.ProcessEnv, (pid) => pid === 2);
    await expect(readFile(join(dir(), '1.json'))).rejects.toThrow();
    expect(await readFile(join(dir(), '2.json'), 'utf8')).toContain('"pid":2');
    expect(await readFile(join(dir(), '3.json'), 'utf8')).toContain('"pid":3');
  });

  it('原子写:记录还没落全时,并发 prune 不会删掉它', async () => {
    /*
     * 另一个宿主进程会在我们写记录的同时 prune。原地写会让它读到半份 JSON,
     * 按「读不成记录 = 陈旧」删掉一份**活**记录。用一份 4MB 的记录把写入拉长,
     * 让并发 prune 落在写入中途 —— 先写 tmp 再改名,它看到的就只会是完整文件。
     */
    const payload = { ...record(11), workspace: `/tmp/${'w'.repeat(4 * 1024 * 1024)}` };
    const writing = writeEndpoint(payload, { DSH_HOME: home } as NodeJS.ProcessEnv, (pid) => pid === 11);
    let appeared = false;
    for (let attempt = 0; attempt < 5_000 && !appeared; attempt += 1) {
      appeared = (await readdir(dir()).then((names) => names.length, () => 0)) > 0;
      if (!appeared) await new Promise<void>((resolve) => { setTimeout(resolve, 0); });
    }
    expect(appeared).toBe(true);
    await pruneEndpoints(dir(), (pid) => pid === 11);
    await writing;
    expect(await readdir(dir())).toEqual(['11.json']);
    expect(JSON.parse(await readFile(join(dir(), '11.json'), 'utf8')).workspace).toBe(payload.workspace);
  });

  it('名字像记录的目录不算记录,也不牵连活记录', async () => {
    // 目录名以 .json 结尾时,旧实现会对它反复 readFile/rm(每次都失败),而它永远不是记录。
    await mkdir(join(dir(), '1.json'), { recursive: true });
    await writeFile(join(dir(), '2.json'), JSON.stringify(record(2)));
    await pruneEndpoints(dir(), (pid) => pid === 2);
    expect((await readdir(dir())).sort()).toEqual(['1.json', '2.json']);
    expect(JSON.parse(await readFile(join(dir(), '2.json'), 'utf8')).pid).toBe(2);
  });

  it('pruneEndpoints 把读不成记录的文件也算陈旧', async () => {
    await mkdir(dir(), { recursive: true });
    await writeFile(join(dir(), '1.json'), '{ 这不是记录');
    await writeFile(join(dir(), '2.json'), JSON.stringify(record(2)));
    await pruneEndpoints(dir(), (pid) => pid === 2);
    expect(await readdir(dir())).toEqual(['2.json']);
  });

  it('removeEndpoint 删掉记录,目录里已经没有它也不算错', async () => {
    const file = await writeEndpoint(record(7), { DSH_HOME: home } as NodeJS.ProcessEnv);
    await removeEndpoint(file);
    await expect(readFile(file)).rejects.toThrow();
    await expect(removeEndpoint(file)).resolves.toBeUndefined();
  });
});

describe('等待 origin', () => {
  it('origin 还没出现时按 pollMs 重试', async () => {
    let attempts = 0;
    const origin = await waitForOrigin(() => {
      attempts += 1;
      if (attempts < 3) throw new Error('还没打印');
      return 'http://127.0.0.1:5000';
    }, 2_000, 1);
    expect(origin).toBe('http://127.0.0.1:5000');
    expect(attempts).toBe(3);
  });

  it('超时返回 undefined(而不是把最后一次异常抛给调用方)', async () => {
    await expect(waitForOrigin(() => '', 20, 5)).resolves.toBeUndefined();
  });

  it('只有空白的 origin 视为还没就绪', async () => {
    // 宿主可能先把端口占上、再异步打印;一个只有空白的字符串不是一个能连的 origin。
    await expect(waitForOrigin(() => '  \t ', 20, 5)).resolves.toBeUndefined();
  });
});
