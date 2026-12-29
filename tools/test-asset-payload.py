#!/usr/bin/env python3
"""Run with Python + Pillow + Node. All writes stay in a disposable project."""
import subprocess
import sys
import tempfile
import unittest
import zipfile
from pathlib import Path

from asset_payload import LocalAssets, verify_archive

PROJECT = Path(__file__).resolve().parent.parent


class AssetTests(unittest.TestCase):
    def test_versioned_local_references(self):
        refs = LocalAssets()
        refs.feed("""<link href='./style%20sheet.css?v=1#x'><script src="app.js?v=2"></script>
            <img src="data:image/png;base64,a"><a href="#anchor">
            <img src="//example.com/x"><a href="https://example.com/">""")
        refs.close()
        self.assertEqual(refs.paths, {"src/style sheet.css", "src/app.js"})

    def test_archive_requires_exact_members_and_bytes(self):
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / "assets.zip"
            expected = [("src/app.js", b"a"), ("src/assets/startup/dusk.jpg", b"b")]
            with zipfile.ZipFile(path, "w") as archive:
                for name, data in expected:
                    archive.writestr(name, data)
            self.assertEqual(verify_archive(path, expected), 2)
            for files, error in (
                (expected[1:], "unexpected files"),
                (expected + [("missing", b"")], "missing"),
                ([expected[0], (expected[1][0], b"old")], "differs"),
            ):
                with self.subTest(error=error), self.assertRaisesRegex(ValueError, error):
                    verify_archive(path, files)
            with self.assertWarns(UserWarning), zipfile.ZipFile(path, "a") as archive:
                archive.writestr(*expected[0])
            with self.assertRaisesRegex(ValueError, "duplicate"):
                verify_archive(path, expected)

    def test_pack_rejects_invalid_inputs_without_replacing_existing_zip(self):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)

            def write(name, data):
                path = root / name
                path.parent.mkdir(parents=True, exist_ok=True)
                path.write_bytes(data)

            def run(tool, *args, error=None):
                result = subprocess.run([sys.executable, "-B", "-X", "utf8", "tools/" + tool, *args],
                                        cwd=root, capture_output=True)
                output = (result.stdout + result.stderr).decode("utf-8", "replace")
                if error:
                    self.assertNotEqual(result.returncode, 0, output)
                    self.assertIn(error, output)
                else:
                    self.assertEqual(result.returncode, 0, output)

            for name in (
                "tools/build-app.js", "tools/pack-assets.py", "tools/asset_payload.py",
                "tools/verify-release.py", "version.json", "build/startup-card.png",
                "build/startup/dusk.card.png", "src/assets/startup.png",
                "src/assets/startup/dusk.png", "themes/dusk/theme.json", "themes/dusk/theme.css",
            ):
                write(name, (PROJECT / name).read_bytes())
            write("package.json", b'{"type":"commonjs"}')
            write("build/startup/palette.txt", b"nova 0 1 2 3\ndusk 0 1 2 3\n")
            write("src/app/01-main.js", b"main();\n")
            write("src/app.js", b"main();\r\n")
            write("src/index.html", b"<script src='app.js?v=1'></script>")
            write("src/omit.tmp", b"test")
            run("pack-assets.py")
            run("verify-release.py", "--assets-only")
            out = root / "legacy/embedded/assets.zip"
            original = out.read_bytes()
            with zipfile.ZipFile(out) as archive:
                self.assertNotIn("src/omit.tmp", archive.namelist())
                self.assertNotIn("src/app/01-main.js", archive.namelist())
                self.assertIn("src/assets/startup/dusk.jpg", archive.namelist())
            for name, data, message in (
                ("src/app/01-main.js", b"changed();\n", "stale"),
                ("src/index.html", b"<link href='missing.css?v=1#x'>", "missing.css"),
                ("build/startup/dusk.card.png", None, "missing startup art"),
                ("src/assets/startup/dusk.png", None, "missing startup art"),
            ):
                with self.subTest(name=name):
                    path = root / name
                    saved = path.read_bytes()
                    if data is None:
                        path.unlink()
                    else:
                        write(name, data)
                    run("pack-assets.py", error=message)
                    self.assertEqual(out.read_bytes(), original)
                    self.assertFalse(list(out.parent.glob("*.tmp")))
                    write(name, saved)
            write("src/app/01-main.js", b"new();\r\n")
            write("src/app.js", b"new();\r\n")
            run("verify-release.py", "--assets-only", error="differs from current source: src/app.js")


if __name__ == "__main__":
    unittest.main()
