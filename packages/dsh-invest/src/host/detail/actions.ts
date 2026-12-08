/**
 * `detail.*` 宿主动作:让 agent 通过唯一的 `invest_action` 读标的详情。
 *
 * 详情数据本来就由 `ctx.detail 切面` 的 provider 提供,核心的 `DetailService`
 * 负责选源、缓存、单飞与错误归一。动作只是它的一层代理 —— 所以**不按 provider
 * 拆动作**:每加一个市场就让模型重新学一组名字,而回退顺序核心早就算好了。
 *
 * 两个动作:
 *  · `detail.read` 读一个 section(`news` / `announcements` / `profile`);
 *  · `detail.providers` 回答「谁覆盖这只标的 / 为什么是 not-covered」。
 *
 * ## 失败分档
 *
 * `not-covered` / `unavailable` 是**确定的答案**(没有源、或这个源在这个部署里
 * 不可用),所以返回业务拒绝,让工具层显示「未完成(code)」;`rate-limited` /
 * `upstream-error` 过一会儿可能就好了,抛 `data-unavailable`(可重试)。
 *
 * ## profile 先给目录
 *
 * 公司 F10 的正文常比工具结果的字符上限大。所以不传 `sectionIds` 时只回段落
 * 目录(id / title / kind),传了才回正文;这是 agent 侧的两段式读取,不是另一
 * 个动作 —— 目录与正文必须来自同一次 provider 读取。
 *
 * @module dsh-invest/host/detail/actions
 */

import {
  codedError,
  type InvestAction,
} from '../../shared/actions.ts';
import {
  type DetailProviderInfo,
  type DetailQuery,
  type DetailResponse,
  type DetailSection,
  type InvestDetailsCatalog,
  type NewsFeed,
  type NewsItem,
  type ProfileDocument,
} from '../../shared/detail.ts';
import {
  includeOf,
  optionalText,
  recordOf,
  requiredText,
} from '../actions/inputs.ts';
import type { ActionRegistry } from '../actions/registry.ts';
import type { DetailService } from './service.ts';

/** 动作会主动抛的失败码(封闭集合里的子集)。 */
type CodedFailure = 'bad-args' | 'data-unavailable';

/** 业务拒绝:调用成立、这个部署/这只标的没有数据。 */
interface BusinessFailure {
  readonly ok: false;
  readonly code: string;
  readonly message: string;
}

/** section。 */
function sectionOf(args: unknown): DetailSection {
  const value = recordOf(args)?.['section'];
  if (value === 'news' || value === 'announcements' || value === 'profile') return value;
  throw codedError('bad-args', 'section 必须是 news / announcements / profile 之一');
}

/** 界面语言;缺省中文(与面板一致)。 */
function localeOf(args: unknown): 'zh' | 'en' {
  const value = recordOf(args)?.['locale'];
  if (value === undefined) return 'zh';
  if (value === 'zh' || value === 'en') return value;
  throw codedError('bad-args', 'locale 只支持 zh / en');
}

/** news / announcements 的每页条数(1–50);缺省 10。 */
function limitOf(args: unknown): number {
  const value = recordOf(args)?.['limit'];
  if (value === undefined) return 10;
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 1 || value > 50) {
    throw codedError('bad-args', 'limit 必须是 1–50 的整数');
  }
  return value;
}

/** profile 要读正文的段落 id;缺省 = 只读目录。 */
function sectionIdsOf(args: unknown): string[] | undefined {
  const value = recordOf(args)?.['sectionIds'];
  if (value === undefined) return undefined;
  if (!Array.isArray(value) || value.length === 0) {
    throw codedError('bad-args', 'sectionIds 必须是非空字符串数组');
  }
  const ids: string[] = [];
  for (const entry of value) {
    if (typeof entry !== 'string' || entry.trim() === '') {
      throw codedError('bad-args', 'sectionIds 的每一项都必须是非空字符串');
    }
    const id = entry.trim();
    if (id.length > 64) throw codedError('bad-args', 'sectionIds 的单项不能超过 64 个字符');
    if (!ids.includes(id)) ids.push(id);
  }
  if (ids.length > 32) throw codedError('bad-args', 'sectionIds 一次最多 32 项');
  return ids;
}

/**
 * 失败响应 → 动作失败。
 *
 * 上游临时故障抛 `data-unavailable`(可重试);「没有这个源」与「这个源在这个
 * 部署里不可用」是确定的答案,回业务拒绝。
 * @param result - 详情读取的失败分支。
 * @returns 业务拒绝(抛错路径不返回)。
 */
function failureOf(result: Extract<DetailResponse<unknown>, { ok: false }>): BusinessFailure {
  if (result.code === 'rate-limited' || result.code === 'upstream-error') {
    throw codedError('data-unavailable', `${result.message}(详情的上游暂时取不到,稍后重试)`);
  }
  if (result.code === 'bad-args') throw codedError('bad-args', result.message);
  return { ok: false, code: result.code, message: result.message };
}

/**
 * 把 ProfileDocument 折成 agent 侧的两段式视图。
 *
 * 目录永远给(便宜、能回答「有哪些段」);正文只在被点名时给,避免一次把整份
 * F10 塞进上下文后被工具层截断成半段 JSON。
 * @param document - provider 返回的简况。
 * @param sectionIds - 要读正文的段落;undefined = 只要目录。
 * @returns 动作结果里的 `data`。
 */
function profileView(
  document: ProfileDocument,
  sectionIds: string[] | undefined,
): Record<string, unknown> {
  const outline = document.sections.map((section) => ({
    id: section.id,
    title: section.title,
    kind: section.kind,
  }));
  const base = {
    title: document.title,
    ...(document.subtitle === undefined ? {} : { subtitle: document.subtitle }),
    ...(document.updatedAt === undefined ? {} : { updatedAt: document.updatedAt }),
    ...(document.warnings === undefined ? {} : { warnings: document.warnings }),
    outline,
  };
  if (sectionIds === undefined) {
    return {
      ...base,
      hint: '这是段落目录;传 sectionIds(可多选)读正文。',
    };
  }
  const wanted = new Set(sectionIds);
  const sections = document.sections.filter((section) => wanted.has(section.id));
  const missing = sectionIds.filter((id) => !document.sections.some((section) => section.id === id));
  return {
    ...base,
    sections,
    ...(missing.length === 0 ? {} : { missing }),
  };
}

/**
 * 资讯/公告的默认视图:标题与来源是辨识信息,摘要是正文——按需 include。
 *
 * 服务返回的条数可能大于 `limit`(不是每个 provider 都支持 limit);这时只切到
 * `limit` 条并**丢掉 nextCursor** —— 拿原来那页的游标去翻会跳过被切掉的条目。
 * @param feed - provider 返回的一页。
 * @param include - 放大开关(目前只有 summary)。
 * @param limit - 本页最多几条。
 * @returns 可序列化的 data。
 */
function feedView(
  feed: NewsFeed,
  include: ReadonlySet<string>,
  limit: number,
): Record<string, unknown> {
  const items: Array<Record<string, unknown>> = feed.items.slice(0, limit).map((item: NewsItem) => ({
    id: item.id,
    title: item.title,
    source: item.source,
    publishedAt: item.publishedAt,
    ...(item.url === undefined ? {} : { url: item.url }),
    ...(item.kind === undefined ? {} : { kind: item.kind }),
    ...(include.has('summary') && item.summary !== undefined ? { summary: item.summary } : {}),
  }));
  const truncated = feed.items.length > items.length;
  return {
    items,
    returned: items.length,
    ...(truncated
      ? { truncated: true, moreInPage: feed.items.length - items.length }
      : feed.nextCursor === undefined ? {} : { nextCursor: feed.nextCursor }),
    ...(include.has('summary') ? {} : { hint: '摘要默认不带;要摘要加 include:["summary"]。' }),
  };
}

/**
 * 造两条详情动作。
 * @param service - 读取编排。
 * @param details - provider 注册表(只用于 `detail.providers`)。
 * @returns 动作定义。
 */
export function createDetailActions(
  service: DetailService,
  details: InvestDetailsCatalog,
): InvestAction[] {
  const read: InvestAction = {
    name: 'detail.read',
    side: 'host',
    title: '读一个标的的详情(资讯 / 公告 / 简况 / 盘口);简况先给段落目录,传 sectionIds 读正文',
    args: {
      type: 'object',
      required: ['venue', 'ticker', 'section'],
      properties: {
        venue: { type: 'string', description: '图表侧 venue(小写),如 tencent / eastmoney / binance / longbridge' },
        ticker: { type: 'string', description: '冒号后的代码原文,如 600519 / BTCUSDT / 700.HK' },
        section: { type: 'string', enum: ['news', 'announcements', 'profile'], description: 'news 资讯 / announcements 公告 / profile 简况' },
        locale: { type: 'string', enum: ['zh', 'en'], description: '标题与错误语言,缺省 zh' },
        limit: { type: 'integer', minimum: 1, maximum: 50, description: 'news / announcements 每页条数(1–50),默认 10' },
        cursor: { type: 'string', description: '翻页游标:上一次返回的 nextCursor' },
        include: {
          type: 'array',
          items: { type: 'string', enum: ['summary'] },
          description: 'summary = 每条附摘要(默认不带;摘要通常比标题长好几倍)',
        },
        sectionIds: {
          type: 'array', items: { type: 'string' }, minItems: 1, maxItems: 32,
          description: '仅 profile:要读正文的段落 id(见上一次返回的 outline);不传只回目录',
        },
      },
    },
    idempotency: 'pure',
    timeoutMs: 30_000,
    async run(args, context) {
      const venue = requiredText(args, 'venue');
      const ticker = requiredText(args, 'ticker');
      const section = sectionOf(args);
      const locale = localeOf(args);
      const limit = limitOf(args);
      const cursor = optionalText(args, 'cursor');
      const sectionIds = sectionIdsOf(args);
      const include = includeOf(args, ['summary']);
      const query: DetailQuery = {
        venue,
        ticker,
        locale,
        limit,
        ...(cursor === undefined ? {} : { cursor }),
      };
      const hints = {
        ...(context?.cwd === undefined ? {} : { cwd: context.cwd }),
        ...(context?.sessionId === undefined ? {} : { sessionId: context.sessionId }),
      };
      const result = await service.read(section, query, hints);
      if (!result.ok) return failureOf(result);
      if (section === 'profile') {
        return { ...result, data: profileView(result.data as ProfileDocument, sectionIds) };
      }
      return { ...result, data: feedView(result.data as NewsFeed, include, limit) };
    },
  };

  const providers: InvestAction = {
    name: 'detail.providers',
    side: 'host',
    title: '列出详情数据源;给 venue+ticker 时按 accepts 过滤并按优先级排序(回答「为什么没有资讯/简况/盘口」)',
    args: {
      type: 'object',
      properties: {
        venue: { type: 'string', description: '图表侧 venue(小写);与 ticker 一起给' },
        ticker: { type: 'string', description: '冒号后的代码原文;与 venue 一起给' },
      },
    },
    idempotency: 'pure',
    timeoutMs: 5_000,
    async run(args) {
      const venue = optionalText(args, 'venue');
      const ticker = optionalText(args, 'ticker');
      if ((venue === undefined) !== (ticker === undefined)) {
        throw codedError('bad-args', 'venue 与 ticker 要么都给,要么都不给');
      }
      const all = details.list();
      if (venue === undefined || ticker === undefined) return { providers: all };
      const byId = new Map<string, DetailProviderInfo>(all.map((info) => [info.id, info]));
      const matched = details
        .providers({ venue, ticker })
        .map((provider) => byId.get(provider.id))
        .filter((info): info is DetailProviderInfo => info !== undefined);
      return { venue, ticker, matched };
    },
  };

  return [read, providers];
}

/**
 * 把详情动作注册进宿主动作注册表。
 * @param registry - 宿主动作注册表。
 * @param service - 读取编排。
 * @param details - provider 注册表。
 * @returns 幂等 disposer。
 */
export function registerDetailActions(
  registry: ActionRegistry,
  service: DetailService,
  details: InvestDetailsCatalog,
): () => void {
  const disposers = [
    registry.describe('detail', '标的详情:detail.*;先 detail.providers 看这个标的支持哪些 section。'),
    ...createDetailActions(service, details).map((action) => registry.register(action)),
  ];
  return () => {
    for (const dispose of disposers.reverse()) {
      try {
        dispose();
      } catch {
        /* 已清理 */
      }
    }
  };
}
