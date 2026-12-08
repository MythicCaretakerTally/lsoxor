// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * TuShare 原始表格 → 场景的映射。
 *
 * @module tests/scene-adapt
 */

import { describe, expect, it } from 'vitest';
import {
  toCompanyFundamentalScene,
  toHolderCountScene,
  toLimitUpScene,
  toMarginScene,
} from '../src/host/scene-adapt.ts';

describe('toHolderCountScene', () => {
  it('按日期升序、把 holder_num 映射成 holderNum，并算环比', () => {
    expect(toHolderCountScene({
      ticker: '600519',
      rows: [
        { end_date: '20260630', holder_num: '124000' },
        { end_date: '20260930', holder_num: '120000' },
      ],
    })).toEqual({
      ticker: '600519',
      rows: [
        { date: '2026-06-30', holderNum: 124000 },
        { date: '2026-09-30', holderNum: 120000, changeRatio: (120000 - 124000) / 124000 * 100 },
      ],
    });
  });

  it('没有日期/户数的行丢掉；没有 ticker 时从 ts_code 取', () => {
    expect(toHolderCountScene({
      rows: [
        { ts_code: '600519.SH', ann_date: '20260930', holder_num: 120000 },
        { ann_date: '20260930' },
      ],
    })).toEqual({ ticker: '600519', rows: [{ date: '2026-09-30', holderNum: 120000 }] });
  });
});

describe('toMarginScene', () => {
  it('折成 {date, rows:[ticker,name,marginBalance,…]}，金额保持元', () => {
    expect(toMarginScene({
      rows: [
        { trade_date: '20261020', ts_code: '600519.SH', name: '贵州茅台', rzye: '9e9', rzmre: 200_000_000, rqye: 12_000_000 },
        { trade_date: '20261020', ts_code: '000001.SZ', name: '平安银行', rzye: 4_000_000_000 },
        // 没有名称或融资余额的行丢掉：缺列不许补 0。
        { trade_date: '20261020', ts_code: '300750.SZ' },
      ],
    })).toEqual({
      date: '2026-10-20',
      rows: [
        { ticker: '600519', name: '贵州茅台', marginBalance: 9_000_000_000, marginBuy: 200_000_000, shortBalance: 12_000_000 },
        { ticker: '000001', name: '平安银行', marginBalance: 4_000_000_000 },
      ],
    });
  });

  it('一行交易日都没有时抛错（不是编一个日期出来）', () => {
    expect(() => toMarginScene({ rows: [] })).toThrow(/交易日/u);
  });
});

describe('toLimitUpScene', () => {
  it('折成涨停池的行：连板数是数字、首封时间是原文、封单额是元', () => {
    expect(toLimitUpScene({
      rows: [
        {
          trade_date: '20261020', ts_code: '600519.SH', name: '贵州茅台', industry: '白酒',
          close: 1700, pct_chg: 10, limit_times: 3, first_time: '09:31:00', fd_amount: 1_200_000_000,
        },
      ],
    })).toEqual({
      date: '2026-10-20',
      rows: [{
        ticker: '600519',
        name: '贵州茅台',
        price: 1700,
        changePct: 10,
        streak: 3,
        time: '09:31:00',
        industry: '白酒',
        sealAmount: 1_200_000_000,
      }],
    });
  });

  it('空池是合法载荷：没有 date 字段，rows 为空', () => {
    expect(toLimitUpScene({ rows: [] })).toEqual({ rows: [] });
  });
});

describe('toCompanyFundamentalScene', () => {
  it('取最新交易日的一行，市值从万元折成元，分位留给主源', () => {
    expect(toCompanyFundamentalScene({
      ticker: '600519',
      rows: [
        { trade_date: '20261019', pe_ttm: 21.5, pb: 7.1, ps_ttm: 10.2, dv_ttm: 2.5, total_mv: 20_000_000, close: 1500 },
        { trade_date: '20261020', pe_ttm: 22.5, pb: 7.4, ps_ttm: 10.6, dv_ttm: 2.6, total_mv: 21_000_000, close: 1542 },
      ],
    })).toEqual({
      ticker: '600519',
      peTtm: 22.5,
      pb: 7.4,
      psTtm: 10.6,
      dividendYieldPercent: 2.6,
      marketCap: 210_000_000_000,
      price: 1542,
    });
  });

  it('空表只回标的（场景据此判空，不编数字）', () => {
    expect(toCompanyFundamentalScene({ ticker: '600519', rows: [] })).toEqual({ ticker: '600519' });
  });
});
