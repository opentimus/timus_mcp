#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dist = path.join(root, 'dist');
const checkOnly = process.argv.includes('--check-only');
const SKILL = 'skills/timus-runtime/SKILL.md';
const errors = [];
const fail = (message) => errors.push(message);
const abs = (file) => path.join(root, file);
const has = (file) => fs.existsSync(abs(file));
const read = (file) => fs.readFileSync(abs(file), 'utf8');
const json = (file) => {
  try { return JSON.parse(read(file).replace(/^\uFEFF/, '')); }
  catch (err) { fail(`${file} 不是合法 JSON：${err.message}`); return {}; }
};
const versionOf = (text) => (/(?:VERSION\s*=\s*|^\s*version:\s*)['"]?([\d.]+)/m.exec(text || '') || [])[1];
const report = () => {
  if (!errors.length) return;
  console.error('❌ 校验未通过：');
  errors.forEach((message) => console.error(`  - ${message}`));
  process.exit(1);
};

const meta = json('connector-meta.json');
const mcp = json('mcp.json');
const pkg = json('package.json');
const [serverKey, server] = Object.entries(mcp.mcpServers || {})[0] || [];
const icon = ['icon.svg', 'icon.png', 'icon.jpg'].find(has);
const whitelist = ['connector-meta.json', 'mcp.json', icon].filter(Boolean);
if (!icon) fail('缺少图标：icon.svg / icon.png / icon.jpg');
if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(meta.source || '')) fail('source 必须是 kebab-case');
if (serverKey !== meta.source) fail(`MCP Server key「${serverKey}」与 source「${meta.source}」不一致`);
if (server?.type !== 'stdio') fail('mcp.json 当前只支持 stdio 配置');

const pinned = (server?.args || []).find((arg) => arg.startsWith('timus-runtime-mcp@'));
if (!pinned) fail('mcp.json 必须用 npx 固定版本：timus-runtime-mcp@<version>');
const versions = {
  meta: meta.version,
  package: pkg.version,
  mcp: pinned?.split('@').pop(),
  server: versionOf(has('server.js') ? read('server.js') : ''),
  skill: versionOf(has(SKILL) ? read(SKILL) : '')
};
for (const [where, version] of Object.entries(versions)) {
  if (!version) fail(`未能从 ${where} 读取版本`);
  else if (version !== meta.version) fail(`版本不一致：${where}=${version}，connector-meta=${meta.version}`);
}

if (meta.auth_mode === 'token') {
  if (!has('token-schema.json')) fail('auth_mode=token 需要 token-schema.json');
  else {
    const fields = json('token-schema.json').fields || [];
    whitelist.push('token-schema.json');
    const placeholders = [...JSON.stringify(server || {}).matchAll(/\$\{(\w+)\}/g)].map((m) => m[1]).sort();
    const keys = fields.map((f) => f.key).sort();
    if (JSON.stringify(placeholders) !== JSON.stringify(keys)) {
      fail(`mcp.json 占位符 ${placeholders} 与 token-schema 字段 ${keys} 不一致`);
    }
    if (fields.some((f) => /token|key|secret|password/i.test(f.key || '') && f.type !== 'password')) {
      fail('凭证字段的 type 必须是 password');
    }
  }
}

if (!has(SKILL)) fail(`缺少 ${SKILL}`);
else {
  const front = /^---\n([\s\S]*?)\n---/.exec(read(SKILL));
  const name = front && /^name:\s*(\S+)/m.exec(front[1])?.[1];
  if (!name) fail(`${SKILL} 缺少 frontmatter name`);
  if (name && name !== 'timus-runtime') fail(`skill name「${name}」应为 timus-runtime`);
  whitelist.push(SKILL);
}
report();

if (!checkOnly) {
  fs.rmSync(dist, { recursive: true, force: true });
  for (const file of whitelist) {
    const target = abs(path.join('dist', file));
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.copyFileSync(abs(file), target);
  }
  console.log(`已生成产物：dist/（${whitelist.length} 个文件）`);
}
console.log('✅ 校验通过，可提交审核。');
