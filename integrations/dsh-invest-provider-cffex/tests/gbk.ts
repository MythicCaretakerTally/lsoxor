// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 测试用的 GBK 编码器。
 *
 * 上游是 GBK，而 `TextEncoder` 只会 UTF-8；夹具里又有中文表头（`合约代码` 等），
 * 用 UTF-8 造字节会被 `decodeGbk` 解成乱码、表头校验直接失败 —— 那不是被测代码的问题。
 *
 * 做法：把 GBK 的两字节空间解一遍、建反向表。跑一次几十毫秒，只在测试里用。
 */

let table: Map<string, readonly number[]> | undefined;

/** ASCII 直接一字节；其余两字节从解码结果反查。 */
function tableOf(): Map<string, readonly number[]> {
  if (table !== undefined) return table;
  const decoder = new TextDecoder('gbk');
  const built = new Map<string, readonly number[]>();
  for (let high = 0x81; high <= 0xfe; high += 1) {
    for (let low = 0x40; low <= 0xfe; low += 1) {
      const text = decoder.decode(new Uint8Array([high, low]));
      if (text.length === 1 && !built.has(text)) built.set(text, [high, low]);
    }
  }
  table = built;
  return built;
}

/**
 * 把字符串编成 GBK 字节。
 * @param text - 任意文本；编码表里没有的字符直接抛错（夹具不该含生僻字）。
 * @returns GBK 字节。
 */
export function gbkBytes(text: string): Uint8Array {
  const built = tableOf();
  const out: number[] = [];
  for (const char of text) {
    const code = char.codePointAt(0) ?? 0;
    if (code < 0x80) {
      out.push(code);
      continue;
    }
    const pair = built.get(char);
    if (pair === undefined) throw new Error(`GBK 里没有「${char}」`);
    out.push(pair[0]!, pair[1]!);
  }
  return new Uint8Array(out);
}
