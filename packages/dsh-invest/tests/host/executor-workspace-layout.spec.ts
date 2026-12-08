// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, test } from 'vitest';

const root = join(import.meta.dirname, '../../../..');

test('workspace includes the nested package group and keeps the flat group', async () => {
  const yaml = await readFile(join(root, 'pnpm-workspace.yaml'), 'utf8');
  expect(yaml).toContain("- 'packages/*'");
  expect(yaml).toContain("- 'packages/*/*'");
});

test('packages/dsh-invest stays at the flat path', async () => {
  const pkg = JSON.parse(
    await readFile(join(root, 'packages/dsh-invest/package.json'), 'utf8'),
  ) as { name?: string };
  expect(pkg.name).toBe('dsh-invest');
});

const executorPackages = [
  'packages/core/dsh-invest-executor',
  'packages/core/dsh-invest-executor-loop',
  'packages/core/dsh-invest-executor-clock',
  'packages/session/dsh-invest-executor-session',
  'packages/session/dsh-invest-executor-session-format',
  'packages/session/dsh-invest-executor-session-persistence',
  'packages/session/dsh-invest-executor-session-persistence-jsonl',
  'packages/session/dsh-invest-executor-session-persistence-sqlite',
  'packages/session/dsh-invest-executor-session-projection',
  'packages/session/dsh-invest-executor-session-title',
  'packages/client/dsh-invest-executor-session-ui',
  'packages/client/dsh-invest-executor-action-ui',
  'packages/client/dsh-invest-executor-ticket',
  'packages/api/dsh-invest-executor-bridge',
  'packages/api/dsh-invest-executor-api',
] as const;

type Manifest = {
  name?: string;
  version?: string;
  private?: boolean;
  type?: string;
  exports?: Record<string, { types?: string; import?: string }>;
  scripts?: Record<string, string>;
  dependencies?: Record<string, string>;
  peerDependencies?: Record<string, string>;
};

test('all 15 executor manifests are private source-exporting packages', async () => {
  const names = new Set<string>();
  for (const dir of executorPackages) {
    const pkg = JSON.parse(await readFile(join(root, dir, 'package.json'), 'utf8')) as Manifest;
    const expectedName = dir.split('/').at(-1);
    expect(pkg.name, dir).toBe(expectedName);
    expect(names.has(pkg.name!), dir).toBe(false);
    names.add(pkg.name!);
    expect(pkg.private, dir).toBe(true);
    expect(pkg.version, dir).toBe('0.1.0');
    expect(pkg.type, dir).toBe('module');
    expect(pkg.scripts?.test, dir).toBe('vitest run');
    expect(pkg.scripts?.typecheck, dir).toBe(
      'tsc --noEmit -p tsconfig.json && tsc --noEmit -p tsconfig.tests.json',
    );
    expect(pkg.exports?.['.']?.import, dir).toBe('./src/index.ts');
    expect(pkg.exports?.['.']?.types, dir).toBe('./src/index.ts');
    await readFile(join(root, dir, 'src/index.ts'), 'utf8');
  }
  expect(names.size).toBe(15);
});

test('the clock skeleton only carries its two declared edges', async () => {
  const pkg = JSON.parse(
    await readFile(join(root, 'packages/core/dsh-invest-executor-clock/package.json'), 'utf8'),
  ) as Manifest;
  expect(pkg.exports?.['.']?.import).toBe('./src/index.ts');
  const allowed = new Set(['dsh-invest-executor-session-format', '@deepseek-ai/dsh-util-time']);
  for (const name of Object.keys(pkg.dependencies ?? {})) expect(allowed.has(name)).toBe(true);
  expect(pkg.peerDependencies ?? {}).toEqual({});
});

test('dsh-invest-executor exposes the contract-only subpath used by plan 14', async () => {
  const pkg = JSON.parse(
    await readFile(join(root, 'packages/core/dsh-invest-executor/package.json'), 'utf8'),
  ) as Manifest;
  expect(pkg.exports?.['./contract']?.import).toBe('./src/contract.ts');
  expect(pkg.exports?.['./contract']?.types).toBe('./src/contract.ts');
  await readFile(join(root, 'packages/core/dsh-invest-executor/src/contract.ts'), 'utf8');
});

type TsConfig = {
  compilerOptions?: Record<string, unknown>;
  include?: string[];
};

test('every node executor package has a strict tsconfig and a matching tests project', async () => {
  for (const dir of executorPackages.filter((path) => !path.startsWith('packages/client/'))) {
    const nodeConfig = JSON.parse(await readFile(join(root, dir, 'tsconfig.json'), 'utf8')) as TsConfig;
    expect(nodeConfig.compilerOptions?.strict, dir).toBe(true);
    expect(nodeConfig.compilerOptions?.noEmit, dir).toBe(true);
    expect(nodeConfig.compilerOptions?.allowImportingTsExtensions, dir).toBe(true);
    expect(nodeConfig.compilerOptions?.moduleResolution, dir).toBe('bundler');
    expect(nodeConfig.include, dir).toEqual(['src/**/*.ts']);

    const testsConfig = JSON.parse(
      await readFile(join(root, dir, 'tsconfig.tests.json'), 'utf8'),
    ) as TsConfig & { extends?: string };
    expect(testsConfig.extends, dir).toBe('./tsconfig.json');
    expect(testsConfig.include, dir).toContain('tests/**/*.ts');
    expect(testsConfig.include, dir).toContain('vitest.config.ts');

    const vitestConfig = await readFile(join(root, dir, 'vitest.config.ts'), 'utf8');
    expect(vitestConfig, dir).toContain("include: ['tests/**/*.spec.ts']");
    expect(vitestConfig, dir).toContain("environment: 'node'");
  }
});

test('client packages typecheck JSX and run under jsdom', async () => {
  for (const dir of executorPackages.filter((path) => path.startsWith('packages/client/'))) {
    const config = JSON.parse(await readFile(join(root, dir, 'tsconfig.json'), 'utf8')) as TsConfig;
    expect(config.compilerOptions?.jsx, dir).toBe('react-jsx');
    expect(config.compilerOptions?.lib, dir).toEqual(['ES2022', 'DOM', 'DOM.Iterable']);
    expect(config.include, dir).toEqual(['src/**/*.ts', 'src/**/*.tsx']);
    const vitestConfig = await readFile(join(root, dir, 'vitest.config.ts'), 'utf8');
    expect(vitestConfig, dir).toContain("environment: 'jsdom'");
    expect(vitestConfig, dir).toContain("include: ['tests/**/*.spec.{ts,tsx}']");
  }
});

test('the lockfile records every executor package as an importer', async () => {
  const lockfile = await readFile(join(root, 'pnpm-lock.yaml'), 'utf8');
  for (const dir of executorPackages) {
    expect(lockfile, dir).toContain(`\n  ${dir}:\n`);
  }
  expect(lockfile).toContain("\n  packages/dsh-invest:\n");
});
