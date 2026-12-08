/**
 * 发布顺序:把 workspace 的依赖图排成一条"谁必须先上 registry"的线。
 *
 * 判据对齐 DeepSeek Harness 0.2.1-rc.3 的 `publishOrder`:
 *
 *   · 只按 **npm 安装时会解析的段**建硬边 —— 逐字 *"Dependency sections a consumer
 *     must publish after, because npm resolves them when the package is installed"*;
 *     这些边成环就是缺陷,报出来而不是绕过去;
 *   · `peerDependencies` 只"尽量"参与 —— 逐字 *"npm never installs a peer on the
 *     package's behalf — an unmet peer is a warning, not a resolution failure"*,
 *     所以它与安装边矛盾时丢弃,而且**逐条报出**:丢一条边是一次真实的发布决定,
 *     不是实现细节;
 *   · 平局按包名排,让顺序可复现、也能被评审。
 */

/** npm 装包时会解析的段。 */
export const INSTALL_SECTIONS = ['dependencies', 'optionalDependencies'];

/** 只影响"尽量先发"、不构成安装前提的段。 */
export const PEER_SECTIONS = ['peerDependencies'];

/**
 * 一个成员在指定段里指向**本仓库其它成员**的依赖。
 * @param member - 声明方。
 * @param sections - 要读的段。
 * @param byName - 全部成员。
 * @returns 目标成员与原始 spec。
 */
export function internalEdges(member, sections, byName) {
  const edges = [];
  for (const section of sections) {
    for (const [target, spec] of Object.entries(member.manifest[section] ?? {})) {
      const other = byName.get(target);
      if (other === undefined) continue;
      edges.push({ target: other, spec: String(spec), section });
    }
  }
  return edges;
}

/**
 * 排一次发布。
 * @param members - 要发布的成员(次序无关:函数自己按包名排平局)。
 * @param byName - 同上,按名字索引;可以包含不发布的成员(边的目标要在里面)。
 * @returns `ordered` 是上传次序;`dropped` 是没能参与排序的 peer 声明。
 * @throws 安装边成环,或两种边混成的环让某条安装边无法满足。
 */
export function publishOrder(members, byName) {
  const installOf = (member) => internalEdges(member, INSTALL_SECTIONS, byName);
  // 平局按名字排 —— 保证放在这里而不是调用方,否则"顺序可复现"就取决于谁怎么摆数组。
  const sorted = [...members].sort((left, right) => left.name.localeCompare(right.name));

  // 安装边自己必须无环。先单独判它:一条 peer 边接进安装边时,混着判会把
  // 本来排得开的图误报成环。
  const visiting = new Set();
  const done = new Set();
  const checkInstall = (member, path) => {
    if (done.has(member.name)) return;
    if (visiting.has(member.name)) {
      throw new Error(`安装依赖成环:${[...path, member.name].join(' -> ')}`);
    }
    visiting.add(member.name);
    for (const edge of installOf(member)) checkInstall(edge.target, [...path, member.name]);
    visiting.delete(member.name);
    done.add(member.name);
  };
  for (const member of sorted) checkInstall(member, []);

  /** 一个成员通过安装边能到达的所有成员 —— 用来判断"这条 peer 边会不会反过来要求它排前面"。 */
  const closureOf = (member) => {
    const reached = new Set();
    const walk = (current) => {
      for (const edge of installOf(current)) {
        if (reached.has(edge.target.name)) continue;
        reached.add(edge.target.name);
        walk(edge.target);
      }
    };
    walk(member);
    return reached;
  };

  const ordered = [];
  const dropped = [];
  const placed = new Set();
  const onStack = new Set();
  const visit = (member) => {
    if (placed.has(member.name) || onStack.has(member.name)) return;
    onStack.add(member.name);
    for (const edge of installOf(member)) visit(edge.target);
    for (const edge of internalEdges(member, PEER_SECTIONS, byName)) {
      // peer 要求对方先发,但安装边已经要求对方后发 —— 这条只能丢。
      // (反之亦然:已经在栈上意味着它是祖先,先发它就违反了安装边。)
      if (closureOf(edge.target).has(member.name) || onStack.has(edge.target.name)) {
        dropped.push({ consumer: member.name, peer: edge.target.name });
        continue;
      }
      visit(edge.target);
    }
    onStack.delete(member.name);
    placed.add(member.name);
    ordered.push(member);
  };
  for (const member of sorted) visit(member);

  // 混着两种边时,一条 peer 边可能把安装边的目标按在栈上,于是消费者被排到它前面。
  // 下游发现不了这种错,只会在用户装包时炸 —— 所以按这个顺序存在的理由再验一遍。
  const position = new Map(ordered.map((member, index) => [member.name, index]));
  for (const member of ordered) {
    for (const edge of installOf(member)) {
      const target = position.get(edge.target.name);
      if (target !== undefined && target < position.get(member.name)) continue;
      throw new Error(
        `没有任何顺序能同时满足 ${edge.target.name} 先于 ${member.name}(peer 与安装边混成的环)`,
      );
    }
  }
  return { ordered, dropped };
}
