# Timus Runtime Connector

WorkBuddy Connector（MCP + Skill 接入），把 Timus Runtime 部落多维表读写能力接入 WorkBuddy。

## 目录结构

| 路径 | 作用 | 是否进入提交产物 |
| --- | --- | --- |
| `connector-meta.json` | Connector 元信息（名称、描述、示例、版本门槛） | 是 |
| `mcp.json` | MCP Server 连接参数（stdio + npx） | 是 |
| `token-schema.json` | 用户自填凭证表单（`auth_mode: "token"`） | 是 |
| `icon.svg` | 市场图标 | 是 |
| `skills/timus-runtime/SKILL.md` | 工具用法、参数、错误处理 | 是 |
| `server.js` | stdio MCP Server 实现（发布到 npm，不在连接器包内） | 否 |
| `package.json` | npm 包清单（`files` 白名单只有 `server.js`） | 否 |
| `scripts/pack-connector.mjs` | 出包与校验脚本 | 否 |
| `compliance-report.md` | 规范逐条自检报告 | 否 |

## 本地命令

```bash
# 校验配置一致性（不落盘）
npm run check

# 生成提交产物 dist/（仅含规范文件）
npm run pack:connector

# 确认 npm 包只包含运行时脚本
npm pack --dry-run
```

## 发布流程

1. 修改 `server.js` 或任一配置后，把版本号同步到三处：`package.json`、`connector-meta.json`、`server.js` 的 `SERVER_VERSION`，以及两篇 `SKILL.md` 的 `version`。
2. 更新 `mcp.json` 中 `npx -y timus-runtime-mcp@<version>` 的固定版本；`npm run check` 会在不一致时报错。
3. `npm publish` 发布运行时包（单文件、零依赖）。
4. `npm run pack:connector` 生成 `dist/`，把 `dist/` 内容作为连接器提交包送审。

## 元数据（不在本包内）

- 连接器**不内置**任何部落的表名与字段名：它面向任意 Timus Runtime 部署，表结构随租户变化，放进包里既不通用也会泄露内部编码。
- 元数据技能已迁至仓库级 `skills/timus-spmp-schema/`（含 `references/timus-spmp.yaml` 与开发期脚本），由上游专家包在调用连接器前注入。
- 连接器侧字段名来源优先级：上游注入的字段清单 → 用户明确给出 → 用 `apaas_page_records` 读一条同表记录、从 `payloadFieldList[].name` 取真实字段名 → 向用户索取。禁止猜测。
- 元数据自身的维护规则与校验脚本随该技能一起维护，不进入连接器提交产物。

## 凭证

- 生产环境凭证只由用户在本机连接设置中填写，注入 MCP 进程环境变量，不进入仓库、日志或提交产物。
- 本地调试如需 `.env.local`，放在包目录之外并只在显式 `--local-env` 时使用；该文件视为已泄露凭据，用完轮换并删除。
- 提交前确认包目录内没有 `.env.local`、`.DS_Store` 等文件（`npm run pack:connector` 会拦住进入产物的非法文件）。

## 已知待确认项

- `token-schema.json` 的 `docUrl` 目前指向 WorkBuddy Connector 通用文档，上架前应替换为 Timus 侧「如何获取访问令牌」的实际文档地址。
- `mcp.json` 中 `npmRegistry` 指向 npmmirror 镜像，若运行时包发布在私有 registry，请替换为对应地址或移除该字段。
- 元数据技能迁出后，连接器不再依赖 `references/` 下发；上游专家包注入字段清单前，连接器按「读样本记录 / 向用户索取」兜底。
