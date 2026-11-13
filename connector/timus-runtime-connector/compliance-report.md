# Timus Runtime Connector 规范自检报告

自检依据：WorkBuddy Connector 规范「通用规范」+「MCP + Skill 接入」（含「用户自填凭证 auth_mode: token」章节）。
自检对象：`connector/timus-runtime-connector`，版本自检前为 `1.2.0`。
结论标记：✅ 符合 / ⚠️ 偏离（建议整改）/ ❌ 不合规（必须整改）/ ❓ 待平台确认。

## 一、包结构

| 规范要求 | 自检结论 | 证据 | 修复动作 |
| --- | --- | --- | --- |
| 包内包含 `connector-meta.json`、连接配置（`mcp.json` 或 `cli.json`）、`icon.svg`、`skills/{skill-name}/SKILL.md` | ✅ | 四类文件齐全 | — |
| 包结构不含服务端代码等额外文件 | ❌ | `mcp.json` 用 `command: node, args: ["server.js"]` 依赖随包分发的 `server.js` | 改 npm 包 + `npx` 启动；`server.js` 仅作为 npm 包内容，不再作为连接器提交物 |
| 包内不含明文凭据、系统垃圾文件 | ❌ | 目录内存在 `.env.local`（234B，明文令牌）与 `.DS_Store` | `.env.local` 移出包目录并轮换令牌；删除 `.DS_Store`；出包脚本白名单化 |
| `mcpServers` 只配置一个 Server | ✅ | `mcp.json` 仅 `timus-runtime` 一个键 | — |

## 二、connector-meta.json

| 规范要求 | 自检结论 | 证据 | 修复动作 |
| --- | --- | --- | --- |
| `name` / `name_en` / `description` / `description_zh` / `description_en` / `source` / `examples_zh` / `examples_en` 必填 | ✅ | 均已提供 | — |
| `source` 为全局唯一 kebab-case（小写字母、数字、连字符） | ✅ | `timus-runtime` | — |
| `name` 建议 2~20 字符 | ⚠️ | `name_zh` 为「Timus Runtime 部落多维表」，17 字符符合长度，但与 `name`/`name_en` 口径不一致 | 统一为「Timus 部落多维表」，`name`/`name_en` 保持 `Timus Runtime` |
| `description_zh` / `description_en` 建议 20~100 字符 | ⚠️ | `description_en` 约 130 字符，超建议区间 | 压缩到 100 字符内，保留核心能力描述 |
| `examples_zh` / `examples_en` 建议 2~5 条 | ✅ | 各 4 条 | 示例同步到 `03.SPMP.TIMUS`（与随包 YAML 元数据一致） |
| `type` 显式声明 | ✅ | `"mcp"` | — |
| `auth_mode` 为 `token` 时需 `minWorkbuddyVersion ≥ 4.23.0` | ✅ | `4.23.0` | 因同时使用 `runtime`（v5.0.0），提升到 `5.0.0` |
| 使用带版本标记的字段时同时声明 `minWorkbuddyVersion` | ❌ | `mcp.json` 使用 `runtime`（v5.0.0 起支持），但 `minWorkbuddyVersion` 为 `4.23.0` | 改为 `5.0.0`，保证低版本用户不会装上后无法启动 |
| `version` 建议声明并在更新时递增 | ✅ | `1.2.0` | 本次改动统一递增到 `1.3.0` |
| 未使用 `server_auth`（非 server-side 模式） | ✅ | 无该字段 | — |
| 不在元信息中硬编码真实令牌、密钥 | ✅ | 仅描述与示例 | — |

## 三、mcp.json

| 规范要求 | 自检结论 | 证据 | 修复动作 |
| --- | --- | --- | --- |
| `type` 为 `sse` / `streamableHttp` / `stdio` 之一 | ✅ | `stdio` | — |
| stdio 提供 `command` | ✅ | `node` | 改为 `npx`，参数 `["-y", "timus-runtime-mcp@1.3.0"]` |
| stdio 子进程工作目录 `cwd`（可选，v4.22.15） | ⚠️ | 未声明，`args: ["server.js"]` 为相对路径 | 采用 npm 包后不再依赖相对路径，无需 `cwd` |
| 环境变量使用 `${VAR_NAME}` 引用用户配置值 | ✅ | `API_BASE_URL` / `CLIENT_TOKEN` | — |
| `timeout` 合理（单次请求建议 30s 内响应） | ✅ | `60000` | 保留（写操作与分页查询留余量） |
| `runtime` 仅 `{ "type": "node", "version"?: string }` | ✅ | `{ "type": "node", "version": ">=18.0.0" }` | — |
| stdio 运行时不依赖用户本机安装 Node | ✅ | 声明 `runtime.type = node` 由宿主托管 | 保留 |
| 每个 Connector 只对应一个 MCP Server | ✅ | 唯一键 `timus-runtime`，与 `source` 一致 | — |

## 四、用户自填凭证（auth_mode: token）

| 规范要求 | 自检结论 | 证据 | 修复动作 |
| --- | --- | --- | --- |
| 提供 `token-schema.json`，含 `title` / `description` / `fields` | ✅ | 均已提供 | — |
| `fields[].key` 与 `mcp.json` 中 `${VAR}` 完全一致（区分大小写） | ✅ | `API_BASE_URL`、`CLIENT_TOKEN` 一一对应 | 出包脚本增加自动校验 |
| 敏感字段使用 `password` 类型 | ✅ | `CLIENT_TOKEN` 为 `password` | — |
| 表单描述告知凭证存储位置，消除用户顾虑 | ⚠️ | 描述强调「注入环境变量」，未按规范说明「凭证仅保存在本机 `~/.workbuddy`」，且向用户暴露「本地调试文件明文落盘」等内部实现 | 重写描述：说明存储位置 + 不出本机；删除内部调试细节 |
| 提供 `docUrl` / `docLabel` 帮助用户获取凭证 | ⚠️ | 指向 `https://open.workbuddy.cn/docs/connector`，非本服务取参文档 | 改为 Timus 侧取参说明占位需业务方确认，暂保留通用文档链接并在 README 标注待替换 |
| 多语言：`title_en` / `label_en` / `description_en` | ✅ | 均已提供；字段级缺 `description_en` | 补齐字段级英文说明 |
| stdio 模式用户填写的值自动进入子进程环境变量 | ✅ | `env` 显式声明两个变量 | — |

## 五、Skill

| 规范要求 | 自检结论 | 证据 | 修复动作 |
| --- | --- | --- | --- |
| 路径为 `skills/{skill-name}/SKILL.md` | ✅ | `skills/timus-runtime/SKILL.md`、`skills/timus-spmp-schema/SKILL.md` | — |
| frontmatter 含 `name`（kebab-case）与 `description` | ✅ | 两篇均符合 | — |
| Skill 名称与目录名一致 | ✅ | 一致 | — |
| 逐一说明工具用途、参数、返回、错误与认证要求 | ✅ | `timus-runtime` 覆盖 5 个工具与错误表 | 与 `server.js` 的 `inputSchema` 复核后微调（`fields[].value` 必填、`page_size` 为字符串、`operator` 可选） |
| 不出现连接器语境下的内部实现细节 | ⚠️ | `timus-runtime` 正文提到 `.env.local`、`--local-env` | 删除，改为「凭证由连接设置注入，不要在对话/文件中传递」 |
| Skill 所需资源在连接器环境下可解析 | ❌ | `timus-spmp-schema` 依赖 `references/`、Python 脚本、专家包 `plugin.json` 与 `customer-create-form` | 该技能描述的是单个部落（`03.SPMP.TIMUS`）的表结构，属租户/专家包知识而非连接器能力，直接从连接器移出，由上游专家包注入 |
| 连接器 Skill 只描述工具自身能力 | ❌ | 连接器内置了特定部落的表名与字段清单，其他部署装到后不适用，且泄露内部编码 | 连接器只保留 `timus-runtime`（工具用法），字段名来源改为「上游注入 → 用户给出 → 读样本记录 → 索取」 |
| 不在 Skill 中硬编码真实令牌 | ✅ | 无 | — |

## 六、图标

| 规范要求 | 自检结论 | 证据 | 修复动作 |
| --- | --- | --- | --- |
| 支持 `.svg` / `.png` / `.jpg` | ✅ | `icon.svg` | — |
| 建议透明背景、小尺寸可辨识 | ✅ | 64×64 viewBox，深色圆角底 + 高对比描边 | — |
| 文件名固定为 `icon` + 扩展名 | ✅ | `icon.svg` | — |

## 七、安全要求

| 规范要求 | 自检结论 | 证据 | 修复动作 |
| --- | --- | --- | --- |
| 不在配置、Skill、示例中硬编码令牌 | ✅ | 全包扫描无硬编码密钥 | — |
| 仅申请业务所需最小权限 | ✅ | 仅部落多维表 5 个接口 | — |
| 凭证字段使用 `password` 类型，日志不输出完整凭证 | ✅ | `CLIENT_TOKEN` 为 password；`server.js` 有 `Bearer ****` 与 `token=****` 脱敏 | — |
| 授权失效返回可识别错误并引导重新连接 | ✅ | 401/403 提示更新「访问令牌」 | 保留，Skill 中补充说明 |
| 远程 MCP 使用 HTTPS | N/A | 采用 stdio，无远程端点 | — |
| 包目录不留明文凭据 | ❌ | `.env.local` | 移出包目录并轮换；出包白名单排除 |

## 八、命名与版本一致性

| 检查项 | 自检结论 | 修复动作 |
| --- | --- | --- |
| MCP Server key 与 `source` 一致 | ✅ `timus-runtime` | — |
| 版本号三处一致（元信息 / `SERVER_VERSION` / Skill frontmatter） | ✅ 均为 `1.2.0` | 统一升到 `1.3.0`，并加入出包校验 |
| `mcp.json` 固定版本与 `package.json` 一致 | ⚠️ 当前无 npm 包 | 新增 `package.json@1.3.0`，`npx` 固定同版本 |

## 汇总

- 必须整改（❌）：4 项 — 交付方式不落规范、版本门禁冲突、包内明文凭据、元数据 Skill 越权承载租户表结构（已迁出连接器）。
- 建议整改（⚠️）：6 项 — 描述超长、命名口径、表单文案、字段级英文说明、Skill 内部细节、版本一致性校验。
- 待平台确认（❓）：0 项 — 元数据迁出后，连接器不再依赖 `skills/*/references/` 下发能力。

## 九、Skill 安全审计

审计对象：`skills/timus-runtime/SKILL.md`、`skills/timus-spmp-schema/SKILL.md`、`skills/timus-spmp-schema/references/timus-spmp.yaml`，以及不随包下发的开发期脚本 `scripts/schema_lib.py`、`scripts/resolve_schema.py`。

| 检查项 | 结果 |
| --- | --- |
| 命令执行（curl / wget / bash / eval / exec / subprocess / os.system / popen） | ✅ 未发现 |
| 隐蔽执行（`2>/dev/null`、`nohup`、`--silent`、后台运行） | ✅ 未发现 |
| 网络请求（http(s) URL、fetch、requests、urllib） | ✅ 未发现，Skill 不发起任何网络请求 |
| 敏感路径（`~/.ssh`、`/etc/passwd`、`~/.aws`、`~/.config`） | ✅ 未发现 |
| 凭据处理 | ✅ 仅出现环境变量名 `API_BASE_URL` / `CLIENT_TOKEN` 与「不要在对话中传递令牌」的约束，无任何真实值 |
| 文件操作 | ✅ 仅指示读取同目录 `references/timus-spmp.yaml`；开发期脚本只读本地 YAML，无写盘、无删除 |
| 权限提升（sudo / chmod / chown） | ✅ 未发现 |
| 依赖安装（pip install、npm install -g、非官方源） | ✅ Skill 内无安装指令 |
| 元数据异常 | ✅ 两篇 frontmatter 的 name 为 kebab-case、description 长度正常，无重复字符或占位符 |
| 描述与行为一致性 | ✅ 描述为「读写多维表记录 / 查字段元数据」，与工具集一致，无越权能力声明 |

审计结论：**P2（无供应链投毒风险）**，可直接使用。唯一残留提示：`skills/timus-spmp-schema/scripts/` 为开发期脚本，不进入提交产物，SKILL.md 已明确「不随连接器下发」，出包脚本会给出提示但不会打包。

## 十、架构调整：元数据技能迁出连接器

结论：`timus-spmp-schema` 不应作为连接器 Skill，理由有三：

1. **不通用**：它描述的是单个部署（`03.SPMP.TIMUS`）的 5 张表与 37 个字段。连接器要面向任意 Timus Runtime 租户，装上别人的部署后这份清单完全不适用。
2. **越权承载**：连接器 Skill 的职责是「说明工具怎么用」；表结构属于业务语义，应由上游专家包（语义包 / `plugin.json`）在调用连接器前注入，这也是它原本的设计位置。
3. **信息暴露**：把内部部落编码与字段命名放进上架市场包，属于不必要的信息外泄。

调整后：

| 项目 | 结果 |
| --- | --- |
| 连接器 `skills/` | 只剩 `timus-runtime`（工具用法、参数、错误处理、认证） |
| 元数据技能 | 迁至仓库级 `skills/timus-spmp-schema/`（含 YAML 真源与开发期脚本），由上游专家包注入 |
| 连接器字段名来源 | 上游注入 → 用户明确给出 → `apaas_page_records` 读样本记录取 `payloadFieldList[].name` → 向用户索取 |
| 提交产物 | 6 个文件，无 YAML、无脚本、无租户编码 |
| 校验脚本 | 仍支持 `references/*.yaml` 存在时的段落与 `team_code` 校验，无该目录时不报错 |

遗留动作（连接器之外）：上游专家包需要把该技能登记进 `plugin.json` 的 `skills` 路径，并在 Agent frontmatter 中预加载，注入时机与 `customer-create-form` 等上游 Skill 保持一致。
