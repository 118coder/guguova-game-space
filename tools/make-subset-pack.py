#!/usr/bin/env python3
"""Build a shareable .nova-pack from a slice of an existing library.

The normal export (设置 → 数据与备份 → 导出数据包) ships the whole library with
every play session, favourite flag and executable path. That is the wrong shape
when the goal is *handing a curated shelf to someone else*: they want the covers
and the blurbs, not someone else's 40 hours of playtime or a path to an exe that
does not exist on their disk.

Usage:
    python tools/make-subset-pack.py --prefix DNF- --genre 动作格斗 \\
        --exclude-zh "DNF第二季第九章：极限的挑战" --title "DNF 24版本合集"

What it strips (everything personal):
    exePath / args / workDir / launcherPath / launchUri / steamAppId /
    platformId / fullscreenScale / magpiePath
    playtimeSeconds / lastPlayedUtc / launchCount / sessions
    favorite / hidden / developerOnly
    the whole settings block is replaced with a neutral default (no player
    name, no theme choice, no developer mode)

What it keeps (the shelf itself):
    zh / name / tagline / description / genre / ageRating / mode
    cover.jpg + hero.jpg under media/<id>/ (paths rewritten to media/<id>/...)
    accent / accent2 / glow / scrim / colors / dna  (derived from the cover)
    heroPosition / heroZoom / cardPosition / cardZoom / coverPosition
    customLogo  (the big title on the home stage — not personal data)
    addedUtc / source / typeRecipe

Import remaps media paths by `<gameId>/<filename>`, so the pack works on any
machine regardless of where the library lives.
"""
import argparse
import datetime
import hashlib
import io
import json
import os
import shutil
import sys
import zipfile

PACK_VERSION = "1.20.0"
DEFAULT_LIBRARY = os.path.join(
    os.environ.get("LOCALAPPDATA", ""), "NOVA Game Space", "library.json")

# Executable paths become empty strings. Nullable scalars must become null:
# `fullscreenScale` is a `bool?` and writing "" there makes the importer fail
# with "could not be converted to Nullable`1[System.Boolean]".
PATH_FIELDS = ["exePath", "args", "workDir", "launcherPath", "launchUri", "platformId"]
NULLED_FIELDS = ["steamAppId", "fullscreenScale", "magpiePath"]

NEUTRAL_SETTINGS = {
    "playername": "Yuki",
    "playerNameCustom": False,
    "avatarFile": None,
    "sound": True,
    "unifiedSfx": False,
    "reduceMotion": False,
    "calm": False,
    "layout": "row",
    "theme": "nova",
    "styleMode": "adaptive",
    "typeSeed": 0,
    "firstRunDone": True,
    "closeToTray": False,
    "autoBackup": True,
    "developerMode": False,
    "lastBackupUtc": None,
    "librarySort": "name",
    "librarySortDir": None,
    "compatibilityTier": "auto",
    "autoCheckUpdates": False,
    "lastUpdateCheckUtc": None,
    "shareTint": False,
    "minimizeOnLaunch": True,
    "scalingEngine": "auto",
    "magpiePath": None,
    "scalingHotkey": 3137,
    "startupFullscreen": False,
    "autoStartEngine": False,
    "idlePauseMinutes": 10,
    "libraryTagCount": 3,
    "scaleDelaySeconds": 10,
    "scaleMode": "factor",
    "scaleFactor": 2,
    "scaleSizePreset": "f:2",
    "scaleWindowWidth": 1280,
    "scaleWindowHeight": 720,
    "scaleAlgorithm": "像素缩放",
}


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__,
                                 formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--library", default=DEFAULT_LIBRARY, help="source library.json")
    ap.add_argument("--prefix", default="", help="keep games whose name starts with this")
    ap.add_argument("--genre", default=None, help="overwrite genre for every picked game")
    ap.add_argument("--exclude-zh", action="append", default=[], help="drop by zh name (repeatable)")
    ap.add_argument("--exclude-id", action="append", default=[], help="drop by id (repeatable)")
    ap.add_argument("--title", default="GUGUOVA-Subset", help="output file name stem")
    ap.add_argument("--out", default=None, help="output directory (default: Documents/GUGUOVA Backups)")
    ap.add_argument("--keep-favourite", action="store_true", help="keep the favourite flag")
    ap.add_argument("--dry-run", action="store_true", help="report only, write nothing")
    args = ap.parse_args()

    if not os.path.isfile(args.library):
        print(f"library not found: {args.library}", file=sys.stderr)
        return 1

    with io.open(args.library, encoding="utf-8") as f:
        lib = json.load(f)
    media_root = os.path.join(os.path.dirname(args.library), "media")

    exclude_zh = set(args.exclude_zh)
    exclude_id = set(args.exclude_id)
    picked = [
        g for g in lib.get("games", [])
        if (not args.prefix or str(g.get("name", "")).startswith(args.prefix))
        and g.get("id") not in exclude_id
        and (g.get("zh") or g.get("name")) not in exclude_zh
    ]
    picked.sort(key=lambda g: (g.get("zh") or g.get("name") or ""))

    if not picked:
        print("no games matched the filters", file=sys.stderr)
        return 1

    out_dir = args.out or os.path.join(
        os.path.expanduser("~"), "Documents", "GUGUOVA Backups")
    stamp = datetime.datetime.now().strftime("%Y%m%d-%H%M")
    target = os.path.join(out_dir, f"{args.title}-{stamp}.nova-pack")

    work = os.path.join(os.environ.get("TEMP", "."), "nova-subset-" + stamp)
    if os.path.isdir(work):
        shutil.rmtree(work)
    os.makedirs(os.path.join(work, "media"), exist_ok=True)

    games, media_count, no_cover = [], 0, []
    for src in picked:
        g = json.loads(json.dumps(src))          # deep copy, never touch the source

        for field in PATH_FIELDS:
            if field in g:
                g[field] = ""
        for field in NULLED_FIELDS:
            if field in g:
                g[field] = None
        g["playtimeSeconds"] = 0
        g["lastPlayedUtc"] = None
        g["launchCount"] = 0
        g["sessions"] = []
        g["hidden"] = False
        g["developerOnly"] = False
        if not args.keep_favourite:
            g["favorite"] = False
        if args.genre:
            g["genre"] = args.genre

        src_dir = os.path.join(media_root, g["id"])
        dst_dir = os.path.join(work, "media", g["id"])
        os.makedirs(dst_dir, exist_ok=True)
        for name in ("cover.jpg", "hero.jpg"):
            if os.path.isfile(os.path.join(src_dir, name)):
                shutil.copy2(os.path.join(src_dir, name), os.path.join(dst_dir, name))
                media_count += 1
        g["coverPath"] = (f"media/{g['id']}/cover.jpg"
                          if os.path.isfile(os.path.join(dst_dir, "cover.jpg")) else "")
        g["heroPath"] = (f"media/{g['id']}/hero.jpg"
                         if os.path.isfile(os.path.join(dst_dir, "hero.jpg")) else "")
        if not g["coverPath"]:
            no_cover.append(g.get("zh") or g["id"])

        games.append(g)

    out_lib = {
        "schema": lib.get("schema", 1),
        "games": games,
        "currentGameId": games[0]["id"],
        "settings": dict(NEUTRAL_SETTINGS),
    }
    manifest = {
        "schema": 1,
        "app": "GUGUOVA",
        "version": PACK_VERSION,
        "exportedUtc": datetime.datetime.now(datetime.timezone.utc).isoformat(timespec="seconds"),
        "gameCount": len(games),
        "mediaCount": media_count,
    }

    print(f"games      {len(games)}")
    print(f"media      {media_count} files")
    if no_cover:
        print(f"no cover   {len(no_cover)}: {no_cover}")
    if args.dry_run:
        for g in games:
            print(f"  {g.get('zh')}  pt={g['playtimeSeconds']} exe={g['exePath']!r}")
        shutil.rmtree(work, ignore_errors=True)
        return 0

    with io.open(os.path.join(work, "library.json"), "w", encoding="utf-8", newline="\n") as f:
        json.dump(out_lib, f, ensure_ascii=False, indent=2)
    with io.open(os.path.join(work, "manifest.json"), "w", encoding="utf-8", newline="\n") as f:
        json.dump(manifest, f, ensure_ascii=False, indent=2)

    os.makedirs(out_dir, exist_ok=True)
    if os.path.isfile(target):
        os.remove(target)
    with zipfile.ZipFile(target, "w", zipfile.ZIP_DEFLATED, compresslevel=9) as z:
        for root, _dirs, files in os.walk(work):
            for name in files:
                full = os.path.join(root, name)
                z.write(full, os.path.relpath(full, work).replace(os.sep, "/"))
    shutil.rmtree(work, ignore_errors=True)

    size = os.path.getsize(target)
    with open(target, "rb") as f:
        sha = hashlib.sha256(f.read()).hexdigest()
    print(f"written    {target}")
    print(f"size       {size / 1048576.0:.2f} MB")
    print(f"sha256     {sha}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
