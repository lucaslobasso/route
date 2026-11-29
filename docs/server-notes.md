# Server notes (for CLAUDE.md)

## Layout
- `server/Route.Server` .NET 11 Native AOT (`route-server`), minimal APIs, source-generated JSON (`RouteJson` in `Models.cs`,
  `FfJson` in `Media.cs` for ffprobe output), SQLite via `Microsoft.Data.Sqlite` (`/data/route.db`: trash, resume, state, uploads).
  Contract: `docs/api.md` (keep it the source of truth). Port 7338, env prefix `ROUTE_`.
- `PathGuard.cs` is the only way from a client path to a host path (security-critical): syntax checks, `.route-trash` ban,
  canonical path with every symlink/junction resolved (`PathGuard.Canonical`, realpath-like, 40-hop loop guard) must stay in the
  root. `Names` = rules for new names + `name (n).ext` conflict naming. Never build host paths from client input any other way.
- `Files.cs` listing/search/kinds/content types; `Ops.cs` mkdir/rename/move/copy/delete/write + trash (`<root>/.route-trash/<id>/<name>`);
  `Uploads.cs` chunked uploads (`/data/uploads/<id>.part`, staged as `.route-upload-<id>` next to the target, then renamed);
  `Media.cs` probe (cached by path+mtime+size), direct-play rules, stream, trim, rotate; `Thumbs.cs`, `Sprites.cs` (single-flight,
  cached in `/data/thumbs`, `/data/sprites`); `ZipStream.cs` own stored-ZIP writer (data descriptors, ZIP64) for non-seekable bodies;
  `Jpeg.cs` lossless EXIF-orientation rotate; `Housekeeping.cs` hourly trash (30 days) + upload (24 h) cleanup; `RemoteLog.cs`
  (from Line: `POST /api/log` → stdout `tvlog …`).
- `Auth.cs` is a TEMPORARY pass-through + stub `GET /api/auth/state|users`. When transit-ui's `TransitAuth.cs` is synced to
  `server/Route.Server/Transit/TransitAuth.cs`: drop `UsePassThroughAuth`/`MapAuthStub`, register TransitAuth in `Program.cs`,
  keep `Auth.CurrentUser` (reads `HttpContext.Items["transit.user"]`, "local" until then). Resume/state/upload sessions are keyed by it.

## Behaviour worth knowing
- Temp files in user folders are dotfiles: `.route-tmp-*` (write/trim/rotate), `.route-upload-*` (upload finish). Hidden by the
  dotfile rule; removed on failure.
- Overwrite (ops, restore, upload) never destroys: the replaced item goes to the trash. Rotate also trashes the original.
- Recursive copy/zip/search/trash-size never follow links (links inside folders are skipped / listed only).
- `/api/stream`: max 3 ffmpeg at once; the response starts only after ffmpeg's first bytes, so ffmpeg errors become JSON 500s.
  AC-3/E-AC-3 copies add `delay_moov` (an empty_moov without packet data writes a broken `dac3`).
- Rotation is clockwise everywhere (probe `rotation`, rotate `degrees`); ffmpeg's `-display_rotation` and the display matrix
  are counter-clockwise, converted in `Media.Rotation` / `Media.RotateVideo`.
- Sprites decode keyframes only (`-skip_frame nokey` + `fps` + `tile`): fast, tiles land on the nearest earlier keyframe.
- CORS for `/api`: credentials + origin allowlist (`null`, `file://`, loopback, `ROUTE_CORS_ORIGINS`), never `*`
  (the client always sends credentials). `/tv/*` stays `*` + `no-cache`; the SPA fallback skips `/api`, `/tv`, `/healthz`.
- Kestrel body limit 8 MB; `PUT /api/upload/{id}` raises its own to one 16 MB chunk.

## ffmpeg in the image
Alpine 3.24 `ffmpeg` 8.1.3 (runtime-deps:11.0-alpine). Decodes HEIC/HEIF (mov demuxer + hevc; verified with a `heif-enc` file:
thumb OK), AVIF (dav1d/libaom), TIFF; applies EXIF orientation to JPEG thumbnails (autorotate). `-display_rotation` works for
mp4/mov/mkv with stream copy. The legacy `rotate=` tag is the fallback for older ffmpeg builds.

## Commands
- `dotnet test server/Route.slnx` (ffmpeg tests skip without ffmpeg on PATH; symlink tests skip when the OS refuses symlinks).
- AOT publish: `dotnet publish server/Route.Server -c Release -r linux-musl-x64` (in Docker; no trim/AOT warnings).
- Images: full `docker build -f docker/Dockerfile --build-arg ROUTE_COMMIT=$(git rev-parse --short HEAD) .`;
  server only `docker build -f docker/Dockerfile --target server-only -t route-server .` (no client build).
  `docker/Dockerfile.dockerignore` keeps node_modules/bin/obj/dist out of the context.
- E2E (throwaway containers, loopback only): start `route-server` with `-p 127.0.0.1:7399:7338 -v <tmp>/roots:/roots -v <tmp>/data:/data
  -e ROUTE_ROOTS="Videos=/roots/Videos;Pictures=/roots/Pictures"`, then run `docker/e2e.sh` in a helper container sharing its
  network: `docker run --rm --network container:<server> --user root --entrypoint sh -v <tmp>/roots:/roots -v $PWD/docker/e2e.sh:/e2e.sh:ro route-server /e2e.sh`.
  It generates the media with ffmpeg (h264 mp4, opus/ac3 mkv, portrait mov, jpg, png, m4a, heic) and curls every endpoint
  (72 checks). Afterwards `docker exec <server> ps` shows no leftover ffmpeg after a client disconnect.
