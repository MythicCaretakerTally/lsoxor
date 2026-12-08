// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 提供商配置的**可过 wire 形状**。
 *
 * 与 DSH 官方的 config form 同一条思路：provider 声明字段与读写实现，宿主只负责
 * 渲染表单、做形状校验、把写委托回去。区别是这里没有 schemastery —— 字段必须能
 * 安全地过 JSON，而且 secret 值**永远不返回**。
 *
 * @module dsh-invest/shared/provider-config
 */

import type { LocalizedText } from './locale.ts';

/** 字段控件类型。 */
export type ProviderConfigFieldKind = 'text' | 'secret' | 'boolean' | 'number' | 'select';

/** 一个 provider 配置字段。 */
export interface ProviderConfigField {
  readonly key: string;
  readonly label: LocalizedText;
  readonly kind: ProviderConfigFieldKind;
  readonly required?: boolean;
  readonly placeholder?: LocalizedText;
  /** secret 字段的启动环境引用名；界面据此显示「未保存也能从环境读到」。 */
  readonly env?: string;
  /** 一句话说明；显示在字段下方。 */
  readonly description?: LocalizedText;
  /** `kind: 'select'` 的取值。 */
  readonly options?: readonly { readonly value: string; readonly label: LocalizedText }[];
  readonly default?: string | number | boolean;
}

/** 一个 secret 字段的可用状态；只给状态与掩码。 */
export interface ProviderSecretState {
  readonly configured: boolean;
  /** 值的来源层（官方凭据域的 `file` / `env` / `project-env` …）。 */
  readonly source?: string;
  /** provider / 凭据域生成的掩码；绝不包含完整值。 */
  readonly masked?: string;
}

/** 一份 provider 配置的投影。 */
export interface ProviderConfigView {
  readonly id: string;
  /** 展示名；provider 自己给，核心不翻译。 */
  readonly label: LocalizedText;
  readonly description?: LocalizedText;
  /** 所属插件包名（诊断/分组用）。 */
  readonly plugin?: string;
  readonly fields: readonly ProviderConfigField[];
  /** 非 secret 字段的值；secret 字段只出现在 {@link secrets}。 */
  readonly values: Readonly<Record<string, string | number | boolean>>;
  /** secret 字段的状态（按字段 key）。 */
  readonly secrets: Readonly<Record<string, ProviderSecretState>>;
  /**
   * 是否已经配置过。
   *
   * 有 secret 字段时看这些字段；没有 secret 字段时看是否有非默认值。
   * 列表据此把「已配置」排在前面，并且不把几百个未配置的卡片一次画出来。
   */
  readonly configured: boolean;
  /** 后端是否接受写入；只读的 provider 也允许注册（例如只展示环境状态）。 */
  readonly writable: boolean;
}

/**
 * provider 的后端配置实现。
 *
 * `read()` 可以返回 secret 的完整值（provider 自己决定从哪读），但宿主投影成
 * {@link ProviderConfigView} 时会把 `kind: 'secret'` 的字段**移除**、只留状态。
 * 这样自定义面板与通用表单拿到的都是同一份安全视图。
 */
export interface ProviderConfigBackend {
  /** 稳定 id；同一份注册表里不能重复。 */
  readonly id: string;
  readonly label: LocalizedText;
  readonly description?: LocalizedText;
  /** 所属插件包名。 */
  readonly plugin?: string;
  readonly fields: readonly ProviderConfigField[];
  /**
   * 当前值；`undefined` / 不认识的键由宿主投影时丢掉。
   *
   * `workspaceRoot` 是本次读所属的工作区；用它查该工作区的 `.env`，省略时后端
   * 退回进程级默认根。宿主在动作/HTTP 两侧都会传，后端不该自己去猜 cwd。
   */
  read(workspaceRoot?: string): Promise<Readonly<Record<string, unknown>>>;
  /** 写回；返回写后的完整值（宿主会再投影一次）。`workspaceRoot` 同 {@link read}。 */
  write(values: Readonly<Record<string, unknown>>, workspaceRoot?: string): Promise<Readonly<Record<string, unknown>>>;
}

/** 客户端自定义面板拿到的 props（与通用表单同一份视图）。 */
export interface ProviderConfigPanelProps {
  readonly view: ProviderConfigView;
  /** 保存；返回投影后的新视图。 */
  readonly save: (values: Readonly<Record<string, string | number | boolean>>) => Promise<ProviderConfigView>;
  /** 重新读一次。 */
  readonly reload: () => void;
}

/** 客户端注册的自定义配置面板。 */
export interface ProviderConfigPanel {
  readonly id: string;
  /** React 组件；用 `unknown` 表示返回值，避免把 React 拖进 shared 类型。 */
  readonly component: (props: ProviderConfigPanelProps) => unknown;
}

/** 客户端面板注册表（与 `shared/registry` 同形的只读投影）。 */
export interface ProviderConfigPanelRegistry {
  register(panel: ProviderConfigPanel): () => void;
  get(id: string): ProviderConfigPanel | undefined;
  list(): readonly ProviderConfigPanel[];
  subscribe(listener: () => void): () => void;
}
