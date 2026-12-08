# 大烧货 · 投资工作台 品牌资产

<img src="./icon.svg" width="96" alt="dsh-invest-workbench 图标：浅色圆角方块上的蓝色上升折线">

## 名称

| 用途 | 写法 |
| --- | --- |
| 英文名 / npm bundle | `dsh-invest-workbench` |
| 中文名 | 大烧货 · 投资工作台 |
| 简称 | 大烧货投资 |
| 内核包 / 插件族 | `dsh-invest` |
| 宿主 | DSH（DeepSeek Harness） |

首次出现写完整形式「dsh-invest-workbench（大烧货 · 投资工作台）」，之后可以只用中文名、英文名或简称。中文名里的间隔号两侧各留一个空格，不写成「大烧货·投资工作台」。

## 口号

- 中文：**一句话，让 DeepSeek Harness 创造财富**
- 英文：**One line, DeepSeek Harness scales returns.**
- 头图里的短句：**让 DeepSeek Harness 创造财富**（画布放不下「一句话」时用这一句）

「一句话」是产品理念本身：让 DSH 通过对话完成选股、画图、分析、复盘、盯盘、执行与界面定制。对外讲能力时用一句话的句式，但不要把它说成收益承诺。

## 定位

DSH 的投资插件，个人自用金融终端。四条主张：**自由**（数据存本地、模型自己选、插件可选配）、**公开**（自选、图表、策略都是可分享的文件）、**透明**（策略执行与模型调用可追溯，操作有记录）、**插件化**（数据源、交易所、执行器、前端组件按需安装）。

对外文案以中文为主、英文名并存；先讲能做什么，再讲怎么装。风险提示照 [README](../../README.md) 的口径保留：数据可能延迟或缺损，下单可能造成真实资金损失，AI 产出的内容不构成投资建议，本项目不作任何收益保证。

## 标识

- **唯一真源**：`apps/dsh-invest-workbench/icon.svg`。本目录的 `icon.svg` 是它的逐字副本；修改标识时改源文件，再按文末命令同步。
- **构成**：128×128 画布上的圆角方块（`rx="28"`），底色是 `#F8FBFF → #E2EBFF → #E6E1FF` 的浅蓝紫渐变，外缘一圈半透明白描边；图形为 lucide `TrendingUp`（上升折线 + 右上箭头），`#1D4ED8`、线宽 `1.8`、圆头圆角。它与 DSH 左栏入口的图标同形。
- **用法**：
  - 保持 1:1 比例，不裁切、不拉伸、不旋转。
  - 不改渐变、描边与图标颜色，不加外框、外阴影或别的底。
  - 图标自带浅色圆角底，深色界面直接使用，不要反色或把底去掉。
  - 四周留白不小于边长的 1/8（16/128）。
  - 32px 及以下用 `icon-32.png` 或 `favicon.ico`。
  - 标识本身已经是完整品牌标记，不要把折线单独抽出来当另一枚 logo。
- **不要沿用旧稿**：历史提交与 `.tmp` 里的火焰、铜钱等标记方案已废弃，当前只有上面这一枚标识。

## 配色

| 名称 | 色值 | 用途 |
| --- | --- | --- |
| 品牌蓝 | `#4D6BFE` | 中文名、README 徽章与强调文字 |
| 图标蓝 | `#1D4ED8` | 图标折线 |
| 图标底 | `#F8FBFF` → `#E2EBFF` → `#E6E1FF` | 图标圆角方块渐变（0 / 55% / 100%） |
| 墨色 | `#0B1220` | 头图与社交预览里的英文产品名 |
| 正文深色 | `#16233C` | 头图里的口号 |
| 浅色底板 | `#FCFEFF` → `#F6F9FE` → `#EAF1FA` | 头图与社交预览底板渐变（0 / 46% / 100%） |
| 浅色底板描边 | `#E2E9F4` | 头图与社交预览底板边框 |
| 徽章绿（辅助） | `#2F6F4F` | README 的 dsh 兼容徽章 |
| 徽章琥珀（辅助） | `#F0A441` | README 的 beta 状态徽章 |

主色只有品牌蓝与图标蓝；墨色与浅色底板是阅读底色，不单独当作强调色使用。徽章绿与琥珀只出现在 README 徽章里。

## 字体与排版

不定义自有字体。界面与营销图统一用系统无衬线栈：

```
-apple-system, BlinkMacSystemFont, 'PingFang SC', 'Segoe UI', 'Noto Sans SC', sans-serif
```

README 头图的层级是：英文产品名 44px / 字重 640 / 字距 -2.2px / 墨色；中文名 27px / 字重 560 / 字距 4px / 品牌蓝；口号 22px / 字重 600 / 正文深色。社交预览使用同一套层级，英文名缩到 40px 以适配更窄的画布。排版源文件分别在 [assets/readme/source/hero.html](../readme/source/hero.html) 与 [assets/marketing/source/social-preview.html](../marketing/source/social-preview.html)。

## 文件

| 文件 | 用途 |
| --- | --- |
| `icon.svg` | 标识母版（`apps/dsh-invest-workbench/icon.svg` 的副本） |
| `icon-32.png` | 小尺寸 / favicon |
| `icon-180.png` | apple-touch-icon |
| `icon-192.png` | PWA / 小头像 |
| `icon-512.png` | 大头像 / 分享图 |
| `favicon.ico` | 含 16 / 32 / 48 三档 |
| `brand.json` | 名称、口号、色值的机器可读副本 |

重新生成派生文件（仓库根执行；本机需要 `rsvg-convert` 与 ImageMagick 的 `magick`）：

```bash
cp apps/dsh-invest-workbench/icon.svg assets/brand/icon.svg
rsvg-convert -w 32 -h 32 assets/brand/icon.svg -o assets/brand/icon-32.png
rsvg-convert -w 180 -h 180 assets/brand/icon.svg -o assets/brand/icon-180.png
rsvg-convert -w 192 -h 192 assets/brand/icon.svg -o assets/brand/icon-192.png
rsvg-convert -w 512 -h 512 assets/brand/icon.svg -o assets/brand/icon-512.png
magick assets/brand/icon-512.png -define icon:auto-resize=48,32,16 assets/brand/favicon.ico
```
