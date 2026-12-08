#!/usr/bin/env node
/*
 * 从源码生成 content/ 根下的五张表。
 *
 * 数据源都是**注册面本身**：venue manifest 工厂、VenueManifest 接口、
 * InvestAction 对象字面量、生成的路由清单、Config schema。
 * 输出必须只取决于这些文件的内容：不写时间戳、不写 commit。
 */

import { spawnSync } from "node:child_process";
import fs from "node:fs";
import { registerHooks } from "node:module";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "../../..");
const CONTENT = path.resolve(HERE, "../content");
const CORE = path.join(ROOT, "packages/dsh-invest");
const CORE_SRC = path.join(CORE, "src");
const INTEGRATIONS = path.join(ROOT, "integrations");
const NOTICE = "{/* 由 scripts/gen-reference.mjs 生成，不要手改 */}";

function fail(source, reason) {
  console.error(`gen-reference: ${source}: ${reason}`);
  process.exit(1);
}

function read(relative) {
  try {
    return fs.readFileSync(path.join(ROOT, relative), "utf8");
  } catch (error) {
    fail(relative, error instanceof Error ? error.message : String(error));
  }
}

function walkFiles(dir, accept) {
  const out = [];
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === "node_modules" || entry.name === "lib" || entry.name === "tests") continue;
      out.push(...walkFiles(full, accept));
    } else if (accept(entry.name)) {
      out.push(full);
    }
  }
  return out;
}

function collapse(text) {
  return text
    .replace(/\s+/gu, " ")
    .replace(/([\u3000-\u9fff])\s+([\u3000-\u9fff])/gu, "$1$2")
    .trim();
}


function imageBlock(number, caption) {
  return `<Frame caption="${caption}">\n  ![${caption}](./_screenshots/${number}.png)\n</Frame>\n`;
}

function cell(text) {
  return collapse(String(text)).replaceAll("|", "\\|").replaceAll("<", "&lt;");
}

function inline(value) {
  return `\`${String(value).replaceAll("`", "\\`").replaceAll("|", "\\|")}\``;
}

function writePage(file, frontmatter, body) {
  fs.mkdirSync(CONTENT, { recursive: true });
  const text = `---\n${frontmatter}\n---\n\n${NOTICE}\n\n${body.trim()}\n`;
  fs.writeFileSync(path.join(CONTENT, file), text, "utf8");
}

// ---------------------------------------------------------------------------
// --collect-manifests：在启用了类型转换的子进程里导入 provider 的 manifest 工厂
// ---------------------------------------------------------------------------

if (process.argv.includes("--collect-manifests")) {
  await collectManifests();
  process.exit(0);
}

async function collectManifests() {
  const identity = pathToFileURL(path.join(CORE_SRC, "identity.ts")).href;
  registerHooks({
    resolve(specifier, context, nextResolve) {
      if (specifier === "dsh-invest/identity") {
        return { url: identity, shortCircuit: true };
      }
      return nextResolve(specifier, context);
    },
  });

  const stub = () => {
    throw new Error("stub called at registration");
  };
  const common = {
    auth: { resolve: stub, get: stub, read: stub, token: stub, headers: stub },
    gate: { run: stub, fetch: stub, wait: stub },
    now: () => 0,
    base: "https://example.invalid",
    intraday: false,
    pages: 1,
    warn: () => {},
    gammaBase: "https://example.invalid",
    clobBase: "https://example.invalid",
    wsUrl: "wss://example.invalid",
  };

  const rows = [];
  const seen = new Map();
  const errors = [];
  for (const directory of fs.readdirSync(INTEGRATIONS).sort()) {
    const src = path.join(INTEGRATIONS, directory, "src");
    if (!fs.existsSync(src)) continue;
    const manifests = walkFiles(src, (name) => name === "manifest.ts");
    if (manifests.length === 0) continue;

    const sourceText = walkFiles(src, (name) => /\.(?:ts|tsx)$/u.test(name))
      .map((file) => fs.readFileSync(file, "utf8"))
      .join("\n");
    if (!/provideVenues?\s*\(/u.test(sourceText)) {
      errors.push(`${directory}: 有 manifest.ts，但 src 里没有 provideVenue(s) 调用`);
      continue;
    }

    for (const file of manifests.sort()) {
      let module;
      try {
        module = await import(pathToFileURL(file).href);
      } catch (error) {
        errors.push(`${path.relative(ROOT, file)}: 导入失败：${error instanceof Error ? error.message : String(error)}`);
        continue;
      }
      for (const [name, factory] of Object.entries(module)) {
        if (typeof factory !== "function" || !/[Mm]anifests?$/u.test(name)) continue;
        let produced;
        let lastError;
        for (const argument of [undefined, common, []]) {
          try {
            produced = argument === undefined ? factory() : factory(argument);
            break;
          } catch (error) {
            lastError = error;
          }
        }
        if (produced === undefined) {
          errors.push(`${path.relative(ROOT, file)}: ${name}() 调用失败：${lastError instanceof Error ? lastError.message : String(lastError)}`);
          continue;
        }
        const list = Array.isArray(produced) ? produced : [produced];
        for (const manifest of list) {
          if (manifest === null || typeof manifest !== "object" || typeof manifest.id !== "string") {
            errors.push(`${path.relative(ROOT, file)}: ${name}() 返回了没有 id 的 manifest`);
            continue;
          }
          const row = {
            id: manifest.id,
            label: manifest.display?.zh ?? "",
            markets: [...new Set((manifest.markets ?? []).map((market) => market.family))],
            package: directory,
          };
          const known = seen.get(row.id);
          if (known !== undefined) {
            if (known.label !== row.label || known.markets.join(",") !== row.markets.join(",")) {
              errors.push(`${directory}: venue ${row.id} 与 ${known.package} 的声明不一致（label 或 markets 不同）`);
            }
            continue;
          }
          seen.set(row.id, row);
          rows.push(row);
        }
      }
    }
  }

  if (errors.length > 0) {
    for (const message of errors) console.error(`gen-reference: ${message}`);
    process.exit(1);
  }
  rows.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  process.stdout.write(JSON.stringify(rows));
}

function collectVenueRows() {
  const result = spawnSync(
    process.execPath,
    ["--experimental-transform-types", "--no-warnings", fileURLToPath(import.meta.url), "--collect-manifests"],
    { cwd: ROOT, encoding: "utf8", maxBuffer: 16 * 1024 * 1024 },
  );
  if (result.status !== 0) {
    if (result.stderr.trim() !== "") process.stderr.write(result.stderr);
    fail("manifest 收集", `子进程退出码 ${String(result.status)}`);
  }
  try {
    const rows = JSON.parse(result.stdout);
    if (!Array.isArray(rows) || rows.length === 0) fail("manifest 收集", "没有收集到任何 venue");
    return rows;
  } catch (error) {
    fail("manifest 收集", `输出不是 JSON：${error instanceof Error ? error.message : String(error)}`);
  }
}

// ---------------------------------------------------------------------------
// 注释与简单 TS 结构
// ---------------------------------------------------------------------------

function commentText(lines) {
  const cleaned = lines.map((line) => line
    .replace(/^\s*\/\/\s*/u, "")
    .replace(/^\s*\/\*\*?/u, "")
    .replace(/\*\/\s*$/u, "")
    .replace(/^\s*\*/u, "")
    .trim());
  const paragraph = [];
  for (const line of cleaned) {
    if (line === "") {
      if (paragraph.length > 0) break;
      continue;
    }
    paragraph.push(line);
  }
  return collapse(paragraph.join(" "));
}

function parseInterfaceFields(relative, interfaceName) {
  const source = read(relative);
  const lines = source.split(/\r?\n/u);
  const start = lines.findIndex((line) => new RegExp(`^export interface ${interfaceName}\\s*\\{`, "u").test(line));
  if (start < 0) fail(relative, `找不到 export interface ${interfaceName}`);

  const fields = [];
  let comment = [];
  let index = start + 1;
  while (index < lines.length) {
    const line = lines[index];
    if (/^\}/u.test(line)) break;
    if (/^\s*\/\*\*/u.test(line)) {
      const block = [];
      while (index < lines.length) {
        block.push(lines[index]);
        if (/\*\/\s*$/u.test(lines[index])) break;
        index += 1;
      }
      comment = block;
      index += 1;
      continue;
    }
    const match = /^  (?:readonly )?(\w+)(\?)?: (.*)$/u.exec(line);
    if (match === null) {
      index += 1;
      continue;
    }
    const typeLines = [match[3]];
    index += 1;
    while (index < lines.length && !/;\s*$/u.test(typeLines[typeLines.length - 1])) {
      typeLines.push(lines[index].trim());
      index += 1;
    }
    const type = collapse(typeLines.join(" ")).replace(/;\s*$/u, "");
    fields.push({
      name: match[1],
      required: match[2] === undefined,
      type,
      description: commentText(comment),
    });
    comment = [];
  }

  if (fields.length === 0) fail(relative, `${interfaceName} 没有解析出字段`);
  return fields;
}

function parseVenueManifestFields() {
  return parseInterfaceFields(
    "packages/dsh-invest/src/shared/invest/manifest.ts",
    "VenueManifest",
  );
}

function interfaceDocs(relative, interfaceName) {
  return new Map(parseInterfaceFields(relative, interfaceName).map((field) => [field.name, field.description]));
}

function parseConstDocs() {
  const files = walkFiles(CORE_SRC, (name) => /\.ts$/u.test(name));
  const docs = new Map();
  for (const file of files) {
    const text = fs.readFileSync(file, "utf8");
    const pattern = /\/\*\*(?:(?!\*\/)[\s\S])*\*\/\s*export const (\w+)\s*=/gu;
    for (const match of text.matchAll(pattern)) {
      docs.set(match[1], commentText(match[0].split(/\r?\n/u)));
    }
  }
  return docs;
}

// ---------------------------------------------------------------------------
// 动作
// ---------------------------------------------------------------------------

function parseActions() {
  const files = [
    ...walkFiles(CORE_SRC, (name) => /\.(?:ts|tsx)$/u.test(name)),
    ...fs.readdirSync(INTEGRATIONS).flatMap((directory) => {
      const src = path.join(INTEGRATIONS, directory, "src");
      return fs.existsSync(src) ? walkFiles(src, (name) => /\.(?:ts|tsx)$/u.test(name)) : [];
    }),
  ].sort();

  const unionValues = new Map();
  for (const file of files) {
    const text = fs.readFileSync(file, "utf8");
    const union = /\((\w+):\s*((?:'[^']+'\s*\|\s*)*'[^']+')\s*\)/gu;
    for (const match of text.matchAll(union)) {
      unionValues.set(match[1], [...match[2].matchAll(/'([^']+)'/gu)].map((one) => one[1]));
    }
  }

  const found = new Map();
  const errors = [];
  const add = (row, source) => {
    const known = found.get(row.name);
    if (known !== undefined) {
      if (known.side !== row.side || known.title !== row.title) {
        errors.push(`${source}: 动作 ${row.name} 与 ${known.source} 的声明冲突（side 或 title 不同）`);
      }
      return;
    }
    found.set(row.name, { ...row, source });
  };

  for (const file of files) {
    const text = fs.readFileSync(file, "utf8");
    const relative = path.relative(ROOT, file);

    const plain = /(?:^|[{,]\s*)name:\s*'([a-zA-Z][\w.]*)'/gmu;
    for (const match of text.matchAll(plain)) {
      const window = text.slice(match.index, match.index + 1200);
      const side = /side:\s*'(host|client)'/u.exec(window);
      if (side === null) continue;
      const afterName = match.index + match[0].length;
      if (/name:\s*'/u.test(text.slice(afterName, match.index + side.index))) continue;
      const title = /title:\s*(?:'([^']*)'|`([^`]*)`)/u.exec(window);
      if (title === null) {
        errors.push(`${relative}: 动作 ${match[1]} 找不到 title`);
        continue;
      }
      const kind = /class:\s*'([^']+)'/u.exec(window)?.[1]
        ?? (side[1] === "client" ? "render" : "headless");
      const idempotency = /idempotency:\s*'([^']+)'/u.exec(window)?.[1] ?? "—";
      add({
        name: match[1],
        side: side[1],
        kind,
        idempotency,
        title: title[1] ?? title[2] ?? "",
      }, relative);
    }

    const template = /(?:^|[{,]\s*)name:\s*`([^`]+)`/gmu;
    for (const match of text.matchAll(template)) {
      const window = text.slice(match.index, match.index + 1200);
      const side = /side:\s*'(host|client)'/u.exec(window);
      if (side === null) continue;
      const variable = /\$\{(\w+)\}/u.exec(match[1])?.[1];
      if (variable === undefined) {
        errors.push(`${relative}: 模板动作 ${match[1]} 里没有可解析的变量`);
        continue;
      }
      const values = unionValues.get(variable);
      if (values === undefined) {
        errors.push(`${relative}: 模板动作 ${match[1]} 的变量 ${variable} 没有找到字面量联合`);
        continue;
      }
      const titleTemplate = /title:\s*`([^`]+)`/u.exec(window)?.[1] ?? match[1];
      const kind = /class:\s*'([^']+)'/u.exec(window)?.[1]
        ?? (side[1] === "client" ? "render" : "headless");
      const idempotency = /idempotency:\s*'([^']+)'/u.exec(window)?.[1] ?? "—";
      for (const value of values) {
        const name = match[1].replace(`\${${variable}}`, value);
        const title = titleTemplate.replace(`\${${variable}}`, value);
        add({ name, side: side[1], kind, idempotency, title }, relative);
      }
    }
  }

  if (errors.length > 0) {
    for (const message of errors) console.error(`gen-reference: ${message}`);
    process.exit(1);
  }
  const rows = [...found.values()].sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  if (rows.length === 0) fail("动作注册表", "没有解析出任何 InvestAction");
  return rows;
}

// ---------------------------------------------------------------------------
// 路由
// ---------------------------------------------------------------------------

function parseRoutes() {
  const relative = "packages/dsh-invest/src/generated/http-route-index.ts";
  const pattern = /export const HTTP_ROUTE_INDEX = \[([\s\S]*?)\] as const;/u;
  let source = read(relative);
  let match = pattern.exec(source);
  let routes = match === null ? [] : [...match[1].matchAll(/"([^"]+)"/gu)].map((one) => one[1]);

  if (routes.length === 0) {
    const generated = spawnSync(process.execPath, [path.join(CORE, "scripts/generate-route-index.mjs")], {
      cwd: ROOT,
      encoding: "utf8",
    });
    if (generated.status !== 0) {
      fail(relative, `为空，且生成脚本失败：${generated.stderr.trim()}`);
    }
    source = read(relative);
    match = pattern.exec(source);
    routes = match === null ? [] : [...match[1].matchAll(/"([^"]+)"/gu)].map((one) => one[1]);
  }

  if (routes.length === 0) fail(relative, "HTTP_ROUTE_INDEX 为空");
  const rows = routes.map((route) => {
    const space = route.indexOf(" ");
    if (space < 0) fail(relative, `路由没有方法：${route}`);
    return { method: route.slice(0, space), path: route.slice(space + 1) };
  });
  if (rows.some((row) => !row.path.startsWith("/"))) fail(relative, "路由路径必须以 / 开头");
  rows.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : a.method < b.method ? -1 : a.method > b.method ? 1 : 0));
  return rows;
}

// ---------------------------------------------------------------------------
// 配置字段
// ---------------------------------------------------------------------------

function parseConstants() {
  const files = walkFiles(CORE_SRC, (name) => /\.ts$/u.test(name));
  const arrays = new Map();
  for (const file of files) {
    const text = fs.readFileSync(file, "utf8");
    for (const match of text.matchAll(/export const (\w+)\s*=\s*\[([\s\S]*?)\]\s*as const;/gu)) {
      arrays.set(match[1], [...match[2].matchAll(/'([^']*)'/gu)].map((one) => one[1]));
    }
  }
  return arrays;
}

function parseObjectConst(name) {
  const files = walkFiles(CORE_SRC, (file) => /\.ts$/u.test(file));
  for (const file of files) {
    const text = fs.readFileSync(file, "utf8");
    const match = new RegExp(`export const ${name}[^=]*=\\s*\\{([\\s\\S]*?)\\n\\};`, "u").exec(text);
    if (match === null) continue;
    const values = {};
    for (const line of match[1].split(/\r?\n/u)) {
      const field = /^\s*(\w+):\s*('([^']*)'|true|false|([A-Z_]+)),?\s*$/u.exec(line);
      if (field === null) continue;
      values[field[1]] = field[3] ?? (field[2] === "true" ? true : field[2] === "false" ? false : parseSimpleConst(field[4]));
    }
    return values;
  }
  fail("packages/dsh-invest/src", `找不到对象常量 ${name}`);
}

function parseSimpleConst(name) {
  const files = walkFiles(CORE_SRC, (file) => /\.ts$/u.test(file));
  for (const file of files) {
    const text = fs.readFileSync(file, "utf8");
    const match = new RegExp(`export const ${name}(?::[^=]+)?=\\s*'([^']*)';`, "u").exec(text);
    if (match !== null) return match[1];
  }
  return undefined;
}

function parseConfigFields() {
  const source = read("packages/dsh-invest/src/config.ts");
  const start = source.indexOf("export const Config = z.object({");
  if (start < 0) fail("packages/dsh-invest/src/config.ts", "找不到 export const Config = z.object({");
  const end = source.indexOf("\n});", start);
  if (end < 0) fail("packages/dsh-invest/src/config.ts", "找不到 Config 对象的结尾");
  const body = source.slice(start, end).split(/\r?\n/u);

  const arrays = parseConstants();
  const prefs = parseObjectConst("DEFAULT_PREFS");
  const agents = parseObjectConst("DEFAULT_AGENT_FIELDS");
  const observability = parseObjectConst("DEFAULT_OBSERVABILITY");
  const sceneDefault = parseSimpleConst("DEFAULT_SCENE_SELECTION");
  const prefsDocs = interfaceDocs("packages/dsh-invest/src/shared/prefs.ts", "InvestPrefs");
  const observabilityDocs = interfaceDocs("packages/dsh-invest/src/shared/observability.ts", "ObservabilityConfig");
  const constDocs = parseConstDocs();
  const fieldDocs = {
    panelSwitch: constDocs.get("PANEL_SWITCH"),
    colorScheme: prefsDocs.get("colorScheme") ?? constDocs.get("COLOR_SCHEMES"),
    externalLinkOpening: prefsDocs.get("externalLinkOpening") ?? constDocs.get("EXTERNAL_LINK_OPENING"),
    updateChannel: prefsDocs.get("updateChannel") ?? constDocs.get("UPDATE_CHANNELS"),
    pinToSidebar: prefsDocs.get("pinToSidebar"),
    logLevel: observabilityDocs.get("logLevel"),
    telemetry: observabilityDocs.get("telemetry"),
    otlpEndpoint: observabilityDocs.get("otlpEndpoint"),
  };

  const resolveDefault = (expression) => {
    const value = expression.trim();
    if (value === "false" || value === "true" || value === "''" || value.startsWith("'")) {
      return value.replaceAll("'", "");
    }
    const references = [
      ["DEFAULT_PREFS.", prefs],
      ["DEFAULT_AGENT_FIELDS.", agents],
      ["DEFAULT_OBSERVABILITY.", observability],
    ];
    for (const [prefix, table] of references) {
      if (value.startsWith(prefix)) return table[value.slice(prefix.length)];
    }
    if (value === "DEFAULT_SCENE_SELECTION") return sceneDefault;
    if (value === "DEFAULT_UPDATE_CHANNEL") return updateDefault;
    return undefined;
  };

  const fields = [];
  let comment = [];
  let index = 0;
  while (index < body.length) {
    const line = body[index];
    if (/^\s*\/\*\*/u.test(line)) {
      const block = [];
      while (index < body.length) {
        block.push(body[index]);
        if (/\*\/\s*$/u.test(body[index])) break;
        index += 1;
      }
      comment = block;
      index += 1;
      continue;
    }
    if (/^\s*\/\//u.test(line)) {
      index += 1;
      continue;
    }
    const match = /^  (\w+):\s*(.*)$/u.exec(line);
    if (match === null) {
      index += 1;
      continue;
    }

    const block = [match[2]];
    let depth = (match[2].match(/\(/gu) ?? []).length - (match[2].match(/\)/gu) ?? []).length;
    while (depth > 0 && index + 1 < body.length) {
      index += 1;
      block.push(body[index]);
      depth += (body[index].match(/\(/gu) ?? []).length - (body[index].match(/\)/gu) ?? []).length;
    }
    index += 1;

    const text = block.join("\n");
    const union = /\.union\((\w+)\)/u.exec(text)?.[1];
    const values = union === undefined ? undefined : arrays.get(union);
    let type = "unknown";
    if (text.includes("z.boolean()")) type = "`boolean`";
    else if (text.includes("z.string()")) type = "`string`";
    else if (values !== undefined) type = values.map((one) => `\`${one}\``).join(" \\| ");
    if (type === "unknown") {
      fail("packages/dsh-invest/src/config.ts", `字段 ${match[1]} 的类型无法解析`);
    }

    const defaultExpression = /\.default\(([^)]+)\)/u.exec(text)?.[1];
    const defaulted = defaultExpression === undefined ? undefined : resolveDefault(defaultExpression);
    const explicit = /\.description\('([^']*)'\)/u.exec(text)?.[1];
    const description = explicit ?? fieldDocs[match[1]] ?? commentText(comment) ?? "";
    const defaultText = defaultExpression === undefined
      ? "无默认值"
      : defaulted === ""
        ? "默认空字符串"
        : `默认 \`${String(defaulted)}\``;
    const withDefault = description === ""
      ? defaultText
      : /默认/u.test(description)
        ? description
        : `${defaultText}。${description}`;
    fields.push({
      name: match[1],
      type,
      required: defaultExpression === undefined,
      description: withDefault,
    });
    comment = [];
  }

  if (fields.length === 0) fail("packages/dsh-invest/src/config.ts", "没有解析出配置字段");
  fields.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  return fields;
}

// ---------------------------------------------------------------------------
// 输出
// ---------------------------------------------------------------------------

const venues = collectVenueRows();
const manifestFields = parseVenueManifestFields().sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
const actions = parseActions();
const routes = parseRoutes();
const configFields = parseConfigFields();

const venueBody = [
  imageBlock("18-venues", "提供商配置：已配置与全部 provider。"),
  "所有通过 `ctx.invest.provideVenue(s)` 注册的 venue，按 id 排序。`市场` 为空表示这是一个 detail-only 源（RSS / 资料），没有行情轴。",
  "",
  "| id | 名称 | 市场 | 提供包 |",
  "| --- | --- | --- | --- |",
  ...venues.map((row) => `| ${inline(row.id)} | ${cell(row.label)} | ${row.markets.length === 0 ? "—" : row.markets.map(cell).join("、")} | ${inline(row.package)} |`),
  "",
  "CCXT 的长尾交易所在运行时由 `ccxtLongTailManifests()` 按上游发现结果注册，不在本表。",
].join("\n");
writePage(
  "venues.mdx",
  "title: Venue 清单\ndescription: 通过 provideVenue(s) 注册的 venue、显示名与市场。",
  venueBody,
);

const manifestBody = [
  imageBlock("19-provider-manifest-fields", "插件页：provider 配置字段。"),
  "`VenueManifest` 是 provider 注册的唯一形状：一个身份加可选切面。字段定义来自 `packages/dsh-invest/src/shared/invest/manifest.ts`。",
  "",
  "| 字段 | 类型 | 必填 | 说明 |",
  "| --- | --- | --- | --- |",
  ...manifestFields.map((field) => `| ${inline(field.name)} | ${inline(field.type)} | ${field.required ? "是" : "否"} | ${cell(field.description) || "—"} |`),
  "",
  "切面集合见 `Facets`：`catalog` / `history` / `snapshot` / `stream` / `detail` / `quote` / `lake` / `execution`。注册期校验规则见 `packages/dsh-invest/src/shared/invest/validation.ts`。",
].join("\n");
writePage(
  "provider-manifest-fields.mdx",
  "title: VenueManifest 字段\ndescription: 一份 venue manifest 的全部字段、类型与必填性。",
  manifestBody,
);

const actionBody = [
  imageBlock("20-actions", "策略页：执行会话与动作入口。"),
  "`invest_action` 能调用的动作，按动作名排序。`执行侧` 为 `host` 的动作在宿主执行；`client` 的动作需要画着本会话的页面。`类别` 缺省时宿主动作按 `headless`、客户端动作按 `render` 归类。",
  "",
  "| 动作 | 执行侧 | 类别 | 幂等 | 说明 |",
  "| --- | --- | --- | --- | --- |",
  ...actions.map((row) => `| ${inline(row.name)} | ${row.side} | ${row.kind} | ${row.idempotency} | ${cell(row.title)} |`),
  "",
  "失败码是封闭集合，见 `packages/dsh-invest/src/shared/actions.ts` 的 `ActionErrorCode`。",
].join("\n");
writePage(
  "actions.mdx",
  "title: 动作清单\ndescription: invest_action 的动作名、执行侧、类别与幂等性。",
  actionBody,
);

const routeBody = [
  imageBlock("21-http-routes", "插件页：版本与入口。"),
  "宿主注册的 `/dsh-invest/*` 路由，来自构建期生成的 `packages/dsh-invest/src/generated/http-route-index.ts`。路径按字典序排列；同一路径下按方法排列。",
  "",
  "| 方法 | 路径 |",
  "| --- | --- |",
  ...routes.map((row) => `| ${row.method} | ${inline(row.path)} |`),
].join("\n");
writePage(
  "http-routes.mdx",
  "title: HTTP 路由\ndescription: 宿主注册的只读与写入路由清单。",
  routeBody,
);

const configBody = [
  imageBlock("22-config", "设置 → 通用：外观、回放与更新通道。"),
  "`packages/dsh-invest/src/config.ts` 的 `Config` schema 字段。用户偏好字段的运行时真源是 `packages/dsh-invest/src/shared/prefs.ts` 的 `PREF_FIELDS`。",
  "",
  "| 字段 | 类型 | 必填 | 说明 |",
  "| --- | --- | --- | --- |",
  ...configFields.map((field) => `| ${inline(field.name)} | ${field.type} | ${field.required ? "是" : "否"} | ${cell(field.description)} |`),
].join("\n");
writePage(
  "config.mdx",
  "title: 配置字段\ndescription: Config schema 的字段、取值、默认值与说明。",
  configBody,
);

console.log(`gen-reference: ${venues.length} venues / ${manifestFields.length} manifest 字段 / ${actions.length} 动作 / ${routes.length} 路由 / ${configFields.length} 配置字段`);
