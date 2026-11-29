# Route API (v1)

Server: .NET 11 Native AOT, port 7338, JSON camelCase. All paths are **virtual**: `/<Root>/<rel/path>` with `/` separators,
e.g. `/Videos/OBS/2026-11-28 20-01-33.mkv`. The client never sees host paths. Errors: `{ "error": "<code>", "message": "..." }`
with 400 (bad input), 401 (auth), 403 (outside root / read-only), 404, 409 (conflict), 423 (locked out), 500.

## Auth (shared transit PIN gate, see transit-ui `server/TransitAuth.cs`)
Every `/api/*` route except those marked *open* needs either a valid `transit_session` cookie or the header
`X-Transit-Device: <TRANSIT_DEVICE_KEY>` (installed Windows/Tizen clients). Until TransitAuth is synced in, the server
uses a pass-through gate (dev only).
- *open* `GET /api/auth/state` → `{ required: bool, signedIn: bool, name?: string, device: bool }`
- *open* `GET /api/auth/users` → `[{ "name": "kaiman" }]` (names only, for the PIN screen tiles)
- *open* `POST /api/auth/login` `{ name, pin }` → 204 + `Set-Cookie: transit_session=…; HttpOnly; SameSite=Lax; Path=/; Max-Age=34560000`; 401 wrong PIN; 423 `{ retryAfter }` after 5 fails (60 s, per user+IP)
- `POST /api/auth/logout` → 204, clears the cookie
- `GET /api/auth/admin/users`, `POST /api/auth/admin/users { name, pin, jellyfinUser? }`, `PUT /api/auth/admin/users/{name} { pin?, jellyfinUser? }`, `DELETE …/{name}`: user management (any signed-in user; the device key cannot manage users)
- *open*: `GET /healthz`, `/tv/*`, `POST /api/log`, static app files (the SPA shows the PIN screen itself)

## Roots
`GET /api/roots` → `[{ name: "Videos", writable: true, free: 123, total: 456 }]` (from `ROUTE_ROOTS`, see below)

## Listing
`GET /api/ls?path=/Videos/OBS&sort=name|date|size|type&order=asc|desc&hidden=0|1` →
```json
{ "path": "/Videos/OBS", "entries": [
  { "name": "clip.mkv", "path": "/Videos/OBS/clip.mkv", "dir": false, "size": 1234, "mtime": "2026-11-28T20:01:33Z",
    "kind": "video|audio|image|text|pdf|archive|other", "ext": "mkv" } ] }
```
Dirs first. `.route-trash` is always omitted, dotfiles unless hidden=1. `path=/` lists the roots as dirs. Kind comes from the extension
(video: mp4 m4v mov mkv webm avi ts m2ts flv wmv 3gp; audio: m4a mp3 aac wav flac ogg opus amr 3gpp wma; image: jpg jpeg png gif webp bmp heic heif avif tif tiff; text: txt md log json csv srt ass vtt xml yml yaml ini; pdf; archive: zip 7z rar tar gz).
`GET /api/search?path=/Videos&q=obs&limit=200` → `{ entries, truncated }`, recursive case-insensitive name match.

## Files
- `GET /api/file?path=…[&download=1]`: raw bytes, Range + ETag + Last-Modified, correct Content-Type; `download=1` adds Content-Disposition attachment.
- `GET /api/thumb?path=…&size=256|512`: JPEG, cached under `/data/thumbs` keyed by path+mtime+size. Images keep EXIF orientation; HEIC/AVIF/TIFF via ffmpeg; video: a frame at 10 % (min 1 s). 404 if no thumb is possible. `Cache-Control: max-age=86400`.
- `GET /api/zip?path=…&path=…`: streamed zip (stored, no compression) of files/folders.

## Media
- `GET /api/probe?path=…` → `{ duration, container, video?: { codec, width, height, fps, rotation }, audio: [{ index, codec, channels, lang? }], subtitles: [{ index, codec, lang?, title? }], directPlay: { web: bool, tizen: bool } }` (ffprobe, cached by path+mtime). directPlay.web = container mp4/m4v/mov/webm + video h264/hevc/vp9/av1 (hevc only via mov/mp4) + audio aac/mp3/opus/flac or none; tizen = mp4/mov/mkv + h264/hevc + aac/mp3/ac3/eac3.
- `GET /api/stream?path=…&client=web|tizen&audio=<index>&start=<sec>`: fragmented MP4 via ffmpeg `-c:v copy`; audio copied when compatible else AAC 192k. Never transcodes video. `start` = input seek (the client adds it to currentTime). Used only when `directPlay[client]` is false. ffmpeg is killed when the client disconnects.
- `GET /api/sprite?path=…` → `{ url, interval, cols, rows, width, height, count }`; 202 `{ pending: true }` while generating. `GET /api/sprite.jpg?path=…` = the image (interval = max(2, duration/100) s, 160 px wide tiles, 10 cols, cached).
- `POST /api/trim` `{ path, start, end, name? }` → `{ path }` of the new file (`<name or stem> (clip).<ext>` next to the source, de-duplicated); ffmpeg `-ss -to -c copy`.
- `POST /api/rotate` `{ path, degrees: 90|180|270 }` → 204; rewrites the display rotation (stream copy into a temp file, then replace; the original goes to the trash).

## Operations (writes need a writable root)
`POST /api/ops` with one of:
- `{ op: "mkdir", path }`
- `{ op: "rename", path, name }`
- `{ op: "move" | "copy", paths: [...], to: "/Videos/dest", conflict: "fail" | "skip" | "rename" | "overwrite" }` → `{ done: [...], skipped: [...], conflicts: [...] }` (with `fail` nothing happens when any conflict exists: 409 with `conflicts`)
- `{ op: "delete", paths: [...] }` → moves to `<root>/.route-trash/<id>/<name>`, recorded in SQLite
- `{ op: "write", path, text }` (text files ≤ 2 MB, for the text viewer's edit mode)

Trash: `GET /api/trash` → `[{ id, name, originalPath, deletedAt, size, dir }]`; `POST /api/trash/restore { ids, conflict }`; `POST /api/trash/purge { ids? }` (no ids = empty all). Items older than 30 days are purged hourly.

## Upload (chunked, resumable)
- `POST /api/upload/init { dir, name, size, conflict: "rename"|"overwrite"|"fail" }` → `{ id, offset }` (offset > 0 = resume an earlier upload with the same dir+name+size)
- `PUT /api/upload/{id}?offset=N` body = raw chunk (≤ 16 MB) → `{ offset }`
- `POST /api/upload/{id}/finish` → `{ path }` (atomic move from the `/data/uploads` partial into place)
- `DELETE /api/upload/{id}`. Partials older than 24 h are cleaned up.

## State
- `GET /api/resume?path=…` → `{ position, duration, updated }` or 404; `PUT /api/resume { path, position, duration }` (per transit user; device clients share the user "device"). ≥ 95 % clears it.
- `GET/PUT /api/state/{key}`: small per-user JSON blobs (allowlist: `settings`, `view`), as in Line.

## Config (env)
- `ROUTE_ROOTS` = `Videos=/roots/Videos;Pictures=/roots/Pictures;Downloads=/roots/Downloads;Documents=/roots/Documents` (`name=containerPath[:ro]`)
- `ROUTE_DATA` = `/data`, `ROUTE_BIND` (default 127.0.0.1 outside a container, 0.0.0.0 inside), `ROUTE_PORT` 7338
- `TRANSIT_SECRET`, `TRANSIT_DEVICE_KEY`, `TRANSIT_USERS` (= `/transit/users.json`): read by TransitAuth.
