# 客户表工具提交契约

本文件描述 `apaas_add_record` 的 `arguments` 结构与响应处理，供路径 A 与页面载荷共用。本文档不记录真实域名、路径前缀或任何凭据值；服务地址与访问令牌由 WorkBuddy 的 `timus-runtime` 连接设置表单注入连接器进程环境变量（`API_BASE_URL` / `CLIENT_TOKEN`）。

## 提交方式

唯一提交途径是 `timus-runtime` 连接器的 MCP 工具 `apaas_add_record`。连接器负责拼接 REST 路径、注入鉴权头、处理超时与错误归一化；Skill 与生成的页面都不直接发起 HTTP 请求。

工具参数：

```json
{
  "app_name": "03.SPMP.TIMUS",
  "table_name": "客户",
  "fields": [
    { "name": "S.客户", "value": "客户名称" },
    { "name": "S.联系方式", "value": "联系方式" }
  ]
}
```

一步创建的唯一路径是对话直录：用户直接给出客户名称与联系方式，助手用 resolver 生成 `arguments`、复述确认后调用 `apaas_add_record`。页面路径必然两步，原因见「页面产物与安全边界」。

## 参数语义（以语义包为唯一来源）

字段名、表名与类型定义在 `skills/timus-spmp-schema/references/timus-spmp.yaml`，本文件不维护字段清单。构建脚本在编译期读取语义包，校验「客户」表与两个表单字段存在、为可写 `Text` 后注入页面。

| 工具参数 | 语义包来源 | 值 |
| --- | --- | --- |
| `app_name` | 顶层 `team_code` | `03.SPMP.TIMUS` |
| `table_name` | `tables` 中的表单名 | `客户` |
| `fields[].name` | `fields.客户` 下的系统字段名 | `S.客户` / `S.联系方式` |
| `fields[].value` | `type_policy` 决定取值形态 | `Text` 用字符串 |

两个字段在语义包中均为 `Text` / `writable`；`AutoNumber`、`CreatedTime`、`Lookup`、`User` 为只读，禁止写入。表单标识（`tables` 下的 `tbl...`）仅作元数据，不进入工具参数；语义包不含自定义字段名，历史别名禁止传入。

## 编译期注入

`skills/customer-create-form/scripts/build_form.py` 渲染 `assets/customer-form.template.html`，替换以下占位符：

| 占位符 | 来源 |
| --- | --- |
| `__APP_NAME__` | 语义包 `team_code`，可用 `--app-name` 覆盖 |
| `__TABLE_NAME__` | 语义包 `tables` 中的 `客户` |
| `__FIELD_CUSTOMER__` / `__FIELD_CONTACT__` | 语义包 `fields.客户` 中两个可写 `Text` 字段 |

`render()` 一次性替换并校验占位符键集合，`escape_js_string()` 对 `<`、`>`、`&`、U+2028 与 U+2029 做 JS 字符串上下文转义；`assert_no_credentials()` 对产物做零凭证断言。校验失败（语义包缺表、缺字段、字段不可写、未知/残留占位符、禁止内容命中）时脚本以 `exit 2` 退出，并在 stderr 给出中文原因。

## 前端校验

| 表单字段 | `fields[].name` | 校验规则 |
| --- | --- | --- |
| 客户 | `S.客户` | 必填，trim 后非空，最长 120 字符 |
| 联系方式 | `S.联系方式` | 必填，trim 后非空，最长 200 字符 |

若字段在语义包中不存在或类型变为只读，先修正语义包再重新生成页面，不要用近义词替代。

## 页面产物与安全边界

- 页面校验通过后点击「生成提交载荷」得到完整的 `arguments` JSON，复制并发回对话，由助手调用 `apaas_add_record` 提交；页面本身不提交数据。
- 产物零凭证：不含凭据、鉴权头、服务地址、外链或网络请求代码；`build_form.py` 对此做断言，产物被工作区 `.gitignore` 忽略。
- 凭据只在 WorkBuddy 连接设置与连接器进程内；页面、命令行、对话、日志均不持有。
- 页面文案明确提示「本页只生成载荷、不提交数据」，并给出「直接在对话里给出客户名称与联系方式」的一步替代路径。

## 响应结构

成功：

```json
{ "data": "reczz28YziNg6HfU", "traceId": "-" }
```

`data` 为新记录 ID，回报时同时给出 `traceId`。

失败：

```json
{
  "errorPath": "<接口路径>",
  "errorCode": "kits_lowcode_error_table_config_not_found",
  "errorMessage": "请检查某集群的数据表配置是否存在",
  "traceId": "..."
}
```

| 情况 | 处理 |
| --- | --- |
| `kits_lowcode_error_table_config_not_found` | 核对 `app_name` / `table_name` 与平台配置是否一致 |
| HTTP 401 / 403 | 提示用户在 WorkBuddy 连接设置中更新访问令牌或确认权限 |
| HTTP 404 | 检查连接设置中的服务地址（协议 + 域名，不带 `/api` 前缀） |
| 网络错误、超时 | 检查服务地址与连接器状态 |
| 字段值被拒 | 用 resolver 复核 `S.客户` / `S.联系方式` 的类型与取值形态 |

失败时保留 `errorCode` 与 `traceId` 用于排查；同一条写入请求不要盲目重试，可能已成功。
