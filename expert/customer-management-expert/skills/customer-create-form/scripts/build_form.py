#!/usr/bin/env python3
"""Render the credential-free customer creation HTML from the template."""

from __future__ import annotations

import argparse
import json
import re
import sys
from pathlib import Path
from typing import cast

SKILL_DIR = Path(__file__).resolve().parents[1]
DEFAULT_TEMPLATE = SKILL_DIR / "assets/customer-form.template.html"
DEFAULT_APP_NAME = "03.SPMP.TIMUS"

FORBIDDEN_PATTERNS = (
    "Authorization",
    "Bearer ",
    "__AUTH_HEADER__",
    "__API_BASE__",
    "fetch(",
    "http://",
    "https://",
    ".mcp.json",
)


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        description="Generate a credential-free single-file HTML customer creation form."
    )
    _ = parser.add_argument("--out", default="customer-create.html", help="output HTML path")
    _ = parser.add_argument("--app-name", default=DEFAULT_APP_NAME, help="low-code appName")
    _ = parser.add_argument("--template", default=None, help="template path override")
    return parser.parse_args()


def render(template: str, values: dict[str, str]) -> str:
    for key, value in values.items():
        escaped = json.dumps(value, ensure_ascii=False)[1:-1]
        template = template.replace(f"__{key}__", escaped)
    remaining = sorted(set(re.findall(r"__[A-Z_]+__", template)))
    if remaining:
        print(f"错误：模板仍有未替换的占位符：{', '.join(remaining)}", file=sys.stderr)
        sys.exit(2)
    return template


def assert_no_credentials(html: str) -> None:
    """Fail the build if the artifact contains credentials, endpoints or network calls."""
    found = [pattern for pattern in FORBIDDEN_PATTERNS if pattern in html]
    if found:
        print("错误：生成产物包含禁止内容：" + ", ".join(found), file=sys.stderr)
        print("页面必须零凭证、零外链、零网络请求，请检查模板。", file=sys.stderr)
        sys.exit(2)


def main() -> None:
    args = parse_args()
    template_value = cast(object, args.template)
    app_name = cast(str, args.app_name)
    out_arg = cast(str, args.out)

    template_path = (
        Path(str(template_value)).expanduser().resolve()
        if template_value
        else DEFAULT_TEMPLATE
    )

    if not template_path.is_file():
        print(f"错误：找不到 HTML 模板 {template_path}", file=sys.stderr)
        sys.exit(2)

    template = template_path.read_text(encoding="utf-8")
    html = render(template, {"APP_NAME": app_name})
    assert_no_credentials(html)

    output = Path(out_arg).expanduser().resolve()
    output.parent.mkdir(parents=True, exist_ok=True)
    _ = output.write_text(html, encoding="utf-8")
    print(f"已生成：{output}（{output.stat().st_size} bytes）")
    print("提示：页面仅生成提交载荷，不含任何凭据或网络请求；请把复制的 JSON 发回对话完成提交。")


if __name__ == "__main__":
    main()
