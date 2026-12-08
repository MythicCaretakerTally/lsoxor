import { describe, expect, it } from 'vitest';
import {
  checkTableAllowlistRegex,
  classifyStatement,
  hasMultipleStatements,
  validateAndPrepare,
} from '../../../src/host/catalog/sqlsafe.ts';
import { CatalogScreenError, screenRowOf } from '../../../src/host/catalog/screen.ts';

describe('text2sql 的双层 SQL 校验', () => {
  it('SELECT 通过，补 LIMIT 2000 并注入执行时长提示', () => {
    const result = validateAndPrepare(
      "SELECT * FROM screen_instrument WHERE venue = 'binance' ORDER BY turnover DESC",
    );
    expect(result.ok).toBe(true);
    expect(result.tables).toEqual(['screen_instrument']);
    expect(result.safeSql).toContain('LIMIT 2000');
    expect(result.safeSql).toContain('MAX_EXECUTION_TIME(15000)');
  });

  it('已有更小的 LIMIT 不放大，超限的 LIMIT 收回到 2000', () => {
    const small = validateAndPrepare('SELECT * FROM screen_instrument LIMIT 20');
    expect(small.safeSql).toContain('LIMIT 20');
    expect(small.limitInjected).toBeUndefined();
    const big = validateAndPrepare('SELECT * FROM screen_instrument LIMIT 5000');
    expect(big.safeSql).toContain('LIMIT 2000');
    expect(big.limitInjected).toBe(true);
    expect(big.originalLimit).toBe(5000);
  });

  it('接受 UNION 与字符串里的关键字', () => {
    const union = validateAndPrepare(
      'SELECT * FROM screen_instrument UNION ALL SELECT * FROM screen_instrument',
    );
    expect(union.ok).toBe(true);
    const literal = validateAndPrepare(
      "SELECT * FROM screen_instrument WHERE name = 'delete from slot; drop table x'",
    );
    expect(literal.ok).toBe(true);
  });

  it('拒绝写操作、DDL、PRAGMA、ATTACH、多语句与 CTE', () => {
    for (const sql of [
      'DELETE FROM screen_instrument',
      'UPDATE screen_instrument SET price = 1',
      'INSERT INTO screen_instrument (ticker) VALUES (\'x\')',
      'DROP TABLE screen_instrument',
      'PRAGMA user_version',
      'ATTACH DATABASE \'x\' AS y',
      'SELECT * FROM screen_instrument; SELECT 1',
      'WITH x AS (SELECT * FROM screen_instrument) SELECT * FROM x',
    ]) {
      const result = validateAndPrepare(sql);
      expect(result.ok, sql).toBe(false);
    }
  });

  it('拒绝白名单外的表，包括 JOIN 与子查询', () => {
    for (const sql of [
      'SELECT * FROM slot',
      "SELECT * FROM screen_instrument JOIN slot ON 1 = 1",
      'SELECT * FROM (SELECT * FROM active_instrument)',
    ]) {
      const result = validateAndPrepare(sql);
      expect(result.ok, sql).toBe(false);
      expect(result.error).toMatch(/白名单|表/);
    }
  });

  it('拒绝参数占位符', () => {
    expect(validateAndPrepare('SELECT * FROM screen_instrument WHERE venue = ?').ok).toBe(false);
    expect(validateAndPrepare('SELECT * FROM screen_instrument WHERE venue = :venue').ok).toBe(false);
  });

  it('解析失败直接拒绝', () => {
    const result = validateAndPrepare('SELEC * FROM screen_instrument');
    expect(result.ok).toBe(false);
    expect(result.error).toContain('语法');
  });

  it('正则层独立识别多语句/非 SELECT/白名单外', () => {
    expect(hasMultipleStatements('SELECT 1; SELECT 2')).toBe(true);
    expect(hasMultipleStatements('SELECT 1;')).toBe(false);
    expect(hasMultipleStatements("SELECT ';' FROM screen_instrument")).toBe(false);
    expect(classifyStatement('DELETE FROM screen_instrument')).toBe('write');
    expect(checkTableAllowlistRegex(
      'SELECT * FROM screen_instrument JOIN slot ON 1 = 1',
      ['screen_instrument'],
    )).toBe(false);
  });
});

describe('text2sql 结果行映射', () => {
  it('结果必须带 venue/ticker', () => {
    expect(() => screenRowOf({ ticker: 'A' })).toThrow(CatalogScreenError);
    expect(screenRowOf({
      venue: 'sse', ticker: '510050', market: 'etf', asset_class: 'etf',
      name: '50ETF', price: 2.5, change_pct: -0.4, turnover: 10,
    })).toMatchObject({
      venue: 'sse', ticker: '510050', market: 'etf', name: '50ETF',
      assetClass: 'etf', price: 2.5, changePct: -0.4, turnover: 10,
    });
  });
});
