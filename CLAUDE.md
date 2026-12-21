# Route

Self-hosted file manager + media player (the 4th app of the transit family, next to Terminal, Tube and Line). It browses the
folders ("roots") the server is given, opens images / text / PDF / audio / video, uploads, moves, trashes, trims and rotates.
Raw files only: no library, no metadata scraping.

## Layout
- `client/` TypeScript + Preact 10 + Vite. One web UI for the browser (PWA), Windows (WebView2) and Tizen TV.
  `src/api/route.ts` = the API client (docs/api.md; base URL, device header, media token, 401 -> PIN gate); `src/api/types.ts` = models.
  `src/files/` pure logic (kinds, sort, paths, selection, conflicts, trash, recent, upload queue, files-nav history), all unit tested.
  `src/player/video/` the video player overlay (gestures, seek queue, sprite thumbnails, keys; `dev/` harness). `src/viewers/` image / text / PDF viewers.
  `src/audio.ts` audio queue + resume; `src/uploads.ts` chunked uploads; `src/offline/` service worker registration (http(s) only).
  `src/hidden/` hidden sources: `privacy.ts` (hidden root names in memory, filters keeping hidden paths out of Recent / Continue /
  localStorage folder prefs / the Media Session title), `relock.ts` (pure relock state machine: leave, background, 5 idle min, playing
  media counts), `session.ts` (holds the token, wires DOM events, cleans up on lock). `ui/hidden/` = `HiddenPin` (keypad from the transit
  gate's pure `pin.ts` + `auth.css`) and `HiddenPage` (Files with its own `FilesNavigator` and `AppContext`).
  `src/ui/` app shell (`app.tsx`: connection gate, nav, key handling), `screens/` (Files, Recent, Search, Settings, Connect), `focus.ts` (d-pad navigation).
  `src/mock/` in-memory fake of the server for `npm run dev` with `?mock=1` (dev only).
- `server/` `Route.Server` .NET 11 Native AOT (`route-server`), minimal APIs, source-generated JSON (`RouteJson` in `Models.cs`,
  `FfJson` in `Media.cs` for ffprobe output), SQLite via `Microsoft.Data.Sqlite` (`/data/route.db`: trash, resume, state, uploads).
  Contract: `docs/api.md` (keep it the source of truth). Port 7338, env prefix `ROUTE_`. Tests in `Route.Server.Tests`.
- `windows/` `Route.Windows` WebView2 CLIENT only (server URL in `route.json` next to the exe; sends `X-Transit-Device` to the server origin).
  `publish.ps1`, `install.ps1`. No bundled server. Single instance: a second launch sets the named event `<lock>.Show`; the first window
  runs `EnsureOnScreen` (top strip must be on a screen, else centred on the cursor screen; also on display changes) and comes forward.
- `docker/Dockerfile` builds client + server into one image (`docker/e2e.sh` = API E2E against a throwaway container). Deployed from a
  compose stack; nothing runs as a Windows service.

## Server
- `PathGuard.cs` is the only way from a client path to a host path (security-critical): syntax checks, `.route-trash` ban,
  canonical path with every symlink/junction resolved (`PathGuard.Canonical`, realpath-like, 40-hop loop guard) must stay in the
  root. `Names` = rules for new names + `name (n).ext` conflict naming. Never build host paths from client input any other way.
- `Files.cs` listing/search/kinds/content types; `Ops.cs` mkdir/rename/move/copy/delete/write + trash (`<root>/.route-trash/<id>/<name>`);
  `Uploads.cs` chunked uploads (`/data/uploads/<id>.part`, staged as `.route-upload-<id>` next to the target, then renamed);
  `Media.cs` probe (cached by path+mtime+size), direct-play rules, stream, trim, rotate; `Thumbs.cs`, `Sprites.cs` (single-flight,
  cached in `/data/thumbs`, `/data/sprites`); `ZipStream.cs` own stored-ZIP writer (data descriptors, ZIP64) for non-seekable bodies;
  `Jpeg.cs` lossless EXIF-orientation rotate; `Housekeeping.cs` hourly trash (30 days) + upload (24 h) cleanup; `RemoteLog.cs`
  (from Line: `POST /api/log` -> stdout `tvlog ...`, open).
- `Auth.cs` only has `Auth.CurrentUser(ctx)` = `TransitAuth.CurrentUser(ctx) ?? "local"` (resume, state and upload sessions are keyed by it).
- Hidden sources (`Hidden.cs`, docs/api.md "Hidden sources"): roots flagged `hidden` in `ROUTE_ROOTS` (`RootDef.Hidden`). The hidden-token middleware
  (after `UseTransitAuth`) opens them for one request via `HiddenScope` (AsyncLocal, default closed). `PathGuard.Resolve(root, rel)` answers 404
  ("no root named ...") for a hidden root outside that scope, so every endpoint is covered by the guard; `RequireReachable` does the same for
  paths not resolved on disk (resume, upload put/finish/cancel by id). Listings use `guard.VisibleRoots`; `Ops.ListTrash/Restore/Purge` take a
  `hidden` scope (`/api/hidden/trash*`). Tokens live in memory only (15 min idle backstop, bound to the unlocking session); hidden PINs are
  per transit user in `hidden_pins` (PBKDF2 via `TransitAuth.HashPin`). Device sessions name the user (`name`). Tests: `HiddenTests.cs`; the test
  fixture always has a hidden root `Secret Stuff` (with a space) so no other test can leak it.
- Temp files in user folders are dotfiles: `.route-tmp-*` (write/trim/rotate), `.route-upload-*` (upload finish). Hidden by the
  dotfile rule; removed on failure.
- Overwrite (ops, restore, upload) never destroys: the replaced item goes to the trash. Rotate also trashes the original.
- Recursive copy/zip/search/trash-size never follow links (links inside folders are skipped / listed only).
- `/api/stream`: max 3 ffmpeg at once; the response starts only after ffmpeg's first bytes, so ffmpeg errors become JSON 500s.
  AC-3/E-AC-3 copies add `delay_moov` (an empty_moov without packet data writes a broken `dac3`).
- Rotation is clockwise everywhere (probe `rotation`, rotate `degrees`); ffmpeg's `-display_rotation` and the display matrix
  are counter-clockwise, converted in `Media.Rotation` / `Media.RotateVideo`.
- Sprites decode keyframes only (`-skip_frame nokey` + `fps` + `tile`): fast, tiles land on the nearest earlier keyframe.
- CORS for `/api`: credentials + origin allowlist (`null`, `file://`, loopback, `ROUTE_CORS_ORIGINS`), never `*`; headers via
  `WithTransitHeaders(...)`. `/tv/*` stays `*` + `no-cache`; the SPA fallback skips `/api`, `/tv`, `/healthz`.
- Kestrel body limit 8 MB; `PUT /api/upload/{id}` raises its own to one 16 MB chunk.
- Binds `127.0.0.1` outside a container (`ROUTE_BIND` overrides); `0.0.0.0` in one.

### ffmpeg in the image
Alpine 3.24 `ffmpeg` 8.1.3 (runtime-deps:11.0-alpine). Decodes HEIC/HEIF (mov demuxer + hevc), AVIF (dav1d/libaom), TIFF; applies EXIF
orientation to JPEG thumbnails (autorotate). `-display_rotation` works for mp4/mov/mkv with stream copy. The legacy `rotate=` tag is the
fallback for older ffmpeg builds.

## PIN gate (transit-ui 0.5.0)
- One sign-in for every transit app: users with a 4-8 digit PIN in a shared `users.json` (`TRANSIT_USERS`, default `/transit/users.json`, one
  volume mounted into every app), a session cookie per origin, a device key for the TV and Windows hosts. Off until `TRANSIT_SECRET` is set
  and there is a user. First user: `printf '1234\n' | docker exec -i route /app/route-server --transit-set-pin <name>` or Settings > Account.
- Server: `server/Route.Server/Transit/TransitAuth.cs` (vendored). `Program.cs`: `TransitAuth.RunCli(args)` first, `AddTransitAuth` (reads the
  TRANSIT_* values from configuration too, so tests can set them), `UseTransitAuth()` right after CORS, `MapTransitAuth()`. The Dockerfile's web
  stage copies the vendored server and Windows icon files because `npm run transit:verify` hashes them (add the file there when a new synced
  path outside `client/` appears). `/transit` is writable by the `route` user.
- Client: `ui/auth-gate.tsx` (shared `useAuthGate` + `PinGate`, appName Route, glyph `brand-route`; a failed state request shows `Connect`),
  `ui/settings-account.tsx` (`createAuthUi` -> `AccountPanel` + `UsersPanel`, Settings > Account; the `.panel` / `.setting` classes are at the
  end of `styles.css`). `api/route.ts` adds `authHeaders` / `authCredentials` (`omit` with a device key) to every call and `notifyUnauthorized()` on 401.
- Device key: `device-key.ts` = the TV package's `deviceKey()` (shell 2, `TRANSIT_DEVICE_KEY=<key> npm run wgt`), else one typed into Settings > Server.
  Windows adds the header in the host, so the page needs nothing.
- Media on the TV: `<img>`, `<video>`, `<audio>` and CSS backgrounds send no header, so on Tizen `ui/media-token.tsx` runs `keepMediaToken` and
  `setMediaToken()` makes `fileUrl`, `thumbUrl`, `streamUrl`, `zipUrl`, `spriteImageUrl` and the sprite URL carry `?tt=`. The web (cookie) and
  Windows (host header) add no token. `src/api/route.test.ts` covers the URL building.
- `SHELL_MIN` is 2 in `shells/tizen/assemble.mjs`: a TV without the device key is told to reinstall instead of failing with 401s.

## Hidden files (client)
- Settings shows **Hidden files** / **Change hidden PIN** rows when `GET /api/hidden/state` says `available`. Unlock → `hiddenSession.start(token)`
  (sets `setHiddenToken`, loads `/api/hidden/roots`) → `app.openHidden()` mounts `HiddenPage` in `.app-stage` instead of the tabs.
- While a token is set, `api/route.ts` sends `X-Route-Hidden` on every call and `ht=` on every media URL (`media()`), and reports 401/404 of
  calls that carried it (`onHiddenProblem`): the session then asks `/api/hidden/state` and locks when the server forgot the token.
- Lock (any reason) → `audio.close()` if the queue has hidden files, `uploads.drop(hidden)`, token dropped, in-memory prefs cleared,
  `POST /api/hidden/lock`; `app.tsx` closes the page (Settings) and toasts the reason.
- Privacy rules: no `addRecent` for hidden files (and `store.ts` strips hidden paths on load/save as a backstop), folder prefs of hidden paths in
  memory only, `sw.js` never handles a URL with `ht=`, the Media Session title is "Route". Browser history gets one state-only entry for the page
  (no paths). The move/copy picker inside the page offers hidden and normal roots (`AppCtx.pickRoots`). TV: read-only there too.

## Smart Hub Preview (transit-ui 0.6.0)
- `Preview.cs` (`RoutePreview`): `MapTransitPreview` at `/tv/preview.json` ("Continue watching" from `Store.AllResume()`, every user, newest first, <= 20, no hidden root /
  missing file / non-video) and `/tv/preview/img?path=` (`Thumbs.Get(..., preview: true)`: 444x250 cover crop, cached). Hidden roots are skipped by name AND 404 through the guard.
- Client: `files/deeplink.ts` (`playPath`, `openPlayLink`) + the `onDeepLink` effect in `ui/app.tsx`: a tile click opens the file's folder in Files, then the player (which resumes by itself).
  Build the TV package with `TRANSIT_PREVIEW_URL=http://<pc-ip>:7338/tv/preview.json` (README, Samsung TV). Real-TV display of sideloaded previews is unverified.

## Constraints
- Tizen 5.0 = Chromium 63: build target es2017 for the Tizen bundle, no optional chaining/nullish in shipped code
  (Vite/esbuild transpiles), no `ResizeObserver`, no CSS `gap` on flex, no `aspect-ratio`.
- D-pad navigation via `src/ui/focus.ts`. Every screen must be usable with arrows + Enter + Back; touch first on phone and tablet.
- The client only ever talks to the Route server origin.
- Servers run only in Docker; the Windows app is a thin client. Local listeners bind 127.0.0.1 only.
- File names, paths and URLs get `.no-liga` (Fira Code ligatures off).

## Design system (transit-ui)
- `client/src/ui/transit/` is a vendored copy of the shared transit-ui design system (tokens, Fira Code, base components, `Nav`, `focus-shell`,
  icons, `auth/` PIN gate, `shell/` TV shell), as are the app icons in `client/public/` (favicon.*, mark.svg, icons/), `shells/tizen/icon.png`,
  `windows/Route.Windows/` (route.ico, tray*) and `server/Route.Server/Transit/`. **Never edit them**: change transit-ui, then
  `node ../transit-ui/sync.mjs route`; `npm run transit:verify` (and the Docker build) fails on drift. Also synced and never edited:
  `client/shells/tizen/{boot.js,wgt.mjs,assemble-shell.mjs}`.
- Route's theme is Orchid accent + Plum nav (`#5e2a55`) on Raisin neutrals (`--bg #241d22`), synced as `accent.css`; the nav brand glyph is `brand-route`.
  `index.html` theme-color and the manifest use the same values.
- CSS order (`main.tsx`): transit fonts, tokens, accent, base, nav, then `ui/styles.css`. Surfaces are solid (no blur / glow / gradients).
  Use the tokens (`--s*`, `--fs-*`, `--r-*`, `--z-*`, `--dur-*`); 1rem = 16px at 1920 wide and on the TV.
- Shell: transit `<Nav>` in `Main` (`app.tsx`), tabs in `ui/tabs.ts` (Files, Recent, Search, Settings), screens in `.app-stage`.

## TV shell (transit-ui `tvshell`: self-update + remote log)
- The Tizen app (id `RouteTv001.Route`: keep it; a Tizen package id must be exactly 10 alphanumeric chars) is a loader (`shells/tizen/boot.js`, ES5) + a bundled UI. The server serves the current UI at
  `/tv/` (`dist-tizen/tv`, copied into the image); the TV checks `/tv/manifest.json` and updates itself. `npm run wgt` writes the unsigned
  `dist-tizen/Route.wgt` for Apps2Samsung; `package.mjs` needs Tizen Studio.
- `src/app-config.json` (+ `app-config.ts`, imported first in `main.tsx`): id / name / storagePrefix / wgtName. `dbName` and `stateKey` default
  to `route-ui` / `route.shell`: **never change them** once a TV has the app (`app-config.test.ts` pins them).
- `markReady()` runs on App mount; `ui/update.tsx` wraps the shared update UI (`UpdateHost` in `Main`, `TvAppPanel` in Settings > About).
  Debug on the TV: `docker logs route | grep tvlog`.

## Commands
- client: `cd client && npm ci && npm run transit:verify && npm run typecheck && npm test && npm run build && npm run build:tizen`
  (`npm run dev` for Vite; `?mock=1` runs against `src/mock`).
- server: `dotnet test server/Route.slnx` (ffmpeg tests skip without ffmpeg on PATH; symlink tests skip when the OS refuses symlinks).
  AOT publish: `dotnet publish server/Route.Server -c Release -r linux-musl-x64` (in Docker; no trim/AOT warnings).
- Images: full `docker build -f docker/Dockerfile --build-arg ROUTE_COMMIT=$(git rev-parse --short HEAD) .` (the image has no `.git`; without
  the arg About shows `dev`); server only `--target server-only -t route-server .`. `docker/Dockerfile.dockerignore` keeps node_modules/bin/obj/dist out.
- E2E (throwaway containers on 127.0.0.1 only): start the image with `-p 127.0.0.1:7399:7338 -v <tmp>/roots:/roots -v <tmp>/data:/data
  -e ROUTE_ROOTS="Videos=/roots/Videos;Pictures=/roots/Pictures"`, then run `docker/e2e.sh` in a helper container sharing its network:
  `docker run --rm --network container:<server> --user root --entrypoint sh -v <tmp>/roots:/roots -v $PWD/docker/e2e.sh:/e2e.sh:ro <image> /e2e.sh`
  (72 checks). For the PIN gate add `-e TRANSIT_SECRET=... -e TRANSIT_DEVICE_KEY=... -v <tmp>/transit:/transit` and create a user with the CLI.
  Never touch a live compose stack.
