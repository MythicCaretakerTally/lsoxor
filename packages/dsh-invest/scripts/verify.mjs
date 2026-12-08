/**
 * 产物行为验证(发布前必跑)。
 *
 * 这个脚本**不碰宿主、不装插件**:它把 `lib/index.js` 与 `lib/client.js` 当作
 * 纯产物,用替身构造宿主契约,逐条断言两侧真的按约定工作。
 *
 * 为什么需要它:esbuild 只保证「能打包」,不保证「接对了」——
 * banner id 写错、席位 key 写错、`apply` 不导出、handler 形状不对,
 * 全都能构建通过而在真实宿主里静默失效(或整条客户端启动链 pending)。
 * 静态检查抓不到这些,只有真的调用一次才行。
 *
 * ⚠️ **这里刻意不装 React 渲染器**:替身模块表只提供 `createElement` / `Fragment` /
 * `Component`(后者是必需的,产物里的错误边界在模块求值时就 `extends` 它)。
 * 所以**不要在本脚本里断言渲染结果** —— 手写调用函数组件得不到钩子、reconciliation
 * 与 DOM 相关的任何保证,那种断言是恒真的假绿灯。渲染断言属于 `tests/client/`
 * (vitest + jsdom + 真 React),分工见 AGENTS.md。
 * @module dsh-invest/scripts/verify
 */

import { mkdtemp, readFile, readdir, rm, stat } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

/*
 * 湖是机器级的：verify 必须把它关进临时 DSH_HOME，否则会往真实的
 * ~/.dsh/invest/lake 写。必须在 apply 之前设置。
 */
const verifyHome = await mkdtemp(join(tmpdir(), 'dsh-invest-verify-home-'));
process.env.DSH_HOME = verifyHome;

/** 断言失败即退出码 1(收集全部失败再报,不要第一个错就停)。 */
const failures = [];

/**
 * 记录一条断言结果。
 * @param ok - 是否通过。
 * @param label - 断言的可读描述。
 * @param detail - 失败时附带的现场。
 */
function check(ok, label, detail = '') {
  if (ok) {
    console.log(`  ✓ ${label}`);
    return;
  }
  console.error(`  ✗ ${label}${detail === '' ? '' : ` —— ${detail}`}`);
  failures.push(label);
}

/** 把响应替身收集成可断言的结构。 */
function makeRes() {
  const res = {
    statusCode: 0,
    headers: {},
    body: '',
    setHeader(name, value) {
      this.headers[name] = value;
    },
    end(body) {
      this.body = body ?? '';
    },
  };
  return res;
}

/** 发一次请求给 handler,返回响应替身。 */
function call(handler, { method = 'GET', url = '/', address = '127.0.0.1' }) {
  const res = makeRes();
  handler({ method, url, socket: { remoteAddress: address } }, res);
  return res;
}

/**
 * 同上,但等异步路由结算。
 *
 * `/chart` 要读盘,所以它是处理器里唯一返回 Promise 的路径;同步 `call` 会在响应头
 * 还没写之前就把替身交出去。没有 body 的 `POST`(无存储)也走这条,因为它同样
 * 是 async 函数。带 body 的 POST 需要事件流替身,那属于 vitest 的职责,不在这里重造。
 */
async function callAsync(handler, { method = 'GET', url = '/', address = '127.0.0.1' }) {
  const res = makeRes();
  await handler({ method, url, socket: { remoteAddress: address } }, res);
  return res;
}

/** JSON 解析响应体(解析失败返回 null,由调用方断言)。 */
function json(res) {
  try {
    return JSON.parse(res.body);
  } catch {
    return null;
  }
}

/** 文件存在且是普通文件(目录不算)。 */
async function exists(path) {
  try {
    // package.json 的 files 可以列出目录(npm 会递归打包);判据只问「存在吗」。
    const info = await stat(path);
    return info.isFile() || info.isDirectory();
  } catch {
    return false;
  }
}

// ---------- host 半 ----------

console.log('host 半 (lib/index.js):');
const host = await import('../lib/index.js');
check(host.name === 'dsh-invest', '导出 name === dsh-invest', String(host.name));
check(typeof host.apply === 'function', '导出 apply 函数');
check(host.ROUTE_PREFIX === '/dsh-invest', '导出 ROUTE_PREFIX', String(host.ROUTE_PREFIX));
check(typeof host.createInvestHandler === 'function', '导出 createInvestHandler');
/*
 * Config 是 schemastery 的 schema 实例 —— 它是**可调用的**(`Config(value)` 返回
 * 解析后的配置),所以 typeof 是 'function' 而不是 'object'。
 * 这里同时钉住设置机制真正消费的那三样元数据:默认值、volatile 标记、loose 标记。
 * 少了 volatile,Plugins 页不会出现这张卡片;少了 loose,一个过期值会让 entry 加载失败。
 */
check(typeof host.Config === 'function', '导出 Config(宿主据此校验 config: 并派生设置表单)', typeof host.Config);
check(host.Config?.type === 'object', 'Config 是对象 schema', String(host.Config?.type));
const configFields = host.Config?.dict ?? {};
/** 用户偏好:客户端按字段名写,且必须 volatile。 */
const PREF_FIELDS = ['colorScheme', 'panelSwitch', 'pinToSidebar', 'externalLinkOpening', 'updateChannel', 'experienceImprovement'];
/** 只出现在插件详情页的 agent 开关:同样 volatile,由宿主表单画成开关。 */
const AGENT_FIELDS = ['injectInvestAction'];
/** 部署方观测开关:刻意非 volatile,不出现在 Plugins 表单里。 */
const OBSERVABILITY_FIELDS = ['logLevel', 'telemetry', 'otlpEndpoint'];
/** 部署方场景选择保险丝:与观测开关同类,非 volatile。 */
const SCENE_SELECTION_FIELDS = ['sceneSelection'];
/** 部署方启动恢复开关:非 volatile。 */
const RESTORE_FIELDS = ['restoreOnBoot'];
check(
  JSON.stringify(Object.keys(configFields))
    === JSON.stringify([...PREF_FIELDS, ...AGENT_FIELDS, ...OBSERVABILITY_FIELDS, ...SCENE_SELECTION_FIELDS, ...RESTORE_FIELDS]),
  'Config 字段 = 客户端偏好 + 部署方观测开关 + 场景选择',
  JSON.stringify(Object.keys(configFields)),
);
check(
  [...PREF_FIELDS, ...AGENT_FIELDS].every((field) => configFields[field]?.meta?.volatile === true),
  '偏好字段都标了 volatile(可在线上改而不重挂 entry)',
);
check(
  [...OBSERVABILITY_FIELDS, ...SCENE_SELECTION_FIELDS]
    .every((field) => configFields[field]?.meta?.volatile !== true),
  '观测/场景字段刻意非 volatile(不出现在 Plugins 表单里)',
);
check(
  Object.values(configFields).every((one) => one?.meta?.loose === true),
  'Config 每个字段都标了 loose(过期值降级为默认,而不是让 entry 加载失败)',
);
check(
  Object.values(configFields).every((one) => one?.meta?.default !== undefined),
  'Config 每个字段都有默认值',
);

// 路由表:handler 自身的行为。
// 偏好由 apply 从 config 解析后传进来,这里直接给一份固定值 —— 它只影响 /health 的回显。
const TEST_PREFS = { panelSwitch: 'ask' };
const handler = host.createInvestHandler(TEST_PREFS);
const health = call(handler, { url: '/health' });
const healthBody = json(health);
check(health.statusCode === 200, 'GET /health → 200', String(health.statusCode));
check(healthBody?.ok === true, 'GET /health 回 ok:true');
check(healthBody?.stages === 3, 'GET /health 报阶段数 3', String(healthBody?.stages));
check(
  JSON.stringify(healthBody?.prefs) === JSON.stringify(TEST_PREFS),
  'GET /health 回显生效偏好(诊断「设置到底有没有生效」)',
  JSON.stringify(healthBody?.prefs),
);
check(health.headers['cache-control'] === 'no-store', 'health 明确禁缓存');
check(
  health.headers['content-type'] === 'application/json; charset=utf-8',
  'health 的 content-type 是 JSON',
  String(health.headers['content-type']),
);

const stages = call(handler, { url: '/stages' });
const stagesBody = json(stages);
check(stages.statusCode === 200, 'GET /stages → 200', String(stages.statusCode));
check(stagesBody?.value?.length === 3, 'GET /stages 回 3 个阶段', String(stagesBody?.value?.length));
// locale 协议:响应与语言无关,自带两种语言并声明可用集合。
check(
  JSON.stringify(stagesBody?.locales) === JSON.stringify(['zh', 'en']),
  'GET /stages 声明 locales = [zh, en]',
  JSON.stringify(stagesBody?.locales),
);
check(stagesBody?.defaultLocale === 'en', 'GET /stages 声明 defaultLocale = en', String(stagesBody?.defaultLocale));
check(
  stagesBody?.value?.every((one) => typeof one.title?.zh === 'string' && typeof one.title?.en === 'string'),
  '每个阶段的 title 都是双语对象(响应与语言无关)',
);

/*
 * 阶段 id 序列是**对外契约**(界面、路由与将来的持久化都按 id 引用),
 * 所以这里逐项钉住,而不是只查首尾 —— 只查首尾时,中间插错/漏掉一个 id 不会被发现。
 * 「决策 / 建仓 / 持有」三者合并成「交易」的那次改动,正是靠这条断言证明合并生效;
 * 同理,按 09 D-14 收回第四段 `review`(复盘不是一个可进入的阶段)也由它证明。
 */
const stageIds = stagesBody?.value?.map((one) => one.id);
check(
  JSON.stringify(stageIds) === JSON.stringify(['discover', 'research', 'trade']),
  '阶段 id 序列是 discover → research → trade',
  JSON.stringify(stageIds),
);
check(!stageIds?.includes('review'), '已收回的第四段 id「review」不再出现');
for (const gone of ['decide', 'entry', 'hold']) {
  check(!stageIds?.includes(gone), `已合并的阶段 id「${gone}」不再出现`);
}

// 合并不能把内容丢掉:交易阶段必须同时带着原来三段的关键产出与错误。
// 文案是双语对象,所以按**中文**那一侧比对(英文侧的完整性由 vitest 的阶段表测试守)。
const tradeStage = stagesBody?.value?.find((one) => one.id === 'trade');
check(tradeStage?.title?.zh === '交易', '交易阶段的中文标题是「交易」', String(tradeStage?.title?.zh));
check(tradeStage?.title?.en === 'Trading', '交易阶段的英文标题是 Trading', String(tradeStage?.title?.en));
check(tradeStage?.slug === 'trade', '交易阶段的 slug 是 trade', String(tradeStage?.slug));
const zhOf = (list) => (list ?? []).map((one) => one?.zh);
for (const artifact of ['买入理由与失效条件', '分批计划', '成交记录与持仓成本', '跟踪清单']) {
  check(zhOf(tradeStage?.artifacts).includes(artifact), `交易阶段保留产出物「${artifact}」`);
}
for (const pitfall of ['一次性满仓', '计划外的追高', '把波动当逻辑变化']) {
  check(zhOf(tradeStage?.pitfalls).includes(pitfall), `交易阶段保留常见错误「${pitfall}」`);
}
check(
  (tradeStage?.artifacts?.length ?? 0) > 3 && (tradeStage?.pitfalls?.length ?? 0) > 2,
  '交易阶段因合并而比其余阶段更厚(产出与错误都不止两条)',
);

check(
  stagesBody?.value?.every((one) => Array.isArray(one.artifacts) && one.artifacts.length > 0),
  '每个阶段都有产出物',
);

// 全路径形式也要容错(有的载体给 /dsh-invest/stages 而不是 /stages)
const fullPath = call(handler, { url: '/dsh-invest/stages' });
check(fullPath.statusCode === 200, '全路径 /dsh-invest/stages 也命中', String(fullPath.statusCode));

// 访问门:非本机一律 403(这是安全边界,不是提示)
const remote = call(handler, { url: '/stages', address: '10.0.0.5' });
check(remote.statusCode === 403, '非 loopback 请求 → 403', String(remote.statusCode));
const noAddress = call(handler, { url: '/stages', address: '' });
check(noAddress.statusCode === 403, '读不到远端地址 → 拒绝(不做放行降级)', String(noAddress.statusCode));

// 方法门与 404
const post = call(handler, { url: '/stages', method: 'POST' });
check(post.statusCode === 405, 'POST → 405', String(post.statusCode));
const telemetryNoLayer = call(handler, { url: '/telemetry' });
check(telemetryNoLayer.statusCode === 503, 'GET /telemetry 无观测层 → 503', String(telemetryNoLayer.statusCode));
const telemetryRemote = call(handler, { url: '/telemetry', address: '10.0.0.5' });
check(telemetryRemote.statusCode === 403, '非 loopback 的 /telemetry → 403', String(telemetryRemote.statusCode));
const telemetryWithLayer = call(
  host.createInvestHandler(TEST_PREFS, undefined, {
    telemetry: (limit) => ({ records: [], events: [], counters: { byLevel: {}, byName: {}, byEvent: {}, dropped: 0, writeErrors: 0, otlpFailures: 0 }, now: 1, files: { logs: null, events: null }, capture: 'ready', otlp: 'off', limit }),
  }),
  { url: '/telemetry?limit=7' },
);
check(telemetryWithLayer.statusCode === 200, 'GET /telemetry 有观测层 → 200', String(telemetryWithLayer.statusCode));
check(json(telemetryWithLayer)?.ok === true && json(telemetryWithLayer)?.limit === 7,
  '/telemetry 回 ok 与限流后的条数', JSON.stringify(json(telemetryWithLayer)));
// 内嵌探测:产物里真的挂上了这条路由,且地址门与页面共用(loopback 不进)。
const probeHandler = host.createInvestHandler(TEST_PREFS, undefined, {
  browserProbe: async (url) => ({ reachable: true, url, status: 200, xFrameOptions: 'DENY' }),
});
const probed = await callAsync(probeHandler, {
  url: `/browser-probe?url=${encodeURIComponent('https://example.com/a')}`,
});
check(probed.statusCode === 200 && json(probed)?.probe?.xFrameOptions === 'DENY',
  '/browser-probe 回探测结果', `${probed.statusCode} ${probed.body}`);
const probeLocal = await callAsync(probeHandler, {
  url: `/browser-probe?url=${encodeURIComponent('http://127.0.0.1:3000/')}`,
});
check(probeLocal.statusCode === 400, '/browser-probe 拒绝本机地址', String(probeLocal.statusCode));
const missing = call(handler, { url: '/nope' });
check(missing.statusCode === 404, '未知路由 → 404', String(missing.statusCode));
check(
  Array.isArray(json(missing)?.error?.routes) && json(missing).error.routes.length === host.ROUTE_INDEX.length,
  '404 响应里的路由清单与构建期生成的 ROUTE_INDEX 同长',
  `${json(missing)?.error?.routes?.length} vs ${host.ROUTE_INDEX.length}`,
);
for (const key of ['GET /dsh-invest/executor-sessions', 'POST /dsh-invest/trading/accounts', 'GET /dsh-invest/scenes', 'GET /dsh-invest/datasets', 'GET /dsh-invest/router/query']) {
  check(json(missing)?.error?.routes?.includes(key), `路由清单包含 ${key}`, JSON.stringify(json(missing)?.error?.routes));
}
check(
  json(missing)?.error?.routes?.includes('GET /dsh-invest/telemetry'),
  '路由清单里点名 /telemetry',
  JSON.stringify(json(missing)?.error?.routes),
);
check(
  json(missing)?.error?.routes?.includes('GET /dsh-invest/actions')
    && json(missing)?.error?.routes?.includes('POST /dsh-invest/actions/:name'),
  '路由清单里点名 CLI 的 /actions 两条(读清单 + 派发)',
  JSON.stringify(json(missing)?.error?.routes),
);
check(
  json(missing)?.error?.routes?.includes('GET /dsh-invest/charts')
    && json(missing)?.error?.routes?.includes('POST /dsh-invest/charts')
    && json(missing)?.error?.routes?.includes('DELETE /dsh-invest/charts/:slug')
    && json(missing)?.error?.routes?.includes('PUT /dsh-invest/charts/active'),
  '路由清单里点名 /charts 的读、建、删与 active',
  JSON.stringify(json(missing)?.error?.routes),
);
check(
  json(missing)?.error?.routes?.includes('GET /dsh-invest/onboarding')
    && json(missing)?.error?.routes?.includes('PUT /dsh-invest/onboarding'),
  '路由清单里点名首次引导',
  JSON.stringify(json(missing)?.error?.routes),
);
check(
  json(missing)?.error?.routes?.includes('GET /dsh-invest/data/:venue/bars'),
  '路由清单里点名行情路由',
  JSON.stringify(json(missing)?.error?.routes),
);
check(
  json(missing)?.error?.routes?.includes('GET /dsh-invest/data/:venue/calendar'),
  '路由清单里点名开市日历路由',
  JSON.stringify(json(missing)?.error?.routes),
);
check(
  json(missing)?.error?.routes?.includes('GET /dsh-invest/detail/:venue/:ticker/:section'),
  '路由清单里点名标的详情路由',
  JSON.stringify(json(missing)?.error?.routes),
);
check(
  json(missing)?.error?.routes?.includes('GET /dsh-invest/settings')
    && json(missing)?.error?.routes?.includes('PUT /dsh-invest/settings')
    && json(missing)?.error?.routes?.includes('GET /dsh-invest/update-check'),
  '路由清单里点名设置与更新检查',
  JSON.stringify(json(missing)?.error?.routes),
);

/*
 * 清单里每一条**静态** GET 都必须真的被分派。
 * 只跳过带 `:id` 的条目：它们会按资源是否存在回 404，不能拿 404 判“路由没接”。
 * 这条闸门抓的是「从分派里删了路由、忘了删清单」—— 那正是手写数组最常出的错。
 */
for (const line of host.ROUTE_INDEX) {
  if (!line.startsWith('GET ') || line.includes(':')) continue;
  // `/catalog/*` 在没接目录索引时是**条件分派**：整段落到 404，而不是 503。
  // 这里没有 extras，跳过；它真的有处理函数由 catalog 自己的用例钉住。
  if (line.includes('/dsh-invest/catalog/')) continue;
  const full = line.slice('GET '.length);
  const url = full === '/dsh-invest' ? '/' : full.slice('/dsh-invest'.length);
  const res = await callAsync(handler, { url });
  check(res.statusCode !== 404, `路由清单条目真的被分派:${full}`, String(res.statusCode));
}

/*
 * `/charts` 在**没有图库**时降级成 503,而不是 500 或静默 404 ——
 * "这个部署没接上文件存储"与"路由不存在"是两件事,界面据此决定要不要提示用户。
 */
const chartsNoStore = await callAsync(handler, { url: '/charts' });
check(chartsNoStore.statusCode === 503, 'GET /charts 无存储 → 503', String(chartsNoStore.statusCode));
check(json(chartsNoStore)?.code === 'not-implemented', '无存储的 GET /charts 回 not-implemented',
  JSON.stringify(json(chartsNoStore)));
const chartPostNoStore = await callAsync(handler, { url: '/charts', method: 'POST' });
check(chartPostNoStore.statusCode === 503, 'POST /charts 无存储 → 503',
  String(chartPostNoStore.statusCode));
const chartPut = await callAsync(handler, { url: '/charts/main', method: 'PUT' });
check(chartPut.statusCode === 503, 'PUT /charts/:slug 无存储 → 503', String(chartPut.statusCode));
check(json(chartPut)?.code === 'not-implemented', '/charts 的 503 用扁平错误体',
  JSON.stringify(json(chartPut)));
const chartRemote = await callAsync(handler, { url: '/charts', address: '10.0.0.5' });
check(chartRemote.statusCode === 403, '非 loopback 的 GET /charts → 403', String(chartRemote.statusCode));
check(json(chartRemote)?.code === 'forbidden', '/charts 的 403 用扁平错误体(与 200/409 同一套)',
  JSON.stringify(json(chartRemote)));

/*
 * 设置与更新检查:没有接线时降级成 503(「这个部署没接上」≠「没有这条路由」),
 * 而访问门仍然在最前面。
 */
const settingsNoStore = await callAsync(handler, { url: '/settings' });
check(settingsNoStore.statusCode === 503, 'GET /settings 无存储 → 503', String(settingsNoStore.statusCode));
check(json(settingsNoStore)?.code === 'not-implemented', '无存储的 GET /settings 回 not-implemented',
  JSON.stringify(json(settingsNoStore)));
const settingsPutNoStore = await callAsync(handler, { url: '/settings', method: 'PUT' });
check(settingsPutNoStore.statusCode === 503, 'PUT /settings 无存储 → 503', String(settingsPutNoStore.statusCode));
const settingsPost = await callAsync(handler, { url: '/settings', method: 'POST' });
check(settingsPost.statusCode === 405, 'POST /settings → 405', String(settingsPost.statusCode));
const settingsRemote = await callAsync(handler, { url: '/settings', address: '10.0.0.5' });
check(settingsRemote.statusCode === 403, '非 loopback 的 GET /settings → 403', String(settingsRemote.statusCode));
const updateNoWire = await callAsync(handler, { url: '/update-check' });
check(updateNoWire.statusCode === 503, 'GET /update-check 无接线 → 503', String(updateNoWire.statusCode));
check(json(updateNoWire)?.code === 'not-implemented', '无接线的 update-check 回 not-implemented',
  JSON.stringify(json(updateNoWire)));

/*
 * `/actions`:没有动作面时回 503(「这个部署没接上」),而不是 404 —— 404 会让 CLI
 * 报「宿主太旧」。这条同时证明产物里真的接上了这条路由,而不只是写进了路由清单。
 */
const actionsNoFace = await callAsync(handler, { url: '/actions' });
check(actionsNoFace.statusCode === 503, 'GET /actions 无动作面 → 503', String(actionsNoFace.statusCode));
check(json(actionsNoFace)?.code === 'not-implemented', '无动作面的 GET /actions 回 not-implemented',
  JSON.stringify(json(actionsNoFace)));

// apply 的接线:三条可选注入(webServer / storageDomain / tools)+ 注册 + 清理
{
  const requested = [];
  const provided = new Map();
  const registered = [];
  const registeredTools = [];
  const cleanups = [];
  let disposeCalls = 0;
  let toolDisposeCalls = 0;
  const webServer = {
    register(route) {
      registered.push(route);
      return () => { disposeCalls += 1; };
    },
  };
  const tools = {
    register(definition) {
      registeredTools.push(definition);
      return () => { toolDisposeCalls += 1; };
    },
  };
  /*
   * 替身只在**依赖都在**时才跑 inject 回调 —— 这是 cordis 的语义,不是便利。
   * 之前这里无条件调用 fn,于是"服务缺席"这条路从来没被走过;storageDomain 加进来
   * 之后那个替身立刻说了假话(它把 storage 回调也跑了)。
   */
  const ctx = {
    effect(fn) {
      cleanups.push(fn());
    },
    provide(name, value) {
      requested.push(name);
      provided.set(name, value);
    },
    inject(deps, fn) {
      requested.push(...deps);
      check(typeof fn === 'function', 'apply 的 inject 回调是函数');
      const services = { webServer, tools };
      if (deps.every((dep) => services[dep] !== undefined)) fn({ get: (name) => services[name] });
      return { dispose() {} };
    },
  };
  /*
   * 端到端走一遍**真的 schema**:`Config({...})` 产出的是 Volatile 引用而不是字符串,
   * 而 resolvePrefs 必须穿过引用读到值。这条断言就是在真实产物上验证这层穿透 ——
   * 把配置读成 `{}` 的那次事故正是这里抓住的。
   */
  host.apply(ctx, host.Config({ panelSwitch: 'ask' }));
  check(requested.includes('webServer'), 'apply 通过 ctx.inject 注入 webServer');
  check(requested.includes('investIndicatorEngines'), 'apply 用 ctx.provide 提供 investIndicatorEngines 服务');
  check(requested.includes('invest'), 'apply 用 ctx.provide 提供 invest 服务');
  check(requested.includes('investMarket'), 'apply 用 ctx.provide 提供 investMarket 消费面');
  check(requested.includes('investTelemetry'), 'apply 用 ctx.provide 提供 investTelemetry 观测面');
  const investSeam = provided.get('invest');
  check(Object.isFrozen(investSeam), 'ctx.invest 是冻结的窄面');
  check(
    JSON.stringify(Object.keys(investSeam ?? {}).sort()) === JSON.stringify(['credentialStore', 'credentials', 'datasets', 'features', 'fetchBytes', 'homeDir', 'provideDataset', 'provideDatasets', 'provideProviderConfig', 'provideScene', 'provideSceneBinding', 'provideVenue', 'provideVenues', 'providerConfigs', 'scenes', 'venues']),
    'ctx.invest 只暴露文档窄面',
    JSON.stringify(Object.keys(investSeam ?? {})),
  );
  const marketSeam = provided.get('investMarket');
  check(Object.isFrozen(marketSeam), 'ctx.investMarket 是冻结的只读面');
  check(
    JSON.stringify(Object.keys(marketSeam ?? {}).sort()) === JSON.stringify(['catalog', 'quoteBatch', 'revision', 'sources', 'venues']),
    'ctx.investMarket 只暴露 venues/sources/revision/quoteBatch/catalog',
    JSON.stringify(Object.keys(marketSeam ?? {})),
  );
  check(requested.includes('investActions'), 'apply 用 ctx.provide 提供 investActions 服务(子插件注册宿主动作)');
  check(requested.includes('storageDomain'), 'apply 也注入了 storageDomain(存储是可选接缝)');
  check(requested.includes('tools'), 'apply 也注入了 tools(agent 工具是可选接缝)');
  check(registered.length === 1, 'apply 注册了 1 条路由', String(registered.length));
  check(registered[0]?.kind === 'prefix', '注册的是 prefix 路由', String(registered[0]?.kind));
  check(registered[0]?.path === '/dsh-invest', '路由前缀是 /dsh-invest', String(registered[0]?.path));
  check(typeof registered[0]?.handler === 'function', '路由带 handler');
  check(registeredTools.length === 1, 'apply 注册了 invest_action 工具', String(registeredTools.length));
  check(registeredTools[0]?.name === 'invest_action', '工具名是 invest_action',
    String(registeredTools[0]?.name));
  const appliedToolResult = await registeredTools[0].execute({
    name: 'list_actions',
    args: { query: '^backtest\\.run$' },
  });
  check(appliedToolResult?.ok === true, 'invest_action 的 list_actions 可执行',
    JSON.stringify(appliedToolResult));
  check(
    Array.isArray(appliedToolResult?.result?.actions)
      && appliedToolResult.result.actions.some((action) => action.name === 'backtest.run'),
    'apply 注册了 backtest.run 宿主动作(没有页面也能发现)',
    JSON.stringify(appliedToolResult?.result?.actions?.map((action) => action.name)),
  );
  const appliedIndex = await registeredTools[0].execute({ name: 'list_actions' });
  check(
    Array.isArray(appliedIndex?.result?.groups)
      && appliedIndex.result.groups.some((group) => group.actions?.includes('backtest.run')),
    '裸 list_actions 只回按前缀分组的索引',
    JSON.stringify(appliedIndex?.result?.groups),
  );
  const appliedToolLine = registeredTools[0].output.render(
    { name: 'list_actions' },
    appliedIndex,
  );
  check(
    typeof appliedToolLine?.[0]?.text === 'string'
      && appliedToolLine[0].text.includes('"connected"')
      && appliedToolLine[0].text.includes('"groups"'),
    '工具 render(args, value) 把清单正文带到模型',
    JSON.stringify(appliedToolLine),
  );
  const appliedHealth = json(call(registered[0].handler, { url: '/health' }));
  check(
    appliedHealth?.observability?.logLevel === 'info'
      && appliedHealth?.observability?.telemetry === 'local',
    '/health 回显观测开关(默认 info / local)',
    JSON.stringify(appliedHealth?.observability),
  );
  check(
    appliedHealth?.venues !== undefined && appliedHealth?.stream !== undefined
      && appliedHealth?.router !== undefined && appliedHealth?.errors !== undefined,
    '/health 同时有 venues/stream/router/errors 四段',
    JSON.stringify(Object.keys(appliedHealth ?? {})),
  );
  check(
    JSON.stringify(appliedHealth?.prefs) === JSON.stringify({ colorScheme: 'cn', externalLinkOpening: 'browser', updateChannel: 'latest', experienceImprovement: true, panelSwitch: 'ask', pinToSidebar: true }),
    'apply 从真 config(Volatile 引用)解析出生效偏好',
    JSON.stringify(appliedHealth?.prefs),
  );
  // storageDomain 缺席:不该有半条存储 effect 被登记(失败要互不牵连),
  // 而 health 里的 `storage` **仍然在**,状态说得出"服务还没到"。
  // 十八条 effect:交易动作、详情动作、目录动作、行情动作、设置动作、图表文档动作、回测动作、
  // 图表回测动作、invest 运行时、provider 配置注册表、invest Hub、dataset hub/reader、scene 账本、
  // 实盘 detach 动作、消息中心、最后那条清理链(其余两条随宿主服务到位/缺席增减)。
  check(cleanups.length === 18 && typeof cleanups[0] === 'function',
    'apply 登记了清理函数(交易/详情/目录/设置/图表/回测/实盘动作 + invest 运行时 + 路由内部 + 最后那条)', String(cleanups.length));
  check(appliedHealth?.storage?.state === 'uninitialized',
    'storageDomain 缺席时 health 的 storage 是 uninitialized(服务还没到,而不是"没有这个字段")',
    JSON.stringify(appliedHealth?.storage));
  cleanups[cleanups.length - 1]?.();
  check(disposeCalls === 1, '清理时调用了路由 disposer', String(disposeCalls));
  check(toolDisposeCalls === 1, '清理时调用了工具 disposer', String(toolDisposeCalls));
}

/*
 * 图库的接线:默认图必须落在 `DSH_INVEST_WORKSPACE` 下,而且是在**第一次请求**
 * 时才落盘(apply 期间不碰磁盘)。这两条一起才有意义:只测"文件建出来了"会漏掉
 * "apply 时就把目录写了",而那会让插件加载依赖工作区的可写性。
 */
{
  const workspace = await mkdtemp(join(tmpdir(), 'dsh-invest-verify-'));
  const previous = process.env.DSH_INVEST_WORKSPACE;
  process.env.DSH_INVEST_WORKSPACE = workspace;
  try {
    const registered = [];
    host.apply({
      effect(fn) { fn(); },
      provide() { /* 服务面不是这条断言的对象 */ },
      inject(deps, fn) {
        if (deps.includes('webServer')) {
          fn({
            get: () => ({
              register(route) { registered.push(route); return () => {}; },
            }),
          });
        }
        return { dispose() {} };
      },
    });
    // apply 刚返回时,工作区里不该有 `.dsh/invest`:目录是第一次请求建的。
    let createdEarly = true;
    try {
      await readFile(join(workspace, '.dsh', 'invest', 'charts', 'binance-btc-usdt-60', 'chart.json'), 'utf8');
    } catch {
      createdEarly = false;
    }
    check(!createdEarly, 'apply 期间不碰磁盘(默认文档在第一次请求时才落盘)');

    const first = await callAsync(registered[0].handler, { url: '/charts' });
    check(first.statusCode === 200, '经 apply 的 GET /charts → 200', String(first.statusCode));
    const firstBody = json(first);
    check(
      firstBody?.charts?.length === 1 && firstBody?.active === 'binance-btc-usdt-60',
      '第一次 GET /charts 建出默认图并设为当前',
      JSON.stringify({ charts: firstBody?.charts?.length, active: firstBody?.active }),
    );
    const onDisk = JSON.parse(await readFile(join(workspace, '.dsh', 'invest', 'charts', 'binance-btc-usdt-60', 'chart.json'), 'utf8'));
    check(
      onDisk?.schemaVersion === 2
        && onDisk?.instrument?.venue === 'binance'
        && onDisk?.instrument?.market === 'spot'
        && onDisk?.instrument?.ticker === 'BTC/USDT'
        && onDisk?.timeframe === '60',
      '默认文档落盘(schemaVersion 2 / instrument / BTC/USDT / 60)',
      JSON.stringify({ v: onDisk?.schemaVersion, i: onDisk?.instrument, t: onDisk?.timeframe }),
    );
    const again = await callAsync(registered[0].handler, { url: '/charts/binance-btc-usdt-60' });
    check(json(again)?.source === 'file', '按 slug 读到同一份文档（source=file）',
      String(json(again)?.source));

    // 设置走同一个会话工作区:第一次 GET 读出厂值,且**不**建 settings.json。
    const settingsFirst = await callAsync(registered[0].handler, { url: '/settings' });
    check(settingsFirst.statusCode === 200, '经 apply 的 GET /settings → 200',
      String(settingsFirst.statusCode));
    check(json(settingsFirst)?.settings !== undefined, 'GET /settings 回出厂设置',
      JSON.stringify(json(settingsFirst)?.settings));
    let settingsCreatedEarly = true;
    try {
      await readFile(join(workspace, '.dsh', 'invest', 'settings.json'), 'utf8');
    } catch {
      settingsCreatedEarly = false;
    }
    check(!settingsCreatedEarly, '只读设置不落盘(settings.json 在第一次保存时才建)');
  } finally {
    if (previous === undefined) delete process.env.DSH_INVEST_WORKSPACE;
    else process.env.DSH_INVEST_WORKSPACE = previous;
    await rm(workspace, { recursive: true, force: true });
  }
}

// storageDomain 在时:打开与关闭都接在 effect 上,health 里如实回报状态
{
  const cleanups = [];
  const effectLabels = [];
  const registered = [];
  let closed = 0;
  const domain = {
    name: 'dsh_invest',
    table() {
      return {
        get: () => undefined,
        entries: () => new Map().entries(),
        put: async () => {},
        delete: async () => true,
      };
    },
    close: async () => { closed += 1; },
  };
  const services = {
    webServer: { register(route) { registered.push(route); return () => {}; } },
    storageDomain: { open: async () => domain },
  };
  host.apply({
    effect(fn, label) { effectLabels.push(label ?? ''); cleanups.push(fn()); },
    inject(deps, fn) {
      if (deps.every((dep) => services[dep] !== undefined)) fn({ get: (name) => services[name] });
      return { dispose() {} };
    },
  });
  // Hub + dataset hub/reader + scene 账本 + provider 配置 + 交易动作 + 详情动作 + 目录动作 + 行情动作 + 设置动作 + 图表文档动作 + 回测动作 + 存储 + 消息中心 + 最后那条清理链。
  check(cleanups.length === 18, 'storageDomain 在时,存储也接进 effect', String(cleanups.length));
  // 打开是异步的:等一个宏任务,让 open 落定。
  await new Promise((resolve) => { setTimeout(resolve, 0); });
  const health = json(call(registered[0].handler, { url: '/health' }));
  check(health?.storage?.state === 'ready', 'health 里出现 storage 状态(ready)',
    JSON.stringify(health?.storage));
  check(health?.storage?.persistent === true, '存储可持久化时 persistent 为真',
    JSON.stringify(health?.storage));
  // 按标签找存储那条:顺序会随 apply 里的接线变化,标签不会。
  const storageCleanup = cleanups[effectLabels.indexOf('dsh-invest: storage')];
  storageCleanup?.();
  await new Promise((resolve) => { setTimeout(resolve, 0); });
  check(closed === 1, '清理时关闭了 storage domain', String(closed));
}

// 坏配置不能让路由接线失败:loose() 把不认识的值降级成默认值。
{
  const registered = [];
  const webServer = {
    register(route) { registered.push(route); return () => {}; },
  };
  host.apply({
    effect() {},
    inject(deps, fn) {
      const services = { webServer };
      if (deps.every((dep) => services[dep] !== undefined)) fn({ get: (name) => services[name] });
      return { dispose() {} };
    },
  }, host.Config({ panelSwitch: 'maybe' }));
  const badHealth = json(call(registered[0].handler, { url: '/health' }));
  check(
    JSON.stringify(badHealth?.prefs) === JSON.stringify({ colorScheme: 'cn', externalLinkOpening: 'browser', updateChannel: 'latest', experienceImprovement: true, panelSwitch: 'switch', pinToSidebar: true }),
    '过期/非法配置值降级为默认值(loose 生效)',
    JSON.stringify(badHealth?.prefs),
  );
}


// webServer 缺席时不能抛错(缺服务只是少一条路由)
{
  let threw = null;
  try {
    host.apply({
      effect() {},
      // 真缺席:依赖不齐,三个回调都不跑。这与 cordis 的语义一致。
      inject(_deps, _fn) { return { dispose() {} }; },
    });
  } catch (error) {
    threw = error;
  }
  check(threw === null, 'webServer 缺席时 apply 不抛错', String(threw));
}

// ---------- 浏览器半 ----------

console.log('浏览器半 (lib/client.js):');
const clientCode = await readFile(new URL('../lib/client.js', import.meta.url), 'utf8');

// 产物是给 __ModuleLoader__ 的 CJS factory,不是模块:在替身 window 上执行它。
let registration = null;
const win = {
  __ModuleLoader__: {
    load(def) {
      registration = def;
    },
  },
};
// eslint-disable-next-line no-new-func
new Function('window', clientCode)(win);
check(registration !== null, '产物调用了 window.__ModuleLoader__.load');
check(registration?.id === 'dsh-invest', 'factory id 与包名一致', String(registration?.id));
check(typeof registration?.factory === 'function', 'load 拿到 factory 函数');

// 替身模块表:react 系与宿主 UI 原语都是平台侧提供的模块,必须由宿主 require 提供。
const createContext = (defaultValue) => ({ Provider: (props) => props?.children, Consumer: (props) => props?.children, _currentValue: defaultValue });
const createElement = (type, props, ...children) => ({
  kind: 'element', type, props: props ?? {}, children,
});
const jsx = (type, props) => ({ kind: 'jsx', type, props: props ?? {} });
const Fragment = Symbol('Fragment');
/*
 * `Component` 必须是**真的构造函数**:产物里 `class InvestErrorBoundary extends Component`
 * 在模块求值时就执行,拿到 undefined 会当场 TypeError。
 * 这里只需要它能被 extends(以及 setState 存在),不需要真的渲染 ——
 * 真渲染归 vitest 的 jsdom 用例(见 tests/client/)。
 */
/**
 * 图标库(lucide-react)在模块求值时就调用 `forwardRef`。这里给一个最小替身:
 * 它不是渲染器,只让产物能被加载;真渲染仍归 vitest 的 jsdom 用例。
 * @param {Function} render - 组件渲染函数。
 * @returns {Function} 同一个函数。
 */
const forwardRef = render => render;
/*
 * 产物里 `memo(...)` 在**模块求值**时就执行;这里不装渲染器,所以只让它返回原组件。
 * 其余 hook 给最小 no-op:本脚本只证明「产物能加载、席位/路由接对」,渲染归 vitest。
 */
const memo = render => render;
class Component {
  constructor(props) {
    this.props = props ?? {};
    this.state = {};
  }

  setState(next) {
    this.state = { ...this.state, ...(typeof next === 'function' ? next(this.state) : next) };
  }
}
const fakeRequire = createRequire(import.meta.url);
const platformModules = {
  react: {
    createElement,
    Fragment,
    Component,
    createContext,
    forwardRef,
    memo,
    useMemo: factory => factory(),
    useCallback: callback => callback,
    useRef: value => ({ current: value }),
    useState: value => [typeof value === 'function' ? value() : value, () => { /* 不渲染 */ }],
    useEffect: () => { /* 不渲染 */ },
    useLayoutEffect: () => { /* 不渲染 */ },
    useInsertionEffect: () => { /* 不渲染 */ },
    useSyncExternalStore: (_subscribe, get) => get(),
    default: { createElement, Fragment, Component, forwardRef, createContext, memo },
  },
  'react/jsx-runtime': { jsx, jsxs: jsx, Fragment, default: { jsx, jsxs: jsx } },
  'react-dom': {},
  'react-dom/client': {},
  /*
   * 宿主 UI 原语:产品代码对它做**真实 value import**(窗口的关闭图标),所以产物里
   * 有一条顶层 require,这一层必须顶上 —— 这里是"宿主提供了这个模块名"的唯一替身处。
   *
   * 真身在这里用不了,而且**不是**因为版本:发布出来的 `0.2.0-rc.2` 没有声明任何
   * `dependencies`,入口 `lib/index.js` 却静态 import 了 clsx / shiki / simple-icons /
   * mdast-util-* —— 那些由宿主自己的打包保证,在 pnpm 的 isolated linker 下一个都
   * 解析不到(实测:换成真身直接 `Cannot find package 'clsx'` 退出)。
   * jsdom 侧同一原因、同一个形状的替身见 `tests/client/helpers/primitives-stub.tsx`
   * (那份是 React 组件,这份只需要"导出名对得上" —— 本脚本刻意不装渲染器)。
   */
  '@deepseek-ai/dsh-client-ui-primitives': {
    IconCloseOutlineRegular: (props) => ({
      kind: 'icon', type: 'IconCloseOutlineRegular', props: props ?? {},
    }),
    /*
     * 模态面:本脚本不装渲染器,`Modal` 只作为「模块里有这个导出」存在;
     * 真身上的遮罩/焦点/Esc 语义不进这一层(它要 React 渲染器,见 tests/client)。
     */
    Modal: (props) => ({ kind: 'modal', type: 'Modal', props: props ?? {} }),
    useModalLayer: () => { /* 只在渲染期起作用 */ },
  },
};
const requireShim = (spec) => {
  if (Object.prototype.hasOwnProperty.call(platformModules, spec)) return platformModules[spec];
  // 其余(相对路径/未提供的 @deepseek-ai/*)照常抛错 —— 抛错说明 externals 漂了。
  return fakeRequire(spec);
};

const clientMod = registration.factory(requireShim);
check(clientMod.name === 'dsh-invest', '客户端半导出 name', String(clientMod.name));
check(typeof clientMod.apply === 'function', '客户端半导出 apply');
check(
  Array.isArray(clientMod.inject) && clientMod.inject.includes('slots'),
  '静态 inject 里有 slots',
  JSON.stringify(clientMod.inject),
);
check(
  JSON.stringify(clientMod.inject) === JSON.stringify(['slots']),
  '静态 inject **只有** slots(其余服务一律延迟注入,晚到不会挡住启动链)',
  JSON.stringify(clientMod.inject),
);

// 替身 DOM + 席位
const styleTags = [];
const doc = {
  getElementById(id) {
    return styleTags.find((one) => one.id === id) ?? null;
  },
  createElement() {
    return { id: '', textContent: '' };
  },
  head: {
    appendChild(node) {
      styleTags.push(node);
    },
  },
};
const seats = {};
const tabTypes = [];
/** 席位账本:按席位名存 `{component, options}` —— 守卫读的就是这个视图。 */
const ledger = new Map();
let titleDisposed = 0;
let bodyDisposed = 0;
let typeDisposed = 0;
const tabs = {
  register(def) {
    tabTypes.push(def);
    return () => { typeDisposed += 1; };
  },
};
const slots = {
  inject(_name, fn) {
    return fn();
  },
  register(spec, component) {
    seats[spec.name] = { spec, component };
    const entries = ledger.get(spec.name) ?? [];
    entries.push({ component, options: { ...spec } });
    ledger.set(spec.name, entries);
    return () => {
      if (spec.name === 'sidebar.right.pane.tab') bodyDisposed += 1;
      else titleDisposed += 1;
    };
  },
  entries(name) {
    return ledger.get(name) ?? [];
  },
};
/** 每次 `ctx.inject(deps, fn)` 的调用记录,供断言「哪些服务走了延迟注入」。 */
const injectCalls = [];
const clientCtx = {
  effect(fn) {
    // 与 cordis 一致:effect 回调**要跑**。左侧栏入口这类注册就住在 effect 里。
    fn();
  },
  inject(deps, fn) {
    injectCalls.push([...deps]);
    const served = {
      sidebarRightTabs: tabs,
      // locale / configForms 缺席:验证「没有这两个插件包」的部署照常出界面。
    };
    fn({ get: (name) => served[name] });
    return { dispose() {} };
  },
  slots,
};


// ensureStyles 需要 document;临时挂到全局,跑完还回去。
const hadDocument = 'document' in globalThis;
const previousDocument = globalThis.document;
globalThis.document = doc;
let applyThrew = null;
try {
  clientMod.apply(clientCtx);
} catch (error) {
  applyThrew = error;
} finally {
  if (hadDocument) globalThis.document = previousDocument;
  else delete globalThis.document;
}
check(applyThrew === null, 'client apply 不抛错', String(applyThrew));
/**
 * 主样式表必须**恰好一个**标签,且没有任何无名 style 漏进宿主:主标签的
 * textContent 必须逐字等于 CSS(tests 与下面的内容断言都读它)。
 */
const mainStyleTags = styleTags.filter((one) => one.id === 'dsh-invest-styles');
check(mainStyleTags.length === 1, '注入且只注入 1 个主 <style> 标签', String(mainStyleTags.length));
check(
  styleTags.every((one) => String(one.id).startsWith('dsh-invest')),
  '注入的每个 <style> 都带 dsh-invest 前缀(第三方覆盖表也是)',
  JSON.stringify(styleTags.map((one) => one.id)),
);
check(mainStyleTags[0]?.id === 'dsh-invest-styles', '主 style 标签 id 正确', String(mainStyleTags[0]?.id));
check(
  typeof mainStyleTags[0]?.textContent === 'string' && mainStyleTags[0].textContent.includes('.dsh-invest-root'),
  'style 内容含 .dsh-invest-root 作用域',
);
check(
  typeof mainStyleTags[0]?.textContent === 'string' && !/(^|\n)\s*body\s*\{/.test(mainStyleTags[0].textContent),
  'style 里没有裸 body 选择器(不会污染宿主)',
);

for (const dep of ['sidebarRightTabs', 'locale', 'configForms']) {
  check(
    injectCalls.some((deps) => deps.includes(dep)),
    `通过 ctx.inject 延迟注入 ${dep}`,
  );
}

// 第一次 apply 之后应当**恰好**注册一个 tab 类型。这一条要在下面的幂等复跑之前取,
// 否则会把自己复跑出来的第二次注册算进来(这一版就踩过)。
const tabTypesAfterFirstApply = tabTypes.length;

// 幂等:再注入一次不应该多一个 style,也不应该多注册一个 tab(二次挂载守卫)。
{
  const before = styleTags.length;
  const had = 'document' in globalThis;
  const prev = globalThis.document;
  globalThis.document = doc;
  clientMod.apply(clientCtx);
  if (had) globalThis.document = prev;
  else delete globalThis.document;
  check(styleTags.length === before, 'styles 注入是幂等的', `${before} → ${styleTags.length}`);
  check(
    tabTypes.length === tabTypesAfterFirstApply,
    '二次挂载守卫生效:重复 apply 不再注册 tab(席位账本里已经坐着)',
    `tab 类型 ${tabTypesAfterFirstApply} → ${tabTypes.length}`,
  );
}

check(tabTypesAfterFirstApply === 1, '只注册 1 个 tab 类型(投资；图表/自选/策略是它内部的页面)', String(tabTypesAfterFirstApply));
check(tabTypes[0]?.id === 'dsh-invest', 'tab id 是 dsh-invest', String(tabTypes[0]?.id));
check(tabTypes[0]?.kind === 'dsh-invest', 'tab kind 是 dsh-invest', String(tabTypes[0]?.kind));
check(tabTypes[0]?.priority === 'extension', 'tab priority 是 extension');
// 没有 locale 服务时走本地回退字典(默认语言 en),而不是显示原始 key。
check(tabTypes[0]?.title?.() === 'Invest', 'tab 显示名回退到默认语言字典(Invest)', String(tabTypes[0]?.title?.()));
check(
  tabTypes[0]?.guide?.[0]?.description?.().length > 0,
  'guide 描述在无 locale 服务时也非空(本地回退字典)',
  String(tabTypes[0]?.guide?.[0]?.description?.()),
);
check(Array.isArray(tabTypes[0]?.guide) && tabTypes[0].guide.length === 1, 'guide 有 1 条');

// guide 里的图标必须真的能渲染(写错就是胶囊上一个空位)。
for (const [index, type] of tabTypes.entries()) {
  const icon = type?.guide?.[0]?.icon;
  let iconEl = null;
  try {
    iconEl = icon?.({ size: 16 });
  } catch (error) {
    iconEl = error;
  }
  // 图标来自 lucide-react,产物里是组件而不是内联 svg;组件类型是对象/函数。
  const isComponent = typeof iconEl?.type === 'object' || typeof iconEl?.type === 'function';
  check(isComponent, `第 ${index + 1} 个 tab 的 guide 图标返回图标组件`, String(iconEl?.type ?? iconEl));
  check(iconEl?.props?.size === 16, `第 ${index + 1} 个 tab 的 guide 图标默认 16px`, String(iconEl?.props?.size));
}

// 正文席位 + 标题席位:同一个 tab 类型,按 key 查。
const seatWithKey = (name, key) => (ledger.get(name) ?? []).find((one) => one.options.key === key);
for (const key of ['dsh-invest']) {
  check(seatWithKey('sidebar.right.pane.tab', key) !== undefined, `正文席位 key 是 ${key}`, key);
  check(
    seatWithKey('sidebar.right.pane.tab', key)?.options.locale === 'dsh-invest',
    `正文席位 ${key} 声明了字典命名空间(框架据此合成 t 席位)`,
    String(seatWithKey('sidebar.right.pane.tab', key)?.options.locale),
  );
  check(seatWithKey('sidebar.right.pane.tab.title', key) !== undefined, `标题席位 key 是 ${key}`, key);
}

/*
 * 正文/标题组件只做**结构**检查:它们调用 React hooks,必须由真的渲染器执行
 * (钩子在真实渲染之外调用会抛错,而那正是这一层替身环境的结构性限制)。
 * 真渲染、语言切换、偏好开关、错误边界全部由 vitest 的 jsdom 用例覆盖 —— 见 tests/client/。
 */
for (const key of ['dsh-invest']) {
  const body = seatWithKey('sidebar.right.pane.tab', key)?.component;
  const title = seatWithKey('sidebar.right.pane.tab.title', key)?.component;
  check(typeof body === 'function', `正文席位拿到的是组件函数(${key})`, typeof body);
  check(typeof title === 'function', `标题席位拿到的是组件函数(${key})`, typeof title);
  check(body !== title, `正文与标题是两个不同的组件(${key})`, `${String(body)} vs ${String(title)}`);
}

/*
 * 左侧栏全局面板:宿主契约要求 panellist 的 `id` 与 main 的 `key` **逐字相同**
 * (点条目 → selectPanel(id) → main 那个 key),所以配对本身就是一条可断言的机械事实。
 * 偏好默认开,所以这两席在「没有 configForms」的精简部署里也应当在账本里。
 */
const PANEL_ID = 'dsh-invest';
check(seatWithKey('main', PANEL_ID) !== undefined, '左栏全局面板的 main 席位按 key 注册', PANEL_ID);
check(
  seatWithKey('main', PANEL_ID)?.options.locale === 'dsh-invest',
  'main 席位声明了字典命名空间',
  String(seatWithKey('main', PANEL_ID)?.options.locale),
);
const entry = (ledger.get('sidebar.panellist') ?? []).find((one) => one.options.id === PANEL_ID);
check(entry !== undefined, '左栏入口注册在 sidebar.panellist 上', PANEL_ID);
check(
  typeof entry?.options.label === 'function' && typeof entry.options.label() === 'string' && entry.options.label().length > 0,
  '左栏入口的标题是 thunk(跟随语言),且回退字典里有文案',
  String(entry?.options.label?.()),
);
let entryIcon = null;
try {
  entryIcon = entry?.component?.({ size: 16, active: false });
} catch (error) {
  entryIcon = error;
}
check(
  typeof entryIcon?.type === 'object' || typeof entryIcon?.type === 'function',
  '左栏入口图标返回图标组件',
  String(entryIcon?.type ?? entryIcon),
);
// 二次挂载不得让入口变成两份(否则左栏出现两行「投资」,点哪一行都像没反应)。
check(
  (ledger.get('sidebar.panellist') ?? []).filter((one) => one.options.id === PANEL_ID).length === 1,
  '左栏入口只有一份(二次挂载守卫)',
  String((ledger.get('sidebar.panellist') ?? []).filter((one) => one.options.id === PANEL_ID).length),
);
check(
  (ledger.get('main') ?? []).filter((one) => one.options.key === PANEL_ID).length === 1,
  '全局面板只有一份(二次挂载守卫)',
  String((ledger.get('main') ?? []).filter((one) => one.options.key === PANEL_ID).length),
);


// ---------- 跨包产物与清单 ----------

/*
 * 这一组断言回答的是**两个包之间**的边界,不是单个产物的行为:
 *   · 核心的产物必须保持平台 externals、必须真的带上 Vela 图表页;
 *   · pine 的产物不能把核心浏览器半打进来(两份 React 树 + 两套注册);
 *   · 两个包各自的 `files` 与 licence 必须与磁盘一致 —— `files` 是打包白名单,
 *     写错一个路径,用户拿到的包里就没有那个文件。
 */
console.log('跨包产物与清单:');

const CORE_ROOT = new URL('../', import.meta.url);
const corePkg = JSON.parse(await readFile(new URL('package.json', CORE_ROOT), 'utf8'));

/*
 * 平台种子模块必须保持 external。查**实际被 value-import** 的那几个:
 * 任何一个漏标,esbuild 都会把它(以及它的传递依赖)打进产物,版本与实例数都失控。
 * `react-dom` 是偏好对话框的 portal(`createPortal`),它与 react 必须是同一份实例。
 */
for (const external of ['react', 'react-dom', 'react/jsx-runtime', '@deepseek-ai/dsh-client-ui-primitives']) {
  check(
    clientCode.includes(`require(${JSON.stringify(external)})`),
    `核心 lib/client.js 里 ${external} 保持为外部 require`,
  );
}
/*
 * Vela 不能 external(宿主模块表里没有它),所以「图表页与它的样式真的在产物里」
 * 得有一条判据。两个标记各自指向一层:
 *  · `dsh-invest-chart-canvas` 是图表页的 DOM 类名(src/client/components/chart-page.tsx);
 *  · `chart.status.loading` 是样式表里的规则名(src/client/styles.ts)。
 * 只查 CSS 容器名(如旧的 `dsh-invest-chart`)在「页面组件丢了、样式还在」时仍会绿。
 */
for (const marker of ['dsh-invest-chart-canvas', 'chart.status.loading']) {
  check(clientCode.includes(marker), `核心 lib/client.js 里图表页与样式已打包(${marker})`);
}

const coreDependencies = corePkg.dependencies ?? {};
check(
  !('dsh-invest-pine' in coreDependencies),
  '核心 dependencies 不含 dsh-invest-pine(AGPL 不随 MIT 包分发)',
);
check(!('pinets' in coreDependencies), '核心 dependencies 不含 pinets');

// 磁盘级判据:glob 条目(`locale/*.json`)逐个展开,而不是假定目录存在。
for (const entry of corePkg.files ?? []) {
  if (entry.includes('*')) {
    const suffix = entry.slice(entry.lastIndexOf('*') + 1);
    // `**` 要递归；只读一层会把 `lib/**/*.d.ts` 误判成空。
    const base = entry.includes('**')
      ? entry.slice(0, entry.indexOf('**'))
      : entry.slice(0, entry.lastIndexOf('/') + 1);
    const names = [];
    const walk = async (dir) => {
      let entries = [];
      try { entries = await readdir(dir, { withFileTypes: true }); } catch { return; }
      for (const one of entries) {
        const next = new URL(`${one.name}/`, dir);
        if (one.isDirectory()) await walk(next);
        else names.push(one.name);
      }
    };
    await walk(new URL(base, CORE_ROOT));
    check(
      names.some((one) => one.endsWith(suffix)),
      `核心 files 的通配条目在磁盘上有匹配(${entry})`,
      names.slice(0, 10).join(', '),
    );
    continue;
  }
  check(await exists(new URL(entry, CORE_ROOT)), `核心 files 条目存在(${entry})`);
}

const PINE_ROOT = new URL('../../dsh-invest-pine/', import.meta.url);
const pineClientPath = new URL('lib/client.js', PINE_ROOT);

/*
 * pine 是**分开分发**的 AGPL 包:没有它的部署是合法的,所以「没构建」只跳过、
 * 不判红。全链路(root check:all)先构建 pine,那时这里会真的断言。
 */
if (!(await exists(pineClientPath))) {
  console.log('  · pine 未构建,跳过跨包断言(先跑 pnpm --filter dsh-invest-pine run build)');
} else {
  const pineClientCode = await readFile(pineClientPath, 'utf8');
  const pinePkg = JSON.parse(await readFile(new URL('package.json', PINE_ROOT), 'utf8'));

  /*
   * 只查 `dsh-invest/client` / `dsh-invest/lib/client` 是**不够**的:一旦 pine 的
   * client external 漏掉 `'dsh-invest'`,esbuild 会把核心内联进来,说明符随之消失,
   * 所有闸门照样绿。所以同时查核心产物里的运行期字符串标记 —— 它们不会因为
   * bundle 而改变。
   */
  for (const marker of [
    'dsh-invest/lib/client',
    'dsh-invest/client',
    'dsh-invest-chart-canvas',
    'chart.status.loading',
    'sidebar.right.pane.tab',
    'dsh-invest.windows',
    // 路由前缀由 ROUTE_PREFIX 拼出来,所以 `/dsh-invest/health` 不出现在客户端产物里;
    // `dsh-invest-root` 是界面根容器的真实类名,核心独有且不依赖拼接。
    'dsh-invest-root',
  ]) {
    check(
      !pineClientCode.includes(marker),
      `pine lib/client.js 不含核心浏览器半标记(${marker})`,
    );
  }

  check(pinePkg.name === 'dsh-invest-pine', 'pine 包名是 dsh-invest-pine', String(pinePkg.name));
  /*
   * banner 是宿主 loader 的校验面。执行**外层包装**即可(它只调用
   * `window.__ModuleLoader__.load`),factory 体惰性,不会被求值 —— 所以这里
   * 不需要浏览器环境,也不需要 Vela。
   */
  let pineRegistration = null;
  try {
    new Function('window', pineClientCode)({
      __ModuleLoader__: {
        load(def) {
          pineRegistration = def;
        },
      },
    });
  } catch (error) {
    check(false, 'pine lib/client.js 的外层包装可执行', String(error).slice(0, 200));
  }
  check(
    pineRegistration?.id === 'dsh-invest-pine',
    'pine lib/client.js 的 loader id 与包名一致',
    String(pineRegistration?.id),
  );
  check(
    typeof pineRegistration?.factory === 'function',
    'pine lib/client.js 注册的是 factory 函数',
    typeof pineRegistration?.factory,
  );

  for (const entry of pinePkg.files ?? []) {
    // 通配条目不是字面路径；至少验证它的目录与一个实际文件存在。
    if (entry.includes('*')) {
      const dir = entry.slice(0, entry.indexOf('*'));
      check(await exists(new URL(`${dir}en.json`, PINE_ROOT)), `pine files 通配条目有匹配(${entry})`);
      continue;
    }
    check(await exists(new URL(entry, PINE_ROOT)), `pine files 条目存在(${entry})`);
  }

  // 读不到 LICENSE 也只记一条失败,不要在半路抛出去 —— 那会让整份汇总消失。
  let pineLicense = '';
  try {
    pineLicense = await readFile(new URL('LICENSE', PINE_ROOT), 'utf8');
  } catch {
    pineLicense = '';
  }
  check(
    Buffer.byteLength(pineLicense) > 30_000,
    'pine LICENSE 是 AGPL 全文(>30KB)',
    `${Buffer.byteLength(pineLicense)} bytes`,
  );
  check(
    pineLicense.trimStart().startsWith('GNU AFFERO GENERAL PUBLIC LICENSE'),
    'pine LICENSE 以 AGPL 标题开头',
    pineLicense === '' ? '读不到 LICENSE' : pineLicense.trimStart().slice(0, 60),
  );
  check(
    pinePkg.dsh?.client?.platform === 'web',
    'pine 声明 dsh.client.platform = web',
    String(pinePkg.dsh?.client?.platform),
  );
  // AGPL 包只能把 MIT 核心当 peer:写进 dependencies 会装进第二份核心,许可证边界也糊了。
  check(
    !('dsh-invest' in (pinePkg.dependencies ?? {})),
    'pine dependencies 不含 dsh-invest(只能走 peer)',
  );
  check(
    pinePkg.peerDependencies?.['dsh-invest'] !== undefined,
    'pine 把 dsh-invest 声明为 peer',
    JSON.stringify(pinePkg.peerDependencies),
  );
}

// ---------- 结论 ----------

if (failures.length > 0) {
  console.error(`\ndsh-invest: 验证失败 ${failures.length} 项。`);
  process.exit(1);
}
await rm(verifyHome, { recursive: true, force: true });
console.log('\ndsh-invest: 两侧产物行为验证全部通过。');
