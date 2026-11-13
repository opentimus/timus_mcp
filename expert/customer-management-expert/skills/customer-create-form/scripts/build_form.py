#!/usr/bin/env python3
"""Render the credential-free customer payload HTML from the schema and the template."""

# 跨目录动态导入 schema_lib 以复用语义包解析器（单一字段来源）；
# Python 3.9 运行时，注解经 future 延迟求值。pyright 抑制仅针对该动态导入的误报。
# pyright: reportMissingImports=false, reportAny=false, reportUnknownMemberType=false, reportUnknownVariableType=false, reportUnknownArgumentType=false
from __future__ import annotations

import argparse
import json
import re
import sys
from pathlib import Path
from typing import Match, cast

SKILL_DIR = Path(__file__).resolve().parents[1]
DEFAULT_TEMPLATE = SKILL_DIR / "assets" / "customer-form.template.html"
DEFAULT_SCHEMA = SKILL_DIR.parent / "timus-spmp-schema" / "references" / "timus-spmp.yaml"
SCHEMA_SCRIPTS = SKILL_DIR.parent / "timus-spmp-schema" / "scripts"
sys.path.insert(0, str(SCHEMA_SCRIPTS))
import schema_lib  # noqa: E402

TABLE_NAME = "客户"
FORM_FIELDS = ("S.客户", "S.联系方式")
PLACEHOLDER_RE = re.compile(r"__([A-Z_]+)__")

# 产物禁止出现的内容：凭据键名、鉴权头、网络调用代码、外链与旧版占位符。
FORBIDDEN_PATTERNS = (
    "Authorization",
    "Bearer ",
    "__AUTH_HEADER__",
    "__API_BASE__",
    "fetch(",
    "http://",
    "https://",
    ".mcp.json",
    "CLIENT_TOKEN",
    "API_BASE_URL",
)


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        description="Generate a credential-free HTML page that builds the apaas_add_record arguments."
    )
    _ = parser.add_argument("--out", default="customer-create.html", help="output HTML path")
    _ = parser.add_argument("--schema", default=str(DEFAULT_SCHEMA), help="语义包 YAML 路径")
    _ = parser.add_argument("--template", default=None, help="template path override")
    _ = parser.add_argument(
        "--app-name", default=None, help="覆盖语义包 team_code（默认取自语义包）"
    )
    return parser.parse_args()


def resolve_schema_values(
    schema_path: str, app_name_override: object
) -> tuple[str, str, str, str]:
    """Read team_code / table name / field names from the semantic schema at build time."""
    schema = schema_lib.load_schema(schema_path)
    meta = cast(dict[str, str], schema["meta"])
    override = str(app_name_override) if app_name_override else None
    app_name = override or meta["team_code"]
    if not app_name:
        raise schema_lib.SchemaError("语义包缺少 team_code")

    tables = [str(item["name"]) for item in schema_lib.list_tables(schema)]
    if TABLE_NAME not in tables:
        raise schema_lib.SchemaError("语义包中不存在表：{}".format(TABLE_NAME))

    listed = {
        str(item["name"]): item for item in schema_lib.list_fields(schema, TABLE_NAME)
    }
    for name in FORM_FIELDS:
        if name not in listed:
            raise schema_lib.SchemaError("语义包 {} 表缺少表单字段 {}".format(TABLE_NAME, name))
        info = listed[name]
        if info["type"] != "Text" or not info["writable"]:
            raise schema_lib.SchemaError(
                "字段 {} 必须是可写 Text，实际为 {} / writable={}".format(
                    name, info["type"], info["writable"]
                )
            )
    return app_name, TABLE_NAME, FORM_FIELDS[0], FORM_FIELDS[1]


def escape_js_string(value: str) -> str:
    """Escape a value for embedding inside a JS string literal in a <script> block."""
    escaped = json.dumps(value, ensure_ascii=False)[1:-1]
    replacements = (
        ("<", "\\u003c"),
        (">", "\\u003e"),
        ("&", "\\u0026"),
        ("\u2028", "\\u2028"),
        ("\u2029", "\\u2029"),
    )
    for char, replacement in replacements:
        escaped = escaped.replace(char, replacement)
    return escaped


def render(template: str, values: dict[str, str]) -> str:
    """Replace every placeholder once, then verify the key sets match exactly."""
    used: set[str] = set()
    unknown: set[str] = set()

    def replace(match: Match[str]) -> str:
        key = match.group(1)
        if key not in values:
            unknown.add(key)
            return match.group(0)
        used.add(key)
        return escape_js_string(values[key])

    html = PLACEHOLDER_RE.sub(replace, template)
    if unknown:
        print("错误：模板含未知占位符：" + ", ".join(sorted(unknown)), file=sys.stderr)
        sys.exit(2)
    unused = sorted(set(values) - used)
    if unused:
        print("错误：以下注入值未被模板使用：" + ", ".join(unused), file=sys.stderr)
        sys.exit(2)
    remaining = sorted(set(PLACEHOLDER_RE.findall(html)))
    if remaining:
        print("错误：模板仍有未替换的占位符：" + ", ".join(remaining), file=sys.stderr)
        sys.exit(2)
    return html


def assert_no_credentials(html: str) -> None:
    """Fail the build if the artifact contains credentials or network call code."""
    hits = [pattern for pattern in FORBIDDEN_PATTERNS if pattern in html]
    if hits:
        print("错误：产物含禁止内容：" + ", ".join(hits), file=sys.stderr)
        sys.exit(2)


def main() -> None:
    args = parse_args()
    try:
        app_name, table_name, field_customer, field_contact = resolve_schema_values(
            str(args.schema), args.app_name
        )

        template_value = args.template
        template_path = (
            Path(str(template_value)).expanduser().resolve()
            if template_value
            else DEFAULT_TEMPLATE
        )
        if not template_path.is_file():
            raise schema_lib.SchemaError("找不到 HTML 模板 {}".format(template_path))

        template = template_path.read_text(encoding="utf-8")
        html = render(
            template,
            {
                "APP_NAME": app_name,
                "TABLE_NAME": table_name,
                "FIELD_CUSTOMER": field_customer,
                "FIELD_CONTACT": field_contact,
            },
        )
        assert_no_credentials(html)

        output = Path(str(args.out)).expanduser().resolve()
        output.parent.mkdir(parents=True, exist_ok=True)
        _ = output.write_text(html, encoding="utf-8")
        print(f"已生成：{output}（{output.stat().st_size} bytes）")
        print("提示：页面仅生成提交载荷，不含任何凭据或网络请求；请把复制的 JSON 发回对话完成提交。想一步创建，请直接在对话里给出客户名称与联系方式。")
    except (schema_lib.SchemaError, OSError) as err:
        print("生成失败：{}".format(err), file=sys.stderr)
        sys.exit(2)


if __name__ == "__main__":
    main()
