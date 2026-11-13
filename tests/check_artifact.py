#!/usr/bin/env python3
"""Static checks: credential-free artifact, legacy wording, versions and tool names."""

from __future__ import annotations

import json
import re
import subprocess
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
EXPERT = ROOT / "expert" / "customer-management-expert"
BUILD = EXPERT / "skills" / "customer-create-form" / "scripts" / "build_form.py"
PLUGIN = EXPERT / ".codebuddy-plugin" / "plugin.json"
SKILL = EXPERT / "skills" / "customer-create-form" / "SKILL.md"
SCHEMA_SKILL = EXPERT / "skills" / "timus-spmp-schema" / "SKILL.md"
SERVER = ROOT / "connector" / "timus-runtime-connector" / "server.js"

FORBIDDEN = (
    "Authorization",
    "Bearer ",
    "fetch(",
    "http://",
    "https://",
    ".mcp.json",
    "CLIENT_TOKEN",
    "API_BASE_URL",
)
REQUIRED_MARKERS = ("生成提交载荷", "复制 JSON", "S.客户", "S.联系方式", "03.SPMP.TIMUS")
LEGACY_WORDING = ("--api-base", "--add-path", "内嵌凭据", "产物含明文", "页面直接 POST", "payloadFieldList")
TOOL_NAMES = (
    "apaas_add_record",
    "apaas_edit_record",
    "apaas_delete_record",
    "apaas_page_records",
    "apaas_get_record",
)
SCAN_SUFFIXES = {".md", ".html", ".py", ".json"}
SKIP_PARTS = {".codebuddy", "tests", ".git", "node_modules", "avatars"}


def fail(message: str) -> int:
    print("FAIL: " + message)
    return 1


def check_artifact() -> int:
    errors = 0
    with tempfile.TemporaryDirectory() as tmp:
        output = Path(tmp) / "customer-create.html"
        result = subprocess.run(
            [sys.executable, str(BUILD), "--out", str(output)],
            capture_output=True,
            text=True,
        )
        if result.returncode != 0:
            return fail("build_form.py 生成失败：" + result.stderr.strip())
        html = output.read_text(encoding="utf-8")
        for pattern in FORBIDDEN:
            if pattern in html:
                errors += fail("产物含禁止内容：" + pattern)
        if re.search(r"__[A-Z_]+__", html):
            errors += fail("产物含残留占位符")
        for marker in REQUIRED_MARKERS:
            if marker not in html:
                errors += fail("产物缺少标记：" + marker)
    print("PASS: 产物零凭证、无外链、字段与按钮齐全")
    return errors


def check_legacy_wording() -> int:
    errors = 0
    for path in EXPERT.rglob("*"):
        if not path.is_file() or path.suffix not in SCAN_SUFFIXES:
            continue
        if any(part in SKIP_PARTS for part in path.parts):
            continue
        if path.name == "build_form.py":
            continue
        text = path.read_text(encoding="utf-8", errors="ignore")
        for pattern in LEGACY_WORDING:
            if pattern in text:
                errors += fail("{} 仍含旧口径：{}".format(path.relative_to(ROOT), pattern))
    if errors == 0:
        print("PASS: 专家包文档与模板无一步直连旧口径")
    return errors


def check_versions_and_tools() -> int:
    errors = 0
    plugin = json.loads(PLUGIN.read_text(encoding="utf-8"))
    if plugin.get("version") != "1.2.0":
        errors += fail("plugin.json 版本不是 1.2.0")
    skill_text = SKILL.read_text(encoding="utf-8")
    if "version: 1.4.0" not in skill_text:
        errors += fail("customer-create-form/SKILL.md 版本不是 1.4.0")
    if "version: 1.0.0" not in SCHEMA_SKILL.read_text(encoding="utf-8"):
        errors += fail("timus-spmp-schema/SKILL.md 版本不是 1.0.0")
    server_text = SERVER.read_text(encoding="utf-8")
    for name in TOOL_NAMES:
        if "name: '" + name + "'" not in server_text:
            errors += fail("server.js 缺少工具：" + name)
    if "if (argv.includes('--local-env')) loadLocalEnv();" not in server_text:
        errors += fail("server.js 未将本地凭据文件改为显式启用")
    print("PASS: 版本映射与连接器工具名一致")
    return errors


def main() -> int:
    errors = 0
    errors += check_artifact()
    errors += check_legacy_wording()
    errors += check_versions_and_tools()
    if errors:
        print("检查失败：{} 项".format(errors))
        return 1
    print("全部检查通过")
    return 0


if __name__ == "__main__":
    sys.exit(main())
