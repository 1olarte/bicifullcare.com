"""Shared helpers for preparing photos and videos (website portfolio + Instagram)."""
import re
import subprocess
import unicodedata
from pathlib import Path

from PIL import Image, ImageOps

try:  # iPhone photos (.heic)
    import pillow_heif

    pillow_heif.register_heif_opener()
except ImportError:  # pragma: no cover
    pass

PHOTO_EXT = {".jpg", ".jpeg", ".png", ".webp", ".heic", ".heif"}
VIDEO_EXT = {".mp4", ".mov", ".m4v"}


def slugify(text: str) -> str:
    text = unicodedata.normalize("NFKD", text).encode("ascii", "ignore").decode()
    text = re.sub(r"[^a-zA-Z0-9]+", "-", text).strip("-").lower()
    return re.sub(r"-+", "-", text)


def is_photo(p: Path) -> bool:
    return p.suffix.lower() in PHOTO_EXT


def is_video(p: Path) -> bool:
    return p.suffix.lower() in VIDEO_EXT


def open_photo(src: Path) -> Image.Image:
    im = Image.open(src)
    im = ImageOps.exif_transpose(im)  # respect phone rotation
    return im.convert("RGB")


def taken_at(src: Path) -> str:
    """EXIF capture date for ordering ('' when unknown)."""
    try:
        exif = Image.open(src).getexif()
        return str(exif.get(36867) or exif.get(306) or "")
    except Exception:
        return ""


def save_resized(im: Image.Image, dst: Path, long_side: int, quality: int = 85) -> None:
    im = im.copy()
    im.thumbnail((long_side, long_side), Image.LANCZOS)
    im.save(dst, "JPEG", quality=quality, optimize=True, progressive=True)


def crop_to_ratio(im: Image.Image, ratio: float) -> Image.Image:
    """Centre-crop to width/height = ratio."""
    w, h = im.size
    if w / h > ratio:  # too wide
        nw = int(h * ratio)
        x = (w - nw) // 2
        return im.crop((x, 0, x + nw, h))
    nh = int(w / ratio)
    y = (h - nh) // 2
    return im.crop((0, y, w, y + nh))


def transcode_video(src: Path, dst: Path, poster: Path, max_width: int = 1080) -> None:
    subprocess.run(
        [
            "ffmpeg", "-y", "-loglevel", "error", "-i", str(src),
            "-vf", f"scale='min({max_width},iw)':-2",
            "-c:v", "libx264", "-preset", "medium", "-crf", "26", "-r", "30",
            "-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", "128k",
            "-movflags", "+faststart", str(dst),
        ],
        check=True,
    )
    subprocess.run(
        ["ffmpeg", "-y", "-loglevel", "error", "-ss", "0.5", "-i", str(dst),
         "-frames:v", "1", "-q:v", "3", str(poster)],
        check=True,
    )
