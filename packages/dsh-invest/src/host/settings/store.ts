// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 设置文件的存储。
 *
 * 全局 `~/.dsh/invest/settings.json` 放除 proxy 外的字段，工作区
 * `<workspace>/.dsh/invest/settings.json` 只放 proxy；`createSplitSettingsStore`
 * 负责合并与一次性迁移。
 *
 * 三条与 `chart.json` **刻意不同**的规矩,理由是这份文件的用途不一样:
 *
 * 1. **读不出来就用默认值,不建文件、不备份。** 设置是「用户偏好」而不是「用户
 *    创作」:坏掉时最坏的结果是回到出厂值(还能用),而 chart.json 坏掉会丢画线,
 *    所以那边才需要备份链。这里保留坏文件原样,下一次保存会原子地覆盖它。
 * 2. **写只做临时文件 → rename。** 没有版本号/CAS:设置是整份覆盖,冲突的语义是
 *    「后保存的赢」,与图表文档的 revision 语义不同。
 * 3. **内存缓存是权威。** 本进程内所有读写都经过同一个 store,所以 PUT 之后立刻
 *    GET 必须看到新值;外部手改文件要等进程重启(单用户工作区,可接受)。
 *
 * @module dsh-invest/host/settings/store
 */

import { randomUUID } from 'node:crypto';
import { existsSync, realpathSync } from 'node:fs';
import { mkdir, open, readFile, rename, rm } from 'node:fs/promises';
import { basename, dirname, join, resolve } from 'node:path';
import { normalizeSettings, type InvestSettings } from '../../shared/settings.ts';
import { describeError } from '../../shared/errors.ts';

/** 设置存储。 */
export interface SettingsStore {
  /** 读当前设置;文件缺失/损坏时返回出厂值,不抛错。 */
  read(): Promise<InvestSettings>;
  /**
   * 规整并落盘一份设置,返回**落盘后**的那份。
   * @param raw - 任意形状(HTTP 请求体/表单);非法值由 normalize 退回默认。
   */
  write(raw: unknown): Promise<InvestSettings>;
  /**
   * 丢掉内存缓存,下一次读回到磁盘。
   *
   * 只有「同一个文件被两个不同投影的 store 写过」时才需要:不丢缓存就会一直
   * 拿旧值覆盖回来(见 `createSplitSettingsStore` 的同文件分支)。
   */
  invalidate?(): void;
}

/** 构造参数。 */
export interface SettingsStoreOptions {
  /** `settings.json` 的完整路径。 */
  readonly file: string;
  /** 诊断出口(测试可省)。 */
  readonly warn?: (message: string) => void;
  /**
   * 落盘时改写整份设置（只写这个文件该有的字段）。
   *
   * 全局 settings 不写 proxy，工作区 settings 只写 proxy；读取仍走 normalize，
   * 缺的字段回默认值，由组合存储在读取时补齐。
   */
  readonly projectWrite?: (settings: InvestSettings) => unknown;
}

/** 取错误码(不引 NodeJS.ErrnoException:src 不加载全局 node 类型)。 */
function errorCode(error: unknown): string | undefined {
  if (typeof error !== 'object' || error === null) return undefined;
  const code = (error as { code?: unknown }).code;
  return typeof code === 'string' ? code : undefined;
}

/** 临时文件序号:同一进程内两次写不会撞名(跨进程由 pid + UUID 分开)。 */
let tempSequence = 0;

/**
 * 造一个设置存储。
 * @param options - 见 {@link SettingsStoreOptions}。
 * @returns 存储。
 */
export function createSettingsStore(options: SettingsStoreOptions): SettingsStore {
  const { file } = options;
  const warn = options.warn ?? (() => { /* 没有诊断出口时静默 */ });
  /** 内存里的当前设置;写入成功后才推进。 */
  let memory: InvestSettings | undefined;
  /** 串行写队列:两次并发保存的落盘顺序必须与调用顺序一致。 */
  let queue: Promise<unknown> = Promise.resolve();

  /** 把一个写操作挂到链尾。 */
  const enqueue = <T>(task: () => Promise<T>): Promise<T> => {
    const run = queue.then(task);
    queue = run.then(() => undefined, () => undefined);
    return run;
  };

  return {
    async read() {
      if (memory !== undefined) return memory;
      try {
        memory = normalizeSettings(JSON.parse(await readFile(file, 'utf8')));
      } catch (error) {
        // 缺文件是正常的第一次;坏文件要留一句 —— 否则「我明明存了」无从解释。
        if (errorCode(error) !== 'ENOENT') {
          warn(`[dsh-invest] 读取 ${file} 失败,已用默认设置:${describeError(error)}`);
        }
        memory = normalizeSettings(undefined);
      }
      return memory;
    },

    write(raw) {
      return enqueue(async () => {
        const settings = normalizeSettings(raw);
        await mkdir(dirname(file), { recursive: true });
        tempSequence += 1;
        const temp = join(dirname(file), `.${basename(file)}.${process.pid}.${tempSequence}.${randomUUID()}.tmp`);
        try {
          const handle = await open(temp, 'w');
          try {
            const projected = options.projectWrite?.(settings) ?? settings;
            await handle.writeFile(`${JSON.stringify(projected, null, 2)}\n`);
            await handle.sync();
          } finally {
            await handle.close();
          }
          await rename(temp, file);
        } catch (error) {
          // 半份设置文件比一份旧设置更坏:临时文件必须清掉再把失败交给调用方。
          await rm(temp, { force: true });
          throw error;
        }
        memory = settings;
        return settings;
      });
    },

    invalidate() {
      memory = undefined;
    },
  };
}

/** 组合设置存储的构造参数。 */
export interface SplitSettingsStoreOptions {
  /** 全局 `settings.json` 的路径（迁移时判存在）。 */
  readonly globalFile: string;
  /** 全局 `settings.json` 的存储（除 proxy 外的字段）。 */
  readonly globalStore: SettingsStore;
  /** 工作区 `settings.json`（只写 proxy）。 */
  readonly workspaceFile: string;
  readonly warn?: (message: string) => void;
}

/** 把路径解析成真实文件(不存在时解析父目录,再把文件名拼回去)。 */
function realPathOf(file: string): string | undefined {
  try {
    return realpathSync.native(file);
  } catch {
    try {
      return join(realpathSync.native(dirname(file)), basename(file));
    } catch {
      return undefined;
    }
  }
}

/** 两个路径是不是同一个文件(路径规范化 + 符号链接)。 */
function samePath(left: string, right: string): boolean {
  if (resolve(left) === resolve(right)) return true;
  const real = realPathOf(left);
  return real !== undefined && real === realPathOf(right);
}

/**
 * 全局设置 + 工作区 proxy 的组合存储。
 *
 * 第一次读时把旧的整份工作区 `settings.json` 劈开：非 proxy 字段进全局文件
 * （仅当全局文件还不存在），proxy 写回工作区；旧文件改名 `.bak`。其它工作区
 * 只会把自己的 proxy 留下，不会覆盖已经存在的全局连接/数据源。
 *
 * 工作区根就是 `$DSH_HOME` 的父目录时（`~` 当工作区、`DSH_HOME=~/.dsh`），
 * 两个路径是**同一个文件**。这时两次投影写会互相残杀：先写完整设置、再写只有
 * proxy 的一份。所以这里退回单文件读写，proxy 与连接都留在同一个文件里。
 */
export function createSplitSettingsStore(options: SplitSettingsStoreOptions): SettingsStore {
  const warn = options.warn ?? (() => { /* 没有诊断出口时静默 */ });
  if (samePath(options.globalFile, options.workspaceFile)) {
    warn(`[dsh-invest] 全局设置与工作区设置是同一个文件(${options.workspaceFile}),不做拆分。`);
    const single = createSettingsStore({ file: options.workspaceFile, warn });
    return {
      read: () => single.read(),
      async write(raw) {
        const current = await single.read();
        const patch = raw !== null && typeof raw === 'object' && !Array.isArray(raw)
          ? raw as Record<string, unknown>
          : {};
        const next = normalizeSettings({ ...current, ...patch });
        await single.write(next);
        // 全局 store 的内存缓存被这次写越过了:作废它,别的根下一次读磁盘。
        options.globalStore.invalidate?.();
        return next;
      },
    };
  }
  const proxyStore = createSettingsStore({
    file: options.workspaceFile,
    warn,
    projectWrite: (settings) => ({ schemaVersion: settings.schemaVersion, proxy: settings.proxy }),
  });
  let ready: Promise<void> | undefined;

  const migrate = async (): Promise<void> => {
    let raw: string;
    try {
      raw = await readFile(options.workspaceFile, 'utf8');
    } catch {
      return;
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw) as unknown;
    } catch {
      return;
    }
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) return;
    const keys = Object.keys(parsed);
    const full = keys.some((key) => key !== 'schemaVersion' && key !== 'proxy');
    if (!full) return;
    const old = normalizeSettings(parsed);
    try {
      if (!existsSync(options.globalFile)) await options.globalStore.write(old);
      await rename(options.workspaceFile, `${options.workspaceFile}.bak`);
      await proxyStore.write(old);
    } catch (error) {
      warn(`[dsh-invest] 拆分 ${options.workspaceFile} 失败:${describeError(error)}`);
    }
  };

  const read = async (): Promise<InvestSettings> => {
    ready ??= migrate();
    await ready;
    const global = await options.globalStore.read();
    const proxy = await proxyStore.read();
    return { ...global, proxy: proxy.proxy };
  };

  return {
    read,
    async write(raw) {
      ready ??= migrate();
      await ready;
      /*
       * 合并而不是整份替换：调用方可能只发 proxy（e2e 的代理故事就这么干），
       * 整份 normalize 会把没提到的 builtins / exchanges 冲回默认值。
       */
      const current = await read();
      const patch = raw !== null && typeof raw === 'object' && !Array.isArray(raw)
        ? raw as Record<string, unknown>
        : {};
      const next = normalizeSettings({ ...current, ...patch });
      await options.globalStore.write(next);
      await proxyStore.write(next);
      return next;
    },
  };
}
