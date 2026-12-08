/**
 * 把发布计划打给人看。
 *
 * 顺序要**每次**都打印出来、而不是只在发布时才算:一次被打断的发布在 registry 上
 * 留下的正好是这个序列的一个前缀,所以"这次发布本来打算按什么次序走"是唯一能判断
 * "断在哪、还剩什么"的东西。理由见 DeepSeek Harness 0.2.1-rc.3 的发布脚本
 * —— *"printing it on every pull request is what makes a change to the order
 * reviewable rather than only observable during a publication"*。
 */

import { CHANNELS, declaredChannels } from './channels.mjs';

/**
 * 打印成员、通道归属、发布顺序,以及没有参与排序的 peer 声明。
 * @param plan - `planRelease` 的结果。
 * @param log - 输出。
 * @returns 计划可用时为 true。
 */
export function reportPlan(plan, log = console.log) {
  const aside = plan.channel === undefined
    ? ''
    : `;通道 ${plan.channel} 可发布 ${plan.publishable.length} 个,排除 ${plan.excluded.length} 个${plan.excluded.length > 0 ? `(${plan.excluded.join('、')})` : ''}`;
  const only = plan.only === undefined ? '' : `;只发布 ${plan.only.join('、')}`;
  log(`workspace 成员 ${plan.members.length} 个,其中可发布 ${plan.members.filter((member) => !member.private).length} 个${aside}${only}:`);
  for (const member of plan.members) {
    const channels = declaredChannels(member.manifest);
    const only = !Array.isArray(channels) || channels.length === CHANNELS.length ? '' : `  (仅 ${channels.join('、')})`;
    log(`  ${member.private ? '·' : '✓'} ${member.name}@${member.version ?? '(无版本)'}  ${member.directory}${only}`);
  }
  log('');

  if (plan.failures.length > 0) {
    log(`发布计划不成立(${plan.failures.length} 项):`);
    for (const failure of plan.failures) log(`  ✗ ${failure}`);
    return false;
  }

  const width = String(plan.ordered.length).length;
  log(`发布顺序(${plan.ordered.length} 个包)—— 严格按这个次序上传:`);
  for (const [index, member] of plan.ordered.entries()) {
    log(`  ${String(index + 1).padStart(width, ' ')}  ${member.name}@${member.version}`);
  }
  if (plan.dropped.length > 0) {
    log(`\n  ${plan.dropped.length} 条 peer 声明不参与排序(npm 装包时不代装 peer,不满足只是警告):`);
    for (const edge of plan.dropped) log(`    ${edge.peer} 先于 ${edge.consumer}`);
  }
  log('\n发布顺序:已解析,安装边全部满足。');
  return true;
}
