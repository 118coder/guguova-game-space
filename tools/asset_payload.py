"""Shared contract for legacy web assets and the release gate."""
import subprocess
import zipfile
import zlib
from html.parser import HTMLParser
from io import BytesIO
from pathlib import Path
from urllib.parse import unquote, urlsplit


class LocalAssets(HTMLParser):
    def __init__(self):
        super().__init__()
        self.paths = set()

    def handle_starttag(self, tag, attrs):
        for key, value in attrs:
            if key not in {"src", "href"} or not value:
                continue
            url = urlsplit(value)
            if url.scheme or url.netloc or not url.path:
                continue
            path = Path(unquote(url.path).lstrip("/"))
            self.paths.add("src/" + path.as_posix())


def source_files(root):
    """Check the renderer before any writes. Only packaged files can satisfy links."""
    subprocess.run(["node", "tools/build-app.js", "--check"], cwd=root, check=True)
    files = {}
    for folder in ("src", "themes"):
        for item in sorted((root / folder).rglob("*")):
            if not item.is_file() or item.suffix.lower() in {".pdb", ".tmp"}:
                continue
            name = item.relative_to(root).as_posix()
            if not name.startswith("src/app/"):
                files[name] = item

    refs = LocalAssets()
    refs.feed((root / "src/index.html").read_text(encoding="utf-8-sig"))
    refs.close()
    missing = refs.paths - files.keys()
    if missing:
        raise ValueError("index.html references missing assets: " + ", ".join(sorted(missing)))

    check_startup_art(root, files)
    return files


def check_startup_art(root, files):
    from PIL import Image

    # The embedded palette drives the small native window and large WPF plate.
    # A missing pair must not quietly fall back to the default theme at runtime.
    palette = (root / "build/startup/palette.txt").read_text(encoding="ascii").splitlines()
    rows = [line.split() for line in palette if line.strip() and not line.lstrip().startswith("#")]
    themes = {p.name for p in (root / "themes").iterdir() if p.is_dir()}
    if (not themes or any(len(row) != 5 for row in rows)
            or sorted(row[0] for row in rows) != sorted(["nova", *themes])):
        raise ValueError("startup palette does not match bundled themes")
    for theme in ["nova", *sorted(themes)]:
        default = theme == "nova"
        if not default:
            for required in ("theme.json", "theme.css"):
                name = f"themes/{theme}/{required}"
                if name not in files:
                    raise ValueError(f"missing theme file: {name}")
        card = "build/startup-card.png" if default else f"build/startup/{theme}.card.png"
        plate = "src/assets/startup.png" if default else f"src/assets/startup/{theme}.png"
        if plate not in files or not (root / card).is_file():
            raise ValueError(f"missing startup art for {theme}: {card} or {plate}")
        for name, size in ((card, (640, 360)), (plate, (2048, 1280))):
            with Image.open(root / name) as image:
                if image.size != size:
                    raise ValueError(f"unexpected startup art size: {name} {image.size}")
                image.verify()


def payload(files):
    """Emit the actual names and bytes, using the same encoder in both tools."""
    from PIL import Image

    for name, item in files.items():
        data = item.read_bytes()
        # Lossless masters stay on disk. WPF and WebView2 share one full-size
        # plate per theme. Keep the default fallback PNG and all small frames.
        if Path(name).parent == Path("src/assets/startup") and name.endswith(".png"):
            if name[:-4] + ".jpg" in files:
                raise ValueError(f"duplicate startup plate: {name}")
            with Image.open(BytesIO(data)) as plate:
                if "A" not in plate.getbands() and "transparency" not in plate.info:
                    jpeg = BytesIO()
                    # Preserve full chroma resolution at coloured text edges.
                    plate.convert("RGB").save(jpeg, "JPEG", quality=86, subsampling=0, optimize=True)
                    encoded = jpeg.getvalue()
                    if len(zlib.compress(encoded, 9)) < len(zlib.compress(data, 9)):
                        name, data = name[:-4] + ".jpg", encoded
        yield name, data


def verify_archive(archive_path, expected):
    """Compare one entry at a time. Also reject leftovers and duplicate names."""
    with zipfile.ZipFile(archive_path) as archive:
        remaining = set(archive.namelist())
        if len(remaining) != len(archive.infolist()):
            raise ValueError("assets.zip contains duplicate entries")
        for name, data in expected:
            if name not in remaining:
                raise ValueError(f"assets.zip is missing {name}")
            if archive.read(name) != data:
                raise ValueError(f"assets.zip differs from current source: {name}")
            remaining.remove(name)
        if remaining:
            raise ValueError(f"assets.zip contains unexpected files: {', '.join(sorted(remaining)[:6])}")
        return len(archive.infolist())
