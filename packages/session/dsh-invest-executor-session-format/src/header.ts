// free signals: https://194-242-56-10.sslip.io/m/gh
import { SessionFormatError } from './errors.ts';
import { assertLosslessJson, cloneLosslessJson } from './json.ts';

export type ComposedAccountMode = 'paper' | 'live' | 'testnet' | 'backtest';

/**
 * 会话的出生目的。
 *
 * `strategy` 是策略的执行会话；`live` 是工作区级的实盘会话，没有策略，账户全部来自
 * 已连接的 live 交易所。缺省（没有 purpose 的旧 header）不参与实盘单例查找。
 */
export type ExecutorSessionPurpose = 'strategy' | 'live';

/** 会话生命周期；日志里只有这四个状态。 */
export type ExecutorSessionState = 'created' | 'running' | 'stopped' | 'failed';

/** 状态事件的目标状态；非状态事件返回 undefined。 */
export function executorSessionStateOf(type: string): ExecutorSessionState | undefined {
  switch (type) {
    case 'session/created': return 'created';
    case 'session/started': return 'running';
    case 'session/stopped': return 'stopped';
    case 'session/failed': return 'failed';
    default: return undefined;
  }
}

/**
 * 账户出生时点名的一个标的。
 *
 * 三段都是结构字段：落盘存这三个字段，读侧不再从 `venue:market:ticker` 串里拆。
 */
export interface SessionInstrument {
  readonly venue: string;
  readonly ticker: string;
  readonly market?: string;
}

/** header.accounts[] 的一项。instruments 是该账户出生时点名的标的，不随订阅变化。 */
export interface ComposedAccount {
  readonly executorId: string;
  readonly pluginId: string;
  readonly kind: string;
  readonly mode: ComposedAccountMode;
  readonly venue: string;
  readonly accountId: string;
  readonly accountRef: string;
  readonly instruments: readonly SessionInstrument[];
  /** paper 账户的起始现金；live/testnet 忽略（那里的现金是交易所事实）。 */
  readonly initialCash?: number;
  /** 衍生品账户的杠杆；paper 是建会话时填的，live/testnet 来自账户配置。 */
  readonly leverage?: number;
  /** 衍生品账户的保证金模式；缺省时由执行器沿用交易所现状。 */
  readonly marginMode?: 'cross' | 'isolated';
  /** 衍生品账户的持仓模式；缺省时由执行器沿用交易所现状。 */
  readonly positionMode?: 'one-way' | 'hedge';
}

export interface SessionStrategyRef {
  readonly strategyId: string;
  readonly revision: number;
  readonly digest: string;
}

export interface SessionPolicy {
  readonly version: number;
  readonly value: unknown;
}

/** 不可变的 session header；header 只写出生事实。 */
export interface ExecutorSessionHeader {
  readonly v: 4;
  readonly kind: 'header';
  readonly sessionId: string;
  readonly seq: 0;
  readonly createdAt: number;
  readonly by: string;
  readonly timezone: string;
  readonly restore: 'auto' | 'manual';
  readonly agents: readonly string[];
  readonly accounts: readonly ComposedAccount[];
  readonly purpose?: ExecutorSessionPurpose;
  readonly strategy?: SessionStrategyRef;
  readonly policies: Readonly<Record<string, SessionPolicy>>;
  readonly generation: number;
}

const HEADER_KEYS = [
  'v', 'kind', 'sessionId', 'seq', 'createdAt', 'by', 'timezone', 'restore',
  'agents', 'accounts', 'policies', 'generation',
] as const;
const HEADER_OPTIONAL_KEYS = ['purpose', 'strategy'] as const;
const ACCOUNT_KEYS = [
  'executorId', 'pluginId', 'kind', 'mode', 'venue', 'accountId', 'accountRef', 'instruments',
] as const;
const ACCOUNT_OPTIONAL_KEYS = ['initialCash', 'leverage', 'marginMode', 'positionMode'] as const;
const STRATEGY_KEYS = ['strategyId', 'revision', 'digest'] as const;
const POLICY_KEYS = ['version', 'value'] as const;
const CONTROL = /[\u0000-\u001f]/;
const SECRET_KEY = /secret|token|api[_-]?key|password|passphrase|private[_-]?key|credential|authorization|cookie/i;

function invalid(detail: string): never {
  throw new SessionFormatError('invalid-header', detail);
}

function isPlain(value: unknown): value is Record<string, unknown> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

function assertKeys(
  value: Record<string, unknown>,
  required: readonly string[],
  optional: readonly string[],
  label: string,
): void {
  const allowed = new Set<string>([...required, ...optional]);
  for (const key of Object.keys(value)) {
    if (!allowed.has(key)) invalid(`${label} has unknown key ${key}`);
  }
  for (const key of required) {
    if (!(key in value)) invalid(`${label} is missing ${key}`);
  }
}

function stringField(value: unknown, label: string, max = 200): string {
  if (typeof value !== 'string' || value === '' || value.length > max || CONTROL.test(value)) {
    invalid(`${label} must be a non-empty string of at most ${String(max)} characters`);
  }
  return value;
}

function integerField(value: unknown, label: string, min: number): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < min) {
    invalid(`${label} must be a safe integer >= ${String(min)}`);
  }
  return value;
}

function stringArray(value: unknown, label: string): string[] {
  if (!Array.isArray(value)) invalid(`${label} must be an array`);
  return value.map((entry, index) => stringField(entry, `${label}[${String(index)}]`));
}

/** 标的必须带 venue 与 ticker；market 可选。 */
function instrumentArray(value: unknown, label: string): SessionInstrument[] {
  if (!Array.isArray(value)) invalid(`${label} must be an array`);
  return Array.from(value, (entry, index) => {
    const at = `${label}[${String(index)}]`;
    if (!isPlain(entry)) invalid(`${at} must be a plain object`);
    assertKeys(entry, ['venue', 'ticker'], ['market'], at);
    return Object.freeze({
      venue: stringField(entry['venue'], `${at}.venue`),
      ticker: stringField(entry['ticker'], `${at}.ticker`),
      ...(entry['market'] === undefined ? {} : { market: stringField(entry['market'], `${at}.market`) }),
    });
  });
}

function assertUnique(values: readonly string[], label: string, kind: string): void {
  const seen = new Set<string>();
  for (const entry of values) {
    if (seen.has(entry)) invalid(`${label} has duplicate ${kind} ${entry}`);
    seen.add(entry);
  }
}

function assertUniqueInstruments(values: readonly SessionInstrument[], label: string): void {
  const seen = new Set<string>();
  for (const entry of values) {
    const key = `${entry.venue}\u0000${entry.market ?? ''}\u0000${entry.ticker}`;
    if (seen.has(key)) invalid(`${label} has duplicate instrument ${entry.venue}:${entry.market ?? ''}:${entry.ticker}`);
    seen.add(key);
  }
}

function scanSecrets(value: unknown, path: string): void {
  if (Array.isArray(value)) {
    value.forEach((item, index) => { scanSecrets(item, `${path}[${String(index)}]`); });
    return;
  }
  if (!isPlain(value)) return;
  for (const [key, item] of Object.entries(value)) {
    if (SECRET_KEY.test(key)) throw new SessionFormatError('secret-field', `${path}.${key}`);
    scanSecrets(item, `${path}.${key}`);
  }
}

function parseAccount(value: unknown, index: number): ComposedAccount {
  const label = `accounts[${String(index)}]`;
  if (!isPlain(value)) invalid(`${label} must be a plain object`);
  assertKeys(value, ACCOUNT_KEYS, ACCOUNT_OPTIONAL_KEYS, label);
  const mode = value['mode'];
  if (mode !== 'paper' && mode !== 'live' && mode !== 'testnet' && mode !== 'backtest') {
    invalid(`${label}.mode must be paper, live, testnet or backtest`);
  }
  const instruments = instrumentArray(value['instruments'], `${label}.instruments`);
  assertUniqueInstruments(instruments, `${label}.instruments`);
  const initialCash = value['initialCash'];
  if (initialCash !== undefined
    && (typeof initialCash !== 'number' || !Number.isFinite(initialCash) || initialCash < 0)) {
    invalid(`${label}.initialCash must be a non-negative number`);
  }
  const leverage = value['leverage'];
  if (leverage !== undefined
    && (typeof leverage !== 'number' || !Number.isFinite(leverage) || leverage <= 0)) {
    invalid(`${label}.leverage must be positive`);
  }
  const marginMode = value['marginMode'];
  if (marginMode !== undefined && marginMode !== 'cross' && marginMode !== 'isolated') {
    invalid(`${label}.marginMode must be cross or isolated`);
  }
  const positionMode = value['positionMode'];
  if (positionMode !== undefined && positionMode !== 'one-way' && positionMode !== 'hedge') {
    invalid(`${label}.positionMode must be one-way or hedge`);
  }
  return Object.freeze({
    executorId: stringField(value['executorId'], `${label}.executorId`),
    pluginId: stringField(value['pluginId'], `${label}.pluginId`),
    kind: stringField(value['kind'], `${label}.kind`),
    mode,
    venue: stringField(value['venue'], `${label}.venue`),
    accountId: stringField(value['accountId'], `${label}.accountId`),
    accountRef: stringField(value['accountRef'], `${label}.accountRef`),
    instruments: Object.freeze(instruments),
    ...(initialCash === undefined ? {} : { initialCash }),
    ...(leverage === undefined ? {} : { leverage }),
    ...(marginMode === undefined ? {} : { marginMode }),
    ...(positionMode === undefined ? {} : { positionMode }),
  });
}

function parsePurpose(value: unknown): ExecutorSessionPurpose {
  if (value !== 'strategy' && value !== 'live') invalid('purpose must be strategy or live');
  return value;
}

function parseStrategy(value: unknown): SessionStrategyRef {
  if (!isPlain(value)) invalid('strategy must be a plain object');
  assertKeys(value, STRATEGY_KEYS, [], 'strategy');
  return Object.freeze({
    strategyId: stringField(value['strategyId'], 'strategy.strategyId'),
    revision: integerField(value['revision'], 'strategy.revision', 0),
    digest: stringField(value['digest'], 'strategy.digest'),
  });
}

function parsePolicies(value: unknown): Readonly<Record<string, SessionPolicy>> {
  if (!isPlain(value)) invalid('policies must be a plain object');
  const entries: Array<[string, SessionPolicy]> = [];
  for (const [rawName, entry] of Object.entries(value)) {
    const name = stringField(rawName, 'policies key', 200);
    const label = `policies.${name}`;
    if (!isPlain(entry)) invalid(`${label} must be a plain object`);
    assertKeys(entry, POLICY_KEYS, [], label);
    const version = integerField(entry['version'], `${label}.version`, 1);
    const policyValue = entry['value'];
    assertLosslessJson(policyValue, 'invalid-header', `$.${label}.value`);
    entries.push([name, Object.freeze({
      version,
      value: Object.freeze(cloneLosslessJson(policyValue)),
    })]);
  }
  // Object.fromEntries 用 CreateDataProperty，名字为 __proto__ 的 policy 才不会被 setter 吞掉。
  return Object.freeze(Object.fromEntries(entries));
}

/** 解析并冻结一个 header。 */
export function parseExecutorSessionHeader(value: unknown): ExecutorSessionHeader {
  if (!isPlain(value)) invalid('header must be a plain object');
  // secret 扫描先于未知键检查，避免 secret-field 被 invalid-header 掩盖。
  scanSecrets(value, '$');
  assertKeys(value, HEADER_KEYS, HEADER_OPTIONAL_KEYS, 'header');

  if (value['v'] !== 4) invalid('v must be 4');
  if (value['kind'] !== 'header') invalid('kind must be header');
  if (value['seq'] !== 0) invalid('seq must be 0');
  const sessionId = stringField(value['sessionId'], 'sessionId', 512);
  const createdAt = integerField(value['createdAt'], 'createdAt', 0);
  const by = stringField(value['by'], 'by');
  const timezone = stringField(value['timezone'], 'timezone', 64);

  const restore = value['restore'];
  if (restore !== 'auto' && restore !== 'manual') invalid('restore must be auto or manual');

  const agents = stringArray(value['agents'], 'agents');
  assertUnique(agents, 'agents', 'agent');

  const rawAccounts = value['accounts'];
  if (!Array.isArray(rawAccounts)) invalid('accounts must be an array');
  const accounts = rawAccounts.map((entry, index) => parseAccount(entry, index));
  assertUnique(accounts.map((entry) => entry.executorId), 'accounts', 'executorId');
  assertUnique(accounts.map((entry) => entry.accountId), 'accounts', 'accountId');

  const rawPurpose = value['purpose'];
  const purpose = rawPurpose === undefined ? undefined : parsePurpose(rawPurpose);
  const rawStrategy = value['strategy'];
  const strategy = rawStrategy === undefined ? undefined : parseStrategy(rawStrategy);
  if (purpose === 'strategy' && strategy === undefined) invalid('strategy is required for a strategy session');
  if (purpose === 'live') {
    if (strategy !== undefined) invalid('a live session cannot carry a strategy');
    if (accounts.some((account) => account.mode !== 'live')) {
      invalid('a live session only accepts live accounts');
    }
  }

  const policies = parsePolicies(value['policies']);
  const generation = integerField(value['generation'], 'generation', 1);

  const parsed: ExecutorSessionHeader = {
    v: 4,
    kind: 'header',
    sessionId,
    seq: 0,
    createdAt,
    by,
    timezone,
    restore,
    agents: Object.freeze(agents),
    accounts: Object.freeze(accounts),
    ...(purpose === undefined ? {} : { purpose }),
    ...(strategy === undefined ? {} : { strategy }),
    policies,
    generation,
  };
  // 组装后整份再校验一次：稀疏数组这类字段级校验看不出的输入在这里落网。
  assertLosslessJson(parsed, 'invalid-header', '$');
  return Object.freeze(parsed);
}
