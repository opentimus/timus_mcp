---
name: timus-spmp-schema
description: Timus SPMP 部落多维表元数据 - 提供 03.SPMP.TIMUS 部落的表名、系统字段名与字段可写性，作为调用 timus-runtime 连接器前的唯一字段来源。用于查表、查字段、确认字段名、判断能否写入、生成工具参数。
version: 1.3.0
author: Timus
---

# Timus SPMP 元数据 Skill

在调用 `timus-runtime` 连接器的工具之前，用它把业务词确定性地翻译成工具参数。本 Skill 只负责「表名 / 字段名 / 可写性」的元数据查询，不发起任何网络请求。

## 字段真源

唯一字段来源是同目录下的 `references/timus-spmp.yaml`（相对本文件路径为 `references/timus-spmp.yaml`）。表名与字段名的增删只改这一份文件，本文件不重复罗列字段。

YAML 结构（受限子集：只有顶层键、2 空格缩进键值、4 空格缩进字段键值；无列表、无锚点）：

| 段落 | 含义 | 用途 |
| --- | --- | --- |
| `schema_version` | 元数据版本 | 追溯用，不传给工具 |
| `team_code` | 部落编码，如 `03.SPMP.TIMUS` | 直接作为工具的 `app_name` |
| `connector` | 对应连接器标识 | 追溯用 |
| `type_policy` | 字段类型到可写性的映射（`read_only` / `writable`） | 判断该字段能否写入 |
| `tables` | 表名 → 表单标识 | 表名作为 `table_name`；表单标识仅追溯，禁止传给工具 |
| `fields` | 表名 → 系统字段名 → 字段类型 | 系统字段名作为 `fields[].name`，类型查 `type_policy` |

## 何时使用

- 需要确认某张表是否存在、有哪些字段；
- 准备调用 `apaas_add_record`、`apaas_edit_record`、`apaas_page_records`、`apaas_get_record` 前，需要准确的 `app_name`、`table_name` 与 `fields[].name`；
- 用户说业务词（如「客户」「项目」「收入流水」），需要落到系统字段名；
- 需要判断某个字段能否写入（如自动编号、创建时间、查找引用、人员字段）。

## 使用流程

1. **定位**：读取 `references/timus-spmp.yaml`，在 `tables` 段确认目标表存在，原样取出表名作为 `table_name`，取 `team_code` 作为 `app_name`。
2. **取字段名**：在 `fields` 段对应表下原样取出系统字段名作为 `fields[].name`。系统字段名逐字使用，包括前缀差异：例如「收入流水」表的创建时间字段无 `S.` 前缀，而「支出流水」表为 `S.创建时间`。
3. **判可写性**：用字段类型查 `type_policy`。`read_only` 的字段（`AutoNumber`、`CreatedTime`、`Lookup`、`User`）不得出现在写操作的 `fields` 中；确需写入时先向用户确认业务含义。
4. **组装参数**：按 `timus-runtime` Skill 的参数表组装工具参数，`fields` 形如 `[{"name": "S.客户", "value": "远景科技"}]`，`name` 与 `value` 都必须提供。
5. **执行**：调用 `timus-runtime` 连接器工具；失败时保留 `errorCode` 与 `traceId`，按 `timus-runtime` Skill 的错误表处理。

## 示例

用户说「在客户表新增客户远景科技，电话 010-88886666」：

1. 在 `tables` 段确认 `客户` 存在，`team_code` 为 `03.SPMP.TIMUS`；
2. 在 `fields.客户` 下找到 `S.客户`（`Text`）、`S.联系方式`（`Text`），两者查 `type_policy` 均为 `writable`；
3. 组装并调用：

```json
{
  "app_name": "03.SPMP.TIMUS",
  "table_name": "客户",
  "fields": [
    { "name": "S.客户", "value": "远景科技" },
    { "name": "S.联系方式", "value": "010-88886666" }
  ]
}
```

查询场景只取 `app_name`、`table_name` 与字段名，条件结构按 `timus-runtime` Skill 的 `query_fields` 规则组装。

## 取不到字段清单时的兜底

若当前环境读不到 `references/timus-spmp.yaml`（例如宿主未下发 Skill 附属文件）：

- 先向用户索取准确的表名与字段名，或请用户提供一条同表记录，从返回的 `payloadFieldList[].name` 中读取真实字段名；
- 不得猜测字段名，不得使用界面显示标题、近义词、历史别名或 `A.` 前缀名称；
- 不要为了拿到字段名而写入测试数据。

## 禁止事项

- 不把表单标识（如 `tbl...`）、`schema_version`、`connector`、`type_policy` 作为工具参数传入连接器。
- 不使用 YAML 之外的字段名，不改写字段名的大小写、前缀或空格。
- 不修改连接器配置，不绕过连接器直接调用 REST 接口。
- 不在对话、文件或参数中写入访问令牌、服务地址等凭据。

## 资源

- `references/timus-spmp.yaml`：本技能的字段唯一真源，随上游专家包注入到会话。
- 开发期校验脚本（`scripts/`）只用于维护元数据一致性，不进入运行时会话，也不需要调用。
