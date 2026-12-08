// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 一份 manifest 只有一个 `stream` 切面，而驱动按通道拆在各自文件里。
 *
 * 这里只做按 `spec.channel` 分发：连接归声明该通道的那个驱动，`connKey` 也用它
 * 自己的那套拼法（通道前缀不同，所以两条连接永远不会混）。
 *
 * @module dsh-invest-provider-eastmoney/host/stream
 */

import type { StreamChannel, StreamFacet } from 'dsh-invest';
import { createEastmoneyBarsStream, type EastmoneyBarsOptions } from './bars-stream.ts';
import { createEastmoneyOrderBookStream, type EastmoneyOrderBookOptions } from './orderbook-stream.ts';

/** 合成切面的参数：两边的选项都收。 */
export interface EastmoneyStreamOptions extends EastmoneyOrderBookOptions, EastmoneyBarsOptions {}

/**
 * 按通道合成。
 * @param facets - 各通道的驱动。
 * @returns 一份可挂进 manifest 的 `stream` 切面。
 */
function combineStreams(facets: readonly StreamFacet[]): StreamFacet {
  const ownerOf = (channel: StreamChannel): StreamFacet | undefined =>
    facets.find((facet) => facet.caps.channels.includes(channel));
  const bars = ownerOf('bars');
  return {
    caps: {
      channels: [...new Set(facets.flatMap((facet) => facet.caps.channels))],
      ...(bars?.caps.timeframes === undefined ? {} : { timeframes: bars.caps.timeframes }),
      unwatch: facets.every((facet) => facet.caps.unwatch),
      connKey: (spec) => ownerOf(spec.channel)?.caps.connKey(spec) ?? `${spec.series.venue}#${spec.channel}`,
    },
    async connect(init) {
      const channel = init.specs[0]?.channel;
      const owner = channel === undefined ? undefined : ownerOf(channel);
      if (owner === undefined) {
        throw Object.assign(new Error(`eastmoney: 没有通道 ${String(channel)} 的驱动`), { code: 'not-covered' });
      }
      return owner.connect(init);
    },
  };
}

/**
 * 造东财的 `stream` 切面：`bars` + `ticker` + `orderbook`。
 * @param options - 各通道的读取面与节奏。
 * @returns 合成后的切面。
 */
export function createEastmoneyStream(options: EastmoneyStreamOptions = {}): StreamFacet {
  return combineStreams([
    createEastmoneyBarsStream(options),
    createEastmoneyOrderBookStream(options),
  ]);
}
