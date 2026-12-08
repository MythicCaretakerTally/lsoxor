// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * `quote.read` 宿主动作:按 venue/ticker 批量读行情。
 *
 * 走核心的 QuoteService(批量 quote 切面优先,缺批量的行回退到 ticker 聚合),
 * 因此动作只在后台执行,不需要画着本会话的页面。报价失败按 `data-unavailable`
 * 抛出:限速与上游故障都是过一会儿再试就有结果的。
 *
 * @module dsh-invest/host/quotes/actions
 */

import { codedError, type ActionRunContext, type InvestAction } from '../../shared/actions.ts';
import type { ActionRegistry } from '../../shared/actions/registry.ts';
import { instrumentRefKey } from '../../shared/invest/identity.ts';
import { isQuoteFieldId } from '../../shared/invest/quote.ts';
import type { WatchlistQuote } from '../../shared/watchlist.ts';
import { optionalInteger, optionalText, recordOf, stringsOf } from '../actions/inputs.ts';
import type { QuoteService } from './service.ts';

/** 一次最多读多少只:再多单条结果就装不下自己的渲染预算。 */
const TARGETS_MAX = 20;
/** 一次最多点名几个字段。 */
const FIELDS_MAX = 16;
/** 缓存时长上限(秒)。 */
const REFRESH_SEC_MAX = 300;

/** 动作的注入面。 */
export interface QuoteActionDeps {
  /** 把调用方会话的工作区解析成行情面要的根;省略 = 用全局设置。 */
  readonly workspaceOf?: (context?: ActionRunContext) => Promise<string | undefined>;
  /** 已注册的 venue;给了就把拼错的场所当场判成 `bad-args`。 */
  readonly venues?: () => readonly string[];
}

/** 一个结构化目标。 */
interface TargetView {
  readonly venue: string;
  readonly ticker: string;
  readonly market?: string;
}

/**
 * 读 `targets`。
 *
 * 去重按结构键,不去改大小写:报价面按结构对行,不反解 id。
 * @param args - 动作参数。
 * @returns 去重后的目标(保持请求顺序)。
 */
function targetsOf(args: unknown): TargetView[] {
  const value = recordOf(args)?.['targets'];
  if (!Array.isArray(value) || value.length === 0) {
    throw codedError('bad-args', 'targets 必须是非空数组,每项是 { venue, ticker, market? }');
  }
  if (value.length > TARGETS_MAX) {
    throw codedError('bad-args', `targets 一次最多 ${TARGETS_MAX} 项`);
  }
  const seen = new Set<string>();
  const targets: TargetView[] = [];
  for (const [index, entry] of value.entries()) {
    const record = recordOf(entry);
    if (record === undefined) {
      throw codedError('bad-args', `targets[${index}] 必须是 { venue, ticker, market? } 对象`);
    }
    const venue = optionalText(record, 'venue', 64);
    const ticker = optionalText(record, 'ticker', 128);
    if (venue === undefined || ticker === undefined) {
      throw codedError('bad-args', `targets[${index}] 需要非空 venue 与 ticker`);
    }
    const market = optionalText(record, 'market', 64);
    const target: TargetView = { venue, ticker, ...(market === undefined ? {} : { market }) };
    const key = instrumentRefKey(target);
    if (seen.has(key)) continue;
    seen.add(key);
    targets.push(target);
  }
  return targets;
}

/**
 * 读 `fields`;每项必须是合法的 quote 字段 id。
 * @param args - 动作参数。
 * @returns 字段列表;没给时 undefined(用基础字段)。
 */
function fieldsOf(args: unknown): string[] | undefined {
  const fields = stringsOf(args, 'fields', FIELDS_MAX);
  if (fields === undefined) return undefined;
  for (const field of fields) {
    if (!isQuoteFieldId(field)) {
      throw codedError('bad-args', `fields 里的 ${field} 不是合法字段 id(小写 kebab,可带 <plugin>: 前缀)`);
    }
  }
  return fields;
}

/**
 * 一行行情折成 agent 侧的形状。
 *
 * 不返回 `spark` / `fieldAsOf`:那是一整段序列与逐字段时间,读一次最新价用不上。
 * @param quote - 报价面的一行。
 * @param target - 请求里的同一个目标(用来补合法的 market)。
 * @returns 扁平的一行。
 */
function rowView(quote: WatchlistQuote, target: TargetView): Record<string, unknown> {
  return {
    venue: target.venue,
    ticker: target.ticker,
    ...(target.market === undefined ? {} : { market: target.market }),
    price: quote.price,
    prevClose: quote.prevClose,
    pct: quote.pct,
    chg: quote.chg,
    ...(quote.open === undefined ? {} : { open: quote.open }),
    ...(quote.high === undefined ? {} : { high: quote.high }),
    ...(quote.low === undefined ? {} : { low: quote.low }),
    ...(quote.volume === undefined ? {} : { volume: quote.volume }),
    ...(quote.amount === undefined ? {} : { amount: quote.amount }),
    ...(quote.turnover === undefined ? {} : { turnover: quote.turnover }),
    ...(quote.vr === undefined ? {} : { vr: quote.vr }),
    ...(quote.funding === undefined ? {} : { funding: quote.funding }),
    ...(quote.cells === undefined ? {} : { cells: quote.cells }),
    ...(quote.name === undefined ? {} : { name: quote.name }),
    providerId: quote.providerId,
    asOf: quote.asOf,
    fetchedAt: quote.fetchedAt,
    stale: quote.stale,
  };
}

/**
 * 造 `quote.*` 动作。
 * @param service - 报价面(只用到批量读)。
 * @param deps - 工作区解析与 venue 校验。
 * @returns 动作定义。
 */
export function createQuoteActions(
  service: Pick<QuoteService, 'readRows'>,
  deps: QuoteActionDeps = {},
): InvestAction[] {
  const known = (): ReadonlySet<string> => new Set(deps.venues?.() ?? []);
  const read: InvestAction = {
    name: 'quote.read',
    side: 'host',
    title: '批量读行情:最新价、前收、涨跌幅与成交;后台可用,不需要打开面板',
    args: {
      type: 'object',
      required: ['targets'],
      properties: {
        targets: {
          type: 'array',
          minItems: 1,
          maxItems: TARGETS_MAX,
          description: `要读的标的,一次最多 ${TARGETS_MAX} 项`,
          items: {
            type: 'object',
            required: ['venue', 'ticker'],
            properties: {
              venue: { type: 'string', description: '场所 id(小写),如 tencent / eastmoney / binance' },
              ticker: { type: 'string', description: '源侧代码原文,如 600519 / BTCUSDT / 700.HK' },
              market: { type: 'string', description: '规范市场键;同一 venue 多市场时给它,如 spot / linear-usdt / etf' },
            },
          },
        },
        fields: {
          type: 'array',
          items: { type: 'string' },
          maxItems: FIELDS_MAX,
          description: '额外要的字段 id(如 turnover / vr / funding / amount / volume);缺省基础字段',
        },
        refreshSec: {
          type: 'integer',
          minimum: 0,
          maximum: REFRESH_SEC_MAX,
          description: `批量快照的最短缓存秒数,缺省 5;最大 ${REFRESH_SEC_MAX}`,
        },
      },
    },
    returns: {
      type: 'object',
      required: ['quotes', 'missing'],
      properties: {
        quotes: {
          type: 'array',
          description: '按请求顺序的行情行;只剩这次真的取到的标的',
          items: {
            type: 'object',
            properties: {
              venue: { type: 'string' },
              ticker: { type: 'string' },
              market: { type: 'string', description: '请求里给了才有' },
              price: { type: 'number', description: '最新价' },
              prevClose: { type: 'number', description: '前收' },
              pct: { type: 'number', description: '涨跌幅(百分数,1.23 = +1.23%)' },
              chg: { type: 'number', description: '涨跌额' },
              open: { type: 'number' },
              high: { type: 'number' },
              low: { type: 'number' },
              volume: { type: 'number' },
              amount: { type: 'number', description: '成交额' },
              turnover: { type: 'number', description: '换手率(%);源没给时缺席' },
              vr: { type: 'number', description: '量比;源没给时缺席' },
              funding: { type: 'number', description: '资金费率(%);永续才有' },
              cells: { type: 'object', description: 'provider 声明的其它字段;缺席 = 不知道,不是 0' },
              name: { type: 'string', description: '行情源给的显示名;缺席时用目录里的名字' },
              providerId: { type: 'string', description: '实际供数的源' },
              asOf: { type: 'integer', description: '数据点时间(epoch ms)' },
              fetchedAt: { type: 'integer', description: '取数时间(epoch ms)' },
              stale: { type: 'boolean', description: '超出实时窗口' },
            },
          },
        },
        missing: {
          type: 'array',
          description: '没有取到报价的标的;覆盖问题用 catalog.slots / catalog.alternatives 查',
          items: {
            type: 'object',
            properties: {
              venue: { type: 'string' },
              ticker: { type: 'string' },
              market: { type: 'string' },
            },
          },
        },
        hint: { type: 'string', description: '有缺席标的时给下一步' },
      },
    },
    idempotency: 'pure',
    timeoutMs: 20_000,
    examples: [
      { targets: [{ venue: 'tencent', ticker: '600519' }] },
      {
        targets: [
          { venue: 'binance', ticker: 'BTCUSDT', market: 'spot' },
          { venue: 'tencent', ticker: '600519' },
        ],
        fields: ['amount', 'volume'],
      },
    ],
    errors: ['bad-args', 'data-unavailable'],
    links: ['chart.bars', 'detail.read', 'watchlist.add'],
    async run(args, context) {
      const targets = targetsOf(args);
      const fields = fieldsOf(args);
      const refreshSec = optionalInteger(args, 'refreshSec', 0, REFRESH_SEC_MAX);
      const venues = known();
      if (venues.size > 0) {
        for (const target of targets) {
          if (!venues.has(target.venue)) {
            throw codedError('bad-args', `没有 venue ${target.venue};用 catalog.slots 看可用的场所`);
          }
        }
      }
      const workspace = await deps.workspaceOf?.(context);
      const result = await service.readRows(targets, {
        ...(workspace === undefined ? {} : { workspace }),
        ...(fields === undefined ? {} : { fields }),
        ...(refreshSec === undefined ? {} : { refreshSec }),
      });
      if (!result.ok) {
        throw codedError(
          'data-unavailable',
          `${result.message};稍后重试,或换一个有报价的 venue(catalog.alternatives)`,
        );
      }
      const byKey = new Map(result.quotes.map((quote) => [quote.key, quote]));
      const quotes: Record<string, unknown>[] = [];
      const missing: TargetView[] = [];
      for (const target of targets) {
        const quote = byKey.get(instrumentRefKey(target));
        if (quote === undefined) missing.push(target);
        else quotes.push(rowView(quote, target));
      }
      return {
        quotes,
        missing,
        ...(missing.length === 0
          ? {}
          : { hint: '缺席的标的没有取到报价:先确认 venue/market 拼对了,再用 catalog.slots 看这个场所覆盖了什么。' }),
      };
    },
  };
  return [read];
}

/**
 * 把 `quote.*` 注册进宿主动作注册表。
 * @param registry - 宿主动作注册表。
 * @param service - 报价面。
 * @param deps - 工作区解析与 venue 校验。
 * @returns 幂等 disposer。
 */
export function registerQuoteActions(
  registry: ActionRegistry,
  service: Pick<QuoteService, 'readRows'>,
  deps: QuoteActionDeps = {},
): () => void {
  const disposers = [
    registry.describe('quote', '行情:quote.read 按 venue/ticker 批量读最新价与涨跌,后台可用。'),
    ...createQuoteActions(service, deps).map((action) => registry.register(action)),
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
