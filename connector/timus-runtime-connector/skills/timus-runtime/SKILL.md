---
name: timus-runtime
description: Timus Runtime 部落多维表操作技能 - 分页查询、查看详情、新增、修改、删除多维表数据
version: 1.2.0
author: Timus
---

# Timus Runtime 部落多维表 Skill

通过 MCP 工具读写 Timus Runtime 部落中的多维表数据。服务地址与访问令牌由 WorkBuddy 的 timus-runtime 连接设置表单注入 MCP 进程环境变量（`API_BASE_URL` / `CLIENT_TOKEN`）；不在对话、文件、页面或日志中传递或回显凭据。本地 `.env.local` 默认不读取，仅在显式 `--local-env` 时用于本地调试，且按已泄露凭据轮换并移出工作区。

## 可用工具

### apaas_page_records - 分页查询数据

按条件分页查询多维表数据，是获取记录 `id` 的主要方式。

| 参数 | 类型 | 必填 | 说明 |
| --- | --- | :--: | --- |
| app_name | string | 是 | 部落编码，如 `03.TASK.TIMUS` |
| table_name | string | 是 | 多维表名称，如 `Backlog` |
| page_size | string | 是 | 每页条数，如 `"10"`、`"50"` |
| page_num | string | 否 | 页码，从 `"1"` 开始；省略等价于 `"1"` |
| page_token | string | 否 | 飞书数据源的续页游标，取上一页返回的 `data.pageToken`；提供后优先于 `page_num` |
| conjunction | string | 否 | 多个查询条件之间的关系：`AND`（默认）/ `OR` |
| query_fields | array | 否 | 简单条件，见下文 |
| composite_query | array | 否 | 复杂条件组，与 `query_fields` 二选一 |
| sort_fields | array | 否 | 排序，如 `[{"name": "sys.to_do_status", "ascend": true}]` |
| return_fields | string[] | 否 | 需要返回的字段名，如 `["sys.to_do", "sys.to_do_about"]`；省略则按服务端默认返回 |

返回要点：`data.rows[]`（每条含 `id` 与 `payloadFieldList[{name, value}]`）、`data.total`、`data.pageToken`。`value` 通常是数组，形如 `[{"text": "就是测试", "type": "text"}]`，读取内容取 `text`。

### apaas_get_record - 查询记录详情

| 参数 | 类型 | 必填 | 说明 |
| --- | --- | :--: | --- |
| app_name | string | 是 | 部落编码 |
| table_name | string | 是 | 多维表名称 |
| record_id | string | 是 | 记录 id，先用 `apaas_page_records` 获得，形如 `recvar8rksUCiJ` |

返回 `data.id` 与完整的 `data.payloadFieldList`。

### apaas_add_record - 新增记录

| 参数 | 类型 | 必填 | 说明 |
| --- | --- | :--: | --- |
| app_name | string | 是 | 部落编码 |
| table_name | string | 是 | 多维表名称 |
| fields | array | 是 | `[{"name": "sys.to_do", "value": "就是测试"}]`，`value` 可为字符串、数字、对象等任意 JSON |

示例参数：

```json
{
  "app_name": "03.TASK.TIMUS",
  "table_name": "Backlog",
  "fields": [
    { "name": "sys.to_do", "value": "跟进客户回访" },
    { "name": "sys.to_do_about", "value": "周三前完成" }
  ]
}
```

返回 `data`（新记录标识）与 `traceId`。

### apaas_edit_record - 修改记录

| 参数 | 类型 | 必填 | 说明 |
| --- | --- | :--: | --- |
| app_name | string | 是 | 部落编码 |
| table_name | string | 是 | 多维表名称 |
| record_id | string | 否 | 记录 id，推荐使用；与 `query_fields` 至少提供一个，同时提供时以 `record_id` 为准 |
| query_fields | array | 否 | 查询条件组，查出的数据必须唯一，否则接口失败 |
| fields | array | 是 | 要修改的字段与新值 |

接口原始 schema 把 `id`、`queryFieldList`、`payloadFieldList` 都标为必填，但接口描述明确 `id` 与 `queryFieldList` 二选一。以本文档为准：**定位方式二选一，`fields` 必填**。

### apaas_delete_record - 删除记录（破坏性操作）

| 参数 | 类型 | 必填 | 说明 |
| --- | --- | :--: | --- |
| app_name | string | 是 | 部落编码 |
| table_name | string | 是 | 多维表名称 |
| record_id | string | 否 | 记录 id，推荐使用 |
| query_fields | array | 否 | 查询条件组，查出的数据必须唯一 |

`record_id` 与 `query_fields` 至少提供一个。删除不可撤销：执行前必须先查询并复述目标记录的 `id` 与关键字段内容，得到用户确认后再调用。

## 推荐调用顺序

1. `apaas_page_records` → 用条件筛选出目标记录，记录其 `id`，同时观察返回的字段名与取值结构。
2. `apaas_get_record`（可选）→ 修改或删除前核对完整内容。
3. `apaas_add_record` / `apaas_edit_record` / `apaas_delete_record` → 执行写操作。

## 字段命名与取值

- 字段名是平台内部标识，常见形如 `sys.to_do`、`sys.to_do_status`、`sys.to_do_about`，不是界面上的显示标题。可用 `apaas_page_records` 查询一条同表记录，从返回的 `payloadFieldList[].name` 中读取准确字段名；无法确认时向用户索取字段名，不要自行猜测或翻译。
- 写入文本字段用字符串；人员、选项等字段可能有特定结构，写入前先读取一条同表记录，参考其 `value` 结构。
- 写回读出的值时，优先使用 `value[].text` 的内容，而不是整个数组对象。

## 查询条件写法

简单条件（`query_fields`）：

```json
{
  "conjunction": "AND",
  "query_fields": [
    { "name": "sys.to_do_status", "operator": "lt", "value": "today" }
  ],
  "sort_fields": [{ "name": "sys.to_do_status", "ascend": true }],
  "return_fields": ["sys.to_do", "sys.to_do_status", "sys.to_do_about"]
}
```

- `operator` 默认 `eq`。有值字段支持 `eq`、`neq`、`like`、`nlike`、`gt`、`ge`、`lt`、`le`；无值字段用 `is`、`isnot`（等价于 is null / is not null）。
- `value` 一律传字符串。
- 日期字段可使用特殊值。单值：`today`、`tomorrow`、`yesterday`、`oneWeekFromNow`、`oneWeekAgo`、`oneMonthFromNow`、`oneMonthAgo`；范围：`nextWeek`、`pastWeek`、`pastMonth`、`nextMonth`。实际返回范围由底层数据源决定。

复杂条件（`composite_query`，与外层 `query_fields` 二选一）：数组每一项是一组条件，组内按 `conjunction` 连接。

```json
{
  "composite_query": [
    { "conjunction": "OR", "query_fields": [{ "name": "sys.to_do_status", "operator": "eq", "value": "进行中" }, { "name": "sys.to_do_status", "operator": "eq", "value": "待开始" }] },
    { "query_fields": [{ "name": "sys.to_do_about", "operator": "isnot" }] }
  ]
}
```

## 分页与结果规模

- `page_size` 建议 10~50。需要更多数据时循环调用，每次用 `data.pageToken` 作为 `page_token` 续页；`data.pageToken` 为空表示已到末页。
- 用 `data.total` 判断总条数，用 `return_fields` 限制返回字段，避免一次拉全表导致响应过大。
- 结果只读不缓存：需要最新数据时重新查询。

## 常见错误与处理

| 现象 | 处理 |
| --- | --- |
| `errorCode: kits_lowcode_error_table_config_not_found`，`errorMessage` 提示检查某集群某张表配置 | 部落编码或表名写错，或该表未在该集群配置。检查 `app_name` 与 `table_name` 是否与平台配置一致 |
| HTTP 401 | 访问令牌无效或过期，请用户在连接器设置中更新「访问令牌」 |
| HTTP 403 | 令牌权限不足，确认账号对该部落/表的访问范围 |
| HTTP 404 | 服务地址填错（可能带上了 `/api` 前缀），请用户检查「服务地址」 |
| 提示 `record_id 与 query_fields 至少提供一个` | 修改/删除必须提供定位方式 |
| 提示 `query_fields 与 composite_query 二选一` | 两种条件不要同时传 |
| 提示 `fields[...].value 必填` | 每条字段都要带 `value`，即使为空字符串 |
| 查询条件查不到唯一记录 | 增加条件收窄范围，先分页查询确认唯一性再修改/删除 |

所有错误响应都带 `traceId`，反馈问题时请附上 `errorCode` 与 `traceId`。

## 操作规范

- 写操作前先读后写：新增前确认字段名与必填字段；修改前确认目标记录与旧值；删除前复述目标并等待用户确认。
- 不要用条件模糊的批量删除；本连接器没有批量操作，逐条处理并核对 `id`。
- 一次对话中的写操作失败后，不要换参数盲目重试，先根据错误码排查。
- 不在回复中展示访问令牌、`secret`、`accessToken` 等凭证内容。
