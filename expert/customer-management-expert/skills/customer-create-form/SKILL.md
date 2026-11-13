---
name: customer-create-form
description: Creates a customer record through the timus-runtime connector's apaas_add_record tool, or generates a credential-free single-file HTML page that only builds the submission payload and never writes data. Requires the timus-runtime connector for the write step. Use when the user wants to create, add, register, or enter a new customer record, or asks for a customer creation form or page, such as 创建客户、新建客户、录入客户、新增客户资料、生成客户录入页面.
version: 1.4.0
---

# 客户创建与客户录入表单 Skill

在「客户」表中新增一条客户记录。所有写入统一经由 `timus-runtime` 连接器的 `apaas_add_record` 工具完成，页面只生成载荷、不写入数据。

- 一步创建：走路径 A，直接在对话里给出客户名称与联系方式，助手确认后调用工具。
- 两步生成页面：走路径 B，页面生成 `apaas_add_record` 的完整 `arguments` JSON，发回对话后由助手提交；仅当用户明确索要页面时使用。

## 依赖与前置

- 本 Skill 由专家包 `plugin.json` 的 `skills` 声明加载；`dependencies.connectors` 声明 `timus-runtime`，写入依赖已安装并授权的连接器。
- 服务地址与访问令牌由 WorkBuddy 的 `timus-runtime` 连接设置表单注入 MCP 进程环境变量（`API_BASE_URL` / `CLIENT_TOKEN`）；不通过对话、命令行参数或文件传递，专家包、模板、生成产物与命令行均不保存凭据。
- **表名、系统字段名与字段类型的唯一来源是 `timus-spmp-schema` Skill**（`skills/timus-spmp-schema/references/timus-spmp.yaml`）。`build_form.py` 在编译期读取该 YAML，校验「客户」表及两个表单字段存在、为可写 `Text`，再注入页面；不手工拼装或猜测字段名。
- 工具参数格式、操作符、分页与错误码细节以 `timus-runtime` Skill 与 `references/lowcode-api.md` 为准，本 Skill 不重复定义。
- 若工具不可用（未安装、未授权、令牌过期），告知用户「请先连接 timus-runtime 连接器并填写服务地址与访问令牌」，停止执行；不得编造结果，不得改用 REST 直连或自造 HTTP 请求。

## 适用与不适用

- 适用：创建、新增、录入客户（对话直录，一步）；生成客户录入页面或表单（仅生成载荷，不创建记录）；把页面生成的载荷发回对话后，由助手提交到「客户」表。
- 不适用：查询、修改、删除客户；批量导入；新建表或字段；与其它连接器的数据做跨表汇总；让页面点一下按钮就写入数据的「一键创建」。

## 设计说明：为什么页面需要两步

- `timus-runtime` 是 IDE 拉起的本地 stdio MCP 进程，凭据由 WorkBuddy 连接设置表单注入；只有助手进程能通过 MCP 调用 `apaas_add_record`，静态 HTML 没有 MCP 客户端能力。
- 页面产物必须零凭证、零外链、零网络请求（`build_form.py` 的 `assert_no_credentials()` 对产物做断言）。把凭据下发到浏览器以直连接口会泄露凭据；引入本地代理则会让产物不再是「零凭证、零后端单文件」。
- 因此页面路径必然是两步：生成载荷 → 发回对话由助手提交。这是架构与安全约束，不是交互取舍；保留两步，不增设第二条写入通道，避免参数与字段名漂移。
- 需要一步完成时，引导用户走路径 A，而不是把页面包装成提交入口。

## 业务参数与映射

表名、系统字段名与字段类型全部取自 `timus-spmp-schema` 语义包的「客户」表，本 Skill 不另立清单。

| 业务项 | 语义包来源 | 工具参数 |
| --- | --- | --- |
| 部落编码 | `team_code: 03.SPMP.TIMUS` | `app_name` |
| 表名 | `tables` 中的 `客户` | `table_name` |
| 客户名称 | `fields.客户.S.客户`（`Text`，可写） | `fields[0] = {"name": "S.客户", "value": "<客户名称>"}` |
| 联系方式 | `fields.客户.S.联系方式`（`Text`，可写） | `fields[1] = {"name": "S.联系方式", "value": "<联系方式>"}` |

前端校验：客户名称 trim 后非空、最长 120 字符；联系方式 trim 后非空、最长 200 字符。`build_form.py` 与 HTML 模板固定使用这两个字段，是语义包派生的窄子集；字段变更时先改语义包，再同步模板。表单标识（`tbl...`）仅作元数据，不进入工具参数；语义包不含自定义字段名，历史别名禁止传入，字段不在语义包中时向用户索取，不猜测、不改写。

## 执行流程

### 路径 A：对话直录（优先，唯一的一步提交路径）

用户直接给出客户名称与联系方式即可完成，无需页面、无需复制 JSON。

1. 从用户输入中提取客户名称与联系方式；缺任一项时先询问，不代填、不臆造。
2. 用语义包 resolver 生成 `apaas_add_record` 的 `arguments`，确认字段名与可写性：

   ```bash
   python3 skills/timus-spmp-schema/scripts/resolve_schema.py --list-fields --table 客户
   python3 skills/timus-spmp-schema/scripts/resolve_schema.py \
     --table 客户 --set S.客户=示例客户 --set S.联系方式=13800000000
   ```

   resolver 输出 `{"app_name":"03.SPMP.TIMUS","table_name":"客户","fields":[{"name":"S.客户","value":"示例客户"},{"name":"S.联系方式","value":"13800000000"}]}`；脚本会拦截未知字段与只读字段，报错时按提示纠正，不要绕过校验手工拼参数。
3. 复述将写入的两个值与目标表，等待用户确认（写操作前置确认）。
4. 把上一步的 JSON 原样作为 `arguments` 调用 `apaas_add_record`。
5. 成功时回报记录 ID（响应的 `data`）与 `traceId`；失败时按下表处理，保留 `errorCode` 与 `traceId`。

### 路径 B：生成录入页面（仅用户明确索要页面/表单时；页面只生成载荷、不创建记录）

1. 确认输出路径；未指定时在当前工作区生成 `customer-create.html`。
2. 运行生成脚本（`<skill-dir>` 为本 Skill 的加载目录）：

   ```bash
   python3 <skill-dir>/scripts/build_form.py --out <输出路径>
   ```

   需要覆盖部落编码时追加 `--app-name <编码>`；`--schema` 指定语义包，`--template` 指定模板。脚本只渲染模板并注入语义包字段，不读取任何配置文件或凭据。
3. 页面为零凭证单文件 HTML：填写并校验两个字段后，点击「生成提交载荷」得到 `apaas_add_record` 的完整 `arguments` JSON，点击「复制 JSON」。按钮只在本地生成文本，不会创建记录。
4. 报告文件绝对路径，并说明：页面不会提交数据，需把复制的 JSON 发回对话，由助手按路径 A 调用连接器工具完成提交；同时告知用户，若想一步创建，直接在对话里给出客户名称与联系方式即可。
5. 用户发回 JSON 后，用 resolver 复核其中的字段名与可写性（或核对语义包「客户」表），再按路径 A 第 2~5 步执行。

## 提交结果处理

| 结果 | 处理 |
| --- | --- |
| 响应含非空 `data` | 成功；回报记录 ID 与 `traceId` |
| `kits_lowcode_error_table_config_not_found` | 检查 `app_name` / `table_name` 是否与平台配置一致，不换名盲目重试 |
| HTTP 401 / 403 | 提示用户在 WorkBuddy 连接设置中更新访问令牌或确认权限 |
| 网络错误、超时、HTTP 404 | 提示检查连接设置中的「服务地址」（不应包含 `/api` 前缀） |
| 字段值报错 | 用 resolver 复核 `S.客户` / `S.联系方式` 的类型与取值形态，必要时向用户确认 |

所有失败场景在反馈中附上 `errorCode` 与 `traceId`，不要重复提交同一条写入请求（可能已成功）。

## 页面产物约定

- 仅生成一个 HTML 文件，原生 CSS/JS，无外部框架、无后端、无网络请求代码。
- 页面中不出现 Token、鉴权头、服务地址或任何外链；`build_form.py` 的 `assert_no_credentials()` 会对此做断言，失败即退出。
- 模板占位符 `__APP_NAME__`、`__TABLE_NAME__`、`__FIELD_CUSTOMER__`、`__FIELD_CONTACT__` 由脚本一次性替换并校验键集合；残留占位符、未知占位符、未使用的注入值或值中的尖括号/与号/行分隔符转义失败时 `exit 2`。
- 表单含客户、联系方式两个必填项与非空/长度校验、重置按钮；「生成提交载荷」按钮只在本地生成 JSON，不创建记录。
- 页面文案明确说明本页只生成载荷、不提交数据，并给出「直接在对话里给出客户名称与联系方式」的一步替代路径。
- 载荷视图展示完整的 `apaas_add_record` `arguments`（`app_name`、`table_name`、`fields`），提供「复制 JSON」与复制失败时的手动选择降级。

## 禁止事项

- 不把访问令牌、服务地址写入 `SKILL.md`、模板、参考文档、README 或生成的 HTML；不在对话与日志中回显令牌。
- 不从其它工程的 `.mcp.json` 或环境变量挖取凭据；不提供 `--token` 之类的注入口。
- 不让页面直接调用 REST 接口；提交只能经 `apaas_add_record`。
- 不把生成的页面包装成可直接创建的入口，不暗示按钮点击会写入数据；不引入本地代理或后端，不放宽零凭证断言。
- 不使用未在本 Skill 与连接器文档中声明的工具；不在语义包之外猜测或翻译字段名，不传入表单标识与历史别名。
- 不执行批量创建；多条记录须逐条确认，且每条都独立展示写入值。

## 示例

一步创建（路径 A，推荐）：

用户：「创建客户：远景科技，联系方式 010-88886666」

1. 用 resolver 生成参数（路径 A 第 2 步），复述「将向 03.SPMP.TIMUS / 客户 表写入：S.客户=远景科技，S.联系方式=010-88886666，确认吗？」
2. 确认后把 resolver 输出的 JSON 原样作为 `arguments` 调用 `apaas_add_record`。
3. 回报：「客户已创建，记录 ID `rec...`，traceId `...`」。

生成页面（路径 B，页面本身不创建记录）：

用户：「做一个客户录入页面」

1. 运行 `python3 <skill-dir>/scripts/build_form.py --out customer-create.html`，报告绝对路径。
2. 用户在页面填写并复制载荷 JSON，发回对话；页面不会写入数据。
3. 用 resolver 复核载荷后按路径 A 第 2~5 步提交。
4. 若用户希望一步完成，改走路径 A，直接在对话中给出两个值。

## 资源

- `assets/customer-form.template.html`：零凭证单文件 HTML 模板，含上表四个占位符与载荷生成脚本。
- `scripts/build_form.py`：编译期读取语义包、注入字段、转义并断言产物零凭证。
- `references/lowcode-api.md`：客户表工具提交契约与响应结构（字段清单以语义包为准）。
- `skills/timus-spmp-schema/references/timus-spmp.yaml`：5 张表的唯一字段来源；`skills/timus-spmp-schema/scripts/resolve_schema.py` 生成路径 A 的工具参数（路径相对专家包根目录）。
