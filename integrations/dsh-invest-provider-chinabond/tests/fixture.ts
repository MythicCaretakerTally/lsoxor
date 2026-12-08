// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 测试夹具：中债「历史数据」页的裁剪版（不联网）。
 *
 * 表头保留上游原样（含 `<!-- 月 -->` 注释），数据行按页面形状：一行 10 个 `<td>`，
 * 日期降序，每个日期三条曲线。数值取自 2026-12-02 的真实响应。
 */

/** 三条曲线的上游名。 */
export const TREASURY = '中债国债收益率曲线';
export const BANK_AAA = '中债商业银行普通债收益率曲线(AAA)';
export const MTN_AAA = '中债中短期票据收益率曲线(AAA)';

/** 表头一行：上游在每个期限中间夹了 HTML 注释。 */
const HEADER = `<tr>
  <td><!-- 曲线名称 -->曲线名称</td>
  <td><!-- 日期 -->日期</td>
  <td>3<!-- 月 -->月</td>
  <td>6<!-- 月 -->月</td>
  <td>1<!-- 年 -->年</td>
  <td>3<!-- 年 -->年</td>
  <td>5<!-- 年 -->年</td>
  <td>7<!-- 年 -->年</td>
  <td>10<!-- 年 -->年</td>
  <td>30<!-- 年 -->年</td>
</tr>`;

/** 一个日期、三条曲线（2026-12-02 实测值；中短票的 30 年格是空的）。 */
export const DAY_1202: readonly (readonly string[])[] = [
  [TREASURY, '2026-12-02', '1.1804', '1.1929', '1.1666', '1.1845', '1.3062', '1.3759', '1.5509', '2.0383'],
  [BANK_AAA, '2026-12-02', '1.3956', '1.4100', '1.4302', '1.5202', '1.6226', '1.7625', '1.8234', '2.2705'],
  [MTN_AAA, '2026-12-02', '1.4341', '1.4350', '1.4603', '1.6475', '1.7321', '1.8933', '1.9859', ''],
];

/** 前一天，只有国债（用来看顺序与「某天缺一条」）。 */
export const DAY_1201: readonly (readonly string[])[] = [
  [TREASURY, '2026-12-01', '1.1900', '1.1900', '1.1713', '1.1877', '1.3075', '1.3833', '1.5626', '2.0471'],
];

/**
 * 把数据行装进整页 HTML。
 * @param rows - 每行 10 个单元格。
 * @param header - 表头（默认是上游原样）。
 * @returns 一份可交给 `parseHistoryTable` 的页面。
 */
export function page(
  rows: readonly (readonly string[])[],
  header: string = HEADER,
): string {
  const body = rows
    .map((cells) => `<tr>\n${cells.map((cell) => `  <td style="text-align: left">${cell}</td>`).join('\n')}\n</tr>`)
    .join('\n');
  return `<!DOCTYPE html PUBLIC "-//W3C//DTD XHTML 1.0 Transitional//EN" "http://www.w3.org/TR/xhtml1/DTD/xhtml1-transitional.dtd">
<html><head><meta http-equiv="Content-Type" content="text/html; charset=UTF-8"><title>历史数据</title></head>
<body><div id="Content"><table width="100%"><tr><td>曲线名称</td><td><select id="qxId"><option value="ycqx">全部</option></select></td></tr></table></div>
<div id="gjqxData"><table border="0" cellspacing="0" cellpadding="0">${header}${body}</table></div>
</body></html>`;
}
