/**
 * 读打包好的 tarball,以及伴生的上传顺序文件。
 *
 * 发布链的后面每一步都以**目录里那些 tarball**为单位工作,读的是 tarball 自己声明的
 * 东西,而不是当前 checkout 说了什么 —— 否则"打包之后有人又改了清单"会静默通过。
 *
 * 与 DeepSeek Harness 0.2.1-rc.3 的发布脚本同结构。
 */
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { capture } from './process.mjs';

/** 记录一次打包里各 tarball 上传次序的文件名。 */
export const PUBLISH_ORDER_FILE = 'publish-order.txt';

/** 记录这个目录属于哪条发布通道的文件名。 */
export const CHANNEL_MARKER_FILE = 'channel.json';

/**
 * 一个包打出来的 tarball 文件名。
 * @param member - 成员(取 name 与 version)。
 * @returns 例如 `dsh-invest-0.1.0.tgz`;带 scope 时 `scope-name-1.0.0.tgz`。
 */
export function tarballName(member) {
  return `${member.name.replace(/^@/u, '').replace(/\//gu, '-')}-${member.version}.tgz`;
}

/**
 * 列出 tarball 里的所有路径。
 * @param tarball - 绝对路径。
 * @returns 包内路径。
 */
export function tarballFiles(tarball) {
  // tar 会把 Windows 盘符里的冒号当远程主机分隔符,所以切到 tarball 所在目录再跑。
  return capture('tar', ['-tzf', basename(tarball)], { cwd: dirname(tarball) })
    .split(/\r?\n/u).filter((line) => line !== '');
}

/**
 * 读 tarball 里的清单,不读 checkout。
 * @param tarball - 绝对路径。
 * @returns 打包后的 package.json。
 */
export function packedManifest(tarball) {
  const manifest = JSON.parse(capture('tar', ['-xOzf', basename(tarball), 'package/package.json'], { cwd: dirname(tarball) }));
  if (manifest === null || typeof manifest !== 'object' || Array.isArray(manifest)) {
    throw new Error(`${tarball} 里没有清单`);
  }
  return manifest;
}

/**
 * 读 tarball 自称的身份。
 * @param tarball - 绝对路径。
 * @returns 名字与版本。
 */
export function packedIdentity(tarball) {
  const { name, version } = packedManifest(tarball);
  if (typeof name !== 'string' || typeof version !== 'string') throw new Error(`${tarball} 的清单缺 name/version`);
  return { name, version };
}

/**
 * 读一个打包目录的上传次序。
 * @param directory - 打包输出目录。
 * @returns tarball 文件名,按上传次序。
 */
export function readPublishOrder(directory) {
  return readFileSync(join(directory, PUBLISH_ORDER_FILE), 'utf8').split('\n').filter((line) => line !== '');
}

/**
 * 读一个打包目录里每个成员的身份与发布 registry。
 *
 * 发布链的每一步都从**目录里那些 tarball**读身份,不问 checkout;`registry` 取
 * 包自己声明的 `publishConfig.registry`,没声明时由调用方补默认源。
 * @param directory - 打包输出目录。
 * @returns tarball 路径、包名、版本与可选的 registry。
 */
export function packedMembers(directory) {
  return readPublishOrder(directory).map((filename) => {
    const tarball = join(directory, filename);
    const manifest = packedManifest(tarball);
    return {
      tarball,
      name: String(manifest.name),
      version: String(manifest.version),
      manifest,
      ...(typeof manifest.publishConfig?.registry === 'string' ? { registry: manifest.publishConfig.registry } : {}),
    };
  });
}

/** 写一个打包目录的通道标记。 */
export function writeChannelMarker(directory, marker) {
  writeFileSync(join(directory, CHANNEL_MARKER_FILE), `${JSON.stringify(marker, undefined, 2)}\n`);
}

/**
 * 读一个打包目录的通道标记;没有这个文件时 undefined。
 * @param directory - 打包目录。
 * @returns `{ channel, members, excluded }` 或 undefined。
 */
export function readChannelMarker(directory) {
  try {
    const parsed = JSON.parse(readFileSync(join(directory, CHANNEL_MARKER_FILE), 'utf8'));
    return typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed) ? parsed : undefined;
  } catch {
    return undefined;
  }
}

/**
 * npm 记录在 packument 里的 subresource integrity。
 * @param tarball - 绝对路径。
 * @returns `sha512-<base64>`。
 */
export function integrityOf(tarball) {
  return `sha512-${createHash('sha512').update(readFileSync(tarball)).digest('base64')}`;
}

/** 允许出现在 tarball 里的包内路径形态 —— 别的都是"把源码/测试/脚本发出去"。 */
const SHIPPABLE = [
  /^package\//u,
];

/**
 * 读 tarball 里一个文件的内容。
 * @param tarball - 绝对路径。
 * @param inside - 包内路径(不含 `package/` 前缀)。
 * @returns 文件内容。
 */
export function tarballText(tarball, inside) {
  // 同 tarballFiles:先切到 tarball 所在目录,免得 Windows 盘符被当成远程主机。
  return capture('tar', ['-xOzf', basename(tarball), `package/${inside}`], { cwd: dirname(tarball) });
}

/**
 * 声明的 `bin` 列表。清单允许 `{"cmd": "./cli.js"}` 与 `"./cli.js"` 两种写法。
 * @param manifest - 包清单。
 * @returns 命令名 → 包内路径。
 */
export function declaredBins(manifest) {
  if (typeof manifest.bin === 'string') return { [manifest.name]: manifest.bin };
  if (manifest.bin === null || typeof manifest.bin !== 'object') return {};
  return Object.fromEntries(Object.entries(manifest.bin).map(([bin, target]) => [bin, String(target)]));
}

/**
 * 检查声明的 `bin` 真的在 tarball 里,而且第一行是 shebang。
 *
 * 只有 `bin` 的包(CLI)坏起来最安静:`files` 漏掉构建产物时包照样装得上、清单也
 * 解析得到,而 `verify-installed` 的 import 探测看不到它 —— 这种包没有 `main`。
 * 用户直到在 PATH 上敲不出那条命令才发现,所以必须在打包这一步就红。
 * @param files - tarball 内的路径。
 * @param manifest - tarball 里的清单。
 * @param read - 读包内一个文件的内容。
 * @param name - 包名,用于报错。
 */
export function validateBins(files, manifest, read, name) {
  for (const [bin, target] of Object.entries(declaredBins(manifest))) {
    const inside = target.replace(/^\.\//u, '');
    if (!files.includes(`package/${inside}`)) {
      throw new Error(`${name} 声明的 bin ${bin} → ${target} 不在 tarball 里(检查 files 与构建)`);
    }
    const [first] = read(inside).split(/\r?\n/u);
    if (!first.startsWith('#!')) {
      throw new Error(`${name} 的 bin ${inside} 第一行不是 shebang —— 装上也执行不了`);
    }
  }
}

/**
 * 检查一个 tarball 的内容是不是"可以发出去的东西"。
 *
 * 判据对齐 DeepSeek Harness 0.2.1-rc.3 的 `publication-payload`(它拒收源码与声明映射):
 * 发出去的东西应该正好是 `files` 选中的那些,源码、测试、构建脚本、sourcemap
 * 都不该在里面 —— 它们不进判据,就只会变成"发完才发现"。
 * @param files - tarball 内的路径。
 * @param name - 包名,用于报错。
 */
export function validatePayload(files, name) {
  if (files.length === 0) throw new Error(`${name} 打出了空 tarball`);
  if (!files.includes('package/package.json')) throw new Error(`${name} 的 tarball 里没有 package.json`);
  const leaked = files.filter((one) => {
    if (!SHIPPABLE.some((pattern) => pattern.test(one))) return true;
    const inside = one.slice('package/'.length);
    return /^(?:src|tests|scripts|node_modules)\//u.test(inside) || inside.endsWith('.map');
  });
  if (leaked.length > 0) {
    throw new Error(`${name} 的 tarball 里有不该发出去的东西:\n${leaked.map((one) => `    ${one}`).join('\n')}`);
  }
}
