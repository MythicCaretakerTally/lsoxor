// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 设置面（数据源 / 代理）的 agent 动作。
 *
 * 为什么单独一个文件、而不是塞进 `trading/actions.ts`：设置属于**工作区配置**，
 * 交易属于**工作区账本**，两者共用的只有「按调用方工作区解析」这条规则。混在
 * 一起会让 `trading/actions` 依赖 `InvestRuntime`，而交易层不该知道行情缓存怎么造。
 *
 * @module dsh-invest/host/actions/settings
 */

import type { ActionRunContext } from '../../shared/actions.ts';
import type { ActionRegistry } from '../../shared/actions/registry.ts';
import type { PluginSourceInfo } from '../../shared/sources.ts';
import { BUILTIN_SOURCES } from '../../shared/sources.ts';
import type { InvestRuntime } from '../settings/runtime.ts';
import type { WorkspaceHints } from '../workspace.ts';
import type { ProviderConfigRegistry } from '../invest/provider-config.ts';
import { projectProviderConfig, writeProviderConfig } from '../invest/provider-config-routes.ts';
import { optionalEnum, optionalInteger, optionalText } from './inputs.ts';

/** 注册选项。 */
export interface SettingsActionsOptions {
  /**
   * 插件注册的数据源（`ctx.invest`）。
   *
   * 做成回调而不是数组:插件可以在 apply 之后才注册,拿一份快照就会把晚到的源
   * 永久漏掉。清单只用于「告诉 agent 有哪些 venue 可选」,不参与取数。
   */
  readonly pluginSources?: () => readonly Omit<PluginSourceInfo, 'venue'>[];
  /** provider 注册的配置；有它才注册 `provider.*` 动作。 */
  readonly providerConfigs?: ProviderConfigRegistry;
  /**
   * 把动作的会话线索解析成工作区根（与图表/设置同一个解析器）。
   *
   * provider 配置的「已配置」要读该工作区的 `.env`；拿不到这个根就只能回退到
   * 进程 cwd，而在桌面端 cwd 是 profile 目录 —— 用户仓库里的 `.env` 会被漏掉。
   */
  readonly workspaceRoot?: (hints: WorkspaceHints) => Promise<string>;
}

/** 会话线索 → 工作区解析入参。 */
function hintsOf(context: ActionRunContext | undefined): { cwd?: string; sessionId?: string } {
  return {
    ...(context?.cwd === undefined ? {} : { cwd: context.cwd }),
    ...(context?.sessionId === undefined ? {} : { sessionId: context.sessionId }),
  };
}

/**
 * 注册设置动作。
 * @param registry - 宿主动作注册表。
 * @param runtime - 设置/行情运行时。
 * @param options - 插件数据源清单（可选）。
 * @returns 幂等 disposer。
 */
export function registerSettingsActions(
  registry: ActionRegistry,
  runtime: InvestRuntime,
  options: SettingsActionsOptions = {},
): () => void {
  const disposers: Array<() => void> = [];
  disposers.push(registry.describe(
    'settings',
    '设置与凭据:settings.* / source.* / provider.* / update.check;provider.configure 的 secret 只写不读。',
  ));
  const add = (action: Parameters<ActionRegistry['register']>[0]): void => {
    disposers.push(registry.register(action));
  };

  /*
   * 过滤参数不是「锦上添花」:一个插件可以注册上百条长尾源(ccxt 一次发现就把
   * ~100 个交易所全登记进来),而工具结果在渲染层有字符上限 —— 「全部列出」既
   * 撑上下文,又把按 id 排在字母表尾部的源截掉(表现是「tencent 好像没注册」)。
   * 于是这一条动作只回答**被问到的那一截**。
   */
  add({
    name: 'source.list', side: 'host', title: '列出可选的数据源(分页;默认 20 条 + 总数,用 query/marketType 收窄)', idempotency: 'pure',
    args: {
      type: 'object',
      properties: {
        /** id / 双语 label 的子串匹配(大小写不敏感)。 */
        query: { type: 'string' },
        /** 只要这一类资产(`crypto` / `equity` / `etf` …)。 */
        assetClass: { type: 'string' },
        /** 只要这一种市场(`spot` / `perp` / `stock` …)。 */
        marketType: { type: 'string' },
        /** true 只看核心内置源,false 只看插件源。 */
        builtin: { type: 'boolean' },
        limit: { type: 'integer', minimum: 1, description: '每页条数,默认 20,最大 200' },
        offset: { type: 'integer', minimum: 0 },
      },
    },
    returns: {
      type: 'object',
      required: ['total', 'sources'],
      properties: {
        total: { type: 'integer', description: '过滤后的数据源总数' },
        offset: { type: 'integer' },
        limit: { type: 'integer' },
        counts: {
          type: 'object',
          description: '全量(不受分页影响)的分布,用来决定往哪类收窄',
          properties: {
            builtin: { type: 'integer' },
            plugin: { type: 'integer' },
            byAssetClass: { type: 'object' },
            byMarketType: { type: 'object' },
          },
        },
        sources: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              id: { type: 'string' },
              label: { type: 'object', description: '{zh,en}' },
              builtin: { type: 'boolean' },
              assetClass: { type: 'string' },
              marketType: { type: 'string' },
            },
          },
        },
        nextOffset: { type: 'integer', description: '还有下一页时给下一次的 offset' },
        hint: { type: 'string' },
      },
    },
    examples: [{ query: 'tencent' }, { marketType: 'spot' }, { assetClass: 'crypto', limit: 50 }],
    run: async (args) => {
      const value = (args ?? {}) as {
        query?: unknown; assetClass?: unknown; marketType?: unknown; builtin?: unknown;
        limit?: unknown; offset?: unknown;
      };
      const needle = typeof value.query === 'string' ? value.query.trim().toLowerCase() : '';
      const assetClass = typeof value.assetClass === 'string' ? value.assetClass : undefined;
      const marketType = typeof value.marketType === 'string' ? value.marketType : undefined;
      const builtin = typeof value.builtin === 'boolean' ? value.builtin : undefined;
      const limit = optionalInteger(args, 'limit', 1, 200) ?? 20;
      const offset = optionalInteger(args, 'offset', 0, 100_000) ?? 0;
      const plugin = options.pluginSources?.() ?? [];
      // 内置在前、插件在后:与设置页的分组顺序一致,agent 读到的顺序和人看到的一样。
      const all = [...BUILTIN_SOURCES, ...plugin];
      const bump = (counts: Record<string, number>, key: string | undefined): void => {
        if (key === undefined) return;
        counts[key] = (counts[key] ?? 0) + 1;
      };
      const byAssetClass: Record<string, number> = {};
      const byMarketType: Record<string, number> = {};
      for (const source of all) {
        bump(byAssetClass, source.assetClass);
        bump(byMarketType, source.marketType);
      }
      const filtered = all.filter((source) => {
        if (builtin !== undefined && (source.builtin === true) !== builtin) return false;
        // 未声明类别的源不匹配任何具体类别 —— 缺字段不伪造,也不能被当成「全都算」。
        if (assetClass !== undefined && source.assetClass !== assetClass) return false;
        if (marketType !== undefined && source.marketType !== marketType) return false;
        if (needle === '') return true;
        return source.id.toLowerCase().includes(needle)
          || source.label.zh.toLowerCase().includes(needle)
          || source.label.en.toLowerCase().includes(needle);
      });
      const page = filtered.slice(offset, offset + limit);
      const next = offset + page.length;
      return {
        total: filtered.length,
        offset,
        limit,
        counts: {
          builtin: all.filter((source) => source.builtin === true).length,
          plugin: all.filter((source) => source.builtin !== true).length,
          byAssetClass,
          byMarketType,
        },
        sources: page.map((source) => ({
          id: source.id, label: source.label, builtin: source.builtin === true,
          ...(source.assetClass === undefined ? {} : { assetClass: source.assetClass }),
          ...(source.marketType === undefined ? {} : { marketType: source.marketType }),
        })),
        ...(next < filtered.length ? { nextOffset: next } : {}),
        ...(next < filtered.length || filtered.length === 0
          ? { hint: filtered.length === 0
            ? '没有匹配的数据源;换 query,或先不带条件看 counts 里的类别分布。'
            : `还有 ${filtered.length - next} 条;用 query / assetClass / marketType 收窄,或带 offset 翻页。` }
          : {}),
      };
    },
  });

  /*
   * 数据源的单点开关。`settings.set` 已经能写，但 agent 要改「这一个源」时不该
   * 拼一份整表（拼错一次就把别的源关了）。这条是它真正会用的那个动作。
   */
  add({
    name: 'source.configure', side: 'host', title: '启用/停用一个数据源', idempotency: 'mutable',
    args: {
      type: 'object', required: ['id'],
      properties: {
        id: { type: 'string' }, enabled: { type: 'boolean' },
        /** 只对内置源有意义。 */
        baseUrl: { type: 'string' },
        /** 只对自定义源有意义（内置源用它取数会拼错地址）。 */
        urlTemplate: { type: 'string' },
      },
    },
    run: async (args, context) => {
      const value = args as { id: string; enabled?: boolean; baseUrl?: string; urlTemplate?: string };
      const current = await runtime.read(hintsOf(context));
      const builtin = current.builtins.find((item) => item.id === value.id);
      const custom = current.custom.find((item) => item.id === value.id);
      if (builtin === undefined && custom === undefined) throw new Error(`unknown source: ${value.id}`);
      /*
       * 内置与自定义是两张表，但「改这一行」是同一件事：一个 apply，两份 patch。
       * 地址字段不同（内置是 baseUrl，自定义是 urlTemplate），把它们混成一个字段
       * 会让改自定义源的地址变成静默 no-op —— normalizeCustom 会把它丢掉。
       */
      const enabled = value.enabled === undefined ? {} : { enabled: value.enabled };
      const apply = <T extends { readonly id: string }>(items: readonly T[], patch: Record<string, unknown>): T[] =>
        Object.keys(patch).length === 0 ? [...items] : items.map((item) => (item.id === value.id ? { ...item, ...patch } : item));
      const next = {
        ...current,
        builtins: apply(current.builtins, { ...enabled, ...(value.baseUrl === undefined ? {} : { baseUrl: value.baseUrl }) }),
        custom: apply(current.custom, { ...enabled, ...(value.urlTemplate === undefined ? {} : { urlTemplate: value.urlTemplate }) }),
      };
      const saved = await runtime.write(next, hintsOf(context));
      const savedBuiltin = saved.builtins.find((item) => item.id === value.id);
      const savedCustom = saved.custom.find((item) => item.id === value.id);
      return {
        settings: saved,
        source: savedBuiltin ?? savedCustom,
      };
    },
  });
  add({
    name: 'update.check', side: 'host', title: '检查投资插件（提供首页的 bundle）是否有新版本', idempotency: 'pure',
    args: {
      type: 'object',
      properties: {
        /** 跳过 24h 缓存。agent 与界面走同一条检查路径，只是也能要一份新的。 */
        force: { type: 'boolean' },
      },
    },
    /*
     * 界面上那两个入口（首页按钮 / 设置→关于）的等价物。它不改任何状态，但**是**
     * 一个只在按钮里的能力 —— 用户问「你是不是最新版」时，agent 不该只能让他自己去点。
     * 答案里带 bundle 名与已装/可装版本，不再拿核心版本号去和 GitHub tag 比。
     */
    run: async (args, context) => runtime.updateCheck(hintsOf(context), {
      force: (args as { force?: unknown } | undefined)?.force === true,
    }),
  });
  add({
    name: 'settings.get', side: 'host', title: '读当前工作区的设置（数据源/代理）', idempotency: 'pure',
    args: { type: 'object' },
    run: async (_args, context) => runtime.read(hintsOf(context)),
  });
  add({
    name: 'settings.set', side: 'host', title: '写设置（整份规整后落盘）', idempotency: 'mutable',
    args: {
      type: 'object', required: ['settings'],
      properties: {
        /**
         * 与 `GET /settings` 的形状一致。非法值会被 `normalizeSettings` 退回默认，
         * 而不是报错 —— 设置存储的契约是「永不抛错」。
         */
        settings: { type: 'object' },
      },
    },
    /*
     * 先读一次再合并：`write` 是**整份**规整，直接传半个对象会把没提到的字段
     * 打回出厂值。agent 改一项时不该顺手清掉用户刚配的代理。
     */
    run: async (args, context) => {
      const patch = (args as { settings: Record<string, unknown> }).settings;
      const current = await runtime.read(hintsOf(context));
      return runtime.write({ ...current, ...patch }, hintsOf(context));
    },
  });

  /*
   * provider 配置：与设置页同一份注册表、同一份安全投影。`provider.configure`
   * 让 agent 改 provider 的 KEY/参数时不必让用户先点开界面；secret 值不会被
   * `provider.list` 回读（只有 configured / masked）。
   *
   * 两条动作都按**调用方工作区**解析：读的是该工作区 `.env`，写仍进全局凭据域。
   * 不传根的话会退回进程 cwd，桌面端就看不到用户打开的那个仓库。
   */
  if (options.providerConfigs !== undefined) {
    const registry = options.providerConfigs;
    add({
      name: 'provider.list',
      side: 'host',
      title: '列出 provider 配置(默认只给 id/label/是否已配置;字段与值用 id 或 detail:"full")',
      idempotency: 'pure',
      args: {
        type: 'object',
        properties: {
          id: { type: 'string', description: '只看这一个 provider(完整字段、值、脱敏后的 secret 状态)' },
          query: { type: 'string', description: '按 id / 双语名 / 插件名子串过滤' },
          limit: { type: 'integer', minimum: 1, description: '每页条数,默认 20,最大 100' },
          offset: { type: 'integer', minimum: 0 },
          detail: { type: 'string', enum: ['compact', 'full'], description: 'full = 整页完整字段' },
        },
      },
      returns: {
        type: 'object',
        required: ['providers', 'errors', 'revision'],
        properties: {
          providers: { type: 'array', items: { type: 'object' } },
          total: { type: 'integer' },
          counts: {
            type: 'object',
            properties: {
              total: { type: 'integer' },
              configured: { type: 'integer' },
            },
          },
          errors: { type: 'array', items: { type: 'object' } },
          revision: { type: 'integer' },
          nextOffset: { type: 'integer' },
        },
      },
      examples: [{}, { id: 'lixinger' }, { query: 'binance', detail: 'full' }],
      run: async (args, context) => {
        const workspaceRoot = await options.workspaceRoot?.(hintsOf(context));
        const id = optionalText(args, 'id');
        const query = optionalText(args, 'query')?.toLowerCase();
        const limit = optionalInteger(args, 'limit', 1, 100) ?? 20;
        const offset = optionalInteger(args, 'offset', 0, 100_000) ?? 0;
        const detail = optionalEnum(args, 'detail', ['compact', 'full'] as const);
        const errors: Array<{ id: string; message: string }> = [];
        const full: unknown[] = [];
        for (const backend of registry.list()) {
          try {
            full.push(await projectProviderConfig(backend, workspaceRoot));
          } catch (error) {
            errors.push({ id: backend.id, message: error instanceof Error ? error.message : String(error) });
          }
        }
        const providerIdOf = (entry: unknown): string => String((entry as { id?: unknown }).id ?? '');
        const matched = id === undefined
          ? full
          : full.filter((entry) => providerIdOf(entry) === id);
        const filtered = query === undefined || query === ''
          ? matched
          : matched.filter((entry) => {
            const view = entry as {
              id: string; plugin?: string; label?: { zh?: string; en?: string };
            };
            return [view.id, view.plugin ?? '', view.label?.zh ?? '', view.label?.en ?? '']
              .some((text) => text.toLowerCase().includes(query));
          });
        const page = filtered.slice(offset, offset + limit);
        const isFull = detail === 'full' || id !== undefined;
        const rows = isFull ? page : page.map((entry) => {
          const view = entry as {
            id: string; label: { zh: string; en: string }; plugin?: string;
            configured: boolean; writable?: boolean;
          };
          return {
            id: view.id,
            label: view.label,
            configured: view.configured,
            ...(view.plugin === undefined ? {} : { plugin: view.plugin }),
            ...(view.writable === undefined ? {} : { writable: view.writable }),
          };
        });
        const next = offset + page.length;
        return {
          providers: rows,
          total: filtered.length,
          counts: {
            total: full.length,
            configured: full.filter((entry) => (entry as { configured?: unknown }).configured === true).length,
          },
          errors,
          revision: registry.revision(),
          ...(next < filtered.length ? { nextOffset: next } : {}),
        };
      },
    });
    add({
      name: 'provider.configure', side: 'host', title: '写一个 provider 的配置（含 API Key）', idempotency: 'mutable',
      args: {
        type: 'object', required: ['id', 'values'],
        properties: {
          id: { type: 'string' },
          /**
           * 字段名来自 `provider.list`。secret 留空 = 不改；非空值写入 provider
           * 自己的后端（默认是官方凭据域）。
           */
          values: { type: 'object' },
        },
      },
      run: async (args, context) => {
        const value = args as { id: string; values: Record<string, unknown> };
        const workspaceRoot = await options.workspaceRoot?.(hintsOf(context));
        return await writeProviderConfig(registry, value.id, value.values, workspaceRoot);
      },
    });
  }

  return () => {
    for (const dispose of disposers) dispose();
  };
}
