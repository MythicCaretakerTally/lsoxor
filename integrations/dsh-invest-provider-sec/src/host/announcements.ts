// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * SEC submissions 索引的解析：公告（`filings.recent`）与公司概况（顶层字段）。
 *
 * `filings.recent` 是**列式数组**（`accessionNumber` / `filingDate` / `form` /
 * `primaryDocument` / `primaryDocDescription` … 各一个等长数组），必须按数组下标
 * 对齐。旧申报在 `filings.files` 里，v1 只读 recent —— 面板要的是「最近披露」，
 * 而 files 是分片文件，得多打一次请求。
 *
 * 这里只做「上游 JSON → 纯数据」，错误分类与结果对象留给 `detail.ts`。
 *
 * @module dsh-invest-provider-sec/host/announcements
 */

import type { NewsItem } from 'dsh-invest';
import { ARCHIVES_BASE, NEWS_SOURCE, SUBMISSIONS_BASE } from '../shared/descriptor.ts';
import { arrayOf, dayOf, recordOf, textOf, textsOf } from './parse.ts';
import { cik10Of } from './tickers.ts';

/** 一条申报。 */
export interface FilingRow {
  readonly accession: string;
  /** `filingDate` 解析出的 epoch 毫秒（UTC 零点）。 */
  readonly filedAt: number;
  readonly form: string;
  /** 主文档相对路径；可能带 `xsl…/` 前缀，原样拼。 */
  readonly document?: string;
  readonly description?: string;
}

/** 公司概况（submissions 顶层字段）。 */
export interface CompanyOverview {
  readonly name: string;
  /** 10 位补零 CIK。 */
  readonly cik: string;
  readonly sicDescription?: string;
  readonly tickers: readonly string[];
  readonly exchanges: readonly string[];
  readonly fiscalYearEnd?: string;
  readonly stateOfIncorporation?: string;
  readonly category?: string;
  /** 最近一条申报的日期；没有申报记录时 undefined。 */
  readonly latestFiledAt?: number;
}

/**
 * 申报索引地址。
 * @param cik - 10 位 CIK。
 * @param base - 端点覆盖（测试/镜像）。
 * @returns `…/submissions/CIK0000320193.json`。
 */
export function submissionsUrl(cik: string, base: string = SUBMISSIONS_BASE): string {
  return `${base.replace(/\/+$/, '')}/CIK${cik}.json`;
}

/**
 * 归档地址里的 CIK：去掉前导零。
 *
 * 两种写法 SEC 都认（补零的会 301），但归档页的规范形式是裸数字。
 * @param cik - 10 位 CIK。
 * @returns 去掉前导零的 CIK。
 */
export function archiveCikOf(cik: string): string {
  return cik.replace(/^0+/, '') || '0';
}

/**
 * 申报原文地址。
 * @param cik - 10 位 CIK。
 * @param accession - `0000320193-26-000026`。
 * @param document - `primaryDocument`（可带 `xsl…/` 前缀）。
 * @param base - 归档根（测试/镜像）。
 * @returns `https://www.sec.gov/Archives/edgar/data/320193/000032019326000026/…`。
 */
export function archiveUrl(
  cik: string,
  accession: string,
  document: string,
  base: string = ARCHIVES_BASE,
): string {
  const accessionDashes = accession.replace(/-/g, '');
  const path = document.replace(/^\/+/, '');
  return `${base.replace(/\/+$/, '')}/${archiveCikOf(cik)}/${accessionDashes}/${path}`;
}

/**
 * 解析 `filings.recent` 的列式申报表。
 *
 * 三个必需列（accession / filingDate / form）长度不一致就是形状变了，返回
 * undefined 而不是悄悄截断；缺日期或日期的行丢掉（不编时间）。
 * @param body - submissions 响应体。
 * @returns 申报行（上游顺序 = 新到旧）；结构不符时 undefined。
 */
export function parseRecentFilings(body: unknown): readonly FilingRow[] | undefined {
  const root = recordOf(body);
  const recent = recordOf(recordOf(root?.['filings'])?.['recent']);
  if (recent === undefined) return undefined;

  const accessions = arrayOf(recent['accessionNumber']);
  const dates = arrayOf(recent['filingDate']);
  const forms = arrayOf(recent['form']);
  if (accessions === undefined || dates === undefined || forms === undefined) return undefined;
  if (dates.length !== accessions.length || forms.length !== accessions.length) return undefined;

  const documents = arrayOf(recent['primaryDocument']);
  const descriptions = arrayOf(recent['primaryDocDescription']);

  const rows: FilingRow[] = [];
  for (let index = 0; index < accessions.length; index += 1) {
    const accession = textOf(accessions[index]);
    const filingDate = textOf(dates[index]);
    const form = textOf(forms[index]);
    if (accession === undefined || filingDate === undefined || form === undefined) continue;
    const filedAt = Date.parse(`${filingDate}T00:00:00Z`);
    if (Number.isNaN(filedAt)) continue;
    const document = textOf(documents?.[index]);
    const description = textOf(descriptions?.[index]);
    rows.push({
      accession,
      filedAt,
      form,
      ...(document === undefined ? {} : { document }),
      ...(description === undefined ? {} : { description }),
    });
  }
  return rows;
}

/**
 * 折一条 `NewsItem`。
 *
 * 标题是 `<form> · <primaryDocDescription>`；描述为空时只留 form。
 * @param row - 申报行。
 * @param cik - 10 位 CIK（拼归档地址）。
 * @param base - 归档根（测试/镜像）。
 * @returns 面板用的条目。
 */
export function toNewsItem(row: FilingRow, cik: string, base: string = ARCHIVES_BASE): NewsItem {
  const title = row.description === undefined ? row.form : `${row.form} · ${row.description}`;
  const url = row.document === undefined
    ? undefined
    : archiveUrl(cik, row.accession, row.document, base);
  return {
    id: row.accession,
    title,
    source: NEWS_SOURCE,
    publishedAt: row.filedAt,
    kind: 'announcement',
    ...(url === undefined ? {} : { url }),
  };
}

/**
 * 解析公司概况。
 *
 * 只取 submissions 的顶层字段；内部人交易（Form 4 索引）与 13F 不做 —— 上游
 * 没有聚合好的持仓视图（见 ROADMAP §4.7 坑 ③）。
 * @param body - submissions 响应体。
 * @returns 概况；缺公司名或 CIK 时 undefined（形状变了）。
 */
export function parseOverview(body: unknown): CompanyOverview | undefined {
  const root = recordOf(body);
  if (root === undefined) return undefined;
  const name = textOf(root['name']);
  const cik = cik10Of(root['cik']);
  if (name === undefined || cik === undefined) return undefined;

  const sicDescription = textOf(root['sicDescription']);
  const fiscalYearEnd = textOf(root['fiscalYearEnd']);
  const stateOfIncorporation = textOf(root['stateOfIncorporation']);
  const category = textOf(root['category']);
  const latest = dayOf(arrayOf(recordOf(recordOf(root['filings'])?.['recent'])?.['filingDate'])?.[0]);
  const latestFiledAt = latest === undefined ? undefined : Date.parse(`${latest}T00:00:00Z`);

  return {
    name,
    cik,
    tickers: textsOf(root['tickers']),
    exchanges: textsOf(root['exchanges']),
    ...(sicDescription === undefined ? {} : { sicDescription }),
    ...(fiscalYearEnd === undefined ? {} : { fiscalYearEnd }),
    ...(stateOfIncorporation === undefined ? {} : { stateOfIncorporation }),
    ...(category === undefined ? {} : { category }),
    ...(latestFiledAt === undefined || Number.isNaN(latestFiledAt) ? {} : { latestFiledAt }),
  };
}
