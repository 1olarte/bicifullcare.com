#!/usr/bin/env python3
"""Add a completed service to the website portfolio ("Services done").

Usage:
  python3 tools/add_service.py --model "Canyon Endurace CF" --service level3 photo1.jpg photo2.jpg video.mov
  python3 tools/add_service.py --model "Trek Madone" --service other --title "Brake Bleed — Trek Madone" ...

--service: wash | level2 | level3 | other
Photos are ordered as given (use --sort-by-date to order by EXIF capture time);
videos always go after the photos, like the existing entries.
The entry is inserted at the top of portfolio-manifest.json (newest first).
"""
import argparse
import json
import shutil
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from media_utils import (  # noqa: E402
    is_photo, is_video, open_photo, save_resized, slugify, taken_at, transcode_video,
)

ROOT = Path(__file__).resolve().parent.parent
MANIFEST = ROOT / "portfolio-manifest.json"
DEFAULT_BATCH = "batch5"

SERVICE_LABEL = {"wash": "Wash 'n Lube", "level2": "Level 2", "level3": "Level 3"}
SLUG_SUFFIX = {"wash": "wash", "level2": "2", "level3": "3"}


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--model", required=True, help="Bike brand + model, e.g. 'Pinarello Dogma F'")
    ap.add_argument("--service", required=True, choices=["wash", "level2", "level3", "other"])
    ap.add_argument("--title", help="Full title (required for 'other', optional extra e.g. 'Level 3 + New Chain')")
    ap.add_argument("--cover", type=int, default=0, help="Index (0-based) of the photo used as cover")
    ap.add_argument("--batch", default=DEFAULT_BATCH)
    ap.add_argument("--sort-by-date", action="store_true")
    ap.add_argument("--dry-run", action="store_true")
    ap.add_argument("files", nargs="+", type=Path)
    a = ap.parse_args()

    for f in a.files:
        if not f.exists():
            sys.exit(f"File not found: {f}")
    photos = [f for f in a.files if is_photo(f)]
    videos = [f for f in a.files if is_video(f)]
    unknown = [f for f in a.files if f not in photos and f not in videos]
    if unknown:
        sys.exit(f"Unsupported files: {unknown}")
    if not photos:
        sys.exit("At least one photo is needed (for the cover).")
    if a.sort_by_date:
        photos.sort(key=taken_at)

    if a.service == "other" and not a.title:
        sys.exit("--title is required for 'other' services, e.g. 'Tubeless Repair — Canyon Aeroad CF'")
    title = a.title or f"{a.model} — {SERVICE_LABEL[a.service]}"

    manifest = json.loads(MANIFEST.read_text())
    ids = {e["id"] for e in manifest}
    base = slugify(a.model) + ("-" + SLUG_SUFFIX[a.service] if a.service in SLUG_SUFFIX else "-" + slugify(title.split("—")[0])[:30])
    base = base.strip("-")
    slug, n = base, 2
    while slug in ids or (ROOT / a.batch / slug).exists():
        slug, n = f"{base}-r{n}", n + 1

    outdir = ROOT / a.batch / slug
    rel = f"../{a.batch}/{slug}"
    print(f"Title : {title}\nId    : {slug}\nFolder: {outdir.relative_to(ROOT)}\nPhotos: {len(photos)}  Videos: {len(videos)}")
    if a.dry_run:
        return
    outdir.mkdir(parents=True)

    media, i = [], 0
    try:
        for p in photos:
            im = open_photo(p)
            save_resized(im, outdir / f"{i:02d}.jpg", 1500)
            save_resized(im, outdir / f"{i:02d}-thumb.jpg", 700, quality=80)
            media.append({"type": "photo", "src": f"{rel}/{i:02d}.jpg", "thumb": f"{rel}/{i:02d}-thumb.jpg"})
            i += 1
        for v in videos:
            transcode_video(v, outdir / f"{i:02d}.mp4", outdir / f"{i:02d}-poster.jpg")
            media.append({"type": "video", "src": f"{rel}/{i:02d}.mp4", "poster": f"{rel}/{i:02d}-poster.jpg"})
            i += 1
    except Exception:
        shutil.rmtree(outdir, ignore_errors=True)
        raise

    cover = min(max(a.cover, 0), len(photos) - 1)
    entry = {"id": slug, "title": title, "category": a.service,
             "cover": f"{rel}/{cover:02d}-thumb.jpg", "media": media}
    manifest.insert(0, entry)
    MANIFEST.write_text(json.dumps(manifest, ensure_ascii=False))
    print(f"Added to portfolio-manifest.json ({len(manifest)} entries).")


if __name__ == "__main__":
    main()
