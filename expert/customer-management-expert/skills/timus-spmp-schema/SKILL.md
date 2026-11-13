---
name: timus-spmp-schema
description: Timus SPMP 部落多维表语义包 - 提供 5 张表的系统字段名与类型，作为调用 timus-runtime 连接器前的唯一字段来源。用于查询表结构、确认字段名、生成 apaas_add_record 参数，触发词：查表、查字段、表结构、字段名、team_code、调用连接器前、生成提交参数。
version: 1.0.0
---

# Timus SPMP 语义包 Skill

在调用 `timus-runtime` 连接器前，把业务词确定性翻译成连接器工具参数。语义包**不是 MCP 的运行时入参**：连接器工具只接受 `app_name` / `table_name` / `fields`，本包负责在专家侧完成映射。

## 何时使用

- 需要确认某张表有哪些字段、字段是什么类型、是否可写；
- 准备调用 `apaas_add_record`、`apaas_edit_record`、`apaas_page_records` 等工具，需要准确的 `app_name`、`table_name` 与 `fields[].name`；
- 用户说的是业务词（如「项目集」「收入流水」），需要落到系统字段名；
- `customer-create-form` 等上游 Skill 调用连接器工具或生成零凭证载荷页面之前（字段名由本语义包编译期注入）。

## 唯一字段来源

`references/timus-spmp.yaml` 是专家包内**唯一**的表名与字段名清单，不要在对话、其它 Skill 或提示词中猜测、翻译或改写字段名。

| 语义包元素 | 映射到连接器 | 规则 |
| --- | --- | --- |
| `team_code: 03.SPMP.TIMUS` | `app_name` | 部落号，所有工具共用 |
| `tables` 下的表单名（如 `客户`） | `table_name` | 必须与平台配置的表名一致 |
| `tables` 下的表单标识（如 `tblEsGgflMJuYVON`） | 不映射 | 仅作元数据与追溯，禁止写入任何工具参数 |
| `fields` 下的系统字段名（如 `S.客户`） | `fields[].name` | 唯一允许传给接口的字段标识 |
| `type_policy` | 可写性 | `AutoNumber` / `CreatedTime` / `Lookup` / `User` 只读；`Text` / `Number` / `SingleSelect` 可写 |

- 系统字段名逐字使用，包括前缀差异：`收入流水` 表是 `创建时间`（无 `S.` 前缀），`支出流水` 表是 `S.创建时间`。
- `AutoNumber`、`CreatedTime` 由服务端生成，`Lookup`、`User` 需要特定值结构，均不得出现在写操作的 `fields` 中；确需写入时先向用户确认。
- 字段不在语义包中时，向用户索取准确字段名，不要用近义词、界面标题或历史别名替代。
- 语义包不含自定义字段名；历史别名与 `A.` 前缀名称不属于接口字段，禁止传入。

## 声明方式

官方单 Agent 专家规范中 `plugin.json` 没有 `schema` 或 `references` 字段，因此语义包作为本 Skill 的 `references/` 文件存在，由 `plugin.json` 的 `skills` 路径数组登记本 Skill，Agent frontmatter 的 `skills` 预加载本 Skill 名称。这样走渐进式加载，不占常驻上下文，也不新增清单自定义字段。

`timus-spmp.yaml` 是**受限 YAML 子集**：仅顶层键、2 空格缩进键值、4 空格缩进字段键值，不使用列表语法、锚点或复杂类型。新增表或字段时保持同一缩进与 `key: value` 格式，否则解析器会报错。

## 使用方式

用 `resolve_schema.py`（Python 3 标准库，零第三方依赖）生成参数，不要手工拼装：

```bash
# 查看可用表
python3 <skill-dir>/scripts/resolve_schema.py --list-tables

# 查看某张表的字段与可写性
python3 <skill-dir>/scripts/resolve_schema.py --list-fields --table 客户

# 生成 apaas_add_record 的 arguments JSON
python3 <skill-dir>/scripts/resolve_schema.py \
  --table 客户 \
  --set S.客户=远景科技 \
  --set S.联系方式=010-88886666
```

输出：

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

把该 JSON 原样作为 `apaas_add_record` 的 `arguments`；若用于 `apaas_page_records` 的查询条件，只取其中的 `app_name`、`table_name` 与字段名，查询条件结构按 `timus-runtime` Skill 的规则组装。

脚本会用 `exit 2` 并在 stderr 给出中文原因的情况：未知表、未知字段、只读字段、重复 `--set`、`Number` 字段传入非数值、`Text` / `SingleSelect` 字段传入非字符串。stdout 只输出参数 JSON。

## 调用连接器的顺序

1. 读语义包，确认目标表存在、字段名与可写性（`--list-tables` / `--list-fields`）。
2. 用 resolver 生成 `arguments` JSON，检查字段值与用户意图一致。
3. 写操作前复述将写入的字段值，得到用户确认。
4. 调用 `timus-runtime` 连接器工具；失败时保留 `errorCode` 与 `traceId`，按 `timus-runtime` Skill 的规则处理。

## 禁止事项

- 不把整个语义包、表单标识或自定义字段名作为工具参数传入连接器。
- 不猜测字段名，不使用语义包之外的工具名（如已移除的元数据查询工具）。
- 不修改 `timus-runtime` 连接器、不绕过连接器直接调用 REST 接口。
- 不在语义包、脚本或输出中写入真实令牌、服务地址或其它凭据。

## 资源

- `references/timus-spmp.yaml`：5 张表、37 个系统字段、7 条类型策略。
- `scripts/schema_lib.py`：受限 YAML 解析、类型策略与参数校验（纯标准库）。
- 解析限制：`schema_lib.py` 按行首缩进读取键值，并把行内第一个 `#` 视为注释起点；值中不能包含井号字面量，也不支持列表语法、引号包裹的井号或跨行结构。扩展语义包前先确认该限制。
- `scripts/resolve_schema.py`：命令行入口，输出工具参数或可读错误。
