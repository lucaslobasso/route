# Route API (v1)

Server: .NET 11 Native AOT, port 7338, JSON camelCase. All paths are **virtual**: `/<Root>/<rel/path>` with `/` separators,
e.g. `/Videos/OBS/2026-11-28 20-01-33.mkv`. The client never sees host paths. Errors: `{ "error": "<code>", "message": "..." }`
with 400 (bad input), 401 (auth), 403 (outside root / read-only), 404, 409 (conflict), 413 (too large), 422 (ffmpeg could not
handle the file), 423 (locked out), 500, 501 (`no_ffmpeg`), 503 (`busy`). A 409 from a move/copy/restore with `conflict: "fail"`
adds `conflicts: [...]`; a 409 from an upload chunk adds `offset` (the server's offset to resume from).
Unknown query parameters are ignored (TV clients append `tt=<token>` to media URLs for TransitAuth; the Hidden page appends
`ht=<token>`, see "Hidden sources").

Path rules (server `PathGuard`): no `..`/`.`/empty segments, no backslash, no NUL, no `.route-trash` segment (403), and the
resolved path (symlinks/junctions followed) must stay inside its root (403). Root names match ignoring case. New names
(rename, mkdir, upload, trim) must be valid file names: no `/ \ < > : " | ? *`, NUL or control characters, not `.`/`..`,
no trailing dot or space, no Windows reserved names (CON, NUL, COM1, ...), at most 255 UTF-8 bytes.

## Smart Hub Preview (TV home bar)

- `GET /tv/preview.json`: Samsung preview JSON (transit-ui `TransitPreview`): one section "Continue watching", at most 20 tiles = videos with a resume point of any user, one per file, newest `updated` first; files that no longer exist, non-videos and anything under a hidden root are left out (hidden roots are matched by name, not by token). Tile: `title` (file name without extension), `subtitle` "<folder> · 12 min left" (folder only when the duration is unknown), `image_url` (absolute, carries the request's `?k=`), `image_ratio` `16by9`, `action_data` `{"a":"play","id":"/Root/folder/file.mp4"}`, `is_playable` true. No resume points: 200 with `"sections": []`. `no-store`.
- `GET /tv/preview/img?path=<file>`: 444x250 JPEG (cover-cropped video frame), cached in `/data/thumbs`; 404 for hidden roots, missing files and non-videos.
- Both are gated like `/api`; with the PIN gate on the TV passes the device key as `?k=` (built into the .wgt by `TRANSIT_PREVIEW_URL`).

## Auth (shared transit PIN gate, see transit-ui `server/TransitAuth.cs`, vendored at `server/Route.Server/Transit/`)
The gate is off until the server has `TRANSIT_SECRET` and at least one user (then every request passes and the user is "local").
With it on, every `/api/*` route except those marked *open* needs a valid `transit_session` cookie, the header
`X-Transit-Device: <TRANSIT_DEVICE_KEY>` (installed Windows / Tizen clients; user "device"), or, on GET / HEAD only, a media token
`?tt=<token>` from `GET /api/auth/token` (12 h; for `<img>` / `<video>` / `<audio>` / CSS backgrounds on the TV, which send no header).
A `tt` token is rejected on every write and under `/api/auth/*`. No / wrong credentials: 401 `{ error }`.
- *open* `GET /api/auth/state` → `{ required: bool, signedIn: bool, name?: string, device: bool }`
- *open* `GET /api/auth/users` → `[{ "name": "alex" }]` (names only, for the PIN screen tiles)
- *open* `POST /api/auth/login` `{ name, pin }` → 204 + `Set-Cookie: transit_session=…; HttpOnly; SameSite=Lax; Path=/; Max-Age=34560000`; 401 wrong PIN; 423 `{ retryAfter }` after 5 fails (60 s, per user+IP)
- `POST /api/auth/logout` → 204, clears the cookie
- `GET /api/auth/token` → `{ token, expires }` (unix seconds): a media token for the caller (cookie or device header)
- `GET /api/auth/admin/users`, `POST /api/auth/admin/users { name, pin, jellyfinUser? }`, `PUT /api/auth/admin/users/{name} { pin?, jellyfinUser? }`, `DELETE …/{name}`: user management (any signed-in user; the device key cannot manage users)
- *open*: `GET /healthz` (→ `{ ok, version, ffmpeg }`), `/tv/*`, `POST /api/log`, static app files (the SPA shows the PIN screen itself)

CORS (`/api` only): credentials allowed for the Tizen origin (`null` / `file://`), loopback dev servers and `ROUTE_CORS_ORIGINS`;
allowed request headers: `X-Transit-Device`, `Content-Type`, `Range`, `If-None-Match`, `If-Modified-Since`, `If-Range`, `X-Route-Hidden` (preflights pass without auth, and a 401 still carries the CORS headers); exposed: `Content-Range`, `Accept-Ranges`,
`Content-Length`, `Content-Disposition`, `ETag`, `Last-Modified`. `/tv/*` is `Access-Control-Allow-Origin: *` + `no-cache`.

## Roots
`GET /api/roots` → `[{ name: "Videos", writable: true, free: 123, total: 456 }]` (from `ROUTE_ROOTS`, see below, in that order; free/total in bytes, 0 when the folder is missing). Hidden roots are never in it (see "Hidden sources").

## Listing
`GET /api/ls?path=/Videos/OBS&sort=name|date|size|type&order=asc|desc&hidden=0|1` →
```json
{ "path": "/Videos/OBS", "entries": [
  { "name": "clip.mkv", "path": "/Videos/OBS/clip.mkv", "dir": false, "size": 1234, "mtime": "2026-11-28T20:01:33Z",
    "kind": "video|audio|image|text|pdf|archive|other", "ext": "mkv" } ] }
```
Dirs first (in every sort order). Names sort naturally (`ep2` before `ep10`), ignoring case. `.route-trash` is always omitted, dotfiles unless hidden=1 (`hidden` here means dotfiles, not hidden sources). `path=/` lists the normal roots as dirs (configured order; never the hidden roots, even with a hidden token). Folders have `kind: "other"`, `ext: ""`, `size: 0`. Kind comes from the extension
(video: mp4 m4v mov mkv webm avi ts m2ts flv wmv 3gp; audio: m4a mp3 aac wav flac ogg opus amr 3gpp wma; image: jpg jpeg png gif webp bmp heic heif avif tif tiff; text: txt md log json csv srt ass vtt xml yml yaml ini; pdf; archive: zip 7z rar tar gz).
`GET /api/search?path=/Videos&q=obs&limit=200[&hidden=1]` → `{ entries, truncated }`, recursive case-insensitive name match (`path=/` = every normal root, never the hidden ones; a search scoped inside a hidden root needs the hidden token; limit ≤ 1000; links are listed but not followed).

## Files
- `GET|HEAD /api/file?path=…[&download=1]`: raw bytes, Range + ETag + Last-Modified (304 on `If-None-Match`), correct Content-Type (mkv `video/x-matroska`, mov `video/quicktime`, m4a `audio/mp4`, heic `image/heic`, opus `audio/ogg`, amr `audio/amr`, 3gp `video/3gpp`, text types with `charset=utf-8`; `.html` is served as `text/plain`); `download=1` adds Content-Disposition attachment.
- `GET /api/thumb?path=…&size=256|512`: JPEG fitting the box (never upscaled), cached under `/data/thumbs` keyed by path+mtime+size. Images keep EXIF orientation; HEIC/AVIF/TIFF via ffmpeg; video: a frame at 10 % (min 1 s); audio: embedded cover art. 404 if no thumb is possible. `Cache-Control: max-age=86400`. Other sizes snap to 256/512.
- `GET /api/zip?path=…&path=…`: streamed zip (stored, no compression, ZIP64 when needed) of files/folders. Folder contents are recursive (links and the trash are skipped); duplicate top-level names get ` (1)`. File name `<item>.zip` for one item, else `route.zip`.

## Media
- `GET /api/probe?path=…` → `{ duration, container, video?: { codec, width, height, fps, rotation }, audio: [{ index, codec, channels, lang? }], subtitles: [{ index, codec, lang?, title? }], directPlay: { web: bool, tizen: bool } }` (ffprobe, cached by path+mtime). `rotation` = degrees **clockwise** to turn the coded picture for display (0/90/180/270; from the display matrix or the legacy `rotate` tag). `index` = the ffprobe stream index (use it as `audio=` for `/api/stream`). `container`: mp4, m4v, mov, m4a, 3gp, mkv, webm, else ffprobe's first format name. Cover art is not `video`. directPlay.web = container mp4/m4v/mov/webm + video h264/hevc/vp9/av1 (hevc only via mov/mp4/m4v) + audio aac/mp3/opus/flac or none; tizen = mp4/m4v/mov/mkv + h264/hevc + aac/mp3/ac3/eac3 or none. The first audio track decides. Audio-only files: web = aac/mp3/opus/flac/vorbis/pcm, tizen = aac/mp3/ac3/eac3.
- `GET /api/stream?path=…&client=web|tizen&audio=<index>&start=<sec>`: fragmented MP4 via ffmpeg `-c:v copy` (`-movflags frag_keyframe+empty_moov+default_base_moof`, plus `delay_moov` when AC-3/E-AC-3 is copied; hevc tagged `hvc1`); audio copied when compatible (web: aac/mp3/opus/flac, tizen: aac/mp3/ac3/eac3) else AAC 192k stereo. Never transcodes video. `start` = input seek (`-ss` before `-i`, lands on the keyframe at or before it; the client adds it to currentTime). Used only when `directPlay[client]` is false. ffmpeg is killed when the client disconnects. At most 3 at once (503 `busy` after a 10 s wait). Audio-only files stream as `audio/mp4`.
- `GET /api/sprite?path=…` → `{ url, interval, cols, rows, width, height, count }`; 202 `{ pending: true }` while generating (the first call starts it); 422 if it failed. `GET /api/sprite.jpg?path=…` = the image (interval = max(2, duration/100) s, count ≤ 100, 160 px wide tiles, 10 cols, cached in `/data/sprites`; 404 before it exists).
- `POST /api/trim` `{ path, start, end, name? }` → `{ path }` of the new file (`<name or stem> (clip).<ext>` next to the source, de-duplicated as `… (clip) (1).ext`; `name` is a stem, a trailing source extension is dropped); ffmpeg `-ss -to -i … -c copy -avoid_negative_ts make_zero`. Video/audio only; needs a writable root.
- `POST /api/rotate` `{ path, degrees: 90|180|270 }` → 204. `degrees` is **clockwise** (as CSS `rotate`) and is added to the current rotation (probe `rotation` 90 + `degrees` 90 → 180). Videos: the display rotation is rewritten (stream copy with ffmpeg `-display_rotation`, which is counter-clockwise, into a temp file, then replace; mp4/mov/mkv). JPEG: the EXIF orientation is rewritten (lossless). PNG: re-encoded (lossless). Others: 400 `unsupported`. The original goes to the trash.

## Operations (writes need a writable root)
`POST /api/ops` with one of:
- `{ op: "mkdir", path }` → `{ path }` (the parent must exist; 409 if the name exists)
- `{ op: "rename", path, name }` → `{ path }` (case-only renames work; 409 if the name exists)
- `{ op: "move" | "copy", paths: [...], to: "/Videos/dest", conflict: "fail" | "skip" | "rename" | "overwrite" }` → `{ done: [...], skipped: [...], conflicts: [...] }` (with `fail` nothing happens when any conflict exists: 409 with `conflicts`). `done` = new paths, `skipped` = source paths left alone, `conflicts` = target paths that already existed. `rename` → `name (1).ext`, `name (2).ext`, …; `overwrite` moves the existing target to the trash first. Copying into the same folder with `rename` makes a numbered copy; moving onto itself is skipped. A folder cannot go inside itself (400 `into_itself`). Folders copy recursively (links inside are skipped); a move across roots is copy + delete.
- `{ op: "delete", paths: [...] }` → `{ done, skipped: [], conflicts: [] }`; moves to `<root>/.route-trash/<id>/<name>`, recorded in SQLite
- `{ op: "write", path, text }` → `{ path }` (text files ≤ 2 MB, for the text viewer's edit mode; text extensions only; creates or replaces atomically)

Trash: `GET /api/trash` → `[{ id, name, originalPath, deletedAt, size, dir }]` (newest first); `POST /api/trash/restore { ids, conflict }` → `{ done, skipped, conflicts }` (conflict default `rename`; missing parent folders are recreated); `POST /api/trash/purge { ids? }` → 204 (no body / no ids = empty all). Items older than 30 days are purged hourly (hidden roots too). These cover the normal roots only: an id of a hidden root's item is treated like an unknown id (skipped by restore, left alone by purge); hidden items use `/api/hidden/trash*`.

## Hidden sources
Roots flagged `hidden` in `ROUTE_ROOTS` are reachable only with a **hidden token**, unlocked by a per-user **hidden PIN** (4-8 digits,
separate from the transit PIN). Without a valid token every request that touches a path inside a hidden root answers **404** exactly like
an unknown root (never 403: existence is not revealed): `ls`, `search` scoped inside one, `file` (GET/HEAD), `thumb`, `sprite`, `sprite.jpg`,
`probe`, `stream`, `zip` (any path), `resume` (GET/PUT), `trim`, `rotate`, `ops` (mkdir/rename/write/delete, and move/copy when a source **or**
the destination is hidden), `upload/init` into one and `PUT`/`finish`/`DELETE` of such an upload, and every `/api/hidden/*` route below except
state/pin/unlock/lock. Hidden roots are never in `/api/roots`, `ls /`, `search path=/` or `/api/trash`.
- Token: random 32 bytes (base64url), kept in server memory as `{ user, session, lastSeen }`; a restart locks everything. Send it as the header
  `X-Route-Hidden: <token>` on fetches and as `?ht=<token>` on media URLs (`<img>`, `<video>`, `<audio>`, CSS backgrounds, zip links). It is
  valid while `now - lastSeen < 15 min` and every use touches `lastSeen` (long video Range requests keep it alive); the client relocks
  sooner on its own (leaving the page, background, 5 idle minutes). It is bound to the session that unlocked it (the cookie user, "device"
  for device-key sessions, "local" with the gate off): another user's cookie cannot use it. An invalid / expired token is ignored (the
  request is treated as having none). Responses to requests with a valid token are `Cache-Control: no-store`.
- Whose PIN: a cookie session always uses its own transit user ("local" with the gate off) and ignores `name`. A device session (TV /
  Windows, `X-Transit-Device`) has no user of its own: it names one with `name` (must be an existing transit user, matched ignoring case;
  400 `name_required` / `unknown_user`). PINs are stored per user in `route.db` (PBKDF2-SHA256, 210k iterations, 16-byte salt,
  constant-time compare).
- `GET /api/hidden/state[?name=]` → `{ available: bool (any hidden roots), pinSet: bool (for the current user, or `name` on a device session; false
  without one), unlocked: bool (this request carries a valid token), device: bool }`
- `PUT /api/hidden/pin { current?, pin, name? }` → 204. Sets the PIN when none is set; changing it needs `current` (401 `wrong_pin`, counts
  toward the lockout; 423 while locked out). 400 `bad_pin` unless 4-8 digits. 404 when there are no hidden roots.
- `POST /api/hidden/unlock { pin, name? }` → `{ token, idleSeconds: 300 }`; 401 `wrong_pin`; 409 `pin_not_set`; 423 `{ error: "locked", message,
  retryAfter }` (+ `Retry-After`) after 5 wrong PINs per (user, IP), for 60 s. 404 when there are no hidden roots.
- `POST /api/hidden/lock` (token in the header) → 204 (always); the token stops working.
- `GET /api/hidden/roots` → `[RootInfo]` of the hidden roots (configured order).
- `GET /api/hidden/trash` → `[TrashItem]` of the hidden roots only; `POST /api/hidden/trash/restore { ids, conflict }` → `OpResult`;
  `POST /api/hidden/trash/purge { ids? }` → 204 (no ids = empty the hidden roots' trash). Normal-root ids are unknown here.

## Upload (chunked, resumable)
- `POST /api/upload/init { dir, name, size, conflict: "rename"|"overwrite"|"fail" }` → `{ id, offset }` (offset > 0 = resume an earlier upload with the same dir+name+size by the same user; conflict default `rename`; `fail` answers 409 right away when the name exists)
- `PUT /api/upload/{id}?offset=N` body = raw chunk (≤ 16 MB, else 413) → `{ offset }`; N must equal the server's offset, else 409 `{ error: "offset_mismatch", offset }`; bytes past `size` are a 400 (the chunk is dropped)
- `POST /api/upload/{id}/finish` → `{ path }` (atomic move from the `/data/uploads` partial into place; 409 `offset_mismatch` while incomplete; `overwrite` sends the old file to the trash)
- `DELETE /api/upload/{id}` → 204. Partials older than 24 h are cleaned up.

## State
- `GET /api/resume?path=…` → `{ position, duration, updated }` or 404; `PUT /api/resume { path, position, duration }` → 204 (per transit user; device clients share the user "device"). ≥ 95 % clears it. The path must be a file path (`/<Root>/<name…>`) but is not checked on disk.
- `GET/PUT /api/state/{key}`: small per-user JSON blobs (allowlist: `settings`, `view`; ≤ 256 KB), as in Line.

## Config (env)
- `ROUTE_ROOTS` = `Videos=/roots/Videos;Pictures=/roots/Pictures;Downloads=/roots/Downloads;Documents=/roots/Documents` (`name=containerPath[:flag]...`,
  flags `ro`, `rw`, `hidden` combinable in any order: `Archive=/roots/Archive:ro:hidden`). Whitespace around entries, names, paths and flags is
  trimmed and empty entries are ignored (a YAML folded block: `Videos=/roots/Videos; NAS Videos=/roots/NAS Videos; Internal=/roots/Internal:hidden;`);
  inner spaces stay. Names: valid file names without `/ \ : ; =` or control characters, unique ignoring case; paths absolute.
- `ROUTE_DATA` = `/data` (`route.db`, `thumbs/`, `sprites/`, `uploads/`), `ROUTE_BIND` (default 127.0.0.1 outside a container, 0.0.0.0 inside), `ROUTE_PORT` 7338
- `ROUTE_FFMPEG` / `ROUTE_FFPROBE` (default `ffmpeg` / `ffprobe` on PATH), `ROUTE_WEB_ROOT` (default `wwwroot` next to the binary), `ROUTE_CORS_ORIGINS` (extra origins, `;`-separated)
- `TRANSIT_SECRET` (unset = gate off), `TRANSIT_DEVICE_KEY`, `TRANSIT_USERS` (= `/transit/users.json`, shared with the other transit apps): read by TransitAuth. Create the first user: `printf '1234\n' | docker exec -i route /app/route-server --transit-set-pin <name>`, or Settings > Account while there is none.
