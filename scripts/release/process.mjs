/**
 * 发布脚本共用的进程夹具。
 *
 * 一次发布要驱动 git / pnpm / npm / tar,每个调用只需要三种失败行为之一:
 * 自己判断退出码(attempt)、带输出地自己判断(attemptEchoed)、非零即抛(capture)。
 * 三者集中在这里,是因为散落各处时"哪个调用抛异常"会变成一件要靠读代码才知道的事。
 *
 * 与 DeepSeek Harness 0.2.1-rc.3 的发布脚本同结构。
 */
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, realpathSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * 跑一个命令并捕获输出,不判退出码。
 * @param command - 可执行文件名。
 * @param args - 参数。
 * @param options - cwd 与 env。
 * @returns 退出码与两个流。
 */
export function attempt(command, args, options = {}) {
  const result = spawnSync(command, [...args], { cwd: options.cwd, env: options.env, encoding: 'utf8' });
  if (result.error !== undefined) throw result.error;
  return { status: result.status, stdout: result.stdout ?? '', stderr: result.stderr ?? '' };
}

/**
 * 跑一个命令,捕获后照样把输出写出去 —— npm 的进度与报错要留给人看,但退出码和
 * 报文还要给调用方判断是不是可重试的 registry 故障。
 * @param command - 可执行文件名。
 * @param args - 参数。
 * @param options - cwd 与 env。
 * @returns 退出码与两个流。
 */
export function attemptEchoed(command, args, options = {}) {
  const result = spawnSync(command, [...args], {
    cwd: options.cwd,
    env: options.env,
    encoding: 'utf8',
    stdio: ['inherit', 'pipe', 'pipe'],
  });
  if (result.error !== undefined) throw result.error;
  if (result.stdout !== '') process.stdout.write(result.stdout);
  if (result.stderr !== '') process.stderr.write(result.stderr);
  return { status: result.status, stdout: result.stdout ?? '', stderr: result.stderr ?? '' };
}

/**
 * 跑一个命令、捕获 stdout,非零即抛。
 * @param command - 可执行文件名。
 * @param args - 参数。
 * @param options - cwd 与 env。
 * @returns 去掉首尾空白的 stdout。
 */
export function capture(command, args, options = {}) {
  const result = attempt(command, args, options);
  if (result.status !== 0) {
    throw new Error(`${command} ${args.join(' ')} 退出码 ${String(result.status)}:\n${result.stdout}\n${result.stderr}`);
  }
  return result.stdout.trim();
}

/**
 * 跑一个命令,输出直接继承给终端,非零即抛。
 * @param command - 可执行文件名。
 * @param args - 参数。
 * @param options - cwd 与 env。
 * @returns 命令以 0 退出时兑现。
 */
export function runConcurrent(command, args, options = {}) {
  return new Promise((resolveRun, rejectRun) => {
    const child = spawn(command, [...args], { cwd: options.cwd, env: options.env, stdio: 'inherit' });
    child.once('error', rejectRun);
    child.once('close', (status, signal) => {
      if (status === 0) resolveRun();
      else rejectRun(new Error(`${command} ${args.join(' ')} 退出码 ${String(status ?? signal)}`));
    });
  });
}

/**
 * 判断 Node 是不是把某个模块当作进程入口启动的 —— 让同一个文件既能被测试 import,
 * 又能在命令行直接跑。
 * @param moduleUrl - 调用方的 `import.meta.url`。
 * @returns 是入口时为 true。
 */
export function isEntry(moduleUrl) {
  const invoked = process.argv[1];
  if (invoked === undefined) return false;
  return realpathSync(invoked) === realpathSync(fileURLToPath(moduleUrl));
}

/**
 * pnpm 的命令前缀(不含参数)。
 *
 * 不能直接起 `pnpm`:Windows 上它是个 `.cmd` 批处理,spawnSync 不借 shell 起不来;
 * 而且"用哪个 pnpm"应该跟启动这次脚本的那个一致,否则会去写另一份 lockfile。
 * 所以优先用 `npm_execpath` 指向的 JavaScript 入口。
 * @returns 命令与前置参数。
 */
export function pnpmCommand() {
  const execpath = process.env.npm_execpath;
  if (execpath !== undefined && /[\\/]pnpm[\\/]/u.test(execpath) && /\.[cm]?js$/u.test(execpath)) {
    return [process.execPath, execpath];
  }
  if (process.platform === 'win32') {
    throw new Error('release: 找不到 pnpm 的 JavaScript 入口 —— 请通过 pnpm 脚本运行,或先安装 workspace 依赖');
  }
  return ['pnpm'];
}

/**
 * npm 的命令前缀。
 *
 * 本机可能**没有** npm:DSH 的 runtime shim 只保证 pnpm 在 PATH 里,而 `pnpm publish`
 * 只发布当前目录、不接受 tarball 路径 —— 上传这一步必须是 npm(否则"发出去的字节
 * 就是验过的字节"这条就不成立了)。
 *
 * 所以先探 PATH,再探"当前 node 的同级目录"(Homebrew / nvm / 官方包里 npm 就在那儿);
 * 都找不到就**带着确切做法**报错,而不是让 spawnSync 抛一个 `npm ENOENT`。
 * @returns 可执行文件名或绝对路径。
 */
export function npmCommand() {
  const explicit = process.env.RELEASE_NPM;
  if (explicit !== undefined && explicit !== '') return explicit;
  for (const candidate of ['npm', join(dirname(process.execPath), process.platform === 'win32' ? 'npm.cmd' : 'npm')]) {
    // attempt() 在 ENOENT 时**抛**而不是返回非零,所以这里必须自己接住 ——
    // 否则"探下一个候选"根本走不到。
    try {
      if (attempt(candidate, ['--version']).status === 0) return candidate;
    } catch {
      // 这个候选不可执行,试下一个
    }
  }
  throw new Error(
    '找不到 npm(PATH 里没有,当前 node 同级目录里也没有)。上传必须用 npm:'
    + '请设 RELEASE_NPM 指向它,例如 RELEASE_NPM=/opt/homebrew/bin/npm',
  );
}
