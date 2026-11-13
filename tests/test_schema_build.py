#!/usr/bin/env python3
"""Regression tests for the schema package and the credential-free payload builder."""

from __future__ import annotations

import importlib.util
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path
from typing import Any
from unittest import mock

ROOT = Path(__file__).resolve().parents[1]
SCHEMA_SKILL = ROOT / "expert" / "customer-management-expert" / "skills" / "timus-spmp-schema"
FORM_SKILL = ROOT / "expert" / "customer-management-expert" / "skills" / "customer-create-form"
SCHEMA_SCRIPTS = SCHEMA_SKILL / "scripts"
BUILD_SCRIPTS = FORM_SKILL / "scripts"
SCHEMA_YAML = SCHEMA_SKILL / "references" / "timus-spmp.yaml"
RESOLVER = SCHEMA_SCRIPTS / "resolve_schema.py"

sys.path.insert(0, str(SCHEMA_SCRIPTS))
import schema_lib  # noqa: E402


def load_module(name: str, path: Path) -> Any:
    spec = importlib.util.spec_from_file_location(name, str(path))
    if spec is None or spec.loader is None:
        raise RuntimeError("无法加载模块：{}".format(path))
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


build_form = load_module("build_form_under_test", BUILD_SCRIPTS / "build_form.py")


class SchemaTests(unittest.TestCase):
    def test_schema_loads_five_tables(self) -> None:
        schema = schema_lib.load_schema(str(SCHEMA_YAML))
        tables = [str(item["name"]) for item in schema_lib.list_tables(schema)]
        self.assertEqual(len(tables), 5)
        self.assertEqual(schema["meta"]["team_code"], "03.SPMP.TIMUS")
        self.assertIn("客户", tables)

    def test_customer_fields_are_writable_text(self) -> None:
        schema = schema_lib.load_schema(str(SCHEMA_YAML))
        listed = {str(item["name"]): item for item in schema_lib.list_fields(schema, "客户")}
        for name in ("S.客户", "S.联系方式"):
            self.assertIn(name, listed)
            self.assertEqual(listed[name]["type"], "Text")
            self.assertTrue(listed[name]["writable"])

    def test_unknown_field_exits_2(self) -> None:
        result = subprocess.run(
            [sys.executable, str(RESOLVER), "--table", "客户", "--set", "S.不存在=abc"],
            capture_output=True,
            text=True,
        )
        self.assertEqual(result.returncode, 2)
        self.assertIn("S.不存在", result.stderr)

    def test_readonly_field_exits_2(self) -> None:
        result = subprocess.run(
            [sys.executable, str(RESOLVER), "--table", "客户", "--set", "S.客户ID=1"],
            capture_output=True,
            text=True,
        )
        self.assertEqual(result.returncode, 2)
        self.assertIn("不允许写入", result.stderr)


class BuildFormTests(unittest.TestCase):
    def test_resolve_schema_values(self) -> None:
        values = build_form.resolve_schema_values(str(SCHEMA_YAML), None)
        self.assertEqual(values, ("03.SPMP.TIMUS", "客户", "S.客户", "S.联系方式"))
        override = build_form.resolve_schema_values(str(SCHEMA_YAML), "99.TEST.VERIFY")
        self.assertEqual(override[0], "99.TEST.VERIFY")

    def test_render_replaces_placeholders_and_escapes(self) -> None:
        html = build_form.render(
            "__APP_NAME__|__TABLE_NAME__|__FIELD_CUSTOMER__|__FIELD_CONTACT__",
            {
                "APP_NAME": "</script><b>&",
                "TABLE_NAME": "客户",
                "FIELD_CUSTOMER": "S.客户",
                "FIELD_CONTACT": "S.联系方式",
            },
        )
        self.assertIn("\\u003c/script\\u003e", html)
        self.assertNotIn("</script>", html)
        self.assertIn("客户", html)

    def test_render_rejects_unknown_placeholder(self) -> None:
        with self.assertRaises(SystemExit) as ctx:
            build_form.render("__UNKNOWN__", {})
        self.assertEqual(ctx.exception.code, 2)

    def test_render_rejects_unused_values(self) -> None:
        with self.assertRaises(SystemExit) as ctx:
            build_form.render("__APP_NAME__", {"APP_NAME": "x", "TABLE_NAME": "y"})
        self.assertEqual(ctx.exception.code, 2)

    def test_assert_no_credentials(self) -> None:
        build_form.assert_no_credentials("<html>ok</html>")
        for forbidden in ("fetch(", "Authorization", "https://example.invalid", "CLIENT_TOKEN"):
            with self.assertRaises(SystemExit) as ctx:
                build_form.assert_no_credentials("<html>" + forbidden + "</html>")
            self.assertEqual(ctx.exception.code, 2)

    def test_main_generates_clean_artifact(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            output = Path(tmp) / "customer-create.html"
            with mock.patch.object(sys, "argv", ["build_form.py", "--out", str(output)]):
                build_form.main()
            html = output.read_text(encoding="utf-8")
            self.assertIn("03.SPMP.TIMUS", html)
            self.assertIn("生成提交载荷", html)
            self.assertIn("复制 JSON", html)
            self.assertIn("S.客户", html)
            self.assertIn("S.联系方式", html)
            self.assertNotIn("__APP_NAME__", html)
            for pattern in build_form.FORBIDDEN_PATTERNS:
                self.assertNotIn(pattern, html)

    def test_main_app_name_override(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            output = Path(tmp) / "override.html"
            argv = ["build_form.py", "--out", str(output), "--app-name", "99.TEST.VERIFY"]
            with mock.patch.object(sys, "argv", argv):
                build_form.main()
            html = output.read_text(encoding="utf-8")
            self.assertIn("99.TEST.VERIFY", html)
            self.assertNotIn("__APP_NAME__", html)


if __name__ == "__main__":
    unittest.main()
