// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * `research.download_pdf`：出站字节面 → 工作区落盘。
 *
 * 这一层不碰网络：`fetchBytes` 是替身。最贵的错误是**把错误页写成 PDF**（字节不是
 * `%PDF` 却成功了）与**跳出工作区落盘**（`..`/绝对路径），两者都只用返回值看不出来。
 *
 * @module tests/actions
 */

import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { apply } from '../src/index.ts';
import { researchPdfAction, type ResearchPdfSeams } from '../src/host/actions.ts';

const PDF = new TextEncoder().encode('%PDF-1.7\n%\xe2\xe3\xcf\xd3\n1 0 obj\n<<>>\nendobj\n');

const roots: string[] = [];

afterEach(async () => {
  for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true });
});

async function workspace(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'em-pdf-'));
  roots.push(root);
  return root;
}

function seamsWith(bytes: Uint8Array | undefined, status = 200): ResearchPdfSeams {
  return { fetchBytes: async () => ({ status, ...(bytes === undefined ? {} : { bytes }) }) };
}

describe('research.download_pdf', () => {
  it('infoCode → H3 PDF 落盘，返回绝对路径与字节数', async () => {
    const cwd = await workspace();
    const action = researchPdfAction(seamsWith(PDF));
    const result = await action.run(
      { infoCode: 'AP202611281832128778' },
      { cwd },
    ) as { file: string; bytes: number; url: string };
    expect(result.file).toBe(join(cwd, '.dsh/invest/reports/H3_AP202611281832128778_1.pdf'));
    expect(result.bytes).toBe(PDF.byteLength);
    expect(result.url).toBe('https://pdf.dfcfw.com/pdf/H3_AP202611281832128778_1.pdf');
    expect(await readFile(result.file)).toEqual(Buffer.from(PDF));
  });

  it('url 也可以，但只认 pdf.dfcfw.com；dir 自定义', async () => {
    const cwd = await workspace();
    const action = researchPdfAction(seamsWith(PDF));
    const result = await action.run(
      { url: 'https://pdf.dfcfw.com/pdf/H3_ABC123456_1.pdf', dir: 'reports' },
      { cwd },
    ) as { file: string };
    expect(result.file).toBe(join(cwd, 'reports/H3_ABC123456_1.pdf'));
    await expect(action.run({ url: 'https://evil.example/a.pdf' }, { cwd }))
      .rejects.toMatchObject({ code: 'bad-args' });
  });

  it('绝对路径与 .. 都不许跳出工作区', async () => {
    const cwd = await workspace();
    const action = researchPdfAction(seamsWith(PDF));
    await expect(action.run({ infoCode: 'AP202611281832128778', dir: '/tmp' }, { cwd }))
      .rejects.toMatchObject({ code: 'bad-args' });
    await expect(action.run({ infoCode: 'AP202611281832128778', dir: '../escape' }, { cwd }))
      .rejects.toMatchObject({ code: 'bad-args' });
    await expect(action.run({ infoCode: '../../etc/passwd' }, { cwd }))
      .rejects.toMatchObject({ code: 'bad-args' });
  });

  it('非 PDF 字节 / 非 200 / 空响应都是 data-unavailable（可重试）', async () => {
    const cwd = await workspace();
    const html = new TextEncoder().encode('<html>404</html>');
    for (const seams of [seamsWith(html), seamsWith(PDF, 404), seamsWith(undefined)]) {
      await expect(researchPdfAction(seams).run({ infoCode: 'AP202611281832128778' }, { cwd }))
        .rejects.toMatchObject({ code: 'data-unavailable' });
    }
  });

  it('缺 cwd / 缺 infoCode 与 url / 缺出站面各有明确的码', async () => {
    const cwd = await workspace();
    const action = researchPdfAction(seamsWith(PDF));
    await expect(action.run({ infoCode: 'AP202611281832128778' }))
      .rejects.toMatchObject({ code: 'bad-args' });
    await expect(action.run({}, { cwd }))
      .rejects.toMatchObject({ code: 'bad-args' });
    await expect(researchPdfAction({}).run({ infoCode: 'AP202611281832128778' }, { cwd }))
      .rejects.toMatchObject({ code: 'not-implemented' });
  });

  it('动作声明：host / headless / 参数 schema 与名称', () => {
    const action = researchPdfAction(seamsWith(PDF));
    expect(action).toMatchObject({ name: 'research.download_pdf', side: 'host', class: 'headless' });
    expect(action.args).toMatchObject({ type: 'object' });
    expect(Object.keys((action.args as { properties: Record<string, unknown> }).properties).sort())
      .toEqual(['dir', 'infoCode', 'url']);
  });
});

describe('apply 注册动作', () => {
  it('拿到 investActions 就注册一条；invest.fetchBytes 为空时动作仍注册（run 时再报）', async () => {
    const registered: string[] = [];
    const disposers: Array<() => void> = [];
    const ctx = {
      effect: (fn: () => (() => void) | void) => {
        const dispose = fn();
        if (typeof dispose === 'function') disposers.push(dispose);
        return dispose;
      },
      inject: (deps: readonly string[], fn: (injected: { get(name: string): unknown }) => unknown) => {
        const values: Record<string, unknown> = {
          invest: { provideVenues: () => () => {}, provideDatasets: () => () => {} },
          investActions: {
            register: (action: { name: string }) => {
              registered.push(action.name);
              return () => { registered.pop(); };
            },
          },
        };
        fn({ get: (name: string) => values[name] });
        return { dispose: () => {} };
      },
    };
    apply(ctx as never);
    expect(registered).toEqual(['research.download_pdf']);
  });
});
