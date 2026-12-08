/**
 * `latest` 通道要求的 git tag。
 *
 * 一次发布以核心版本命名,tag 是 `v<核心版本>`。只发非核心包时没有核心可对,
 * 组合包 workbench 的版本就是宣布的版本;没有 workbench 时只能是单个包,用它
 * 自己的名字:tag 写成 `<包名>-v<版本>`,让 "发的是哪个包" 在 GitHub 的 tag
 * 列表里也读得出来,而不是挂到另一个包的版本号下。
 *
 * @param members - 打包目录里的成员(至少一个)。
 * @returns 期望的 tag。
 */
export function latestSourceTag(members) {
  const core = members.find((member) => member.name === 'dsh-invest');
  if (core !== undefined) return `v${core.version}`;
  const workbench = members.find((member) => member.name === 'dsh-invest-workbench');
  if (workbench !== undefined) return `dsh-invest-workbench-v${workbench.version}`;
  if (members.length === 1 && members[0] !== undefined) {
    return `${members[0].name}-v${members[0].version}`;
  }
  const names = members.map((member) => `${member.name}@${member.version}`).join('、');
  throw new Error(
    `latest 的成员里既没有 dsh-invest 也没有 dsh-invest-workbench,包级 tag 只支持单个包的发布;这次有 ${members.length} 个:${names} —— 用 --only 一次只发一个`,
  );
}
