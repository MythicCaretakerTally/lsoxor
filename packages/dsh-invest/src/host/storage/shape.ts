// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 宿主 storage-domain 契约的**结构化重述** + 我们自己的规范校验。
 *
 * ## 为什么不 import `defineDomain`
 *
 * 两个理由,任何一个单独成立就够:
 *
 * 1. **静态 import 失败会让整个 host 插件加载不了**。这是 dsh-git 的实测结论
 *    (它在 profile 里是软链,一条 import 解析失败就整行不加载),我们只是把
 *    前提换成了"我们刻意不声明 `@deepseek-ai/*` 依赖"(见 COMPATIBILITY.md 的 C1)。
 * 2. **`defineDomain` 是纯校验器** —— 它检查名字/版本/layout/表名/global-null,
 *    然后原样返回 spec。既然如此,重述它就是十几行,而 import 它要付一条外部依赖,
 *    并且会让 harness 的兼容预检开始审查本插件(`peerDependencies` 里的
 *    `@deepseek-ai/dsh*` 是唯一的兼容门,`peerDependenciesMeta.optional` 没有豁免)。
 *
 * 代价照旧:**声明会随宿主演进失真**。所以这里的校验器比宿主更严 ——
 * 它多要求一条「每张表必须声明 probe」,而 probe 正是 `selfCheckDomain` 用来
 * 在模块加载期证明"校验器没有悄悄丢字段"的样本。
 *
 * ## 记录键为什么必须编码
 *
 * `per-record` 布局下,**键就是介质上的标识符**,受 `[a-zA-Z0-9_-]+` 限制 ——
 * 路径、`:`、`.`、`@` 全都不合法。而我们的复合键天然含分隔符,所以一律经
 * {@link toRecordKey} 编码。编码必须**单射**:把非法字符换成 `-` 的做法里
 * `a@b` 与 `a-b` 会撞进同一个键,而撞键的表现是**两条记录互相覆盖**。
 *
 * 编码用 `TextEncoder` + 十六进制,而不是 `Buffer.from(..., 'base64url')`:
 * 本仓库的 `tsconfig` 给 `src/**` 设了 `types: []`(浏览器半共享同一份配置),
 * 所以 `Buffer` / `node:*` 在**类型层**就不可见 —— 那条约束不是形式主义,
 * 它拦下的正是"host 半顺手引入一个 node 依赖、再被共享模块带进浏览器产物"。
 * 十六进制字符集 `[0-9a-f]` 是合法键字符集的子集;长度在这里不是问题。
 *
 * @module dsh-invest/host/storage/shape
 */

import { deepEqual, nonEmptyStr, type Check } from './validate.ts';

/**
 * 宿主对 domain 名与表名的约束(`UNIT_NAME_RE`)。
 *
 * 它同时是文件名与 SQL 标识符的一段,所以不能放宽 —— 这里重述而不是"写个差不多的"。
 */
export const UNIT_NAME_RE = /^[a-z][a-z0-9_]*$/;

/** `per-record` 布局对记录键的约束(宿主后端的 `SAFE_KEY_RE`)。 */
export const RECORD_KEY_RE = /^[a-zA-Z0-9_-]+$/;

/** 键编解码器。两个都是无状态且可复用的,所以模块级各留一个单例。 */
const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

/**
 * 把若干段拼成一个合法的记录键。
 *
 * 编码用 `JSON.stringify` 而不是分隔符拼接,因为**分隔符可能出现在段里**:
 * `('a@b','c')` 与 `('a','b@c')` 用 `'@'` 拼出来是同一个字符串,于是两条不同的
 * 记录会争同一个键。JSON 数组编码天然无歧义,十六进制又保证字符集合法且单射。
 * @param parts - 键的组成部分(顺序有意义)。
 * @returns 合法的记录键。
 */
export function toRecordKey(...parts: readonly string[]): string {
  const bytes = textEncoder.encode(JSON.stringify(parts));
  let key = '';
  for (const byte of bytes) key += byte.toString(16).padStart(2, '0');
  return key;
}

/**
 * {@link toRecordKey} 的逆运算。仅用于排查与测试:记录本身携带它自己的 id,
 * 所以业务代码不需要从键反解出身份。
 *
 * 输入被截断或篡改时会抛(`JSON.parse` 失败)—— 这是有意的:它不假装能修好一个坏键,
 * 而坏键在业务路径上根本不该出现。
 * @param key - 记录键。
 * @returns 原来的组成部分。
 */
export function fromRecordKey(key: string): readonly string[] {
  const bytes = new Uint8Array(key.length / 2);
  for (let index = 0; index < bytes.length; index += 1) {
    bytes[index] = Number.parseInt(key.slice(index * 2, index * 2 + 2), 16);
  }
  return JSON.parse(textDecoder.decode(bytes)) as readonly string[];
}

/**
 * 一张表的声明。
 *
 * `valueSchema` 与 `__key` 就是宿主 `DomainTableSpec` 的形状(宿主只读 `valueSchema`);
 * `probe` 是**我们加的**一条:一个字段全填、且都不是默认值的样本。
 *
 * 强制声明 probe 是这套设计的关键:没有它,"TS 接口加了字段、校验器忘了加"这类错误
 * 会**写盘成功、下次打开被静默剥掉**,而且在任何测试里都看不出来。
 */
export interface InvestTableSpec<K extends string = string, V = unknown> {
  /** 校验每一条落到介质上的记录。宿主唯一会读的字段。 */
  readonly valueSchema: Check<V>;
  /** 键类型的幻影载体,运行期不存在(与宿主 `DomainTableSpec.__key` 同名同义)。 */
  readonly __key?: K;
  /** 全字段、非默认值的样本;`selfCheckDomain` 用它做往返比对。 */
  readonly probe: V;
}

/**
 * 一个 domain 的静态声明(宿主 `DomainSpec` 的结构重述)。
 *
 * **刻意没有 `global`**:本插件把偏好放在 `Config`(schemastery,唯一会出现在
 * 设置页的路径),把数据放在表里。于是我们完全绕开了宿主那条
 * "global schema 必须拒绝 null、否则与'从未写过'的哨兵无法区分"的陷阱。
 */
export interface InvestDomainSpec {
  /** domain 名,同时是后端 unit 名。 */
  readonly name: string;
  /** 格式版本。**改结构必须同时写 `compatibleVersions` 或迁移** —— 见下方校验。 */
  readonly version: number;
  /** 介质布局。用户数据一律 `per-record`:每条记录一个文档,写一条不重写全部。 */
  readonly layout?: 'single' | 'per-record';
  /** 旧版本号:当前校验器也认这些版本写的记录。 */
  readonly compatibleVersions?: readonly number[];
  /** 遇到坏记录怎么办。用户数据是权威数据,所以**不给**这个开关(默认整次 open 拒绝)。 */
  readonly invalidRecords?: 'backup-and-skip';
  /** 表:表名 → 声明。 */
  readonly tables: Readonly<Record<string, InvestTableSpec>>;
}

/**
 * 校验并固定一个 domain 声明。
 *
 * 比宿主更严的三条:
 * 1. **至少要有一张表** —— 空 domain 一定是写错了,而不是有意为之;
 * 2. **每张表都要有 probe** —— 见 {@link InvestTableSpec};
 * 3. **`per-record` 的记录键约束在这里可见** —— 见 {@link toRecordKey}。
 * @param spec - 声明。
 * @returns 原样返回(类型被字面量收窄)。
 */
export function defineInvestDomain<S extends InvestDomainSpec>(spec: S): S {
  if (!UNIT_NAME_RE.test(spec.name)) {
    throw new TypeError(`domain 名 '${spec.name}' 必须匹配 ${String(UNIT_NAME_RE)}`);
  }
  if (!Number.isInteger(spec.version) || spec.version < 0) {
    throw new TypeError(`domain '${spec.name}' 的 version 必须是非负整数,收到 ${String(spec.version)}`);
  }
  for (const compatible of spec.compatibleVersions ?? []) {
    if (!Number.isInteger(compatible) || compatible < 0 || compatible >= spec.version) {
      throw new TypeError(
        `domain '${spec.name}' 的 compatibleVersions 必须是非负整数且小于 ${String(spec.version)},收到 ${String(compatible)}`,
      );
    }
  }
  if (spec.layout !== undefined && spec.layout !== 'single' && spec.layout !== 'per-record') {
    throw new TypeError(`domain '${spec.name}' 的 layout 必须是 'single' 或 'per-record'`);
  }
  if (spec.invalidRecords !== undefined && spec.invalidRecords !== 'backup-and-skip') {
    throw new TypeError(`domain '${spec.name}' 的 invalidRecords 只能是 'backup-and-skip'`);
  }
  const tableNames = Object.keys(spec.tables);
  if (tableNames.length === 0) {
    throw new TypeError(`domain '${spec.name}' 至少要声明一张表`);
  }
  for (const table of tableNames) {
    if (!UNIT_NAME_RE.test(table)) {
      throw new TypeError(`domain '${spec.name}' 的表名 '${table}' 必须匹配 ${String(UNIT_NAME_RE)}`);
    }
    if (spec.tables[table]?.probe === undefined) {
      throw new TypeError(`domain '${spec.name}' 的表 '${table}' 必须声明 probe(否则字段被静默丢弃时无人发现)`);
    }
  }
  return spec;
}

/** 记录键的校验器(表的键在写之前先过它,免得等到后端才被拒)。 */
export const recordKey: Check<string> = (raw) => {
  const value = nonEmptyStr(raw);
  return RECORD_KEY_RE.test(value)
    ? value
    : failKey(value);
};

/** 键不合法时的消息。抽出来只为让上面的校验器保持一行。 */
function failKey(value: string): never {
  throw new TypeError(`记录键 ${JSON.stringify(value)} 必须匹配 ${String(RECORD_KEY_RE)}`);
}

/**
 * 声明一张表。
 * @param valueSchema - 记录校验器。
 * @param probe - 全字段、非默认值的样本。
 * @returns 该表的声明。
 */
export function table<K extends string, V>(
  valueSchema: Check<V>,
  probe: V,
): InvestTableSpec<K, V> {
  return { valueSchema, probe };
}

/**
 * 对一份声明做**往返自检**:逐表拿 probe 过一遍校验器,比对结果与输入是否一致。
 *
 * 它抓的是一个特定的缺陷族:**TS 接口加了字段,校验器忘了加**。这类错误在任何
 * 单测里都看不出来(没人会去断言"我忘了一个字段"),写盘还成功,只有下次打开时
 * 那个字段被静默剥掉 —— 也就是**数据丢失**,而不是报错。
 * 来源:dsh-git 的 `selfCheck()`(《它自己承认这是本仓最有价值的一段》)。
 *
 * 返回问题清单而不是直接抛,是为了让调用方决定时机:模块加载期(fail loud)或测试里。
 * @param spec - 已校验的声明。
 * @returns 问题描述;空数组表示通过。
 */
export function selfCheckDomain(spec: InvestDomainSpec): readonly string[] {
  const problems: string[] = [];
  for (const [name, entry] of Object.entries(spec.tables)) {
    const parsed = entry.valueSchema(entry.probe);
    if (!deepEqual(parsed, entry.probe)) {
      problems.push(
        `表 '${name}' 的往返不一致:校验器把记录改成了 ${JSON.stringify(parsed)},`
        + `原始 probe 是 ${JSON.stringify(entry.probe)}`,
      );
    }
  }
  return problems;
}

/**
 * 自检不过就抛。在声明所在模块的加载期调用 —— 于是"校验器与类型不同步"这件事
 * 在**碰介质之前**就炸,而不是等到某次写入之后。
 * @param spec - 已校验的声明。
 */
export function assertDomainSpec(spec: InvestDomainSpec): void {
  const problems = selfCheckDomain(spec);
  if (problems.length > 0) {
    throw new TypeError(`domain '${spec.name}' 自检失败:\n  ${problems.join('\n  ')}`);
  }
}
