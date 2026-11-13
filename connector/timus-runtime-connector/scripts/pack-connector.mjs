#!/usr/bin/env node
/**
 * 生成 WorkBuddy Connector 提交产物（白名单），并做提交前一致性校验。
 *
 * 产物（dist/）只包含规范允许的文件：
 *   connector-meta.json / mcp.json / token-schema.json / icon.(svg|png|jpg)
 *   skills/{skill}/SKILL.md / skills/{skill}/references/*.yaml
 *
 * 其余文件（server.js、package.json、scripts/、.env.local、.DS_Store、Skill 下的 *.py）
 * 一律不进入产物。npm 包的内容由 package.json 的 files 字段单独约束。
 *
 * 用法：
 *   node scripts/pack-connector.mjs             # 校验 + 生成 dist/
 *   node scripts/pack-connector.mjs --check-only # 只校验，不落盘
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DIST = path.join(ROOT, 'dist');
const CHECK_ONLY = process.argv.includes('--check-only');

const errors = [];
const warnings = [];
const notes = [];

const fail = (rule, detail) => errors.push({ rule, detail });
const warn = (rule, detail) => warnings.push({ rule, detail });

const abs = (rel) => path.join(ROOT, rel);
const exists = (rel) => fs.existsSync(abs(rel));
const readText = (rel) => fs.readFileSync(abs(rel), 'utf8').replace(/^\uFEFF/, '').replace(/\r\n/g, '\n');
const readJson = (rel) => JSON.parse(readText(rel));

/** 取出顶层 key 的缩进块（受限 YAML 子集，按行扫描，不引第三方解析器）。 */
const yamlSection = (text, key) => {
  const lines = text.split('\n');
  const start = lines.findIndex((line) => line.startsWith(`${key}:`));
  if (start === -1) return null;
  const body = [];
  for (let i = start + 1; i < lines.length; i += 1) {
    const line = lines[i];
    if (line && !/^\s/.test(line)) break;
    body.push(line);
  }
  return body.join('\n').trim() ? body.join('\n') : null;
};

/* ---------------------------------------------------------------- *
 * 1. 必填文件与版本号
 * ---------------------------------------------------------------- */

const META_FILE = 'connector-meta.json';
const MCP_FILE = 'mcp.json';
const TOKEN_FILE = 'token-schema.json';
const ICONS = ['icon.svg', 'icon.png', 'icon.jpg'];

for (const rel of [META_FILE, MCP_FILE]) {
  if (!exists(rel)) fail('包结构', `缺少必需文件 ${rel}`);
}
const iconFile = ICONS.find((name) => exists(name));
if (!iconFile) fail('包结构', `缺少图标，需 ${ICONS.join(' / ')} 之一`);

if (errors.length) report();

let meta;
let mcp;
try {
  meta = readJson(META_FILE);
} catch (err) {
  fail('JSON 可解析', `${META_FILE} 解析失败：${err.message}`);
}
try {
  mcp = readJson(MCP_FILE);
} catch (err) {
  fail('JSON 可解析', `${MCP_FILE} 解析失败：${err.message}`);
}
if (errors.length) report();

const packageVersion = exists('package.json') ? readJson('package.json').version : null;
const metaVersion = meta.version;
if (!metaVersion) fail('版本', `${META_FILE} 缺少 version`);

/* ---------------------------------------------------------------- *
 * 2. connector-meta.json
 * ---------------------------------------------------------------- */

const REQUIRED_META = [
  'name',
  'name_en',
  'description',
  'description_zh',
  'description_en',
  'source',
  'examples_zh',
  'examples_en'
];
for (const key of REQUIRED_META) {
  if (!meta[key]) fail('元信息必填', `connector-meta.json 缺少 ${key}`);
}

const source = String(meta.source || '');
if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(source)) {
  fail('命名规范', `source「${source}」必须是 kebab-case（小写字母、数字、连字符）`);
}
if (meta.name && meta.name.length > 20) {
  warn('命名规范', `name 长度 ${meta.name.length}，规范建议 2~20 字符`);
}
for (const key of ['name_zh', 'name_en']) {
  if (meta[key] && (meta[key].length < 2 || meta[key].length > 20)) {
    warn('命名规范', `${key} 长度 ${meta[key].length}，规范建议 2~20 字符`);
  }
}
for (const key of ['description_zh', 'description_en']) {
  const len = String(meta[key] || '').length;
  if (len && (len < 20 || len > 100)) {
    warn('描述长度', `${key} 长度 ${len}，规范建议 20~100 字符`);
  }
}
for (const key of ['examples_zh', 'examples_en']) {
  const list = meta[key];
  if (!Array.isArray(list) || list.length < 2 || list.length > 5) {
    warn('示例数量', `${key} 建议 2~5 条，当前 ${Array.isArray(list) ? list.length : 0} 条`);
  }
}

/* ---------------------------------------------------------------- *
 * 3. mcp.json
 * ---------------------------------------------------------------- */

const servers = Object.entries((mcp && mcp.mcpServers) || {});
if (servers.length !== 1) {
  fail('MCP 配置', `mcpServers 必须且只能配置一个 Server，当前 ${servers.length} 个`);
}
const [serverKey, server] = servers[0] || [];
if (serverKey && serverKey !== source) {
  warn('命名规范', `MCP Server key「${serverKey}」与 source「${source}」不一致`);
}

const transport = server && server.type;
if (!['sse', 'streamableHttp', 'stdio'].includes(transport)) {
  fail('MCP 配置', `type 必须是 sse / streamableHttp / stdio 之一，当前「${transport}」`);
}

if (transport === 'stdio') {
  if (!server.command) fail('MCP 配置', 'stdio 必须提供 command');
  if (!Array.isArray(server.args) || !server.args.length) {
    fail('MCP 配置', 'stdio 未提供 args，无法定位要启动的服务');
  }
  if (server.command === 'node' && (server.args || []).some((arg) => arg.endsWith('.js'))) {
    fail(
      '交付形态',
      'stdio 引用包内脚本（args 含 .js）。Connector 包结构不含服务端代码，请改为 npx 发布的 npm 包'
    );
  }
  if (server.command === 'npx') {
    const pinned = (server.args || []).find((arg) => /^[^@/]+(@[\w.-]+)?$/.test(arg) && arg.startsWith('timus'));
    const declared = pinned && pinned.includes('@') ? pinned.split('@').pop() : null;
    if (!declared) {
      fail('版本一致', 'npx 启动参数未固定包版本，例如 timus-runtime-mcp@1.3.0');
    } else {
      if (declared !== metaVersion) {
        fail('版本一致', `mcp.json 固定版本 ${declared} ≠ connector-meta.json version ${metaVersion}`);
      }
      if (packageVersion && declared !== packageVersion) {
        fail('版本一致', `mcp.json 固定版本 ${declared} ≠ package.json version ${packageVersion}`);
      }
    }
  }
}

if (transport === 'sse' || transport === 'streamableHttp') {
  if (!server.url) fail('MCP 配置', `${transport} 必须提供 url`);
  else if (!/^https:\/\//.test(server.url)) fail('安全要求', '远程 MCP 的 url 必须使用 HTTPS');
}

const runtimeMajor = server && server.runtime && server.runtime.type ? 5 : 0;
const minVersion = String(meta.minWorkbuddyVersion || '0.0.0');
const majorOf = (value) => {
  const match = /^(\d+)/.exec(String(value).trim());
  return match ? Number(match[1]) : 0;
};
if (runtimeMajor && majorOf(minVersion) < runtimeMajor) {
  fail(
    '版本兼容',
    `mcp.json 使用了 runtime（v5.0.0 起支持），minWorkbuddyVersion 必须 ≥ 5.0.0，当前 ${minVersion}`
  );
}
if (meta.auth_mode === 'token' && !(majorOf(minVersion) > 4 || (majorOf(minVersion) === 4 && Number((/^4\.(\d+)/.exec(minVersion) || [])[1]) >= 23))) {
  fail('版本兼容', `auth_mode: token 需要 minWorkbuddyVersion ≥ 4.23.0，当前 ${minVersion}`);
}
if (meta.auth_mode === 'server-side' && !meta.server_auth) {
  fail('认证方式', 'auth_mode: server-side 时必须提供 server_auth');
}
if (meta.server_auth && meta.auth_mode !== 'server-side') {
  fail('认证方式', 'server_auth 仅在 auth_mode: server-side 时填写');
}

/* ---------------------------------------------------------------- *
 * 4. token-schema.json 与占位符对应
 * ---------------------------------------------------------------- */

const serverExpr = JSON.stringify(server || {});
const placeholders = new Set();
for (const match of serverExpr.matchAll(/\$\{([A-Za-z0-9_]+)\}/g)) placeholders.add(match[1]);

const requiresTokenForm = meta.auth_mode === 'token';
if (requiresTokenForm) {
  if (!exists(TOKEN_FILE)) {
    fail('自填凭证', 'auth_mode: token 必须提供 token-schema.json');
  } else {
    let schema;
    try {
      schema = readJson(TOKEN_FILE);
    } catch (err) {
      fail('JSON 可解析', `token-schema.json 解析失败：${err.message}`);
    }
    if (schema) {
      if (!schema.title) fail('自填凭证', 'token-schema.json 缺少 title');
      if (!schema.description) fail('自填凭证', 'token-schema.json 缺少 description');
      const fields = Array.isArray(schema.fields) ? schema.fields : [];
      if (!fields.length) fail('自填凭证', 'token-schema.json 的 fields 至少需要一项');
      const keys = new Set();
      for (const field of fields) {
        if (!field.key) {
          fail('自填凭证', 'fields[] 存在缺少 key 的项');
          continue;
        }
        keys.add(field.key);
        if (!field.label) fail('自填凭证', `fields[${field.key}] 缺少 label`);
        if (!['text', 'password'].includes(field.type)) {
          fail('自填凭证', `fields[${field.key}] 的 type 必须是 text 或 password`);
        }
        if (typeof field.required !== 'boolean') {
          fail('自填凭证', `fields[${field.key}] 必须显式声明 required`);
        }
      }
      for (const name of placeholders) {
        if (!keys.has(name)) {
          fail('自填凭证', `mcp.json 占位符 \${${name}} 在 token-schema.json 中缺少同名 key`);
        }
      }
      for (const key of keys) {
        if (!placeholders.has(key)) {
          warn('自填凭证', `token-schema.json 的 ${key} 未被 mcp.json 引用`);
        }
      }
      const secret = fields.find((field) => /token|key|secret|password/i.test(field.key || ''));
      if (secret && secret.type !== 'password') {
        fail('安全要求', `fields[${secret.key}] 疑似凭证字段，type 必须为 password`);
      }
    }
  }
} else if (exists(TOKEN_FILE)) {
  warn('自填凭证', 'token-schema.json 存在但 auth_mode 不是 token，提交前请确认是否需要删除');
}

if (exists('server.js')) {
  const serverVersion = (/SERVER_VERSION\s*=\s*'([^']+)'/.exec(readText('server.js')) || [])[1];
  if (!serverVersion) {
    warn('版本一致', 'server.js 未找到 SERVER_VERSION');
  } else if (serverVersion !== metaVersion) {
    fail('版本一致', `server.js SERVER_VERSION ${serverVersion} ≠ connector-meta.json version ${metaVersion}`);
  }
}

/* ---------------------------------------------------------------- *
 * 5. Skill 与 references
 * ---------------------------------------------------------------- */

const collectSkillFiles = () => {
  const skillsDir = abs('skills');
  if (!fs.existsSync(skillsDir)) {
    fail('Skill', '缺少 skills/ 目录');
    return [];
  }
  const files = [];
  for (const entry of fs.readdirSync(skillsDir, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const skillDir = path.join(skillsDir, entry.name);
    const skillMd = path.join(skillDir, 'SKILL.md');
    if (!fs.existsSync(skillMd)) {
      fail('Skill', `skills/${entry.name} 缺少 SKILL.md`);
      continue;
    }
    files.push(`skills/${entry.name}/SKILL.md`);

    const frontRaw = /^---\r?\n([\s\S]*?)\r?\n---/.exec(fs.readFileSync(skillMd, 'utf8'));
    if (!frontRaw) {
      fail('Skill', `skills/${entry.name}/SKILL.md 缺少 YAML frontmatter`);
    } else {
      const front = frontRaw[1];
      const name = (/^name:\s*(.+)$/m.exec(front) || [])[1];
      const desc = (/^description:\s*(.+)$/m.exec(front) || [])[1];
      if (!name) fail('Skill', `skills/${entry.name}/SKILL.md frontmatter 缺少 name`);
      else if (name.trim() !== entry.name) {
        fail('Skill', `skill name「${name.trim()}」与目录名「${entry.name}」不一致`);
      }
      if (!desc) fail('Skill', `skills/${entry.name}/SKILL.md frontmatter 缺少 description`);
      const version = (/^version:\s*(.+)$/m.exec(front) || [])[1];
      if (version && metaVersion && version.trim() !== metaVersion) {
        warn('版本一致', `skills/${entry.name} version ${version.trim()} ≠ connector version ${metaVersion}`);
      }
    }

    const refsDir = path.join(skillDir, 'references');
    if (fs.existsSync(refsDir) && fs.statSync(refsDir).isDirectory()) {
      for (const ref of fs.readdirSync(refsDir)) {
        if (!ref.endsWith('.yaml') && !ref.endsWith('.yml')) continue;
        files.push(`skills/${entry.name}/references/${ref}`);
      }
    }

    for (const script of ['scripts', 'script']) {
      if (fs.existsSync(path.join(skillDir, script))) {
        warn('Skill', `skills/${entry.name}/${script}/ 不进入产物，SKILL.md 不应依赖其中的可执行脚本`);
      }
    }
  }
  return files;
};

const skillFiles = collectSkillFiles();

for (const rel of skillFiles.filter((file) => file.endsWith('.yaml') || file.endsWith('.yml'))) {
  const skillName = rel.split('/')[1];
  const text = readText(rel);
  const teamCode = (/^team_code:\s*(.+)$/m.exec(text) || [])[1];
  const tablesBlock = yamlSection(text, 'tables');
  const fieldsBlock = yamlSection(text, 'fields');
  const policyBlock = yamlSection(text, 'type_policy');
  if (!teamCode) fail('Skill 元数据', `${rel} 缺少顶层 team_code`);
  if (!tablesBlock) fail('Skill 元数据', `${rel} 缺少 tables 段`);
  if (!fieldsBlock) fail('Skill 元数据', `${rel} 缺少 fields 段`);
  if (!policyBlock) fail('Skill 元数据', `${rel} 缺少 type_policy 段`);

  const skillMd = readText(`skills/${skillName}/SKILL.md`);
  const declaredRefs = new Set(skillMd.match(/references\/[\w.-]+\.ya?ml/g) || []);
  const refName = path.basename(rel);
  if (!declaredRefs.has(`references/${refName}`)) {
    warn('Skill 元数据', `${rel} 未被 skills/${skillName}/SKILL.md 通过相对路径引用`);
  }
  if (teamCode && !skillMd.includes(teamCode.trim())) {
    fail('Skill 元数据', `skills/${skillName}/SKILL.md 未声明与 ${rel} 一致的 team_code（${teamCode.trim()}）`);
  }

  for (const ref of declaredRefs) {
    const target = `skills/${skillName}/${ref}`;
    if (!skillFiles.includes(target)) {
      fail('Skill 元数据', `skills/${skillName}/SKILL.md 引用了不存在的 ${ref}`);
    }
  }
}

/* ---------------------------------------------------------------- *
 * 6. 出包
 * ---------------------------------------------------------------- */

function report() {
  if (errors.length) {
    console.error('❌ 校验未通过：');
    for (const item of errors) console.error(`  - [${item.rule}] ${item.detail}`);
  }
  if (warnings.length) {
    console.warn('⚠️  建议关注：');
    for (const item of warnings) console.warn(`  - [${item.rule}] ${item.detail}`);
  }
  for (const note of notes) console.log(`  · ${note}`);
  if (errors.length) process.exit(1);
}

if (!errors.length) {
  const whitelist = [META_FILE, MCP_FILE, iconFile, ...(requiresTokenForm ? [TOKEN_FILE] : []), ...skillFiles];
  if (!CHECK_ONLY) {
    fs.rmSync(DIST, { recursive: true, force: true });
    for (const rel of whitelist) {
      const target = path.join(DIST, rel);
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.copyFileSync(abs(rel), target);
    }
    const forbidden = [];
    const walk = (dir) => {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) walk(full);
        else if (/\.(py|js|mjs|env|local)$/.test(entry.name) || entry.name === '.DS_Store' || entry.name.startsWith('.env')) {
          forbidden.push(path.relative(DIST, full));
        }
      }
    };
    walk(DIST);
    if (forbidden.length) {
      fail('产物内容', `dist/ 出现非规范文件：${forbidden.join(', ')}`);
      report();
    }
    notes.push(`已生成产物：${path.relative(ROOT, DIST)}（${whitelist.length} 个文件）`);
    for (const rel of whitelist) notes.push(`  + ${rel}`);
  } else {
    notes.push(`校验通过（--check-only，未生成 dist）：${whitelist.length} 个文件将进入产物`);
  }
}

report();
console.log('✅ 校验通过，可提交审核。');
