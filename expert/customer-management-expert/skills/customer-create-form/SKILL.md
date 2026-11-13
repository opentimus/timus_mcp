---
name: customer-create-form
description: Creates a customer record through the timus-runtime connector's apaas_add_record tool, or generates a credential-free single-file HTML form that produces the submission payload. Requires the timus-runtime connector. Use when the user wants to create, add, register, or enter a new customer record, or asks for a customer creation form or page, such as 创建客户、新建客户、录入客户、新增客户资料、生成客户录入页面.
version: 1.2.0
---

# 客户创建与客户录入表单 Skill

在「客户」表中新增一条客户记录，或生成一个零凭证的单文件 HTML 录入表单。所有提交动作统一经由 `timus-runtime` 连接器的 `apaas_add_record` 工具完成，页面不直连接口。

## 依赖与前置

- 本 Skill 由专家包 `plugin.json` 的 `skills` 声明加载；连接器依赖由同一清单的 `dependencies.connectors` 声明，召唤专家时会引导用户完成连接。
- 依赖已安装并授权的 `timus-runtime` 连接器；服务地址与访问令牌由连接器设置（`API_BASE_URL` / `CLIENT_TOKEN`）管理。
- **表名与字段名唯一来源是 `timus-spmp-schema` Skill**（`skills/timus-spmp-schema/references/timus-spmp.yaml`）；提交参数必须经其 `resolve_schema.py` 生成，不要手工拼装或猜测字段名。
- 可用工具：`apaas_add_record`（提交，必需）。
- 工具名、参数格式、操作符、分页与错误码细节以 `timus-runtime` Skill 为准，本 Skill 不重复定义。
- 若工具不可用（未安装、未授权、令牌过期），告知用户「请先连接 timus-runtime 连接器并填写服务地址与访问令牌」，停止执行；不得编造结果，不得改用 REST 直连或自造 HTTP 请求。

## 适用与不适用

- 适用：创建、新增、录入客户；生成客户录入页面或表单；把表单里填好的客户信息提交到「客户」表。
- 不适用：查询、修改、删除客户；批量导入；新建表或字段；与其它连接器的数据做跨表汇总。

## 业务参数与映射

表名、系统字段名与字段类型全部取自 `timus-spmp-schema` 语义包的「客户」表，本 Skill 不另立清单。

| 业务项 | 语义包来源 | 工具参数 |
| --- | --- | --- |
| 部落编码 | `team_code: 03.SPMP.TIMUS` | `app_name` |
| 表名 | `tables` 中的 `客户` | `table_name` |
| 客户名称 | `fields.客户.S.客户`（`Text`，可写） | `fields[0] = {"name": "S.客户", "value": "<客户名称>"}` |
| 联系方式 | `fields.客户.S.联系方式`（`Text`，可写） | `fields[1] = {"name": "S.联系方式", "value": "<联系方式>"}` |

前端校验：客户名称 trim 后非空、最长 120 字符；联系方式 trim 后非空、最长 200 字符。`build_form.py` 与 HTML 模板固定使用这两个字段，是语义包派生的窄子集；字段变更时先改语义包，再同步模板。语义包不含自定义字段名，历史别名禁止传入；字段不在语义包中时向用户索取，不猜测、不改写。

## 执行流程

### 路径 A：对话直录（优先）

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

### 路径 B：生成录入页面（仅用户明确索要页面/表单时）

1. 确认输出路径；未指定时在当前工作区生成 `customer-create.html`。
2. 运行生成脚本（`<skill-dir>` 为本 Skill 的加载目录）：

   ```bash
   python3 <skill-dir>/scripts/build_form.py --out <输出路径>
   ```

   需要覆盖部落编码时追加 `--app-name <编码>`。脚本只渲染模板并注入 `__APP_NAME__`，不读取任何配置文件或凭据。
3. 页面为零凭证单文件 HTML：填写并校验两个字段后，点击「生成提交载荷」得到 `apaas_add_record` 的完整 `arguments` JSON，点击「复制 JSON」。
4. 报告文件绝对路径，并说明：页面不会提交数据，需把复制的 JSON 发回对话，由助手按路径 A 调用连接器工具完成提交。
5. 用户发回 JSON 后，用 resolver 复核其中的字段名与可写性（或核对语义包「客户」表），再按路径 A 第 2~5 步执行。

## 提交结果处理

| 结果 | 处理 |
| --- | --- |
| 响应含非空 `data` | 成功；回报记录 ID 与 `traceId` |
| `kits_lowcode_error_table_config_not_found` | 检查 `app_name` / `table_name` 是否与平台配置一致，不换名盲目重试 |
| HTTP 401 / 403 | 提示用户在连接器设置中更新访问令牌或确认权限 |
| 网络错误、超时、HTTP 404 | 提示检查连接器的「服务地址」（不应包含 `/api` 前缀） |
| 字段值报错 | 用 resolver 复核 `S.客户` / `S.联系方式` 的类型与取值形态，必要时向用户确认 |

所有失败场景在反馈中附上 `errorCode` 与 `traceId`，不要重复提交同一条写入请求（可能已成功）。

## 页面产物约定

- 仅生成一个 HTML 文件，原生 CSS/JS，无外部框架、无后端、无网络请求代码。
- 页面中不出现 Token、`Authorization`、服务地址、`fetch` 或任何外链；构建脚本会对此做断言，失败即退出。
- 表单含客户、联系方式两个必填项与非空/长度校验、重置按钮；提交按钮生成载荷 JSON。
- 载荷视图展示完整的 `apaas_add_record` `arguments`（`app_name`、`table_name`、`fields`），提供「复制 JSON」与复制失败时的手动选择降级。

## 禁止事项

- 不把访问令牌、服务地址写入 `SKILL.md`、模板、参考文档或生成的 HTML；不在对话与日志中回显令牌。
- 不从其它工程的 `.mcp.json` 或环境变量挖取凭据；不提供 `--token` 之类的注入口。
- 不让页面直接调用 REST 接口；提交只能经 `apaas_add_record`。
- 不使用未在本 Skill 与连接器文档中声明的工具；不在语义包之外猜测或翻译字段名，不传入表单标识与历史别名。
- 不执行批量创建；多条记录须逐条确认，且每条都独立展示写入值。

## 示例

用户：「创建客户：远景科技，联系方式 010-88886666」

1. 用 resolver 生成参数（路径 A 第 2 步），复述「将向 03.SPMP.TIMUS / 客户 表写入：S.客户=远景科技，S.联系方式=010-88886666，确认吗？」
2. 确认后把 resolver 输出的 JSON 原样作为 `arguments` 调用 `apaas_add_record`。
3. 回报：「客户已创建，记录 ID `rec...`，traceId `...`」。

用户：「做一个客户录入页面」

1. 运行 `python3 <skill-dir>/scripts/build_form.py --out customer-create.html`，报告绝对路径。
2. 用户在页面填写并复制载荷 JSON，发回对话。
3. 用 resolver 复核载荷后按路径 A 第 2~5 步提交。

## 资源

- `assets/customer-form.template.html`：零凭证单文件 HTML 模板，仅含 `__APP_NAME__` 占位符。
- `scripts/build_form.py`：渲染模板、注入 `--app-name`、对产物做零凭证断言。
- `references/lowcode-api.md`：客户表提交契约与响应结构（字段清单以语义包为准）。
- `skills/timus-spmp-schema/references/timus-spmp.yaml`：5 张表的唯一字段来源；`skills/timus-spmp-schema/scripts/resolve_schema.py` 生成提交参数（路径相对专家包根目录）。
