#!/usr/bin/env python3
"""Instagram queue for @bicifullcare: one post per day, published through the Instagram Graph API.

Commands
  add      Queue a post:   python3 tools/instagram.py add --caption-file cap.txt [--slot tarde|manana] [--date 2026-12-20] photo1.jpg ...
  list     Show the queue: python3 tools/instagram.py list
  move     Reschedule:     python3 tools/instagram.py move POST_ID 2026-12-22 [--slot manana]
  remove   Delete a queued post: python3 tools/instagram.py remove POST_ID
  publish  Publish every queued post that is due (run by the scheduled task): python3 tools/instagram.py publish [--dry-run]
  captions Download existing captions (writing examples): python3 tools/instagram.py captions

Media for queued posts is stored in instagram/media/<post-id>/ and served from
https://bicifullcare.com/instagram/media/... once pushed, because the Graph API
downloads images from a public URL. Push before the post is due.

Auth: the session's network proxy adds the access token for the Graph API host
(saved once as a network secret). As a fallback, the IG_ACCESS_TOKEN environment
variable is sent as access_token.
"""
import argparse
import json
import os
import shutil
import sys
import time
from datetime import date, datetime, timedelta
from pathlib import Path
from zoneinfo import ZoneInfo

import requests

sys.path.insert(0, str(Path(__file__).resolve().parent))
from media_utils import crop_to_ratio, is_photo, is_video, open_photo, slugify, transcode_video  # noqa: E402

ROOT = Path(__file__).resolve().parent.parent
IG_DIR = ROOT / "instagram"
QUEUE = IG_DIR / "queue.json"
CONFIG = IG_DIR / "config.json"


def cfg() -> dict:
    return json.loads(CONFIG.read_text())


def tz() -> ZoneInfo:
    return ZoneInfo(cfg()["timezone"])


def load_queue() -> list:
    return json.loads(QUEUE.read_text()) if QUEUE.exists() else []


def save_queue(q: list) -> None:
    q.sort(key=lambda p: p["scheduled_at"])
    QUEUE.write_text(json.dumps(q, ensure_ascii=False, indent=2) + "\n")


def taken_dates(q: list) -> set:
    return {p["scheduled_at"][:10] for p in q if p["status"] in ("queued", "published")}


def slot_time(slot: str) -> str:
    return cfg()["slots"][slot]


def next_free(q: list, slot: str, start: date | None = None) -> datetime:
    now = datetime.now(tz())
    hh, mm = map(int, slot_time(slot).split(":"))
    d = start or now.date()
    used = taken_dates(q)
    while True:
        when = datetime(d.year, d.month, d.day, hh, mm, tzinfo=tz())
        if d.isoformat() not in used and when > now + timedelta(minutes=20):
            return when
        if start and d == start:
            sys.exit(f"{d} already has a post or its slot has passed; pick another date.")
        d += timedelta(days=1)


# ---------------------------------------------------------------- add / list / move / remove
def cmd_add(a):
    q = load_queue()
    caption = Path(a.caption_file).read_text().strip() if a.caption_file else a.caption
    if not caption:
        sys.exit("Caption needed (--caption-file or --caption).")
    if len(caption) > 2200:
        sys.exit(f"Caption too long ({len(caption)} > 2200 chars).")
    files = [Path(f) for f in a.files]
    if not 1 <= len(files) <= 10:
        sys.exit("A post takes 1 to 10 photos/videos.")
    when = next_free(q, a.slot, date.fromisoformat(a.date) if a.date else None)
    pid = f"{when:%Y-%m-%d}-{slugify(a.name or files[0].stem)[:40]}"
    out = IG_DIR / "media" / pid
    out.mkdir(parents=True, exist_ok=True)
    W, H = cfg()["size"]
    items = []
    for i, f in enumerate(files):
        if is_photo(f):
            im = crop_to_ratio(open_photo(f), W / H).resize((W, H))
            im.save(out / f"{i:02d}.jpg", "JPEG", quality=90, optimize=True)
            items.append({"type": "photo", "file": f"{i:02d}.jpg"})
        elif is_video(f):
            transcode_video(f, out / f"{i:02d}.mp4", out / f"{i:02d}-poster.jpg")
            items.append({"type": "video", "file": f"{i:02d}.mp4"})
        else:
            shutil.rmtree(out)
            sys.exit(f"Unsupported file: {f}")
    q.append({"id": pid, "scheduled_at": when.isoformat(), "slot": a.slot, "status": "queued",
              "caption": caption, "media": items})
    save_queue(q)
    print(f"Queued {pid} for {when:%a %d %b %Y %H:%M} ({cfg()['timezone']}), {len(items)} item(s).")


def cmd_list(a):
    q = load_queue()
    if not q:
        print("Queue is empty.")
    for p in q:
        first = p["caption"].splitlines()[0][:70]
        extra = f"  -> {p.get('permalink', '')}" if p["status"] == "published" else ""
        err = f"  !! {p.get('error')}" if p["status"] == "failed" else ""
        print(f"{p['scheduled_at'][:16].replace('T', ' ')}  {p['status']:<9} {p['id']}  ({len(p['media'])})  {first}{extra}{err}")


def find(q, pid):
    for p in q:
        if p["id"] == pid:
            return p
    sys.exit(f"No post {pid}")


def cmd_move(a):
    q = load_queue()
    p = find(q, a.post_id)
    if p["status"] == "published":
        sys.exit("Already published.")
    others = [x for x in q if x is not p]
    when = next_free(others, a.slot, date.fromisoformat(a.date))
    p["scheduled_at"], p["status"], p["slot"] = when.isoformat(), "queued", a.slot
    p.pop("error", None)
    save_queue(q)
    print(f"{p['id']} now at {when:%a %d %b %Y %H:%M}")


def cmd_remove(a):
    q = load_queue()
    p = find(q, a.post_id)
    if p["status"] == "published":
        sys.exit("Already published; delete it in the Instagram app.")
    q.remove(p)
    shutil.rmtree(IG_DIR / "media" / p["id"], ignore_errors=True)
    save_queue(q)
    print(f"Removed {p['id']}")


# ---------------------------------------------------------------- Graph API
class Graph:
    def __init__(self):
        c = cfg()
        if not c.get("ig_user_id"):
            sys.exit("instagram/config.json: ig_user_id is not set yet.")
        self.base = f"https://{c['graph_host']}/{c['api_version']}"
        self.uid = c["ig_user_id"]
        self.token = os.environ.get("IG_ACCESS_TOKEN")

    def _params(self, p):
        p = dict(p or {})
        if self.token:
            p["access_token"] = self.token
        return p

    def get(self, path, **params):
        r = requests.get(f"{self.base}/{path}", params=self._params(params), timeout=60)
        if not r.ok:
            raise RuntimeError(f"GET {path}: {r.status_code} {r.text[:400]}")
        return r.json()

    def post(self, path, **data):
        r = requests.post(f"{self.base}/{path}", data=self._params(data), timeout=120)
        if not r.ok:
            raise RuntimeError(f"POST {path}: {r.status_code} {r.text[:400]}")
        return r.json()

    def wait_ready(self, cid, timeout=600):
        t0 = time.time()
        while time.time() - t0 < timeout:
            s = self.get(cid, fields="status_code").get("status_code")
            if s == "FINISHED":
                return
            if s in ("ERROR", "EXPIRED"):
                raise RuntimeError(f"container {cid} {s}")
            time.sleep(5)
        raise RuntimeError(f"container {cid} not ready after {timeout}s")


def media_url(pid, file):
    return f"{cfg()['public_base_url'].rstrip('/')}/instagram/media/{pid}/{file}"


def publish_post(g: Graph, p: dict) -> dict:
    items = p["media"]
    for it in items:  # the site must already serve the files
        u = media_url(p["id"], it["file"])
        if requests.head(u, timeout=30, allow_redirects=True).status_code != 200:
            raise RuntimeError(f"media not online yet: {u} (push the repo and wait for the site to deploy)")
    if len(items) == 1:
        it = items[0]
        if it["type"] == "photo":
            c = g.post(f"{g.uid}/media", image_url=media_url(p["id"], it["file"]), caption=p["caption"])
        else:
            c = g.post(f"{g.uid}/media", media_type="REELS", video_url=media_url(p["id"], it["file"]), caption=p["caption"])
        cid = c["id"]
    else:
        children = []
        for it in items:
            if it["type"] == "photo":
                c = g.post(f"{g.uid}/media", image_url=media_url(p["id"], it["file"]), is_carousel_item="true")
            else:
                c = g.post(f"{g.uid}/media", media_type="VIDEO", video_url=media_url(p["id"], it["file"]), is_carousel_item="true")
            g.wait_ready(c["id"])
            children.append(c["id"])
        cid = g.post(f"{g.uid}/media", media_type="CAROUSEL", children=",".join(children), caption=p["caption"])["id"]
    g.wait_ready(cid)
    mid = g.post(f"{g.uid}/media_publish", creation_id=cid)["id"]
    link = g.get(mid, fields="permalink").get("permalink", "")
    return {"ig_media_id": mid, "permalink": link}


def cmd_publish(a):
    q = load_queue()
    now = datetime.now(tz())
    today = now.date().isoformat()
    published_today = any(p["status"] == "published" and p.get("published_at", "")[:10] == today for p in q)
    due = [p for p in q if p["status"] == "queued" and datetime.fromisoformat(p["scheduled_at"]) <= now]
    if not due:
        print("Nothing due.")
        return
    if published_today:
        print("Already published one post today; the rest wait for tomorrow.")
        return
    p = due[0]  # one per day
    print(f"Publishing {p['id']} (scheduled {p['scheduled_at']})")
    if a.dry_run:
        return
    try:
        res = publish_post(Graph(), p)
        p.update(res, status="published", published_at=datetime.now(tz()).isoformat())
        p.pop("error", None)
        print(f"Published: {res['permalink']}")
    except Exception as e:  # keep it queued; report
        p["error"] = str(e)[:500]
        print(f"FAILED: {e}")
        save_queue(q)
        sys.exit(1)
    # anything older that missed its day moves to the next free day
    for x in due[1:]:
        x["scheduled_at"] = next_free([y for y in q if y is not x], x.get("slot", "tarde")).isoformat()
    save_queue(q)


def cmd_captions(a):
    g = Graph()
    out, url, params = [], f"{g.uid}/media", {"fields": "caption,timestamp,permalink,media_type", "limit": 50}
    data = g.get(url, **params)
    while True:
        out += data.get("data", [])
        nxt = data.get("paging", {}).get("next")
        if not nxt or len(out) >= a.limit:
            break
        data = requests.get(nxt, timeout=60).json()
    dst = IG_DIR / "existing-captions.json"
    dst.write_text(json.dumps(out[: a.limit], ensure_ascii=False, indent=2) + "\n")
    print(f"Saved {len(out[: a.limit])} captions to {dst.relative_to(ROOT)}")


def main():
    ap = argparse.ArgumentParser()
    sp = ap.add_subparsers(dest="cmd", required=True)
    s = sp.add_parser("add")
    s.add_argument("--caption-file")
    s.add_argument("--caption")
    s.add_argument("--slot", choices=["tarde", "manana"], default="tarde")
    s.add_argument("--date", help="YYYY-MM-DD; default: next free day")
    s.add_argument("--name", help="short name for the post id, e.g. 'canyon-endurace-level3'")
    s.add_argument("files", nargs="+")
    s.set_defaults(f=cmd_add)
    sp.add_parser("list").set_defaults(f=cmd_list)
    s = sp.add_parser("move")
    s.add_argument("post_id")
    s.add_argument("date")
    s.add_argument("--slot", choices=["tarde", "manana"], default="tarde")
    s.set_defaults(f=cmd_move)
    s = sp.add_parser("remove")
    s.add_argument("post_id")
    s.set_defaults(f=cmd_remove)
    s = sp.add_parser("publish")
    s.add_argument("--dry-run", action="store_true")
    s.set_defaults(f=cmd_publish)
    s = sp.add_parser("captions")
    s.add_argument("--limit", type=int, default=60)
    s.set_defaults(f=cmd_captions)
    a = ap.parse_args()
    a.f(a)


if __name__ == "__main__":
    main()
