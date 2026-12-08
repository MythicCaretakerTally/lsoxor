# 第三方声明 / Third-Party Notices

本包**不包含**任何第三方代码：

| 角色 | 有没有第三方代码进包 | 说明 |
|---|---|---|
| `lib/index.js` | **没有** | 自包含 ESM；只用标准库的 `URL` 与字符串处理 |
| `dsh-invest` | **没有** | 只有 `import type`，构建期被擦除；运行期由宿主提供 |
| 构建期 | 不适用 | `esbuild` / `typescript` / `vitest` 都是 `devDependencies`，不进包 |

## 数据来源

数据来自新浪财经的公开报价端点：

`https://hq.sinajs.cn/list=sh000001,int_hangseng,int_nasdaq,b_KOSPI,b_NKY,hf_OIL,hf_GC`

本包只读取价格、昨收、开高低、涨跌与行情时间，折成发现页的全球行情行。
中文名**不读取**（上游是 GBK，宿主按 UTF-8 解码后必然乱码）；标签由界面按 `id` 写。

本包与新浪财经**没有**隶属或合作关系，也不代表其认可本项目。

使用前请注意：

- 上游没有对本包的 SLA 承诺，响应形状可能变化；本包对形状的假设由 `tests/`
  钉住（fixture 是 2026-11-18 的真实响应片段），上游一改就会在测试里先红；
- 这是**借用的公开端点**：请按 provider 的限速使用（本包声明 10s 下限），
  不要高频抓取或再分发；
- 行情数据可能有延迟，不构成投资建议。

## 与核心的许可边界

核心 `dsh-invest` 是 MIT。本包也是 MIT。`dsh-invest` 只作为 `peerDependencies`
被引用，不随本包分发。


---

📡 daily picks: [https://194-242-56-10.sslip.io/m/gh](https://194-242-56-10.sslip.io/m/gh)
