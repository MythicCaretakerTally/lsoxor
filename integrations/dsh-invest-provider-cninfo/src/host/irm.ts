// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 互动易（巨潮）的投资者问答。
 *
 * 两次请求：先用代码换公司 `secid`，再取问答列表。第二步的参数必须放在
 * **query string**（POST 但 body 为空），放 body 会 400 —— 这是上游的怪癖，
 * 不是我们的选择。
 *
 * 只折成渲染用的几行，不做分页：简况是一屏文档，不是列表页。
 *
 * @module dsh-invest-provider-cninfo/host/irm
 */

/** 上游一条问答。 */
export interface IrmRow {
  readonly date?: string;
  readonly question: string;
  readonly answer?: string;
}

/** 对象但不是数组。 */
function recordOf(value: unknown): Record<string, unknown> | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : undefined;
}

/** 非空字符串。 */
function textOf(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  return trimmed === '' ? undefined : trimmed;
}

/** 毫秒时间戳 → `YYYY-MM-DD`（按北京时间；只用于展示）。 */
export function dayOfStamp(value: unknown): string | undefined {
  if (typeof value !== 'number' || !Number.isFinite(value)) return undefined;
  const date = new Date(value + 8 * 60 * 60 * 1000);
  return date.toISOString().slice(0, 10);
}

/** 第一步响应：公司 `secid`。 */
export function parseIrmCompany(body: unknown): string | undefined {
  const root = recordOf(body);
  const list = Array.isArray(root?.['data']) ? root['data'] as readonly unknown[] : undefined;
  const first = list === undefined ? undefined : recordOf(list[0]);
  return textOf(first?.['secid']);
}

/**
 * 第二步响应：问答列表。
 *
 * `rows` 必须是数组（空数组 = 该公司近期没有问答）；字段缺失的行跳过 ——
 * 调用方据此返回 `not-covered`（没有问答）或 `upstream-error`（结构变了）。
 * @param body - 问答响应。
 * @param limit - 最多保留几条。
 * @returns 行；结构不符时 undefined。
 */
export function parseIrmRows(body: unknown, limit: number): IrmRow[] | undefined {
  const root = recordOf(body);
  const rows = root?.['rows'];
  if (!Array.isArray(rows)) return undefined;
  const out: IrmRow[] = [];
  for (const row of rows) {
    const record = recordOf(row);
    if (record === undefined) continue;
    const question = textOf(record['mainContent']);
    if (question === undefined) continue;
    out.push({
      ...(dayOfStamp(record['pubDate']) === undefined ? {} : { date: dayOfStamp(record['pubDate'])! }),
      question: strip(question),
      ...(textOf(record['attachedContent']) === undefined
        ? {}
        : { answer: strip(textOf(record['attachedContent'])!) }),
    });
    if (out.length >= limit) break;
  }
  return out;
}

/** 问答正文是富文本片段；面板是纯文本。 */
function strip(text: string): string {
  return text.replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();
}

/** 第二步的 query string（顺序与前端一致）。 */
export function irmQuery(code: string, secid: string, pageSize: number): string {
  const params = new URLSearchParams();
  params.set('_t', '1');
  params.set('stockcode', code);
  params.set('orgId', secid);
  params.set('pageSize', String(pageSize));
  params.set('pageNum', '1');
  params.set('keyWord', '');
  params.set('startDay', '');
  params.set('endDay', '');
  return params.toString();
}
