# Bicifull Care: site and content workflows

Static site (GitHub Pages, bicifullcare.com) for a mobile bike-service business in Abu Dhabi.
The site is in English with Arabic toggles. The owner writes to Claude in Spanish: reply in Spanish.

There are two recurring jobs. In both, the owner sends photos (and sometimes videos) in the chat
and says which service was done. Everything else is Claude's job.

## 1. "Services done" on the website (portfolio)

Data: `portfolio-manifest.json` (newest first), media in `batchN/<id>/`.
Categories: `wash` (Wash 'n Lube), `level2`, `level3`, `other` (repairs, installs, builds, suspension).

Steps:
1. Look at every photo and identify the bike: brand + model + version if visible
   (frame decals, fork, groupset, paint scheme). Use the names the industry uses
   ("Specialized S-Works Tarmac SL7", "Canyon Ultimate CF SL 8.0"). If the model cannot be read
   with confidence, say what is visible and ask; never guess a model.
2. Order the media well: cover = the best full side shot of the clean bike, then the
   details (drivetrain, cockpit, wheels), the before shots after the after shots, videos last.
   Leave out blurry shots or duplicates and say which ones.
3. Run:
   `python3 tools/add_service.py --model "<model>" --service <wash|level2|level3|other> [--title "..."] [--cover N] files...`
   Titles follow the existing pattern: `Model — Level 3`, `Model — Wash 'n Lube`,
   `Model — Level 2 + New SRAM Brake Pads`; for `other`: `Tubeless Repair — Canyon Aeroad CF`.
4. Show the owner the title, the order and the cover before committing; commit and push once they agree.

## 2. Instagram @bicifullcare: one post a day

Queue: `instagram/queue.json`, media in `instagram/media/<post-id>/` (cropped to 4:5, 1080x1350).
Config: `instagram/config.json` (time zone Asia/Dubai, slots `tarde` 16:30 and `manana` 10:30).
A scheduled task runs `python3 tools/instagram.py publish` after 10:30 and after 16:30 each day;
it publishes at most one post per day and commits the updated queue.

Steps when the owner sends photos for Instagram:
1. Identify the bike model and the service, as in job 1.
2. Write the caption in the voice of the existing posts: read `instagram/style-guide.md`
   and `instagram/existing-captions.json` first (refresh with `python3 tools/instagram.py captions`).
   Same language, length, emoji use, structure, call to action and hashtags as the real posts.
   Never invent facts about the service that the owner did not give or the photos do not show.
3. Show the caption; after the owner approves, queue it:
   `python3 tools/instagram.py add --caption-file <file> --name <short-name> [--slot tarde|manana] [--date YYYY-MM-DD] files...`
   It takes the next free day. Up to 10 photos/videos per post (carousel).
4. Commit and push right away: the Graph API downloads the media from bicifullcare.com, so the files
   must be online before the post is due.
5. `python3 tools/instagram.py list` shows the queue; `move` and `remove` change it.

Access token: never in the repo or in config. It is saved as a network secret for the Graph API host,
or comes from the `IG_ACCESS_TOKEN` environment variable.
