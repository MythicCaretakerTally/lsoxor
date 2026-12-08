// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 动态分组 text2sql 的双层哨兵：AST（node-sql-parser）+ 正则（shared.js 同款）。
 *
 * AST 层判断语句类型、单语句、表引用与 CTE；正则层在去掉注释/字符串后复检同一组
 * 规则。任一层拒绝即拒绝；执行侧另有 SQLite authorizer 兜底，写操作不可能漏过。
 *
 * @module dsh-invest/host/catalog/sqlsafe
 */

import { Parser, type AST, type Limit, type Select } from 'node-sql-parser/build/sqlite';

const parser = new Parser();
const SQLITE = { database: 'sqlite' } as const;

/** 只读 SQL 命中的表。 */
export const SCREEN_TABLE = 'screen_instrument';
/** 单次查询最多返回多少行。 */
export const SCREEN_MAX_ROWS = 2_000;
/** 注入给数据库的优化器提示时长（SQLite 忽略该注释；实际的护栏是行数与 authorizer）。 */
export const SCREEN_TIMEOUT_MS = 15_000;

/** 双层校验的结果。 */
export interface SqlValidation {
  readonly ok: boolean;
  readonly safeSql?: string;
  readonly tables?: readonly string[];
  readonly error?: string;
  /** 是否补/改写了 LIMIT。 */
  readonly limitInjected?: boolean;
  readonly originalLimit?: number;
}

/** 去掉注释；字符串字面量原样保留，输出与输入等长。 */
export function stripSqlComments(sql: string): string {
  let out = '';
  let i = 0;
  while (i < sql.length) {
    const char = sql[i]!;
    const next = sql[i + 1];
    if (char === '-' && next === '-') {
      while (i < sql.length && sql[i] !== '\n') { out += ' '; i += 1; }
      continue;
    }
    if (char === '#') {
      while (i < sql.length && sql[i] !== '\n') { out += ' '; i += 1; }
      continue;
    }
    if (char === '/' && next === '*') {
      out += '  ';
      i += 2;
      while (i < sql.length && !(sql[i] === '*' && sql[i + 1] === '/')) { out += ' '; i += 1; }
      out += '  ';
      i += 2;
      continue;
    }
    if (char === "'" || char === '"' || char === '`') {
      const quote = char;
      out += char;
      i += 1;
      while (i < sql.length) {
        const value = sql[i]!;
        if (value === '\\' && quote !== '`') {
          out += value;
          i += 1;
          if (i < sql.length) { out += sql[i]; i += 1; }
          continue;
        }
        out += value;
        i += 1;
        if (value === quote) {
          if (sql[i] === quote) { out += quote; i += 1; continue; }
          break;
        }
      }
      continue;
    }
    out += char;
    i += 1;
  }
  return out;
}

/** 把字符串字面量替换成等长空格；反引号标识符保留。 */
export function blankStrings(sql: string): string {
  let out = '';
  let i = 0;
  while (i < sql.length) {
    const char = sql[i]!;
    if (char === '`') {
      let end = i + 1;
      while (end < sql.length) {
        if (sql[end] === '`') {
          if (sql[end + 1] === '`') { end += 2; continue; }
          end += 1;
          break;
        }
        end += 1;
      }
      out += sql.slice(i, end);
      i = end;
      continue;
    }
    if (char === "'" || char === '"') {
      let end = i + 1;
      while (end < sql.length) {
        const value = sql[end];
        if (value === '\\') { end += 2; continue; }
        if (value === char) {
          if (sql[end + 1] === char) { end += 2; continue; }
          end += 1;
          break;
        }
        end += 1;
      }
      out += ' '.repeat(end - i);
      i = end;
      continue;
    }
    out += char;
    i += 1;
  }
  return out;
}

/** 语句分类（正则层）。 */
export function classifyStatement(sql: string): 'read' | 'write' | 'forbidden' | 'unknown' | 'empty' {
  const cleaned = stripSqlComments(sql).trim();
  if (cleaned === '') return 'empty';
  if (/^(select|show|describe|desc|explain)\b/i.test(cleaned)) return 'read';
  if (/^(insert|update|delete|replace)\b/i.test(cleaned)) return 'write';
  if (/^(drop|truncate|alter|create|rename|grant|revoke|lock|unlock|set|use|call|do|handler|load|start|stop|kill|purge|reset|flush|analyze|optimize|repair|check|attach|detach|pragma|vacuum)\b/i.test(cleaned)) {
    return 'forbidden';
  }
  return 'unknown';
}

/** 去掉注释与字符串后，除末尾分号外仍出现分号即多语句。 */
export function hasMultipleStatements(sql: string): boolean {
  const cleaned = blankStrings(stripSqlComments(sql)).trim();
  return cleaned.replace(/;+\s*$/, '').includes(';');
}

const TABLE_REF = /\b(from|join|update|into)\s+((?:`[^`]+`|[A-Za-z0-9_$]+)(?:\s*\.\s*(?:`[^`]+`|[A-Za-z0-9_$]+))*)/gi;

/** 正则层提取 FROM/JOIN/UPDATE/INTO 后的表名。 */
export function extractTableRefs(sql: string): string[] {
  const cleaned = blankStrings(stripSqlComments(sql));
  const names = new Set<string>();
  for (const match of cleaned.matchAll(TABLE_REF)) {
    const ref = (match[2] ?? '').replace(/\s+/g, '');
    if (/^`[^`]+`$/.test(ref)) {
      const table = ref.slice(1, -1).toLowerCase();
      if (table !== '') names.add(table);
      continue;
    }
    const parts = ref.split('.');
    const last = (parts[parts.length - 1] ?? '').replace(/^`|`$/g, '').toLowerCase();
    if (last !== '') names.add(last);
  }
  return [...names];
}

/** 正则层的表白名单复检。 */
export function checkTableAllowlistRegex(sql: string, allowlist: readonly string[]): boolean {
  if (allowlist.length === 0) return true;
  const allowed = new Set(allowlist.map((table) => table.replace(/`/g, '').toLowerCase()));
  return extractTableRefs(sql).every((table) => allowed.has(table));
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** AST 层：表引用（含 JOIN、子查询、UNION 的后续分支）。 */
function tablesOfAst(ast: AST | Select): string[] {
  const names = new Set<string>();
  const walk = (node: unknown): void => {
    if (!isRecord(node)) return;
    const from = node['from'];
    if (Array.isArray(from)) {
      for (const item of from) {
        if (!isRecord(item)) continue;
        if (typeof item['table'] === 'string') names.add(item['table'].toLowerCase());
        if (item['expr'] !== undefined) walk(item['expr']);
      }
    }
    const where = node['where'];
    if (where !== undefined) walk(where);
    const having = node['having'];
    if (having !== undefined) walk(having);
    const columns = node['columns'];
    if (Array.isArray(columns)) {
      for (const column of columns) {
        if (isRecord(column) && column['expr'] !== undefined) walk(column['expr']);
      }
    }
    const next = node['_next'];
    if (next !== undefined) walk(next);
  };
  walk(ast);
  return [...names];
}

function astOf(sql: string): AST {
  const parsed = parser.astify(sql, SQLITE);
  if (Array.isArray(parsed)) throw new Error('不允许一次执行多条 SQL 语句');
  return parsed;
}

/** 双层校验 + 安全改写。 */
export function validateAndPrepare(
  raw: string,
  options: { readonly allowlist?: readonly string[]; readonly maxRows?: number; readonly timeoutMs?: number } = {},
): SqlValidation {
  const allowlist = (options.allowlist ?? [SCREEN_TABLE]).map((table) => table.toLowerCase());
  const maxRows = options.maxRows ?? SCREEN_MAX_ROWS;
  const timeoutMs = options.timeoutMs ?? SCREEN_TIMEOUT_MS;
  const sql = raw.trim().replace(/^```(?:sql)?\s*/i, '').replace(/\s*```$/, '').trim();
  if (sql === '') return { ok: false, error: 'SQL 为空' };

  let ast: AST;
  try {
    ast = astOf(sql);
  } catch (error) {
    return { ok: false, error: error instanceof Error ? `SQL 语法无法解析，已拒绝执行：${error.message}` : 'SQL 语法无法解析，已拒绝执行' };
  }
  if (ast.type !== 'select') {
    return { ok: false, error: `只允许 SELECT 查询，收到 ${ast.type}` };
  }
  const select = ast as Select;
  if (Array.isArray(select.with) && select.with.length > 0) {
    return { ok: false, error: '不允许 WITH/CTE 查询' };
  }
  for (let node: Select | undefined = select; node !== undefined; node = node._next) {
    if (node.type !== 'select') {
      return { ok: false, error: `只允许 SELECT/UNION 查询，收到 ${String(node.type)}` };
    }
  }
  const tables = tablesOfAst(select);
  const denied = tables.filter((table) => !allowlist.includes(table));
  if (denied.length > 0) {
    return { ok: false, error: `查询涉及白名单外的表：${denied.join(', ')}` };
  }

  // 正则层复检：注释/字符串先剥掉，避免误判，也避免绕过。
  const stripped = stripSqlComments(sql);
  if (hasMultipleStatements(stripped)) return { ok: false, error: '不允许一次执行多条 SQL 语句' };
  if (classifyStatement(stripped) !== 'read') {
    return { ok: false, error: '正则层只接受 SELECT 查询' };
  }
  if (!checkTableAllowlistRegex(stripped, allowlist)) {
    return { ok: false, error: '正则层发现白名单外的表' };
  }
  // 宿主执行时不带参数；占位符只会把执行变成一条永远失败的查询。
  const blanked = blankStrings(stripped);
  if (blanked.includes('?') || /(?:^|[^A-Za-z0-9_])[:@$][A-Za-z_]/u.test(blanked)) {
    return { ok: false, error: '不允许 SQL 参数占位符' };
  }

  const current = select.limit;
  const currentValue = current?.value?.[0]?.value;
  const limitInjected = current === null || currentValue === undefined || currentValue > maxRows;
  if (limitInjected) {
    const limit: Limit = { seperator: '', value: [{ type: 'number', value: maxRows }] };
    select.limit = limit;
  }
  const safeSql = parser.sqlify(select, SQLITE);
  // SQLite 不读 MySQL 的优化器提示；保留它只为与上游行为一致，实际的护栏是 LIMIT 与 authorizer。
  const hinted = /\/\*\+/i.test(safeSql)
    ? safeSql
    : safeSql.replace(/^(\s*)(select\b)/i, `$1$2 /*+ MAX_EXECUTION_TIME(${String(timeoutMs)}) */`);
  return {
    ok: true,
    safeSql: hinted,
    tables,
    ...(limitInjected ? { limitInjected: true } : {}),
    ...(currentValue === undefined ? {} : { originalLimit: currentValue }),
  };
}
