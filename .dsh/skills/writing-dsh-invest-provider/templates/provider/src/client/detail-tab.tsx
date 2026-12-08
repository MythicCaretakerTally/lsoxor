// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 标的详情 tab 的样例。
 *
 * 与首页/seats 不同：详情插槽是核心自己的注册表（`invest.instrumentDetail.slots`），
 * **不能用 `entrySeated` 去重**，同 id 重复注册会抛错。所以这里 try/catch + 返回
 * undefined，让宿主少一个 tab 而不是让整个 apply 失败。
 *
 * 规则见 https://docs.dsh-invest.com/page-tabs 。要点：id 必须 `<plugin>:<local>`；
 * `title` 写成 thunk；`when` 在两处求值（解析期没有 `quote`）；`ctx.visible` 为假要停订阅。
 */
import { createElement, type ReactElement } from 'react';
import type {
  DetailContext,
  DetailTabContribution,
  InstrumentDetailFace,
  InvestWorkbenchServiceLike,
} from 'dsh-invest/client/service';

/**
 * 往核心的详情插槽里注册一个 tab。
 * @param invest - `ctx.invest`（可能是 undefined）。
 * @returns 撤销函数；旧宿主 / 服务缺席 / 同 id 已存在时 undefined。
 */
export function registerAcmeDetailTab(
  invest: InvestWorkbenchServiceLike | undefined,
): (() => void) | undefined {
  if (invest === undefined || !invest.features.includes('instrumentDetailSlots')) return undefined;
  const detail = invest.instrumentDetail as InstrumentDetailFace | undefined;
  if (detail === undefined) return undefined;

  const contribution: DetailTabContribution = {
    id: '__slug__:fund-flow',
    // 真实包写成 () => t('…')，t 来自自己的字典（ctx.locale.bind 或本地回退）。
    title: () => '__display_zh__',
    order: 60,                                  // 缺省 100，升序
    templates: ['stock', 'etf'],                // 省略 / '*' = 所有模板
    when: (ctx) => ctx.target.instrumentId.startsWith('__slug__:'),
    render: (ctx) => createElement(FundFlow, { ctx }),
  };

  try {
    return detail.slots.registerTab(contribution);
  } catch {
    // 同 id 已经坐着（HMR / 第二个 bundle）：少一个 tab，不影响首页那几块。
    return undefined;
  }
}

/** tab 正文；只演示取数入口，不画真图表。 */
function FundFlow({ ctx }: { readonly ctx: DetailContext }): ReactElement {
  // ctx.visible 为假时不要开订阅/定时器；ctx.market 是只读行情端口。
  // ctx.quote 只在渲染期有，解析期（when）拿不到。
  const price = ctx.quote?.price;
  return createElement('div', null,
    createElement('p', null, price === undefined ? '等待报价…' : `现价 ${price}`),
    createElement('p', null, '这里换成自己的 dataset 订阅，或用 ctx.market.bars({ … }) 画图'),
  );
}
