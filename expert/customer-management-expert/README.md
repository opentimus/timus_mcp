# 客户管理专家（customer-management-expert，v1.2.0）

面向 WorkBuddy 专家市场的单个 Agent 类型专家「克拉拉」，负责客户全生命周期管理：建档分层、商机跟进、合同与回款协同、续约与流失预警；客户数据经 `timus-runtime` 连接器读写，表名与字段由包内独立的 `timus-spmp-schema` 语义包提供。

## 目录结构

```
customer-management-expert/
├── .codebuddy-plugin/
│   └── plugin.json                            # 专家核心配置（运行 + 市场展示）
├── agents/
│   └── customer-management-expert.md          # Agent 定义（frontmatter + 系统提示词）
├── avatars/
│   └── expert.png                             # 512×512 PNG，< 500KB
├── skills/
│   ├── timus-spmp-schema/                     # 语义包 Skill：唯一字段来源
│   │   ├── SKILL.md
│   │   ├── references/timus-spmp.yaml         # 5 张表、37 个系统字段、7 条类型策略
│   │   └── scripts/
│   │       ├── schema_lib.py                  # 受限 YAML 解析与校验（纯标准库）
│   │       └── resolve_schema.py              # 生成连接器参数 JSON
│   └── customer-create-form/                  # 上游 Skill：创建客户 / 生成零凭证录入页面
│       ├── SKILL.md
│       ├── assets/customer-form.template.html
│       ├── scripts/build_form.py
│       └── references/lowcode-api.md
└── README.md
```

包内**没有** `.mcp.json`，也不包含任何凭据文件。

## 依赖链路

```text
plugin.json
  ├─ dependencies.connectors: ["timus-runtime"]   召唤前引导用户连接
  ├─ skills: ["./skills/timus-spmp-schema",
  │           "./skills/customer-create-form"]     载入两个 Skill
  └─ agents: ["./agents/customer-management-expert.md"]
                    ↓
        timus-spmp-schema（YAML + resolver）→ apaas_add_record arguments
                    ↓
        timus-runtime 连接器（MCP stdio + token 表单）
                    ↓
        Timus Runtime：客户 / 项目 / 收入流水 / 支出流水 / 配置字
```

- 连接器提供 5 个工具：`apaas_add_record`、`apaas_edit_record`、`apaas_delete_record`、`apaas_page_records`、`apaas_get_record`。Agent 与 Skill 中出现的工具名以此为准。
- 服务地址与访问令牌由连接器 `token-schema.json` 的表单（`API_BASE_URL` / `CLIENT_TOKEN`）注入，专家包内不保存凭证，也不直连接口。
- 按规范「开发者不可自行添加 tools」：`plugin.json` 与 Agent frontmatter 均未声明 `tools`。系统通用工具由 WorkBuddy 分配，数据读写能力由连接器提供。

## 语义包：声明与使用

语义包**不是 MCP 的运行时入参**：连接器工具的 `inputSchema` 固定，只接受 `app_name` / `table_name` / `fields`。它是一份专家侧的编译期映射表，把业务词翻译成工具参数，用来替代已移除的元数据查询工具。

| 语义包元素 | 映射到连接器 | 规则 |
| --- | --- | --- |
| `team_code: 03.SPMP.TIMUS` | `app_name` | 部落号，所有工具共用 |
| `tables` 下的表单名（如 `客户`） | `table_name` | 必须与平台配置一致 |
| `tables` 下的表单标识（如 `tblEsGgflMJuYVON`） | 不映射 | 仅作元数据，禁止写入工具参数 |
| `fields` 下的系统字段名（如 `S.客户`） | `fields[].name` | 唯一允许传给接口的字段标识 |
| `type_policy` | 可写性 | `AutoNumber` / `CreatedTime` / `Lookup` / `User` 只读；`Text` / `Number` / `SingleSelect` 可写 |

**声明方式**：官方单 Agent 专家规范中 `plugin.json` 没有 `schema` 或 `references` 字段，只有 `skills: string[]`（技能目录路径）。因此语义包作为 `timus-spmp-schema` Skill 的 `references/` 文件存在，由 `plugin.json.skills` 登记该 Skill，Agent frontmatter 的 `skills` 预加载其名称；清单里不新增任何自定义字段。YAML 采用受限子集（顶层键、2 空格键值、4 空格字段键值，无列表语法），由 `schema_lib.py` 用 Python 标准库线性解析，**不依赖 PyYAML**。

语义包只保留系统字段名与字段类型；自定义字段名（含 `A.` 前缀的历史别名）完全不写入文件，也不传入接口。字段逐字使用，注意 `收入流水` 是 `创建时间`（无 `S.` 前缀）、`支出流水` 是 `S.创建时间`。

在专家包根目录执行：

```bash
# 查看 5 张表
python3 skills/timus-spmp-schema/scripts/resolve_schema.py --list-tables

# 查看「客户」表的字段与可写性
python3 skills/timus-spmp-schema/scripts/resolve_schema.py --list-fields --table 客户

# 生成 apaas_add_record 的 arguments
python3 skills/timus-spmp-schema/scripts/resolve_schema.py \
  --table 客户 --set S.客户=远景科技 --set S.联系方式=010-88886666
```

输出即 `{"app_name":"03.SPMP.TIMUS","table_name":"客户","fields":[{"name":"S.客户","value":"远景科技"},...]}`。脚本用 `exit 2` 拦截未知表、未知字段、只读字段、重复字段与非法数值，并在 stderr 给出可用字段清单；stdout 只输出参数 JSON。`customer-create-form` 复用同一 resolver 生成载荷，避免字段名漂移。

## 上架前提

`dependencies.connectors` 引用的是 WorkBuddy 已上架/已安装的连接器 ID。`timus-runtime` 当前是工作区内的本地连接器包（`connector/timus-runtime-connector/`），**需先发布或安装该连接器**，再打包提交本专家；否则召唤时的引导卡片找不到该 ID。

> 重要：`plugin.json` 未声明 `dependencies.mcpServers` 时，系统会自动读取插件根目录的 `.mcp.json` 作为兜底。为保证零凭证，本包已删除该文件，**不要重新创建**。

## 安全说明

- 包内不含真实 Token、密钥或服务地址；语义包、脚本与文档零凭据、零外链、零网络请求，生成的 HTML 页面也不含凭据（`build_form.py` 有零凭证断言）。
- 历史版本曾在包内 `.mcp.json` 写入明文令牌，该令牌已在本地与对话中出现，**需由用户在平台侧自行轮换**；本包只负责清除落地内容，不代行轮换。
- 工作区根 `.gitignore` 已忽略任意层级 `.mcp.json`、`.env.local`、`customer-create.html` 与 `.DS_Store`，防止误提交。

## 打包

在当前工作区执行：

```bash
cd /Users/wanbarry/timus_mcp/expert
zip -r customer-management-expert.zip customer-management-expert -x '*.DS_Store'
unzip -l customer-management-expert.zip | grep -E '.codebuddy-plugin/plugin.json|skills/timus-spmp-schema/references/timus-spmp.yaml|skills/customer-create-form/SKILL.md|avatars/expert.png'
```

在开放平台「我的专家 → 创建专家」提交该 zip；解析失败时优先核对 `.codebuddy-plugin/plugin.json` 字段与目录结构。

## 上架自查清单

1. `name` / `plugin` / `agentName` 一致，均为小写字母 + 连字符；`version` 为 `1.2.0`。
2. `author` 为真实作者信息（当前 `Timus / info@timus.chat`）。
3. `dependencies.connectors` 中的 `timus-runtime` 已发布/已安装；`dependencies.mcpServers` 不存在。
4. `skills` 两条路径都真实存在且各含 `SKILL.md`；Agent frontmatter 预加载 `timus-spmp-schema`。
5. `defaultInitPrompt` 与 `quickPrompts[0]` 完全一致；`tags` / `quickPrompts` 各 3 条；`displayDescription.zh` 为 48 字（40–50 字区间）。
6. 头像 512×512 PNG，单张 < 500KB，路径 `avatars/expert.png` 与清单一致。
7. 产物与文档中无明文凭据、真实域名、令牌字面量；`build_form.py` 中的 `Authorization` / `Bearer ` 仅为零凭证断言常量（防护代码）；无 `tools` 字段；语义包无业务别名与 `A.` 前缀名称。
8. 语义包冒烟：`--list-tables` 返回 5 张表、37 个系统字段；`--table 客户 --set S.客户=... --set S.联系方式=...` 生成正确参数；未知字段与只读字段均 exit 2。
9. `python3 skills/customer-create-form/scripts/build_form.py --out /tmp/customer-create.html` 可生成零凭证页面（验证后删除临时文件）。
