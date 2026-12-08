// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 提供商凭据的**接缝**：宿主只定义接口与官方存储的适配，读写由 provider 自己负责。
 *
 * ## 为什么不再有 `credentials.json`
 *
 * 密钥属于**外部世界那一侧**（交易所/券商），也属于提供商插件的协议知识。核心既
 * 不应该知道字段名，也不应该自己落盘。DSH 已经有官方的凭据域（`ctx.credentials`，
 * 默认实现是 `~/.dsh/.credentials.yaml`，值优先于启动环境、`.env` 文件），所以这里
 * 只做两件事：
 *
 *  1. 把 `ctx.credentials` 收窄成一份**结构化接口**（resolve/describe/set/unset +
 *     记录读写），没有这个服务时退到启动环境、写操作明确失败；
 *  2. 提供一份**provider 可复用**的默认实现：按账户/连接存一条 provider 自有的
 *     `grant` 记录（payload 只有 provider 能解释），字段的启动环境变量作为**默认
 *     值**。provider 想自己实现就实现 `ProviderCredentials`，核心从不读它的值。
 *
 * ## 一个账户一把钥匙，还是一把交易所钥匙
 *
 * 官方凭据域的 **引用**（`CredentialRef`）是进程级的名字（`BINANCE_API_KEY`），
 * 天然适合「一台机器就一把交易所 Key」；**记录**（`CredentialKey`）是
 * `<owner>/<id>`，适合「同一交易所多个账户各自一把」。默认实现两者叠加：
 * 记录优先，引用（含 `.env`/启动环境）兜底 —— 用户可以在界面上按账户覆盖，也可以
 * 只导出环境变量就跑起来。
 *
 * @module dsh-invest/host/trading/credentials
 */

import type { CredentialField, ExecutionMode } from '../../shared/trading/index.ts';
import type { WorkspaceCredentials } from './workspace-credentials.ts';

/** 一次调用用的字段值；只在这次调用里活着，不缓存、不落日志。 */
export type CredentialValues = Readonly<Record<string, string>>;

/** provider 读写的目标：账户或交易所连接。 */
export interface CredentialTarget {
  /** 账户 id 或连接 id；由调用方与 provider 约定。 */
  readonly id: string;
  readonly mode: ExecutionMode;
  /** 受管账户派生自哪条交易所连接；provider 用它把密钥按连接共享。 */
  readonly connectionId?: string;
}

/** 一项字段当前是否可用；只给界面看，永远不含完整值。 */
export interface CredentialFieldState {
  readonly key: string;
  readonly configured: boolean;
  /** 值的来源层（官方凭据域给的 `file` / `env` / `project-env` …，或 `record`）。 */
  readonly source?: string;
  /** provider 生成的掩码预览；没有值时缺省。 */
  readonly masked?: string;
}

/**
 * provider 实现的凭据读写面。
 *
 * 核心**只调用**这里的方法，从不自己读写 provider 的密钥。实现方负责决定字段、
 * 地址与存储介质（默认实现用官方凭据域，provider 也可以完全自己来）。
 */
export interface ProviderCredentials {
  /** 读一次；没有配置时 undefined。调用方不缓存，所以改 Key 下一次操作就生效。 */
  read(target: CredentialTarget): Promise<CredentialValues | undefined>;
  /** 写/合并；空字符串表示「保留原值」（界面留空 = 不改）。 */
  write(target: CredentialTarget, values: CredentialValues): Promise<void>;
  /** 删除这个目标的全部凭据。 */
  remove(target: CredentialTarget): Promise<void>;
  /** 每个字段的可用状态；不实现时界面只能知道「有/没有」，不知道哪一项缺。 */
  describe?(target: CredentialTarget): Promise<readonly CredentialFieldState[]>;
}

/** 官方凭据域里我们真正用到的那一面；类型是结构化的，不引宿主包。 */
export interface CredentialServiceLike {
  resolve(ref: unknown): Promise<unknown> | unknown;
  describe?(ref: unknown): Promise<unknown> | unknown;
  set?(ref: unknown, value: string): Promise<unknown> | unknown;
  unset?(ref: unknown): Promise<unknown> | unknown;
  readRecord?(key: unknown): Promise<unknown> | unknown;
  modifyRecord?(key: unknown, mutate: (current: unknown) => unknown): Promise<unknown> | unknown;
  deleteRecord?(key: unknown): Promise<unknown> | unknown;
}

/** 一次 resolve 的结果。 */
interface ResolvedLike {
  readonly value?: unknown;
  readonly source?: unknown;
}

/** 一次 describe 的结果。 */
interface DescribedLike {
  readonly configured?: unknown;
  readonly source?: unknown;
  readonly writable?: unknown;
  readonly masked?: unknown;
}

/** 凭据接缝：provider 与核心都只认这一份形状。 */
export interface CredentialSeam {
  /**
   * 当前值或 undefined；`source` 只在需要诊断时用。
   *
   * `workspaceRoot` = 本次调用所属的工作区。给了就查它的 `.env`，省略则退回
   * 构造时的默认根（进程 cwd / `DSH_INVEST_WORKSPACE`）。按工作区解析的来源
   * 必须显式传根：桌面端的进程 cwd 是 profile 目录，不是用户打开的工作区。
   */
  resolve(ref: string, workspaceRoot?: string): Promise<{ readonly value?: string; readonly source?: string } | undefined>;
  /** 是否配置、来源层、是否可写、掩码预览；永远不返回值。 */
  describe(ref: string, workspaceRoot?: string): Promise<{ configured: boolean; source?: string; writable: boolean; masked?: string }>;
  /** 写入官方凭据域（覆盖环境变量）。没有可写服务时抛错，不假装成功。 */
  set(ref: string, value: string): Promise<void>;
  /** 删除官方凭据域里的值，露出环境兜底。 */
  unset(ref: string): Promise<void>;
  /** provider 自有记录的读/改/删；服务没有记录面时 `records` 为 false。 */
  readRecord(key: string): Promise<unknown>;
  modifyRecord(key: string, mutate: (current: unknown) => unknown): Promise<void>;
  deleteRecord(key: string): Promise<void>;
  /** 官方凭据域是否存在且支持记录读写。 */
  readonly records: boolean;
}

/** 空值 = 没配置；只有非空字符串才算值。 */
function textOf(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  return value === '' ? undefined : value;
}

/** 第一个同步/异步结果收窄。 */
function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** 调一个可能是同步、也可能是异步的宿主方法。 */
async function call<T>(fn: (() => T | Promise<T>) | undefined, fallback: T): Promise<T> {
  if (fn === undefined) return fallback;
  try {
    return await fn();
  } catch {
    // 凭据域自己坏了（文件不可读、权限不对）按「这一层没有」处理：provider 仍能
    // 回退到启动环境；写路径另判（见 set/modifyRecord），不能静默吞掉。
    return fallback;
  }
}

/** 官方凭据域的值可能是 `{value}`，也可能是裸字符串（旧/测试替身）。 */
function resolvedOf(value: unknown): ResolvedLike | undefined {
  if (typeof value === 'string') return { value };
  if (!isObject(value)) return undefined;
  return value as ResolvedLike;
}

/** 读一个 `CredentialServiceLike` 的最小形状；不是就返回 undefined。 */
export function credentialServiceOf(value: unknown): CredentialServiceLike | undefined {
  if (!isObject(value)) return undefined;
  return typeof value['resolve'] === 'function' ? value as unknown as CredentialServiceLike : undefined;
}

/**
 * 把官方凭据域收窄成接缝。
 *
 * `service` 是**晚绑定**的：凭据插件可能比核心晚到；每次操作现取，服务到达后
 * 不需要重挂任何注册。缺席时 `resolve` 只读启动环境，写操作抛
 * `credentials-unavailable`，界面会显示可重试的说明而不是「保存成功」。
 * @param service - 返回官方凭据服务（或 undefined）的函数。
 * @param environment - 启动环境；缺省 `process.env`。
 * @returns 凭据接缝。
 */
export function createCredentialSeam(
  service: () => unknown,
  environment: () => Record<string, string | undefined> = () => process.env,
  workspace?: WorkspaceCredentials,
): CredentialSeam {
  const current = (): CredentialServiceLike | undefined => credentialServiceOf(service());

  const records = (): boolean => {
    const seam = current();
    return seam !== undefined
      && typeof seam.readRecord === 'function'
      && typeof seam.modifyRecord === 'function'
      && typeof seam.deleteRecord === 'function';
  };

  return {
    get records() {
      // 每次读都是现取：凭据插件晚到后记录面立刻可用。
      return records();
    },

    async resolve(ref, workspaceRoot) {
      // 工作区 .env → 启动环境 → 官方凭据域（全局）。
      const local = await workspace?.resolve(ref, workspaceRoot);
      if (local !== undefined) return { value: local.value, source: local.source };
      const ambient = textOf(environment()[ref]);
      if (ambient !== undefined) return { value: ambient, source: 'env' };
      const seam = current();
      if (seam === undefined) return undefined;
      const resolved = resolvedOf(await call(async () => await seam.resolve(ref), undefined));
      const value = textOf(resolved?.value);
      if (value === undefined) return undefined;
      const source = textOf(resolved?.source);
      return { value, ...(source === undefined ? {} : { source }) };
    },

    async describe(ref, workspaceRoot) {
      const local = await workspace?.resolve(ref, workspaceRoot);
      if (local !== undefined) {
        return {
          configured: true,
          writable: true,
          source: local.source,
          masked: maskSecret(local.value),
        };
      }
      const seam = current();
      const raw = seam?.describe === undefined
        ? undefined
        : await call(async () => await seam.describe!(ref), undefined);
      const described = isObject(raw) ? raw as DescribedLike : undefined;
      const configured = described?.configured === true;
      const source = textOf(described?.['source']);
      const masked = textOf(described?.['masked']);
      const ambient = textOf(environment()[ref]);
      const writable = seam !== undefined && typeof seam.set === 'function';
      if (configured) {
        return { configured: true, writable, ...(source === undefined ? {} : { source }), ...(masked === undefined ? {} : { masked }) };
      }
      if (ambient !== undefined) return { configured: true, source: 'env', writable };
      return { configured: false, writable };
    },

    async set(ref, value) {
      // 写永远进全局凭据域；工作区 `.env` 只提供读取层。
      const seam = current();
      if (seam === undefined || typeof seam.set !== 'function') {
        throw new Error('credentials-unavailable: 当前部署没有凭据域，无法保存密钥');
      }
      await seam.set(ref, value);
    },

    async unset(ref) {
      const seam = current();
      if (seam === undefined || typeof seam.unset !== 'function') return;
      await seam.unset(ref);
    },

    async readRecord(key) {
      const seam = current();
      if (seam === undefined || typeof seam.readRecord !== 'function') return undefined;
      return await seam.readRecord(key);
    },

    async modifyRecord(key, mutate) {
      const seam = current();
      if (seam === undefined || typeof seam.modifyRecord !== 'function') {
        throw new Error('credentials-unavailable: 当前部署没有凭据域，无法保存密钥');
      }
      await seam.modifyRecord(key, mutate);
    },

    async deleteRecord(key) {
      const seam = current();
      if (seam === undefined || typeof seam.deleteRecord !== 'function') return;
      await seam.deleteRecord(key);
    },
  };
}

/** `CredentialKey` 的段规则，与官方凭据域一致；不合法的字符折成连字符。 */
function segmentOf(raw: string, fallback: string): string {
  const normalized = raw
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64);
  if (normalized === '') return fallback;
  return /^[a-z]/.test(normalized) ? normalized : `id-${normalized}`;
}

/** 一条 provider 自有记录的键（`<scope>/<id>`）。 */
export function credentialKeyOf(scope: string, id: string): string {
  return `${segmentOf(scope, 'provider')}/${segmentOf(id, 'default')}`;
}

/** 默认实现的记录载荷：只有 provider 解释，宿主原样保存。 */
interface StoredPayload {
  readonly schemaVersion: 1;
  readonly fields: Record<string, string>;
}

/** 把官方记录收窄成字段表；不认识的形状按「没有」处理（别的 owner 的载荷）。 */
function payloadOf(record: unknown): Record<string, string> {
  if (!isObject(record) || record['kind'] !== 'grant') return {};
  const payload = record['payload'];
  if (!isObject(payload) || payload['schemaVersion'] !== 1) return {};
  const fields = payload['fields'];
  if (!isObject(fields)) return {};
  const values: Record<string, string> = {};
  for (const [key, value] of Object.entries(fields)) {
    const text = textOf(value);
    if (text !== undefined) values[key] = text;
  }
  return values;
}

/** 掩码：短值全掩，长值留末四位；绝不返回完整值。 */
export function maskSecret(value: string): string {
  if (value.length <= 8) return '••••';
  return `••••${value.slice(-4)}`;
}

/** provider 造默认存储时要给的东西（接缝由宿主补）。 */
export type CredentialStoreOptions = Omit<SeamCredentialStoreOptions, 'seam'>;

/** provider 从宿主那里拿到的存储工厂（`ctx.invest.credentialStore` / 执行器作用域）。 */
export type CredentialStoreFactory = (options: CredentialStoreOptions) => ProviderCredentials;

/** `createSeamCredentialStore` 的入参。 */
export interface SeamCredentialStoreOptions {
  /** provider 自己的包名/作用域，拼进 `CredentialKey`。 */
  readonly scope: string;
  /** 字段声明；`env` 是启动环境里的默认值引用名。 */
  readonly fields: readonly CredentialField[];
  /** 晚绑定的凭据接缝。 */
  readonly seam: () => CredentialSeam;
  /** 地址：默认 `connectionId ?? id`（受管账户与连接共用一把钥匙）。 */
  readonly idOf?: (target: CredentialTarget) => string;
}

/**
 * 给 provider 的默认实现：
 *
 * 1. 按 `<scope>/<目标>` 存一条 `grant` 记录，payload 是 `{fields}`；
 * 2. 记录里没有的字段用 `env` 引用解析（官方凭据域的 ref → 启动环境）；
 * 3. 写空字符串表示保留原值；全部字段被删除时整条记录删掉。
 *
 * 这不是核心「替 provider 存密钥」：存储地址、字段名、合并语义都由 provider 通过
 * 这份声明决定，核心只提供一份**可复用**的实现。provider 可以完全不使用它。
 * @param options - 作用域、字段、接缝与地址。
 * @returns provider 的凭据存储。
 */
export function createSeamCredentialStore(options: SeamCredentialStoreOptions): ProviderCredentials {
  const idOf = options.idOf ?? ((target: CredentialTarget) => target.connectionId ?? target.id);
  const keyOf = (target: CredentialTarget): string => credentialKeyOf(options.scope, idOf(target));

  async function readStored(target: CredentialTarget): Promise<Record<string, string>> {
    return payloadOf(await options.seam().readRecord(keyOf(target)));
  }

  return {
    async read(target) {
      const stored = await readStored(target);
      const values: Record<string, string> = {};
      for (const field of options.fields) {
        const own = textOf(stored[field.key]);
        if (own !== undefined) {
          values[field.key] = own;
          continue;
        }
        if (field.env === undefined || field.env.trim() === '') continue;
        const resolved = await options.seam().resolve(field.env);
        const value = textOf(resolved?.value);
        if (value !== undefined) values[field.key] = value;
      }
      return Object.keys(values).length === 0 ? undefined : values;
    },

    async write(target, values) {
      const incoming: Record<string, string> = {};
      for (const [key, value] of Object.entries(values)) {
        const text = textOf(value.trim());
        if (text !== undefined) incoming[key] = text;
      }
      // 没有值 = 不改（界面编辑时留空表示保留原值）。
      if (Object.keys(incoming).length === 0) return;
      const key = keyOf(target);
      await options.seam().modifyRecord(key, (current: unknown) => {
        const merged = { ...payloadOf(current), ...incoming };
        const payload: StoredPayload = { schemaVersion: 1, fields: merged };
        return { kind: 'grant', payload };
      });
    },

    async remove(target) {
      await options.seam().deleteRecord(keyOf(target));
    },

    async describe(target) {
      const stored = await readStored(target);
      const states: CredentialFieldState[] = [];
      for (const field of options.fields) {
        const own = textOf(stored[field.key]);
        if (own !== undefined) {
          states.push({
            key: field.key,
            configured: true,
            source: 'record',
            ...(field.secret === true ? { masked: maskSecret(own) } : {}),
          });
          continue;
        }
        if (field.env === undefined || field.env.trim() === '') {
          states.push({ key: field.key, configured: false });
          continue;
        }
        const described = await options.seam().describe(field.env);
        states.push({
          key: field.key,
          configured: described.configured,
          ...(described.source === undefined ? {} : { source: described.source }),
          ...(field.secret === true && described.masked !== undefined ? { masked: described.masked } : {}),
        });
      }
      return states;
    },
  };
}
