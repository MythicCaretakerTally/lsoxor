// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 宿主替身:cordis 语义的最小忠实实现 + 席位账本 + 语言 + 设置表单。
 *
 * ## 为什么要有它,而不是几个 `vi.fn()`
 *
 * 本插件最微妙的行为全在**服务到达时序**上:静态 `inject` 只声明外壳核心服务,
 * `locale` / `configForms` / `sidebarRightTabs` 一律延迟注入,而且服务可能在界面
 * 已经渲染之后才到。用裸 stub 测不出这些 —— 它们不重放挂起的注入,也不按 LIFO
 * 清理,于是「晚到的服务让界面重渲染」这条会被测成「什么都没发生」。
 *
 * 所以这里实现的是三条**真实语义**:
 *  1. `provide()` 之后,等待该服务的挂起注入**按登记顺序重放**;
 *  2. `inject` 回调的返回值就是那次注册的 disposer,`disposeAll()` 会调用它;
 *  3. `effect` 的 disposer **按 LIFO** 清理(后登记的先撤)。
 *
 * 另外两条替身刻意做「更严」而不是「更松」:
 *  · {@link TestLocale.register} 在命名空间已被占用时**抛错**(与真实实现一致)——
 *    于是「同页第二次挂载会炸」这件事在测试里是可复现的,而不是线上才发现;
 *  · {@link TestLocale} 的 `getSnapshot()` 在变化之间返回**同一引用**,与
 *    `useSyncExternalStore` 的契约一致(返回新对象会导致自激重渲染)。
 * @module tests/client/helpers/harness
 */

import type {
  ConfigFormsFace,
  LocaleFace,
  LocaleSnapshot,
  SettingsScopeLike,
  SettingsSnapshot,
  SlotsLike,
} from '../../../src/client/types.ts';

/** 一次 `inject` 的登记。 */
interface PendingInject {
  deps: readonly string[];
  run: (injected: { get(name: string): unknown }) => (() => void) | void;
}

/** 按 `{name}` 语法插值(与 harness 的 translate 同一套语法)。 */
function interpolate(template: string, params?: Record<string, string | number>): string {
  if (params === undefined) return template;
  return template.replace(/\{(\w+)\}/g, (match, name: string) =>
    (Object.hasOwn(params, name) ? String(params[name]) : match));
}

/** 席位账本替身。 */
export class TestSlots implements SlotsLike {
  private readonly byName = new Map<string, Array<{ component: unknown; options: Record<string, unknown> }>>();
  /** 宿主根 props 的各份贡献;宿主规则是同名 prop 跨贡献即冲突。 */
  private readonly rootContributions: Array<Readonly<Record<string, unknown>>> = [];

  /** 模拟 `ctx.slots.provideRoot`;同名冲突按宿主的行为抛错。 */
  provideRoot(contribution: { readonly props?: Readonly<Record<string, unknown>> }): () => void {
    const props = contribution.props ?? {};
    const taken = new Set(this.rootContributions.flatMap((one) => Object.keys(one)));
    for (const name of Object.keys(props)) {
      if (taken.has(name)) throw new Error(`duplicate root standard prop '${name}'`);
    }
    this.rootContributions.push(props);
    return () => {
      const index = this.rootContributions.indexOf(props);
      if (index >= 0) this.rootContributions.splice(index, 1);
    };
  }

  /** 当前会注入给每个席位的标准 props(合并视图,断言用)。 */
  rootProps(): Readonly<Record<string, unknown>> {
    return Object.assign({}, ...this.rootContributions);
  }

  inject(_name: string, fn: () => (() => void) | void): () => void {
    const off = fn();
    return typeof off === 'function' ? off : () => { /* 没有登记清理 */ };
  }

  register(spec: Record<string, unknown>, component: unknown): () => void {
    const name = String(spec.name);
    const entries = this.byName.get(name) ?? [];
    const entry = { component, options: { ...spec } };
    entries.push(entry);
    this.byName.set(name, entries);
    return () => {
      const current = this.byName.get(name) ?? [];
      const index = current.indexOf(entry);
      if (index >= 0) current.splice(index, 1);
    };
  }

  /**
   * 原始账本视图 —— 二次挂载守卫读的就是它。
   * @param name - 席位名。
   * @returns 该席位上的条目数组。
   */
  entries(name: string): unknown {
    return this.byName.get(name) ?? [];
  }

  /** 该席位上的条目数(断言用)。 */
  countOf(name: string): number {
    return (this.byName.get(name) ?? []).length;
  }

  /**
   * 模拟席位声明塌掉:整席条目消失,而**注册处自己的账本**(例如 tab 类型
   * 注册表)不受影响 —— 宿主重挂 keyed 会话席位时就是这两条账本不同步。
   * @param name - 席位名。
   */
  clear(name: string): void {
    this.byName.delete(name);
  }

  /** 该席位第一条注册的组件(渲染用)。 */
  componentOf<T = unknown>(name: string): T | undefined {
    return (this.byName.get(name) ?? [])[0]?.component as T | undefined;
  }

  /** 该席位第一条注册的选项(断言 spec 用)。 */
  optionsOf(name: string): Record<string, unknown> | undefined {
    return (this.byName.get(name) ?? [])[0]?.options;
  }

  /** 该席位某条注册的组件(按 keyed 席位的 key 取;配置卡片用)。 */
  componentOfKey<T = unknown>(name: string, key: string): T | undefined {
    return (this.byName.get(name) ?? []).find((entry) => entry.options['key'] === key)?.component as T | undefined;
  }

  /** 该席位某条注册的选项(按 key 取)。 */
  optionsOfKey(name: string, key: string): Record<string, unknown> | undefined {
    return (this.byName.get(name) ?? []).find((entry) => entry.options['key'] === key)?.options;
  }

  /** 该席位上全部 keyed 席位的 key(断言行页名单用)。 */
  keysOf(name: string): string[] {
    return (this.byName.get(name) ?? [])
      .flatMap((entry) => typeof entry.options['key'] === 'string' ? [entry.options['key'] as string] : []);
  }
}

/** 语言服务替身:真实的回退链与「重复注册抛错」语义。 */
export class TestLocale implements LocaleFace {
  private readonly dicts = new Map<string, Map<string, Record<string, string>>>();
  private readonly bound = new Map<string, (key: string, params?: Record<string, string | number>) => string>();
  private readonly listeners = new Set<() => void>();
  private snapshot: LocaleSnapshot = { active: 'en', revision: 0 };

  register(namespace: string, dicts: Record<string, Record<string, string>>): () => void {
    const owner = this.dicts.get(namespace) ?? new Map<string, Record<string, string>>();
    for (const locale of Object.keys(dicts)) {
      if (owner.has(locale)) {
        // 与真实实现一致:重复注册是**抛错**而不是静默覆盖。
        throw new Error(`locale namespace "${namespace}" already has locale "${locale}"`);
      }
    }
    for (const [locale, entries] of Object.entries(dicts)) owner.set(locale, entries);
    this.dicts.set(namespace, owner);
    this.publish();
    return () => {
      const current = this.dicts.get(namespace);
      if (current === undefined) return;
      let removed = false;
      for (const [locale, entries] of Object.entries(dicts)) {
        if (current.get(locale) === entries) {
          current.delete(locale);
          removed = true;
        }
      }
      if (removed) this.publish();
    };
  }

  bind(namespace: string): (key: string, params?: Record<string, string | number>) => string {
    let t = this.bound.get(namespace);
    if (t === undefined) {
      t = (key, params) => this.translate(namespace, key, params);
      this.bound.set(namespace, t);
    }
    return t;
  }

  getSnapshot(): LocaleSnapshot {
    return this.snapshot;
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  }

  /** 切换活动语言(模拟用户在设置里换语言)。 */
  setActive(id: string): void {
    if (this.snapshot.active === id) return;
    this.snapshot = { active: id, revision: (this.snapshot.revision ?? 0) + 1 };
    this.notify();
  }

  /** 该命名空间是否还注册着某个语言(断言 disposer 用)。 */
  hasDict(namespace: string, locale: string): boolean {
    return this.dicts.get(namespace)?.has(locale) === true;
  }

  private translate(namespace: string, key: string, params?: Record<string, string | number>): string {
    const owner = this.dicts.get(namespace);
    // 回退链:活动语言 → 英文 → key 本身(与 harness 的链尾一致)。
    const template = owner?.get(this.snapshot.active)?.[key] ?? owner?.get('en')?.[key] ?? key;
    return interpolate(template, params);
  }

  private publish(): void {
    this.snapshot = { active: this.snapshot.active, revision: (this.snapshot.revision ?? 0) + 1 };
    this.notify();
  }

  private notify(): void {
    for (const listener of [...this.listeners]) listener();
  }
}

/** 一个设置命名空间的表单替身。 */
export class TestScope implements SettingsScopeLike {
  private readonly listeners = new Set<() => void>();
  private snapshot: SettingsSnapshot = { status: 'loading', value: undefined, writable: false };

  /** 收到的每一次写入(断言乐观回显与回滚用)。 */
  readonly writes: Array<{ field: string; value: unknown }> = [];

  /** 让 `set` 变成被拒的 promise(模拟传输失败)。 */
  failWrites = false;

  getSnapshot(): SettingsSnapshot {
    return this.snapshot;
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  }

  async set(field: string, value: unknown): Promise<boolean> {
    this.writes.push({ field, value });
    if (this.failWrites) throw new Error('transport failed');
    const current = typeof this.snapshot.value === 'object' && this.snapshot.value !== null
      ? this.snapshot.value as Record<string, unknown>
      : {};
    this.accept({ ...current, [field]: value });
    return true;
  }

  /** 模拟 Host 推来一份新分段。 */
  accept(value: unknown, status: SettingsSnapshot['status'] = 'ready', writable = true): void {
    this.snapshot = { status, value, writable };
    for (const listener of [...this.listeners]) listener();
  }
}

/** `configForms` 服务替身:含 `whileServed` 的「未被服务就不注册」语义。 */
export class TestConfigForms implements ConfigFormsFace {
  private readonly scopes = new Map<string, TestScope>();
  private readonly served = new Set<string>();
  private readonly watchers: Array<{
    namespaces: readonly string[];
    register: () => () => void;
    off?: () => void;
  }> = [];

  get(namespace: string): TestScope {
    let scope = this.scopes.get(namespace);
    if (scope === undefined) {
      scope = new TestScope();
      this.scopes.set(namespace, scope);
    }
    return scope;
  }

  whileServed(namespaces: readonly string[], register: () => () => void): () => void {
    const watcher: { namespaces: readonly string[]; register: () => () => void; off?: () => void } = {
      namespaces,
      register,
    };
    this.watchers.push(watcher);
    this.sync();
    return () => {
      watcher.off?.();
      const index = this.watchers.indexOf(watcher);
      if (index >= 0) this.watchers.splice(index, 1);
    };
  }

  /** 模拟 Host 开始服务这个命名空间。 */
  serve(namespace: string): void {
    this.served.add(namespace);
    this.sync();
  }

  /** 模拟 Host 停止服务这个命名空间。 */
  unserve(namespace: string): void {
    this.served.delete(namespace);
    this.sync();
  }

  private sync(): void {
    for (const watcher of this.watchers) {
      const wanted = watcher.namespaces.some((one) => this.served.has(one));
      if (wanted && watcher.off === undefined) watcher.off = watcher.register();
      else if (!wanted && watcher.off !== undefined) {
        watcher.off();
        watcher.off = undefined;
      }
    }
  }
}

/**
 * 客户端 context 替身。
 *
 * 只实现本插件用到的面:`effect` / `inject` / `slots` / `provide` / `disposeAll`。
 */
export class TestCtx {
  readonly slots = new TestSlots();
  private readonly services = new Map<string, unknown>();
  private pending: PendingInject[] = [];
  private readonly fired: Array<PendingInject & { off?: () => void }> = [];
  private readonly effectDisposers: Array<() => void> = [];
  private readonly injectDisposers: Array<() => void> = [];
  /** 替身没有真日志,把插件的 console 输出收进来以便断言(如「跳过重复注册」)。 */
  readonly info: string[] = [];

  constructor() {
    this.services.set('slots', this.slots);
  }

  /**
   * 提供一个服务;等在它上面的挂起注入会被重放。
   * @param name - 服务名。
   * @param value - 服务实例。
   */
  provide(name: string, value: unknown): void {
    this.services.set(name, value);
    this.replay();
  }

  /**
   * 替换一个**已经提供**的服务,并按 cordis 的语义重挂依赖它的注入回调。
   *
   * cordis 在服务被重新提供时会重建依赖它的 fiber:先跑旧回调的 disposer,再跑一次
   * 新的。这条路径必须能测 —— `entrySeated` 要在回调**内部**再判一次,正是因为
   * 重挂时上一次的注册可能还坐着。
   * @param name - 服务名。
   * @param value - 新实例。
   */
  replace(name: string, value: unknown): void {
    this.services.set(name, value);
    const dependents = this.fired.filter((item) => item.deps.includes(name));
    for (const item of dependents) {
      item.off?.();
      const index = this.fired.indexOf(item);
      if (index >= 0) this.fired.splice(index, 1);
      this.fire(item);
    }
  }

  effect(fn: () => (() => void) | void, _label?: string): void {
    const off = fn();
    if (typeof off === 'function') this.effectDisposers.push(off);
  }

  inject(
    deps: readonly string[],
    fn: PendingInject['run'],
  ): { dispose: () => void } {
    const item: PendingInject = { deps, run: fn };
    if (deps.every((dep) => this.services.has(dep))) this.fire(item);
    else this.pending.push(item);
    return { dispose: () => { /* 单条撤销由 disposeAll 统一处理 */ } };
  }

  /** 还在等服务的注入数(断言「服务未到时不注册」用)。 */
  pendingCount(): number {
    return this.pending.length;
  }

  /** 卸载:先跑注入回调的清理,再按 LIFO 跑 effect 清理(与 cordis 一致)。 */
  disposeAll(): void {
    for (const off of [...this.injectDisposers].reverse()) off();
    this.fired.length = 0;
    this.injectDisposers.length = 0;
    for (const off of [...this.effectDisposers].reverse()) off();
    this.effectDisposers.length = 0;
    this.pending = [];
  }

  private fire(item: PendingInject): void {
    const tracked = item as PendingInject & { off?: () => void };
    const off = tracked.run({ get: (name) => this.services.get(name) });
    this.fired.push(tracked);
    if (typeof off === 'function') {
      tracked.off = off;
      this.injectDisposers.push(off);
    }
  }

  private replay(): void {
    const stillPending: PendingInject[] = [];
    for (const item of this.pending) {
      if (item.deps.every((dep) => this.services.has(dep))) this.fire(item);
      else stillPending.push(item);
    }
    this.pending = stillPending;
  }
}
