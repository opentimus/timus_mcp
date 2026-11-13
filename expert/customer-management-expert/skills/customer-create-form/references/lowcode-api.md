# 客户表提交契约

本文件只描述「客户」表新增记录的业务契约。服务地址与访问令牌由 `timus-runtime` 连接器的凭证表单管理，本文档不记录域名、路径前缀或任何凭据值。

## 提交方式

唯一提交途径是 `timus-runtime` 连接器的 MCP 工具 `apaas_add_record`。连接器负责拼接 REST 路径、注入鉴权头、处理超时与错误归一化；Skill 与生成的页面都不直接发起 HTTP 请求。

工具参数（`arguments`）：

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

## 参数语义（以语义包为唯一来源）

以下相对路径均以**专家包根目录**为基准。字段名、表名与类型定义在 `skills/timus-spmp-schema/references/timus-spmp.yaml`，本文件不维护字段清单。

| 工具参数 | 语义包来源 | 值 |
| --- | --- | --- |
| `app_name` | 顶层 `team_code` | `03.SPMP.TIMUS` |
| `table_name` | `tables` 中的表单名 | `客户` |
| `fields[].name` | `fields.客户` 下的系统字段名 | `S.客户` / `S.联系方式` |
| `fields[].value` | `type_policy` 决定取值形态 | `Text` 用字符串 |

两个字段在语义包中均为 `Text` / `writable`；`AutoNumber`、`CreatedTime`、`Lookup`、`User` 为只读，禁止写入。表单标识（`tables` 下的 `tbl...`）仅作元数据，不进入任何工具参数；语义包不含自定义字段名，历史别名禁止传入。

提交参数由 resolver 生成：

```bash
python3 skills/timus-spmp-schema/scripts/resolve_schema.py --list-fields --table 客户
python3 skills/timus-spmp-schema/scripts/resolve_schema.py --table 客户 --set S.客户=远景科技 --set S.联系方式=010-88886666
```

生成页面时脚本只注入 `app_name`（模板占位符 `__APP_NAME__`），可通过 `--app-name` 覆盖；模板固定的两个字段是语义包「客户」表的可写窄子集，字段变更时先改语义包再同步模板。

## 前端校验

| 表单字段 | `fields[].name` | 校验规则 |
| --- | --- | --- |
| 客户 | `S.客户` | 必填，trim 后非空，最长 120 字符 |
| 联系方式 | `S.联系方式` | 必填，trim 后非空，最长 200 字符 |

若字段在语义包中不存在或类型变为只读，向用户索取准确字段名，不要猜测或用近义词替代。

## 页面产物

`skills/customer-create-form/scripts/build_form.py` 渲染 `skills/customer-create-form/assets/customer-form.template.html` 生成单文件 HTML：

- 表单校验通过后生成 `apaas_add_record` 的完整 `arguments` JSON，由用户复制并发回对话；页面本身不提交数据。
- 构建脚本对产物做断言：出现鉴权头、凭据占位符、外链或网络调用代码即退出（exit 2）。
- 由于页面不发起请求，不存在浏览器跨域预检问题；跨域与网络错误处理由连接器负责。

## 响应结构

成功（工具返回的文本为响应体 JSON）：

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
| HTTP 401 / 403 | 在连接器设置中更新访问令牌或确认权限范围 |
| 网络错误、超时、HTTP 404 | 检查连接器「服务地址」（协议 + 域名，不带 `/api` 前缀） |
| 字段值被拒 | 用 resolver 复核 `S.客户` / `S.联系方式` 的类型与取值形态 |

失败时保留 `errorCode` 与 `traceId` 用于排查；同一条写入请求不要盲目重试，可能已成功。
