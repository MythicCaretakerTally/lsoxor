// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 标的身份解析门禁：**只减不增**。
 *
 * 判据与扫描规则在 `scripts/identity-parsing.mjs`。这个测试只回答两件事：
 *  1. 当前代码有没有 baseline 之外的新增解析；
 *  2. baseline 里有没有已经修掉、但忘了删的条目。
 *
 * 不用 `vi.spyOn(console)`：这里断言的是扫描结果，不是日志文案。
 *
 * @module tests/build/instrument-identity
 */

import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, test } from 'vitest';

const ROOT = fileURLToPath(new URL('../../../../', import.meta.url));
const SCRIPT = fileURLToPath(new URL('../../../../scripts/identity-parsing.mjs', import.meta.url));
const BASELINE = fileURLToPath(new URL('../../../../scripts/identity-parsing-baseline.json', import.meta.url));
const SHAPE_BASELINE = fileURLToPath(new URL('../../../../scripts/identity-shape-baseline.json', import.meta.url));

interface Entry {
  readonly file: string;
  readonly line: number;
  readonly text: string;
  readonly reason?: string;
}

const keyOf = (entry: Entry): string => `${entry.file}\u0000${entry.text}`;

/** 跑一次扫描脚本，拿 JSON 结果。 */
function scan(): Entry[] {
  return JSON.parse(execFileSync(process.execPath, [SCRIPT, '--json'], {
    cwd: ROOT,
    encoding: 'utf8',
  })) as Entry[];
}

const baseline = JSON.parse(readFileSync(BASELINE, 'utf8')) as Entry[];
const shapeBaseline = JSON.parse(readFileSync(SHAPE_BASELINE, 'utf8')) as Entry[];

/** 跑一次 parser 扫描：白名单外的规范解析器调用。 */
function scanParsers(): Entry[] {
  return JSON.parse(execFileSync(process.execPath, [SCRIPT, '--parsers'], {
    cwd: ROOT,
    encoding: 'utf8',
  })) as Entry[];
}

/** 跑一次形状推断扫描。 */
function scanShapes(): Entry[] {
  return JSON.parse(execFileSync(process.execPath, [SCRIPT, '--shapes'], {
    cwd: ROOT,
    encoding: 'utf8',
  })) as Entry[];
}

/** 指定扫描根做形状推断（夹具用）。 */
function scanShapesAt(root: string): Entry[] {
  return JSON.parse(execFileSync(process.execPath, [SCRIPT, '--root', root, '--shapes'], {
    cwd: ROOT,
    encoding: 'utf8',
  })) as Entry[];
}

/** 指定扫描根（夹具用）。 */
function scanParsersAt(root: string): Entry[] {
  return JSON.parse(execFileSync(process.execPath, [SCRIPT, '--root', root, '--parsers'], {
    cwd: ROOT,
    encoding: 'utf8',
  })) as Entry[];
}

/** 跑一次模板拼页面键扫描。 */
function scanTemplatesAt(root: string): Entry[] {
  return JSON.parse(execFileSync(process.execPath, [SCRIPT, '--root', root, '--templates'], {
    cwd: ROOT,
    encoding: 'utf8',
  })) as Entry[];
}

/** 指定扫描根的解析器白名单失效项。 */
function staleAllowsAt(root: string): Entry[] {
  return JSON.parse(execFileSync(process.execPath, [SCRIPT, '--root', root, '--stale-allows'], {
    cwd: ROOT,
    encoding: 'utf8',
  })) as Entry[];
}

/** 跑一次拼串调用扫描：白名单之外的 `instrumentSymbolOf`。 */
function scanSymbolCallsAt(root: string): Entry[] {
  return JSON.parse(execFileSync(process.execPath, [SCRIPT, '--root', root, '--symbols'], {
    cwd: ROOT,
    encoding: 'utf8',
  })) as Entry[];
}

/** 指定扫描根的拼串白名单失效项。 */
function staleSymbolAllowsAt(root: string): Entry[] {
  return JSON.parse(execFileSync(process.execPath, [SCRIPT, '--root', root, '--stale-symbol-allows'], {
    cwd: ROOT,
    encoding: 'utf8',
  })) as Entry[];
}

/** 仓库里的拼串白名单失效项。 */
function staleSymbolAllows(): Entry[] {
  return JSON.parse(execFileSync(process.execPath, [SCRIPT, '--stale-symbol-allows'], {
    cwd: ROOT,
    encoding: 'utf8',
  })) as Entry[];
}

describe('标的身份解析', () => {
  test('没有 baseline 之外的新增解析', { timeout: 30_000 }, () => {
    const known = new Set(baseline.map(keyOf));
    const added = scan().filter((entry) => !known.has(keyOf(entry)));
    expect(added, added.map((entry) => `${entry.file}:${entry.line}: ${entry.text}`).join('\n')).toEqual([]);
  });

  test('baseline 没有失效条目', { timeout: 30_000 }, () => {
    const current = new Set(scan().map(keyOf));
    const stale = baseline.filter((entry) => !current.has(keyOf(entry)));
    expect(stale, stale.map((entry) => `${entry.file}:${entry.line}: ${entry.text}`).join('\n')).toEqual([]);
  });

  test('规范解析器白名单按行：同一文件里的新调用也会失败', () => {
    const root = mkdtempSync(join(tmpdir(), 'identity-gate-'));
    try {
      const file = join(root, 'packages/dsh-invest-canvas/src/client/cards/target.ts');
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, 'const ref = parseInstrumentRef(text);\n');
      expect(scanParsersAt(root)).toEqual([]);

      writeFileSync(file, 'const ref = parseInstrumentRef(text);\nconst extra = parseInstrumentRef(unknown);\n');
      expect(scanParsersAt(root)).toHaveLength(1);

      writeFileSync(file, 'export function parseInstrumentRef(text: string) { return text; }\nconst extra = parseInstrumentRef(value);\n');
      expect(scanParsersAt(root)).toHaveLength(1);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test('规范解析器只在边界文件里调用', { timeout: 30_000 }, () => {
    const offenders = scanParsers();
    expect(offenders, offenders.map((entry) => `${entry.file}:${entry.line}: ${entry.text}`).join('\n')).toEqual([]);
  });

  test('拼串调用只在出口白名单里', () => {
    const root = mkdtempSync(join(tmpdir(), 'identity-symbol-'));
    try {
      const file = join(root, 'packages/dsh-invest/src/client/instrument/target.ts');
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, 'return instrumentSymbolOf({\n');
      expect(scanSymbolCallsAt(root)).toEqual([]);

      writeFileSync(file, 'return instrumentSymbolOf({\nconst extra = instrumentSymbolOf(other);\n');
      expect(scanSymbolCallsAt(root)).toHaveLength(1);

      writeFileSync(file, 'export function instrumentSymbolOf(ref: string) { return ref; }\n');
      writeFileSync(join(root, 'packages/dsh-invest/src/client/a.ts'), 'export function instrumentSymbolOf(ref: string) { return ref; }\n');
      expect(scanSymbolCallsAt(root)).toEqual([]);
      expect(staleSymbolAllowsAt(root).length).toBeGreaterThan(0);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test('拼串调用白名单没有失效条目', { timeout: 30_000 }, () => {
    expect(staleSymbolAllows()).toEqual([]);
  });

  test('没有 baseline 之外的新增形状推断', { timeout: 30_000 }, () => {
    const known = new Set(shapeBaseline.map(keyOf));
    const added = scanShapes().filter((entry) => !known.has(keyOf(entry)));
    expect(added, added.map((entry) => `${entry.file}:${entry.line}: ${entry.text}`).join('\n')).toEqual([]);
  });

  test('形状推断 baseline 没有失效条目', { timeout: 30_000 }, () => {
    const current = new Set(scanShapes().map(keyOf));
    const stale = shapeBaseline.filter((entry) => !current.has(keyOf(entry)));
    expect(stale, stale.map((entry) => `${entry.file}:${entry.line}: ${entry.text}`).join('\n')).toEqual([]);
  });

  test('模板拼 instrumentId 只在规范函数里', () => {
    const root = mkdtempSync(join(tmpdir(), 'identity-template-'));
    try {
      const file = join(root, 'packages/dsh-invest/src/client/a.ts');
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, 'const instrumentId = `${venue}:${ticker}`;\n');
      expect(scanTemplatesAt(root)).toHaveLength(1);

      // 错误消息里的同一个串不是身份字段。
      writeFileSync(file, 'throw new Error(`${venue}:${ticker} 没有价格`);\n');
      expect(scanTemplatesAt(root)).toHaveLength(0);

      const host = join(root, 'integrations/dsh-invest-provider-x/src/host/b.ts');
      mkdirSync(dirname(host), { recursive: true });
      writeFileSync(host, 'const instrumentId = `${venue}:${ticker}`;\n');
      expect(scanTemplatesAt(root)).toHaveLength(0);

      const client = join(root, 'integrations/dsh-invest-provider-x/src/client/c.ts');
      mkdirSync(dirname(client), { recursive: true });
      writeFileSync(client, 'const instrumentId = `${venue}:${ticker}`;\n');
      expect(scanTemplatesAt(root)).toHaveLength(1);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test('解析器白名单没有失效条目', { timeout: 30_000 }, () => {
    expect(staleAllowsAt(ROOT)).toEqual([]);
    // 空根下一个条目都命中不了，说明检查真的在比「文件 + 行文本」。
    const empty = mkdtempSync(join(tmpdir(), 'identity-allow-'));
    try {
      const stale = staleAllowsAt(empty);
      expect(stale.length).toBeGreaterThan(0);
      expect(stale.map((entry) => entry.file)).toContain('packages/dsh-invest/src/client/chart/vela-symbol.ts');
    } finally {
      rmSync(empty, { recursive: true, force: true });
    }
  });

  test('形状判据只扫应用层，不扫 provider 的 host 侧', () => {
    const root = mkdtempSync(join(tmpdir(), 'identity-shape-'));
    try {
      const client = join(root, 'packages/dsh-invest-market/src/client/a.ts');
      mkdirSync(dirname(client), { recursive: true });
      writeFileSync(client, "const venue = code.startsWith('5') ? 'sh' : 'sz';\n");
      expect(scanShapesAt(root)).toHaveLength(1);

      const host = join(root, 'integrations/dsh-invest-provider-x/src/host/b.ts');
      mkdirSync(dirname(host), { recursive: true });
      writeFileSync(host, "const venue = code.startsWith('5') ? 'sh' : 'sz';\n");
      expect(scanShapesAt(root)).toHaveLength(1);

      const providerClient = join(root, 'integrations/dsh-invest-provider-x/src/client/c.ts');
      mkdirSync(dirname(providerClient), { recursive: true });
      writeFileSync(providerClient, "const venue = code.startsWith('5') ? 'sh' : 'sz';\n");
      expect(scanShapesAt(root)).toHaveLength(2);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
