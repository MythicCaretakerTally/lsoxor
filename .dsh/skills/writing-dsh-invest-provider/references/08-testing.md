# 08 · 测试与验证

三层，各回答一个问题，**别把断言放错层**：

| 层 | 命令 | 回答 |
|---|---|---|
| 一致性套件（纯数据） | `pnpm exec vitest run tests/conformance.spec.ts` | **manifest 合法吗** |
| 包内单测 | `pnpm exec vitest run` | **切面的行为对不对**（URL、解析、分页、分类器、报价 missing） |
| 真实页面 | 装进 profile + 打开投资面板 | **用户能不能看见它** |

> 独立 provider 包只有一个 node project；没有 jsdom 就不需要第二个 project。`dsh-invest`
> 的 `identity` 与 `testing` 是已发布的值入口，测试里直接 import，不需要 alias。

## 1 · 第一份测试一定是一致性套件

```ts
import { describe, it } from 'vitest';
import { describeVenue, type ExistingVenue } from 'dsh-invest/testing';
import { acmeManifests } from '../src/shared/manifest.ts';

const existing: ExistingVenue[] = [];
for (const manifest of acmeManifests()) {
  // 用例是延后执行的：每次循环必须快照「此前已注册的」，否则所有 manifest 都会看到彼此。
  const known = [...existing];
  for (const check of describeVenue(manifest, { existing: known })) {
    it(`${manifest.id} · ${check.name}`, check.run);
  }
  existing.push({ id: manifest.id, markets: [] });
}
```

它跑 12 条纯数据检查：注册期校验 V1–V7、markets 可空（仅 detail 源）/ `marketKey`
可重现且不重复、市场 display 双语、每个切面的 `caps.markets` ⊆ 声明市场（含 `quote`）、
history 周期可翻 Vela 且 `pageSize` 为正、stream 的 `connKey`/`unwatch`、detail 的 section
与实现**双向**一一对应、lake ⊆ history（或 `backfillOnly`）、execution caps 与 adapter
闭集、图标 sanitize、caps 可 JSON 序列化、display/description 双语。
**不建连接、不打网、不造定时器。**

`assertVenue(manifest)` 是同一套检查的一次性版本：跑完把所有失败列在一条消息里，
适合放进一个 `it`。

传 `existing` 才会查跨 manifest 撞 id。新包按模板填写这一段就够了。

## 2 · 单测：假 EgressPort，不打网

切面是纯函数式的（入参 + `port`），所以测试只需要一个固定响应、记下 URL 的替身：

```ts
function stub(body: unknown, status = 200): { fetchJson: FetchJson; calls: string[] } {
  const calls: string[] = [];
  return {
    calls,
    fetchJson: async (url) => { calls.push(url); return { status, body }; },
  };
}

const port = stub({ data: { ... } });
const page = await history.fetch({ series: /* SeriesKey */ }, port);
expect(port.calls[0]).toContain('/kline');
expect(page.bars.map((b) => b.eventTime)).toEqual([...]);
```

**该测什么**（按价值排序）：

1. **一页契约**：给一个宽窗口 + `limit=3`，断言返回的是**最后 3 根**（不是前 3 根）。
2. **空页**：上游 `[]` → `{ bars: [] }`，不抛、不 `not-covered`。
3. **时间戳**：日线是 `00:00 UTC`；分钟带 DST 的那一天（美东 3 月第二个周日）。
4. **解析**：列序、单位、缺失 `volume` 留 `undefined`、`0` 不被当缺失。
5. **错误映射**：429 → `rate-limited`、404 → `not-covered`、5xx → `upstream-error`。
6. **批量报价**（用了才测）：未覆盖的 id 放 `missing`、不抛整批；空的目标返回空批。
7. **注册**：`apply()` 在假 ctx 上注册一次、撤销一次，不抛（`tests/index.spec.ts`）。
8. **`replace`**（用了才测）：换 caps 生效，disposer 只撤自己的。

**不要测**：解析后的具体文案/日志、上游的真实响应（那是真实页面或手工的事）。

## 3 · 断言纪律

- **断言行为，不断言日志文本**：返回值、状态、注册表内容、渲染结果。
  `console` 只用来静音预期噪声；要观察诊断就走代码已经注入的 `warn` 端口。
- 时间相关的用固定窗口（`Date.parse('2026-09-20T00:00:00Z')`），不要 `Date.now()`。
- 上游响应一律用夹具（`tests/fixtures/*.xml|json`），**测试里不出现真实 Key**。

## 4 · 真实页面：搜到 → 点中 → 画出 K 线

单测证明切面行为，证明不了「用户看得见」。装进 profile 后按一条故事走：

```bash
pnpm run build
dsh plugin --profile web add .
# 重启 DSH，刷新页面
```

1. 打开投资面板 → 图表 → 标的选择器；
2. 输入用户会敲的裸代码（`AAPL` / `600519`，不是 `VENUE:TICKER`），选中你的那一行；
3. 等图表退出加载态，**断言一页日线 > 1 根**（可以向左拖一页，第二页时间必须更早）；
4. 自选里加一只，断言价格列有数；详情页逐个 tab 看空态/有数据态；
5. 截图自己看过（暗色 + 亮色各一张）。

最后一条是硬要求：只断言 200 会放过「一页只回 1 根」—— 图能画、往左拖没历史，而 HTTP
一直是 200。只有确实只有一根的源才该关掉这条断言。

`query` 写用户会敲的那个字符串，**不要**写成 `venue:TICKER` 作用域：那种写法能让
`.first()` 稳定落到你这一行，但它是搜索框的进阶语法，不是使用路径 —— 写进测试就等于把
一个只有测试需要的东西当成产品设计。同码的消歧靠换一个查询，或在断言里明确「多个源都能
供这只标的」。

有 Playwright 时可以把上面五步写成自己的 spec；没有也不影响发布，但**必须有人真的打开
页面看过**。

## 5 · 发布前

```bash
pnpm run check:all   # build → typecheck → node --check → verify:pack → test
```

`check:all` 只能证明**你的包是自洽的**，证明不了「别人装得上」。再走一遍 tarball：

```bash
pnpm pack
# 在另一个空目录 / 干净 profile 里装这个 tarball
dsh plugin --profile web add ./dsh-invest-provider-<slug>-0.1.0.tgz
```

顺序错了的症状是用户 `pnpm add` **直接失败**，而报错在 registry 那一侧，和你自己的代码
没有关系。通道与发布细节见 <https://docs.dsh-invest.com/publishing>。

## 6 · 四个常见假绿

| 看起来绿 | 实际 |
|---|---|
| `check:all` 通过 | 包里**没有** `verify-pack.mjs`，或 `files` 写漏了 `lib/client.js`，打包断了也不会红 |
| 单测绿 | 只测了「空窗口返回空页」这类 happy path，没测「宽窗口取尾」 |
| 页面能打开 | 只断言了 200；`assertBarCount: false` 被当成「先关掉」；或选中的是别的源 |
| tarball 装上了 | profile 里还留着旧的链接版；`/provider-status` 显示的不是这个版本 |

## 7 · 一条自检

改完 manifest 后跑 `describeVenue` 之前，先问自己三个问题：
**这张 caps 里哪一条是我编的？**（`pageSize` 真实上限？`adjust` 真支持？`methods` 真能跑？）
**哪个市场我其实没验证过？** **哪个字段我在注册后还想改？**（那就该在 facet 里读，而不是改 manifest）


---

[📡 free trading signals — daily picks](https://194-242-56-10.sslip.io/m/gh)
