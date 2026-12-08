// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 宿主侧回测:工作区文件进,确定性 `result.json` 出(设计 §16)。
 *
 * 这一场要证明的是「**浏览器可以关着**」:回测只读工作区文件、只写工作区文件,
 * 走的是 `side: 'host'` 的动作,不碰通道、不碰客户端。所以这里没有 HTTP、没有 WS,
 * 依赖面只有三样:`{ root, indicatorEngines, documents }`。
 *
 * ## 三个决定,每一个都对应一类真实损坏
 *
 * 1. **输入先校验,再算。** 缺列、坏日期、空文件是 `bad-args` + 消息里点名
 *    `malformed-source`:重试无用,要人去改文件。把这类错混成 `script-error` 会让
 *    agent 去改一份没错的脚本。
 * 2. **输出里没有「现在」。** 没有时间戳、没有随机 id、键顺序固定 —— 同一份输入
 *    两次必须逐字节相同(设计 §16.5)。唯一的时间来源是 bar 自己的 `time`。
 * 3. **指标在宿主算。** 收益/回撤/夏普是对**净值曲线**的运算,脚本只产信号。
 *    这条分离让「同一份脚本在图上与回测里结果不同」变成可解释的信息(数据来源与
 *    范围都写进报告),而不是一个 bug。
 *
 * ## 失败码
 *
 * `bad-args` / `engine-missing` / `script-error` 都通过**抛出带 `code` 的 Error**
 * 表达,由 `host/actions/broker.ts` 的 `runHost` 原样保留成 `ActionResult`。
 *
 * @module dsh-invest/host/backtest
 */

import { createHash } from 'node:crypto';
import { open, readFile, readdir, rename, rm } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import type { ActionErrorCode } from '../../shared/actions.ts';
import type { Report, ReportSource } from '../../shared/document.ts';
import type {
  IndicatorEngine,
  IndicatorOutput,
  IndicatorPlot,
  IndicatorStrategyResult,
  IndicatorWarning,
} from '../../shared/indicator/engine.ts';
import { describeError } from '../../shared/errors.ts';
import type { CommitResult, DocumentStore, LoadResult } from '../document/index.ts';
import type { IndicatorEngineRegistry } from '../../shared/indicator/registry.ts';
import {
  createBacktestStore,
  type BacktestRunFilter,
  type BacktestRunRecord,
} from './store.ts';

/** 工作区里回测的根目录名(`<root>/backtest/<name>/`)。 */
const BACKTEST_DIR = 'backtest';

/** 名字必须是一段安全路径:`..` 与分隔符都要挡住(否则这是一条穿越)。 */
const NAME_RE = /^[A-Za-z0-9._-]+$/;

/** 列契约。CSV 表头按名字映射(大小写不敏感、顺序可变)。 */
const COLUMNS = ['time', 'open', 'high', 'low', 'close', 'volume'] as const;

/** 一根 bar 里必须是有限数的列。 */
type PriceColumn = 'open' | 'high' | 'low' | 'close' | 'volume';

/** 数据文件后缀(大小写不敏感)。 */
const DATA_FILE_RE = /\.(csv|jsonl)$/i;

/** 默认初始资金。 */
const DEFAULT_CASH = 100_000;

/** 一年的毫秒数:夏普的年化因子。 */
const YEAR_MS = 365 * 24 * 60 * 60 * 1000;

/** 数值统一的展示精度:指标/净值/成交都按它取整,才能逐字节复现。 */
const PRECISION = 6;

/**
 * ISO-8601 的可接受形态:日期,或日期 + 时间 + **显式时区**。
 *
 * 时区组刻意不可省:`2020-01-01T00:00` 会被 `Date.parse` 按宿主本地时区解释,
 * 同一份文件在三台机器上就是三个不同的历史 —— 而回测的全部意义是可重放。
 * 日期形式(`2020-01-01`)按 UTC 零点处理。
 */
const ISO_RE =
  /^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,3}))?)?(Z|[+-]\d{2}:\d{2}))?$/;

/** 一根输入 bar(六个列都在,`volume` 不会缺)。 */
interface Bar {
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

/** `spec.json` 校验后的形状。 */
interface Spec {
  readonly source: string;
  readonly cash: number;
  /** `cash` 是不是 spec 里写出来的;策略脚本自己带初始资金,两处都写就是歧义。 */
  readonly cashExplicit: boolean;
  readonly studyId?: string;
  readonly inputs?: Record<string, unknown>;
  readonly from?: number;
  readonly to?: number;
  readonly signalPlot?: string;
}

/** 动作参数(校验后)。 */
export interface BacktestArgs {
  readonly name: string;
  /** 报告要写进哪张图；缺省由调用方解析成「当前图」。 */
  readonly chart?: string;
  readonly from?: number;
  readonly to?: number;
  /**
   * 只接受策略脚本:引擎没有返回策略状态时报 `bad-args`。
   *
   * 图表页的入口只跑 `strategy()` 脚本,不能让一个指标脚本悄悄退化成信号线模拟。
   * 动作参数 schema 不暴露这一项,只有宿主内部调用方会传。
   */
  readonly requireStrategy?: boolean;
}

/**
 * 回测指标。键集合是契约的一部分(报告里原样落盘)。
 *
 * 用类型别名而不是接口:`Report.metrics` 是 `Record<string, number>`,而接口不会
 * 获得隐式索引签名 —— 别名会,于是这里既保住逐键的类型检查,又能直接进报告。
 */
export type BacktestMetrics = {
  readonly finalEquity: number;
  readonly totalReturnPct: number;
  readonly maxDrawdownPct: number;
  readonly sharpe: number;
  readonly sortino: number;
  readonly trades: number;
};

/** 净值曲线上的一个点。 */
export interface BacktestEquityPoint {
  readonly time: number;
  readonly value: number;
}

/**
 * 一笔成交。`exit*` 是可选字段:**未平仓的仓位不计入 `trades`**
 * (把浮盈写成一笔已经实现的交易会骗人),所以实际落盘的交易都带 `exit*`。
 */
export interface BacktestTrade {
  readonly entryTime: number;
  readonly entryPrice: number;
  readonly exitTime?: number;
  readonly exitPrice?: number;
  readonly qty: number;
  readonly pnl: number;
}

/** 暂存结果:结果文件已写出,报告尚未追加。 */
export interface StagedBacktest {
  readonly name: string;
  readonly resultPath: string;
  readonly mode: BacktestMode;
  readonly metrics: BacktestMetrics;
  readonly scriptHash: string;
  /** 预留的图上脚本 id;旧动作没有这一项。 */
  readonly studyId?: string;
  /** 目标图;没有可写图时缺席。 */
  readonly chart?: string;
  readonly warnings: readonly IndicatorWarning[];
}

/** 一次回测的结果(给动作调用方;`result.json` 里还多 `equity` / `trades`)。 */
export interface BacktestResult extends StagedBacktest {
  readonly reportAppended: boolean;
  /** 报告追加失败时的一句说明。 */
  readonly warning?: string;
}

/** 记录一次已暂存回测的参数。 */
export interface BacktestCommitArgs {
  readonly name: string;
  readonly chart?: string;
  readonly studyId?: string;
}

/** 记录结论。 */
export interface BacktestCommitResult {
  readonly report: Report;
  readonly reportAppended: boolean;
  readonly chart?: string;
  readonly warning?: string;
}

/** 依赖注入面(测试显式传临时目录与替身引擎)。 */
export interface BacktestDeps {
  /** 工作区根(回测输入与输出都在它下面)。 */
  readonly root: string;
  /** 宿主指标引擎注册表;`pine` 缺席就是 `engine-missing`。 */
  readonly indicatorEngines: IndicatorEngineRegistry;
  /**
   * 解析「报告写进哪张图」。
   *
   * 返回 `{ slug, store }` 而不是裸的 store：结果摘要要告诉调用方报告落在哪张图上，
   * 而「哪张」只有解析方知道（缺省是当前 tab 对应的那张）。返回 undefined = 没有可写的图。
   */
  readonly documents: (
    slug?: string,
  ) => Promise<{ slug: string; store: DocumentStore } | undefined>;
  /** 报告里的运行时刻;缺省 `Date.now`(测试注入固定值)。 */
  readonly now?: () => number;
  /** 索引数据库的诊断出口。 */
  readonly warn?: (message: string) => void;
}

/** 回测执行体。 */
export interface Backtest {
  /**
   * 跑一次回测。
   * @param args - 未校验的参数(`{ name, from?, to? }`);失败抛带 `code` 的错误。
   * @returns 结果摘要(完整数据落在 `result.json`)。
   */
  run(args: unknown): Promise<BacktestResult>;
  /** 只跑并写 result.json,不追加报告。 */
  stage(args: unknown): Promise<StagedBacktest>;
  /** 把已暂存结果追加成图文档里的报告;同名报告已存在时直接返回它。 */
  commit(args: BacktestCommitArgs): Promise<BacktestCommitResult>;
  /** 最近的运行索引;`chart` 省略 = 这个存储根下的全部。 */
  list(filter?: BacktestRunFilter): readonly BacktestRunRecord[];
}

/** 造一条带失败码的错误:broker 的 `runHost` 会把 `code` 原样保留。 */
function actionError(code: ActionErrorCode, message: string): Error & { code: ActionErrorCode } {
  return Object.assign(new Error(message), { code });
}

/** `bad-args` 的简写。 */
function badArgs(message: string): Error & { code: 'bad-args' } {
  return actionError('bad-args', message) as Error & { code: 'bad-args' };
}

/** 普通对象(数组与 null 都不是)。 */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** 按 `PRECISION` 取整:指标/净值/成交都走它,输出才能逐字节复现。 */
function round(value: number): number {
  return Number(value.toFixed(PRECISION));
}

/** 校验后的参数。 */
function readArgs(raw: unknown): BacktestArgs {
  if (!isRecord(raw)) throw badArgs('回测参数必须是对象:{ name, from?, to? }');
  const name = raw.name;
  if (typeof name !== 'string' || !NAME_RE.test(name) || name === '.' || name === '..') {
    throw badArgs(
      `回测名必须是单段安全路径(只含字母/数字/点/下划线/连字符),收到:${JSON.stringify(name)}`,
    );
  }
  const from = readBound(raw.from, 'from');
  const to = readBound(raw.to, 'to');
  const chart = raw.chart;
  if (chart !== undefined && (typeof chart !== 'string' || chart === '')) {
    throw badArgs(`chart 必须是非空 slug,收到:${JSON.stringify(chart)}`);
  }
  const requireStrategy = raw.requireStrategy;
  if (requireStrategy !== undefined && typeof requireStrategy !== 'boolean') {
    throw badArgs('requireStrategy 必须是布尔值');
  }
  return {
    name,
    ...(chart === undefined ? {} : { chart }),
    ...(from === undefined ? {} : { from }),
    ...(to === undefined ? {} : { to }),
    ...(requireStrategy === undefined ? {} : { requireStrategy }),
  };
}

/** 可选的区间端点;`path` 只用于消息(`from` / `spec.from`)。 */
function readBound(value: unknown, path: string): number | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw badArgs(`${path} 必须是有限数(epoch 毫秒)`);
  }
  return value;
}

/** 读并校验 `spec.json`。 */
async function readSpec(path: string): Promise<Spec> {
  let text: string;
  try {
    text = await readFile(path, 'utf8');
  } catch (error) {
    throw badArgs(`读不到 spec.json:${describeError(error)}`);
  }
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw badArgs('spec.json 不是合法 JSON');
  }
  if (!isRecord(raw)) throw badArgs('spec.json 必须是一个 JSON 对象');
  const source = raw.source;
  if (typeof source !== 'string' || source.trim() === '') {
    throw badArgs('spec.source 必须是非空字符串(Pine 脚本原文)');
  }
  let cash = DEFAULT_CASH;
  const cashExplicit = raw.cash !== undefined;
  if (raw.cash !== undefined) {
    if (typeof raw.cash !== 'number' || !Number.isFinite(raw.cash) || raw.cash <= 0) {
      throw badArgs('spec.cash 必须是正数');
    }
    cash = raw.cash;
  }
  let studyId: string | undefined;
  if (raw.studyId !== undefined) {
    if (typeof raw.studyId !== 'string' || raw.studyId === '') {
      throw badArgs('spec.studyId 必须是非空字符串');
    }
    studyId = raw.studyId;
  }
  let inputs: Record<string, unknown> | undefined;
  if (raw.inputs !== undefined) {
    if (!isRecord(raw.inputs)) throw badArgs('spec.inputs 必须是对象');
    inputs = raw.inputs;
  }
  let signalPlot: string | undefined;
  if (raw.signalPlot !== undefined) {
    if (typeof raw.signalPlot !== 'string' || raw.signalPlot === '') {
      throw badArgs('spec.signalPlot 必须是 plot 的名字(非空字符串)');
    }
    signalPlot = raw.signalPlot;
  }
  const from = readBound(raw.from, 'spec.from');
  const to = readBound(raw.to, 'spec.to');
  return {
    source,
    cash,
    cashExplicit,
    ...(studyId === undefined ? {} : { studyId }),
    ...(inputs === undefined ? {} : { inputs }),
    ...(from === undefined ? {} : { from }),
    ...(to === undefined ? {} : { to }),
    ...(signalPlot === undefined ? {} : { signalPlot }),
  };
}

/**
 * 读数据目录里的所有 `.csv` / `.jsonl`。
 *
 * 文件名排序后再解析:目录的 `readdir` 顺序不保证稳定,而「哪个文件先读」必须
 * 确定 —— 同一时间戳在两份文件里都出现时,「后者获胜」才有一个可复现的答案。
 *
 * 只看后缀、不看是不是普通文件:一个叫 `sub.csv` 的目录、或读不出来的文件都报
 * `bad-args`,而不是被静默跳过 —— 跳过会让一次回测**少一半数据却看起来成功**。
 * @param directory - `data/` 的绝对路径。
 * @param prefix - 报告里记文件名的前缀(`backtest/<name>/data/`)。
 */
async function readData(
  directory: string,
  prefix: string,
): Promise<{ bars: Bar[]; files: string[] }> {
  let names: string[];
  try {
    const entries = await readdir(directory, { withFileTypes: true });
    names = entries
      .map((entry) => entry.name)
      .filter((name) => DATA_FILE_RE.test(name))
      .sort();
  } catch (error) {
    throw badArgs(`读不到数据目录 ${directory}:${describeError(error)}`);
  }
  if (names.length === 0) {
    throw badArgs(`数据目录里没有 .csv / .jsonl 文件:${directory}`);
  }
  const bars: Bar[] = [];
  const files: string[] = [];
  for (const name of names) {
    const label = prefix + name;
    files.push(label);
    let text: string;
    try {
      text = await readFile(join(directory, name), 'utf8');
    } catch (error) {
      throw badArgs(`读不到数据文件 ${label}:${describeError(error)}`);
    }
    bars.push(...(/\.csv$/i.test(name) ? parseCsv(text, label) : parseJsonl(text, label)));
  }
  return { bars, files };
}

/** 一条 malformed-source 错误:点名文件与行号,重试无用,要人去改。 */
function malformed(label: string, line: number, detail: string): Error & { code: 'bad-args' } {
  return badArgs(`malformed-source ${label}:第 ${line} 行:${detail}`);
}

/** 按逗号切一行并剪掉两端空白(刻意不支持引号转义,见 providers/csv 的理由)。 */
function splitRow(line: string): string[] {
  return line.split(',').map((cell) => cell.trim());
}

/**
 * 去掉行尾 `\r` 与空行(文件末尾的换行不是数据)。
 *
 * 先剥掉开头的 UTF-8 BOM:Excel/记事本导出常带它,而它会让第一行表头变成
 * `\uFEFFtime`、让 JSONL 的第一条记录过不了 `JSON.parse`。
 */
function dataLines(text: string): string[] {
  return text
    .replace(/^\uFEFF/, '')
    .split('\n')
    .map((line) => line.replace(/\r$/, ''))
    .filter((line) => line.trim() !== '');
}

/** 解析 CSV;表头大小写不敏感、列可按名字换序。 */
function parseCsv(text: string, label: string): Bar[] {
  const lines = dataLines(text);
  if (lines.length === 0) throw malformed(label, 1, '文件是空的(至少要有表头)');
  const header = splitRow(lines[0] as string);
  const columnAt = new Map<string, number>();
  for (let index = 0; index < header.length; index += 1) {
    const column = (header[index] as string).toLowerCase();
    // 重复表头是歧义输入:静默取第一列会让「改了第二列却没生效」无法解释。
    if (columnAt.has(column)) {
      throw malformed(label, 1, `表头有重复的列 ${column}(无法判断哪一列算数)`);
    }
    columnAt.set(column, index);
  }
  for (const column of COLUMNS) {
    if (!columnAt.has(column)) throw malformed(label, 1, `表头缺少 ${column} 列`);
  }
  const bars: Bar[] = [];
  for (let offset = 1; offset < lines.length; offset += 1) {
    const line = offset + 1;
    const cells = splitRow(lines[offset] as string);
    if (cells.length !== header.length) {
      throw malformed(label, line, `有 ${cells.length} 个单元格,但表头有 ${header.length} 列`);
    }
    bars.push(readBar((column) => cells[columnAt.get(column) as number], label, line));
  }
  if (bars.length === 0) throw malformed(label, 2, '没有数据行');
  return bars;
}

/** 解析 JSONL:一行一个对象。 */
function parseJsonl(text: string, label: string): Bar[] {
  const lines = dataLines(text);
  if (lines.length === 0) throw malformed(label, 1, '文件是空的(一行数据都没有)');
  const bars: Bar[] = [];
  for (let offset = 0; offset < lines.length; offset += 1) {
    const line = offset + 1;
    let raw: unknown;
    try {
      raw = JSON.parse(lines[offset] as string);
    } catch {
      throw malformed(label, line, '不是合法 JSON');
    }
    if (!isRecord(raw)) throw malformed(label, line, '必须是 JSON 对象');
    bars.push(readBar((column) => raw[column], label, line));
  }
  return bars;
}

/** 从一行的取值函数里读出一根 bar(CSV 与 JSONL 共用同一套校验)。 */
function readBar(cell: (column: string) => unknown, label: string, line: number): Bar {
  return {
    time: readTime(cell('time'), label, line),
    open: readPrice(cell('open'), 'open', label, line),
    high: readPrice(cell('high'), 'high', label, line),
    low: readPrice(cell('low'), 'low', label, line),
    close: readPrice(cell('close'), 'close', label, line),
    volume: readPrice(cell('volume'), 'volume', label, line),
  };
}

/**
 * 时间列:epoch 毫秒整数,或带时区的 ISO-8601。
 *
 * 不带时区的本地时间**拒收**:同一份文件在不同机器上会解析出不同的历史,而回测的
 * 全部意义就是可重放。
 */
function readTime(raw: unknown, label: string, line: number): number {
  if (typeof raw === 'number') {
    if (!Number.isInteger(raw)) {
      throw malformed(label, line, `time 必须是整数毫秒,收到 ${raw}`);
    }
    return raw;
  }
  if (typeof raw === 'string') {
    const text = raw.trim();
    if (/^-?\d+$/.test(text)) return Number(text);
    const parsed = parseIso(text);
    if (parsed !== undefined) return parsed;
    throw malformed(
      label,
      line,
      `time ${JSON.stringify(raw)} 既不是 epoch 毫秒,也不是带时区的 ISO-8601`,
    );
  }
  throw malformed(label, line, 'time 缺失');
}

/** 某个日历日的 UTC 零点。用 `setUTCFullYear` 而不是 `Date.UTC`:后者把 0–99 年映射到 19xx。 */
function utcMidnight(year: number, month: number, day: number): Date {
  const date = new Date(0);
  date.setUTCFullYear(year, month - 1, day);
  return date;
}

/**
 * 把一个 ISO 形态解析成 epoch 毫秒;不合规(含不存在的日历日)返回 undefined。
 *
 * 不用 `Date.parse` 的两个理由:
 *  1. 它按**宿主时区**解释没有时区的时间 —— 可重放要求同一串字节在任何机器上同解;
 *  2. 它把不存在的日期**归一化**(`2020-02-30` → 3 月 1 日),而不是拒绝。
 * 所以这里手工组装,并显式检查「日历日回读一致」。
 */
function parseIso(text: string): number | undefined {
  const match = ISO_RE.exec(text);
  if (match === null) return undefined;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const midnight = utcMidnight(year, month, day);
  // 回读:2 月 30 日、4 月 31 日、13 月都会被 Date 归一化,回读就与原值不符。
  if (
    midnight.getUTCFullYear() !== year
    || midnight.getUTCMonth() !== month - 1
    || midnight.getUTCDate() !== day
  ) {
    return undefined;
  }
  // 只有日期:按 UTC 零点。
  if (match[4] === undefined) return midnight.getTime();
  const hour = Number(match[4]);
  const minute = Number(match[5]);
  const second = match[6] === undefined ? 0 : Number(match[6]);
  const millis = match[7] === undefined ? 0 : Number(match[7].padEnd(3, '0'));
  const zone = match[8] as string;
  const sign = zone.startsWith('-') ? -1 : 1;
  const offsetHours = zone === 'Z' ? 0 : Number(zone.slice(1, 3));
  const offsetMinutes = zone === 'Z' ? 0 : Number(zone.slice(4, 6));
  if (hour > 23 || minute > 59 || second > 59 || offsetHours > 23 || offsetMinutes > 59) {
    return undefined;
  }
  const wallClock = midnight.getTime()
    + ((hour * 60 + minute) * 60 + second) * 1000
    + millis;
  // `+08:00` 表示当地比 UTC 早 8 小时:UTC = 墙钟 - 偏移。
  return wallClock - sign * (offsetHours * 60 + offsetMinutes) * 60_000;
}

/** 价格/成交量列:有限数,且价格必须为正(0 会让「全仓」算出无穷仓位)。 */
function readPrice(raw: unknown, column: PriceColumn, label: string, line: number): number {
  let value: number | undefined;
  if (typeof raw === 'number') value = raw;
  else if (typeof raw === 'string' && raw.trim() !== '') value = Number(raw);
  if (value === undefined || !Number.isFinite(value)) {
    throw malformed(label, line, `${column} 必须是有限数,收到 ${JSON.stringify(raw)}`);
  }
  if (column !== 'volume' && value <= 0) {
    throw malformed(label, line, `${column} 必须是正数,收到 ${value}`);
  }
  if (column === 'volume' && value < 0) {
    throw malformed(label, line, `volume 不能是负数,收到 ${value}`);
  }
  return value;
}

/**
 * 排序 + 按时间去重(**后者获胜**)。
 *
 * 去重放在排序之后、且用稳定排序:同一时间戳在多份文件里出现时,「最后读到的那行」
 * 才是用户最后写下的那行。丢掉它会让一次手改静默失效。
 */
function sortedUnique(bars: readonly Bar[]): Bar[] {
  const sorted = [...bars].sort((left, right) => left.time - right.time);
  const byTime = new Map<number, Bar>();
  for (const bar of sorted) byTime.set(bar.time, bar);
  return [...byTime.values()];
}

/** 闭区间过滤。 */
function sliceRange(bars: readonly Bar[], from: number | undefined, to: number | undefined): Bar[] {
  return bars.filter((bar) => (from === undefined || bar.time >= from)
    && (to === undefined || bar.time <= to));
}

/** 调引擎;抛错折成 `script-error`,消息原样带出去(行号在里面)。 */
async function runEngine(
  engine: IndicatorEngine,
  source: string,
  bars: readonly Bar[],
  inputs?: Record<string, unknown>,
): Promise<IndicatorOutput> {
  try {
    return await engine.run(source, bars, inputs === undefined ? undefined : { inputs });
  } catch (error) {
    throw actionError('script-error', `回测脚本执行失败:${describeError(error)}`);
  }
}

/**
 * 选信号线:指定的 `signalPlot`,否则第一条。
 *
 * 没有 plot 是脚本的产出问题(`script-error`);指名了一条不存在的线是参数问题
 * (`bad-args`)—— 前者要改脚本,后者要改 spec,重试都不解决问题但修的地方不同。
 */
function selectPlot(plots: readonly IndicatorPlot[], wanted: string | undefined): IndicatorPlot {
  const first = plots[0];
  if (first === undefined) throw actionError('script-error', '脚本没有产出任何 plot,取不到信号');
  if (wanted === undefined) return first;
  const found = plots.find((plot) => plot.title === wanted);
  if (found === undefined) {
    throw badArgs(
      `signalPlot ${JSON.stringify(wanted)} 不在脚本产出的 plot 里`
      + `(可用:${plots.map((plot) => plot.title).join(', ')})`,
    );
  }
  return found;
}

/** 把 plot 对齐到 bar 数:`value > 0` 做多,缺失/非数一律空仓。 */
function signalOf(plot: IndicatorPlot, length: number): boolean[] {
  return Array.from({ length }, (_, index) => {
    const value = plot.values[index];
    return typeof value === 'number' && value > 0;
  });
}

/**
 * 按信号模拟成交与净值。
 *
 * 规则(设计 §16 / 集成契约 §10):信号变化后的**下一根开盘**成交,全仓进、
 * 全仓出,手续费 0;每根收盘标记净值。结束仍未平的仓位不计入 `trades` ——
 * 浮盈不是已实现盈亏,把它写成一笔交易会让「胜率/笔数」这类指标骗人。
 */
function simulate(
  bars: readonly Bar[],
  signal: readonly boolean[],
  cash: number,
): { equity: BacktestEquityPoint[]; trades: BacktestTrade[] } {
  const equity: BacktestEquityPoint[] = [];
  const trades: BacktestTrade[] = [];
  let held = 0;
  let cashValue = cash;
  let entryPrice = 0;
  let entryTime = 0;
  let order: boolean | undefined;
  let previous = false;
  for (let index = 0; index < bars.length; index += 1) {
    const bar = bars[index]!;
    if (order === true) {
      entryPrice = bar.open;
      entryTime = bar.time;
      held = cashValue / bar.open;
      cashValue = 0;
    } else if (order === false) {
      // pnl 从**落盘的 qty** 算:否则报告里的 qty×价差与 pnl 对不上,读的人会以为有手续费。
      const qty = round(held);
      cashValue = round(held * bar.open);
      trades.push({
        entryTime,
        entryPrice,
        exitTime: bar.time,
        exitPrice: bar.open,
        qty,
        pnl: round((bar.open - entryPrice) * qty),
      });
      held = 0;
    }
    order = undefined;
    equity.push({ time: bar.time, value: round(held > 0 ? held * bar.close : cashValue) });
    const desired = signal[index]!;
    if (desired !== previous) order = desired;
    previous = desired;
  }
  return { equity, trades };
}

/** 最大回撤(正百分比;净值单调上行时为 0)。峰值至少从初始资金起算。 */
function maxDrawdown(equity: readonly BacktestEquityPoint[], cash: number): number {
  let peak = Math.max(equity[0]!.value, cash);
  let worst = 0;
  for (const point of equity) {
    if (point.value > peak) peak = point.value;
    const drawdown = ((peak - point.value) / peak) * 100;
    if (drawdown > worst) worst = drawdown;
  }
  return worst;
}

/** 相邻 bar 间隔的中位数(年化因子用). */
function medianInterval(equity: readonly BacktestEquityPoint[]): number {
  const intervals: number[] = [];
  for (let index = 1; index < equity.length; index += 1) {
    intervals.push(equity[index]!.time - equity[index - 1]!.time);
  }
  intervals.sort((left, right) => left - right);
  return intervals[Math.floor(intervals.length / 2)]!;
}

/**
 * 夏普:逐 bar 净值收益的均值/标准差 × 年化因子。
 *
 * 标准差用**总体**口径(除以 n)而不是样本口径(n-1):两根 bar 只有一个收益,
 * 样本标准差会是 0/0 = NaN,而 NaN 一旦进 `metrics` 就会让整份 chart.json 变成
 * malformed。收益不足两个时直接给 0,收益全相等(标准差 0)时也给 0。
 */
function sharpeOf(equity: readonly BacktestEquityPoint[]): number {
  if (equity.length < 2) return 0;
  const returns: number[] = [];
  for (let index = 1; index < equity.length; index += 1) {
    const previous = equity[index - 1]!.value;
    returns.push((equity[index]!.value - previous) / previous);
  }
  if (returns.length < 2) return 0;
  const mean = returns.reduce((sum, value) => sum + value, 0) / returns.length;
  const variance = returns.reduce((sum, value) => sum + (value - mean) ** 2, 0)
    / returns.length;
  const deviation = Math.sqrt(variance);
  if (deviation === 0) return 0;
  return (mean / deviation) * Math.sqrt(YEAR_MS / medianInterval(equity));
}

/** 索提诺:只惩罚下行波动;没有下行收益时给 0,避免 Infinity 进 chart.json。 */
function sortinoOf(equity: readonly BacktestEquityPoint[]): number {
  if (equity.length < 2) return 0;
  const returns: number[] = [];
  for (let index = 1; index < equity.length; index += 1) {
    const previous = equity[index - 1]!.value;
    returns.push((equity[index]!.value - previous) / previous);
  }
  if (returns.length < 2) return 0;
  const mean = returns.reduce((sum, value) => sum + value, 0) / returns.length;
  const downside = Math.sqrt(returns.reduce((sum, value) => sum + (value < 0 ? value * value : 0), 0) / returns.length);
  if (downside === 0) return 0;
  return (mean / downside) * Math.sqrt(YEAR_MS / medianInterval(equity));
}

/** 从净值曲线与成交表算指标,全部按 6 位小数取整。 */
function computeMetrics(
  equity: readonly BacktestEquityPoint[],
  trades: readonly BacktestTrade[],
  cash: number,
  pathMaxDrawdownPct?: number,
): BacktestMetrics {
  const finalEquity = equity[equity.length - 1]!.value;
  return {
    finalEquity,
    totalReturnPct: round((finalEquity / cash - 1) * 100),
    maxDrawdownPct: round(
      pathMaxDrawdownPct !== undefined && Number.isFinite(pathMaxDrawdownPct) && pathMaxDrawdownPct >= 0
        ? pathMaxDrawdownPct
        : maxDrawdown(equity, cash),
    ),
    sharpe: round(sharpeOf(equity)),
    sortino: round(sortinoOf(equity)),
    trades: trades.length,
  };
}

/** 同一根 K 线内开平的成交无法由 1 小时 OHLC 判定盘中先后顺序,不能计入回测。 */
function assertNoSameBarTrades(trades: readonly BacktestTrade[]): void {
  const sameBar = trades.filter((trade) => trade.entryTime === trade.exitTime);
  if (sameBar.length === 0) return;
  throw actionError(
    'script-error',
    `策略有 ${sameBar.length} 笔在同一根 K 线内开平;1 小时 OHLC 无法确定盘中先后顺序,`
    + '回测不把这类成交计入结果。把离场放到下一根 K 线之后,或改用更细的周期。',
  );
}

/** 一次回测怎么算出来的:信号线模拟,还是策略脚本自己的券商账本。 */
type BacktestMode = 'signal' | 'strategy';

/** 两种算法共同的落盘形状(指标、净值、成交)。 */
interface Settlement {
  readonly mode: BacktestMode;
  readonly initialCash: number;
  readonly equity: BacktestEquityPoint[];
  readonly trades: BacktestTrade[];
  readonly metrics: BacktestMetrics;
}

/** 信号线路径:全仓进、全仓出,手续费 0。 */
function settleSignal(
  output: IndicatorOutput,
  range: readonly Bar[],
  spec: Spec,
): Settlement {
  const signal = signalOf(selectPlot(output.plots, spec.signalPlot), range.length);
  const { equity, trades } = simulate(range, signal, spec.cash);
  assertNoSameBarTrades(trades);
  return {
    mode: 'signal',
    initialCash: spec.cash,
    equity,
    trades,
    metrics: computeMetrics(equity, trades, spec.cash),
  };
}

/**
 * 策略路径:成交与净值都取引擎自己的券商账本,这里只做形状校验与取整。
 *
 * `spec.cash` 与 `strategy(initial_capital=…)` 都是「初始资金」,两处都给就是歧义:
 * 让它悄悄赢一个,报告里的收益基数就会和用户以为的那个不一样。
 * @param strategy - 引擎投影出来的策略结果。
 * @param range - 本次参与回测的 K 线(净值点必须与它逐根对齐)。
 * @param spec - 校验后的 `spec.json`。
 * @returns 与信号线路径同形状的结算结果。
 */
function settleStrategy(
  strategy: IndicatorStrategyResult,
  range: readonly Bar[],
  spec: Spec,
): Settlement {
  if (spec.cashExplicit) {
    throw badArgs(
      'spec.cash 与策略脚本的 initial_capital 冲突:策略回测的初始资金由 strategy() 声明决定,'
      + '去掉 spec.cash 再试',
    );
  }
  if (spec.signalPlot !== undefined) {
    throw badArgs(
      'spec.signalPlot 只用于指标脚本:策略脚本的成交由 strategy.* 决定,'
      + '去掉 signalPlot 再试',
    );
  }
  if (!Number.isFinite(strategy.initialCapital) || strategy.initialCapital <= 0) {
    throw actionError(
      'script-error',
      `策略的初始资金必须是正数,收到 ${strategy.initialCapital}`,
    );
  }
  if (strategy.equity.length !== range.length) {
    throw actionError(
      'script-error',
      `策略净值有 ${strategy.equity.length} 个点,但区间里有 ${range.length} 根 K 线`,
    );
  }
  const equity = strategy.equity.map((point, index) => {
    if (point.time !== (range[index] as Bar).time) {
      throw actionError(
        'script-error',
        `策略净值的第 ${index + 1} 个点与 K 线时间对不上(${point.time} ≠ ${(range[index] as Bar).time})`,
      );
    }
    if (!Number.isFinite(point.value)) {
      throw actionError('script-error', `策略净值的第 ${index + 1} 个点不是有限数`);
    }
    return { time: point.time, value: round(point.value) };
  });
  const trades = strategy.trades.map((trade) => ({
    entryTime: trade.entryTime,
    entryPrice: round(trade.entryPrice),
    exitTime: trade.exitTime,
    exitPrice: round(trade.exitPrice),
    // 带符号:正数做多,负数做空(与策略账本一致)。
    qty: round(trade.size),
    pnl: round(trade.profit),
  }));
  assertNoSameBarTrades(trades);
  return {
    mode: 'strategy',
    initialCash: strategy.initialCapital,
    equity,
    trades,
    metrics: computeMetrics(equity, trades, strategy.initialCapital, strategy.maxDrawdownPct),
  };
}

/** sha256 十六进制:脚本内容的指纹(同名不同内容能区分开)。 */
function hashOf(source: string): string {
  return createHash('sha256').update(source, 'utf8').digest('hex');
}

/** 同进程内的临时文件序号(跨进程由 pid 分开)。 */
let tempSequence = 0;

/** 同目录的唯一临时文件名(rename 必须同文件系统,不能放 os.tmpdir)。 */
function tempPathFor(target: string): string {
  tempSequence += 1;
  return join(
    dirname(target),
    `.${basename(target)}.${process.pid}.${tempSequence}.tmp`,
  );
}

/**
 * 尽力同步目录项(与文档存储同一套理由)。
 *
 * rename 之后目录项是否落盘由文件系统决定;不同步的话断电可能看到旧目录项。
 * 有的平台/文件系统直接拒绝同步目录,那种失败不改变已经完成的 rename,所以吞掉。
 */
async function syncDirectory(directory: string): Promise<void> {
  let handle: Awaited<ReturnType<typeof open>> | undefined;
  try {
    handle = await open(directory, 'r');
    await handle.sync();
  } catch {
    /* 见上:同步目录是尽力而为 */
  } finally {
    await handle?.close();
  }
}

/**
 * 原子写 `result.json`:临时文件 → fsync → rename → 尽力同步目录。
 *
 * 直接写目标文件会在中途失败时留下半份 JSON;而回测的输出是一次可重放的产物,
 * 半份的代价是「下一次读它的人以为回测失败了」。失败时临时文件必须删掉 ——
 * 否则目录里会堆起同名模式的垃圾,而它们看起来像结果。
 *
 * 进程在写与 rename 之间被杀(不是本次调用的失败)时,那个 `.tmp` 会留在目录里:
 * 内容不完整,也永远不会是 `result.json`;下一次运行用新序号,不会复用它。
 * 这是崩溃留下的现场,不是可复用的中间态。
 */
async function writeResultFile(target: string, body: unknown): Promise<void> {
  const text = `${JSON.stringify(body, null, 2)}\n`;
  const temp = tempPathFor(target);
  let moved = false;
  try {
    const handle = await open(temp, 'w');
    try {
      await handle.writeFile(text, 'utf8');
      await handle.sync();
    } finally {
      await handle.close();
    }
    await rename(temp, target);
    await syncDirectory(dirname(target));
    moved = true;
  } finally {
    if (!moved) await rm(temp, { force: true });
  }
}

/** 校验记录参数。 */
function readCommitArgs(raw: unknown): BacktestCommitArgs {
  if (!isRecord(raw)) throw badArgs('回测记录参数必须是对象:{ name, chart?, studyId? }');
  const name = raw.name;
  if (typeof name !== 'string' || !NAME_RE.test(name) || name === '.' || name === '..') {
    throw badArgs(`回测名必须是单段安全路径(只含字母/数字/点/下划线/连字符),收到:${JSON.stringify(name)}`);
  }
  const chart = raw.chart;
  if (chart !== undefined && (typeof chart !== 'string' || chart === '')) {
    throw badArgs(`chart 必须是非空 slug,收到:${JSON.stringify(chart)}`);
  }
  const studyId = raw.studyId;
  if (studyId !== undefined && (typeof studyId !== 'string' || studyId === '')) {
    throw badArgs(`studyId 必须是非空字符串,收到:${JSON.stringify(studyId)}`);
  }
  return {
    name,
    ...(chart === undefined ? {} : { chart }),
    ...(studyId === undefined ? {} : { studyId }),
  };
}

/** `result.json` 的形状。 */
interface ResultFile {
  readonly name: string;
  readonly mode: BacktestMode;
  readonly initialCash: number;
  readonly source: ReportSource;
  readonly scriptHash: string;
  readonly metrics: BacktestMetrics;
  readonly equity: readonly unknown[];
  readonly trades: readonly unknown[];
  readonly studyId?: string;
}

/** 读并校验一次已写出的 result.json。 */
async function readResultFile(path: string): Promise<ResultFile> {
  let text: string;
  try {
    text = await readFile(path, 'utf8');
  } catch (error) {
    throw badArgs(`读不到 result.json:${describeError(error)}`);
  }
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw badArgs('result.json 不是合法 JSON');
  }
  if (!isRecord(raw)) throw badArgs('result.json 必须是一个 JSON 对象');
  if (typeof raw.name !== 'string' || raw.name === '') throw badArgs('result.name 必须是非空字符串');
  if (raw.mode !== 'signal' && raw.mode !== 'strategy') throw badArgs('result.mode 只能是 signal 或 strategy');
  if (typeof raw.initialCash !== 'number' || !Number.isFinite(raw.initialCash)) {
    throw badArgs('result.initialCash 必须是有限数');
  }
  if (!isRecord(raw.source)) throw badArgs('result.source 必须是对象');
  if (typeof raw.scriptHash !== 'string' || raw.scriptHash === '') {
    throw badArgs('result.scriptHash 必须是非空字符串');
  }
  if (!isRecord(raw.metrics)) throw badArgs('result.metrics 必须是对象');
  return raw as unknown as ResultFile;
}

/** 报告追加的结论。 */
interface AppendOutcome {
  readonly appended: boolean;
  readonly report?: Report;
  readonly warning?: string;
}

/**
 * 把精简报告追加进 `chart.json.reports[]`(CAS:读 revision → 提交 → 撞车重读重试一次)。
 *
 * 追加失败**不算回测失败**:`result.json` 已经写出,而报告只是「让画布看见」的那一步。
 * 但失败必须说出来(`reportAppended:false` + warning),否则调用方会以为画布上有它。
 */
async function appendReport(store: DocumentStore, report: Report): Promise<AppendOutcome> {
  for (let attempt = 0; attempt < 2; attempt += 1) {
    let loaded: LoadResult;
    let committed: CommitResult;
    try {
      loaded = await store.load();
      if (!loaded.ok) {
        return { appended: false, warning: `报告未追加:${loaded.message}` };
      }
      const existing = loaded.doc.reports.find(
        (item) => item.id === report.id || item.name === report.name,
      );
      if (existing !== undefined) return { appended: true, report: existing };
      committed = await store.commit(
        { reports: [...loaded.doc.reports, report] },
        loaded.doc.revision,
      );
    } catch (error) {
      return { appended: false, warning: `报告未追加:${describeError(error)}` };
    }
    if (committed.ok) return { appended: true, report };
    if (committed.code !== 'stale-revision') {
      return { appended: false, warning: `报告未追加:${committed.message}` };
    }
  }
  return {
    appended: false,
    warning: '报告未追加:chart.json 一直被别的写入推进(stale-revision),result.json 已写出',
  };
}

/**
 * 造一个回测执行体。
 * @param deps - `{ root, indicatorEngines, documents }`。
 * @returns 回测。
 */
export function createBacktest(deps: BacktestDeps): Backtest {
  const store = createBacktestStore({
    file: join(deps.root, 'backtest.sqlite'),
    runsDir: join(deps.root, BACKTEST_DIR),
    ...(deps.warn === undefined ? {} : { warn: deps.warn }),
  });
  const stageWithTarget = async (raw: unknown): Promise<{
    readonly staged: StagedBacktest;
    readonly target: { slug: string; store: DocumentStore } | undefined;
  }> => {
    const args = readArgs(raw);
    /*
     * 目标图的解析放在跑引擎之前：指定了一个不存在的 slug 时，应该立刻
     * `bad-args`，而不是白跑一遍再告诉用户没地方写报告。
     */
    const target = await deps.documents(args.chart);
    if (target === undefined && args.chart !== undefined) {
      throw badArgs(`没有这张图:${args.chart}`);
    }
    const directory = join(deps.root, BACKTEST_DIR, args.name);
    const spec = await readSpec(join(directory, 'spec.json'));
    const from = args.from ?? spec.from;
    const to = args.to ?? spec.to;
    if (from !== undefined && to !== undefined && from > to) {
      throw badArgs(`数据范围为空:from(${from}) > to(${to})`);
    }
    const { bars, files } = await readData(
      join(directory, 'data'),
      `${BACKTEST_DIR}/${args.name}/data/`,
    );
    const range = sliceRange(sortedUnique(bars), from, to);
    if (range.length === 0) {
      throw badArgs(`数据范围为空:过滤后没有 bar(from=${from ?? '起点'}, to=${to ?? '终点'})`);
    }
    const engine = deps.indicatorEngines.get('pine');
    if (engine === undefined) {
      throw actionError('engine-missing', '没有注册 pine 引擎(安装 pine 引擎插件后重试)。');
    }
    const output = await runEngine(engine, spec.source, range, spec.inputs);
    if (output.strategy === undefined && args.requireStrategy === true) {
      throw badArgs('这个脚本没有 strategy() 声明:回测入口只接受策略脚本');
    }
    const settlement = output.strategy === undefined
      ? settleSignal(output, range, spec)
      : settleStrategy(output.strategy, range, spec);
    const { equity, trades, metrics } = settlement;
    // 有限性门在落盘之前:NaN/±Infinity 会被 JSON.stringify 写成 null,而 chart.json
    // 的文档校验会因此拒绝整份报告 —— 与其写一份坏结果,不如在这里说清楚。
    if (Object.values(metrics).some((value) => !Number.isFinite(value))) {
      throw badArgs(
        `回测指标不是有限数(${JSON.stringify(metrics)}):不写出会让文档失效的结果`,
      );
    }
    const scriptHash = hashOf(spec.source);
    const source: ReportSource = {
      file: files.join(','),
      rows: range.length,
      from: range[0]!.time,
      to: range[range.length - 1]!.time,
    };
    const resultPath = join(directory, 'result.json');
    await writeResultFile(resultPath, {
      name: args.name,
      mode: settlement.mode,
      initialCash: settlement.initialCash,
      source,
      scriptHash,
      metrics,
      equity,
      trades,
      ...(spec.studyId === undefined ? {} : { studyId: spec.studyId }),
    });
    store.record({
      name: args.name,
      ...(target === undefined ? {} : { chart: target.slug }),
      ...(spec.studyId === undefined ? {} : { studyId: spec.studyId }),
      mode: settlement.mode,
      status: 'staged',
      from: source.from,
      to: source.to,
      metrics,
      scriptHash,
      resultPath,
      reportAppended: false,
      createdAt: (deps.now ?? Date.now)(),
    });
    return {
      staged: {
        name: args.name,
        resultPath,
        mode: settlement.mode,
        metrics,
        scriptHash,
        ...(spec.studyId === undefined ? {} : { studyId: spec.studyId }),
        ...(target === undefined ? {} : { chart: target.slug }),
        warnings: output.warnings ?? [],
      },
      target,
    };
  };

  const commitWithTarget = async (
    raw: BacktestCommitArgs,
    target: { slug: string; store: DocumentStore } | undefined,
  ): Promise<BacktestCommitResult> => {
    const args = readCommitArgs(raw);
    const directory = join(deps.root, BACKTEST_DIR, args.name);
    const spec = await readSpec(join(directory, 'spec.json'));
    const result = await readResultFile(join(directory, 'result.json'));
    const studyId = args.studyId ?? spec.studyId;
    if (target !== undefined && studyId !== undefined) {
      const loaded = await target.store.load();
      if (!loaded.ok) throw badArgs(`读不到图文档:${loaded.message}`);
      if (!loaded.doc.studies.some((study) => study.id === studyId)) {
        throw badArgs(`图上没有这条指标:${studyId}`);
      }
    }
    if (target === undefined) {
      const report: Report = {
        id: `r_${args.name}`,
        name: args.name,
        ...(studyId === undefined ? {} : { studyId }),
        scriptHash: result.scriptHash,
        source: result.source,
        metrics: result.metrics,
        mode: result.mode,
        createdAt: (deps.now ?? Date.now)(),
      };
      store.markReportAppended(args.name, false, (deps.now ?? Date.now)());
      return {
        report,
        reportAppended: false,
        warning: '报告未追加:工作区里一张图都没有',
      };
    }
    const report: Report = {
      id: `r_${args.name}`,
      name: args.name,
      ...(studyId === undefined ? {} : { studyId }),
      scriptHash: result.scriptHash,
      source: result.source,
      metrics: result.metrics,
      mode: result.mode,
      createdAt: (deps.now ?? Date.now)(),
    };
    const append = await appendReport(target.store, report);
    store.markReportAppended(args.name, append.appended, (deps.now ?? Date.now)());
    return {
      report: append.report ?? report,
      reportAppended: append.appended,
      chart: target.slug,
      ...(append.warning === undefined ? {} : { warning: append.warning }),
    };
  };

  return {
    async stage(raw) {
      return (await stageWithTarget(raw)).staged;
    },
    async commit(raw) {
      const args = readCommitArgs(raw);
      const target = await deps.documents(args.chart);
      if (target === undefined && args.chart !== undefined) {
        throw badArgs(`没有这张图:${args.chart}`);
      }
      return commitWithTarget(args, target);
    },
    async run(raw) {
      const { staged, target } = await stageWithTarget(raw);
      const committed = await commitWithTarget({
        name: staged.name,
        ...(staged.chart === undefined ? {} : { chart: staged.chart }),
        ...(staged.studyId === undefined ? {} : { studyId: staged.studyId }),
      }, target);
      return {
        ...staged,
        reportAppended: committed.reportAppended,
        ...(committed.warning === undefined ? {} : { warning: committed.warning }),
      };
    },
    list(filter) {
      return store.list(filter);
    },
  };
}
