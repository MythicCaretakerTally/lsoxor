本包是 **AGPL-3.0-only**,与 MIT 许可的核心 `dsh-invest` **分开分发**。装它等于把 Pine 引擎带进你的 profile;不装它,核心照常工作,只是清单里没有 `pine`。

# dsh-invest-pine

把 Pine Script 指标引擎注册进核心的 `investIndicatorEngines` 服务:

| 半 | 引擎 | 执行方式 |
|---|---|---|
| host(`.`) | `createHostPineEngine()` | 用 [`pinets`](https://www.npmjs.com/package/pinets) 在 Node 里批量跑,`side: 'host'` |
| client(`./client`) | `createPineEngine()` | 批量 `run` 走同一套 `PineTS`;`velaEngine()` 给图表一条 [Vela](https://www.npmjs.com/package/@luxalgo/vela) `ScriptingEngine`(优先 Worker,不可用时退回主线程) |

核心**不认识** Pine,也不 import 本包。注册走宿主提供的 `ctx.investIndicatorEngines` 服务:

```ts
ctx.inject(['investIndicatorEngines'], (injected) => {
  const registry = injected.get('investIndicatorEngines');
  ctx.effect(() => registry.register(engine), 'pine:host');
});
```

## 安装

```bash
pnpm add dsh-invest-pine
```

然后把下面的 patch 插进 profile(包内 `cordis.patch.yml` 就是它,`dsh.bundle.patch` 已声明):

```yaml
- insert:
    - id: dsh-invest-pine
      name: dsh-invest-pine
```

`pinets` 是 **peer dependency**:host 半在运行时从 profile 解析它,本包不重复安装一份。
浏览器半把 `pinets` 打进 `lib/client.js` —— DSH 的浏览器模块表解析不到它(见
`THIRD-PARTY-NOTICES.md`)。

## 契约

```ts
interface IndicatorEngine {
  language: 'pine';
  side: 'host' | 'client';
  capabilities: { incremental: boolean; visibleRange: boolean; inputs: boolean };
  run(script, bars, opts?): Promise<IndicatorOutput>;
  velaEngine?(): unknown; // 只有 client 半有
}
```

当前实现：host 半三项全 `false`（批量执行，没有增量/可视区间，inputs 未转发）；
client 半 `incremental/visibleRange` 为 `true`、`inputs` 仍为 `false`。这三项是
**能力声明**，不是「计划要支持」，所以先诚实报 false。

`bars` 是 `IndicatorBar[]`(`time` 为 epoch 毫秒)。本包把它映射成 pinets 需要的
`openTime` / `closeTime` / OHLCV。`plots` 的 `values` 与输入 bars 等长,缺失点是
`null` 而不是 `NaN`。脚本错误带 `line N:` 前缀(拿得到行号时)。

## 开发

```bash
pnpm --filter dsh-invest-pine test       # vitest,import src/**
pnpm --filter dsh-invest-pine build      # lib/index.js + lib/client.js
pnpm --filter dsh-invest-pine check:all  # build → typecheck → test
```

## 许可证

- 本包:AGPL-3.0-only,全文见 [`LICENSE`](./LICENSE)。
- 核心 `dsh-invest`:MIT,与本包**分开分发**;本包只 `import type` 它的类型,不在值层面依赖它。
- 打包的第三方(`pinets`、`@luxalgo/vela-pinets`、`@luxalgo/vela/plugin`):见
  [`THIRD-PARTY-NOTICES.md`](./THIRD-PARTY-NOTICES.md)。
