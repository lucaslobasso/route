# Route

A self-hosted file manager and media player for the phone, the PC and a Samsung TV. Route shows the folders you give it (videos, pictures, downloads, documents), opens what is in them, and lets you move, rename, upload, trim and clean up, with a trash that keeps mistakes recoverable.

- **For people who run their own stack.** You already use Docker, and you want your files in a good interface without a cloud.
- **Raw files, no library.** Browse folders as they are. Sort, search, and pick a grid or list view per folder.
- **Opens what you have.** Images with zoom and swipe, text (editable), PDF, audio with a queue, and video with a full player: resume, seek thumbnails, gestures, audio track choice. Videos the browser cannot play (mkv, AC-3) are remuxed on the fly.
- **Manages them too.** Upload (chunked, resumable), move, copy, rename, zip download, trim a video, rotate a photo or video. Deleted items go to a trash for 30 days.
- **One sign-in for the family of apps.** A PIN gate shared with Terminal, Tube and Line.
- **Hidden sources.** Mark a source `hidden` and it disappears from every list; it opens only from Settings behind a second, per-user PIN, and locks again when you leave, switch apps or stop using it for 5 minutes.

> **Status: early version (v0.1.0).** Unit tests cover the logic and a headless browser run covers the sign-in, browsing and playback against the Docker image. The TV app builds but has not been run on a real TV. See [Status and limits](#status-and-limits).

**[How it works](#how-it-works) · [Quick start](#quick-start) · [Sources](#sources) · [Sign-in](#sign-in) · [Hidden files](#hidden-files) · [Windows client](#windows-client) · [Samsung TV](#samsung-tv) · [Development](#development) · [Layout](#project-layout) · [Status and limits](#status-and-limits)**

The API contract is in [`docs/api.md`](docs/api.md).

## How it works

```
 Browser / phone (PWA) ─┐
 Windows client ────────┼──> Route server (port 7338) ──> roots: /roots/Videos, /roots/Pictures, ...
 Samsung TV ────────────┘     serves the web app, the API,
                              thumbnails, streams (ffmpeg), trash and resume points (SQLite)
```

- **One origin.** Every client talks only to the Route server: the web app and `/api/*`.
- **Roots.** The server only sees the folders listed in `ROUTE_ROOTS` (`Name=/path[:ro][:hidden]`). Every client path goes through one guard that resolves links and refuses anything outside a root.
- **Server:** a small .NET 11 Native AOT minimal API with SQLite and ffmpeg. **Client:** TypeScript and Preact, one codebase for the browser, Windows and the TV.

## Quick start

Route runs in Docker. In the `personal-arr` stack it is the `route` service; standalone:

```bash
docker build -f docker/Dockerfile --build-arg ROUTE_COMMIT=$(git rev-parse --short HEAD) -t route .
docker run -d --name route -p 7338:7338 \
  -e ROUTE_ROOTS="Videos=/roots/Videos;Pictures=/roots/Pictures" \
  -v /path/to/videos:/roots/Videos -v /path/to/pictures:/roots/Pictures \
  -v route-data:/data -v transit:/transit route
```

Open `http://<your-host>:7338`. Settings (environment of the container):

| Variable | Default | Meaning |
| --- | --- | --- |
| `ROUTE_ROOTS` | the four standard folders under `/roots` | `Name=/container/path[:flags]`, semicolon-separated. Flags in any order: `:ro` read-only, `:hidden` hidden source. See [Sources](#sources). |
| `ROUTE_DATA` | `/data` | SQLite database, thumbnails, sprites, upload staging. |
| `ROUTE_PORT` | `7338` | Listening port. |
| `ROUTE_BIND` | loopback; `0.0.0.0` in a container | Address to bind. |
| `ROUTE_CORS_ORIGINS` | empty | Extra browser origins allowed to call the API, `;`-separated. |
| `TRANSIT_SECRET` | unset | Turns the PIN gate on (see below). The same value in every transit app. |
| `TRANSIT_DEVICE_KEY` | unset | The key the TV and Windows app send to skip the PIN screen. |
| `TRANSIT_USERS` | `/transit/users.json` | The users file, shared by the transit apps. |

Writes to a root need the bind mount to be writable for the container user. Outside a container the server binds `127.0.0.1` only.

## Sources

Every source is one folder mounted into the container plus one `ROUTE_ROOTS` entry naming it. Any number of sources works. Names may contain spaces (`NAS Videos`), but not `/ \ : ; =`. Flags go after the path, in any order: `ro` (read-only) and `hidden` (see [Hidden files](#hidden-files)).

In the `personal-arr` stack, Route's sources live in the gitignored `compose.override.yaml`. To add a normal source and a hidden one:

```yaml
services:
  route:
    environment:
      ROUTE_ROOTS: >
        Videos=/roots/Videos;
        NAS Videos=/roots/NAS Videos:ro;
        Internal=/roots/Internal:hidden;
    volumes:
      - D:/Videos:/roots/Videos
      - "//nas/videos:/roots/NAS Videos"
      - D:/Private:/roots/Internal
```

The folded block (`>`) turns the line breaks into spaces; Route trims the spaces around each entry and ignores the trailing `;`. Then `docker compose up -d route`. A source whose folder is missing shows as empty and is logged at startup.

## Sign-in

Route uses the shared transit PIN gate. It is off until the server has `TRANSIT_SECRET` and at least one user. Create the first user from the host (the PIN is read from stdin):

```bash
printf '1234\n' | docker exec -i route /app/route-server --transit-set-pin kai
```

Or open **Settings > Account** while there are no users and add one there. The same users and PINs work in Terminal, Tube and Line when they share `/transit`. Five wrong PINs lock that name for a minute. **Settings > Account** also signs you out and manages the other users.

## Hidden files

A source with the `hidden` flag never shows in Files, Search, Recent or the trash, and the API answers as if it did not exist. To open it:

1. **Settings > Hidden files.** The first time, choose a hidden PIN (4 to 8 digits, entered twice). Each user has their own, separate from the sign-in PIN. On the TV and in the Windows app, pick the user first.
2. The **Hidden** page shows the hidden sources with the usual browser, viewers and players. Move and copy can also target normal folders.
3. It locks again when you leave the page, when the app goes to the background, after 5 minutes without use (a playing video counts as use), or with **Lock**. A server restart locks it too.

Five wrong hidden PINs lock that user out for a minute. **Settings > Change hidden PIN** needs the current one. Nothing from a hidden source is kept on the device: no Recent entries, no saved positions or folder settings in the browser, no offline cache, and the lock screen player says "Route" instead of the file name.

## Windows client

A small WebView2 window that shows the Route server. It never starts a server: Docker runs it.

```powershell
pwsh windows/publish.ps1                          # builds dist-windows\Route and a zip (needs the .NET 11 SDK)
pwsh windows/install.ps1 -DeviceKey <the key>     # installs to %LOCALAPPDATA%\Programs\Route with a Start menu shortcut
```

The server address and the optional device key are in `route.json` next to `Route.exe`. With the key the window skips the PIN screen. When the server does not answer, the window shows the reason and a **Retry** button.

## Samsung TV

Route is not in the Samsung store. You sideload it once; after that it updates itself from your Route server.

**Install (first time)**

1. Put the TV in Developer Mode: open **Apps**, type `12345` on the remote, turn **Developer mode** on, enter the IP address of the PC that will run Apps2Samsung as the host PC, then restart the TV.
2. Build the package with the server's device key inside it (the key is never in the public update bundle):

   ```bash
   cd client
   npm install
   TRANSIT_DEVICE_KEY=<the key> npm run wgt     # writes dist-tizen/Route.wgt (unsigned)
   ```

3. Open [Apps2Samsung](https://github.com/Apps2Samsung/Apps2Samsung), pick the TV, choose a custom `.wgt` and select `client/dist-tizen/Route.wgt`. Keep the default certificate and install.
4. Open Route on the TV and enter the address of your server (host and port, for example `192.168.1.10:7338`).

The whole interface works with the remote (arrows, Enter, Back). The TV sends a short-lived media token with thumbnails and video, so the PIN stays on.

**Updates**

The installed app is a small loader plus a copy of the interface. The server image also carries the current TV interface (served at `/tv/`). After you deploy a new image the TV shows **Update available**, or use **Settings > About > TV app > Check for updates**. Reinstall with Apps2Samsung only when the app says **A new TV app is needed**.

**Troubleshooting**

- The TV sends its errors to the server log: `docker logs route | grep tvlog`.
- If an update does not start, the app restarts on the previous version and says so. **Settings > About > TV app > Use bundled version** drops downloaded updates.
- Signing with your own Tizen Studio certificate, setup and debugging are in [`client/shells/tizen/README.md`](client/shells/tizen/README.md).

This has not been tried on a real TV yet. Expect rough edges.

## Development

Client (Node.js, in `client/`):

```bash
npm install
npm run dev             # Vite on http://127.0.0.1:5173; add ?mock=1 for an in-memory fake server
npm test                # unit tests (Vitest)
npm run typecheck
npm run build           # web build into dist/
npm run build:tizen     # TV build into dist-tizen/, with the Chromium 63 compatibility guard
npm run transit:verify  # check the vendored transit-ui copy (design system, icons, auth) is unchanged
```

Server (.NET 11 SDK): `dotnet test server/Route.slnx`. Windows client: `dotnet build windows/Route.Windows`.

[`CLAUDE.md`](CLAUDE.md) lists the conventions and the constraints the code follows.

## Project layout

```
client/                 TypeScript + Preact + Vite
  src/api/              API client (device header, media token)
  src/files/            browsing logic: kinds, sort, selection, conflicts, trash, uploads
  src/player/video/     the video player
  src/viewers/          image, text and PDF viewers
  src/ui/               app shell, focus navigation, screens, shared transit-ui copy (ui/transit)
  shells/tizen/         Samsung TV packaging (own README)
server/                 Route.Server (.NET 11 Native AOT, SQLite, ffmpeg) and its tests
windows/                Route.Windows: WebView2 client only, plus publish and install scripts
docker/                 Dockerfile (client + server in one image) and the API E2E script
docs/                   API contract
```

## Status and limits

- **Early version, v0.1.0.** Unit and API tests, a Docker API E2E (72 checks) and a headless Chromium run (sign-in, browsing, image, remuxed video, Settings) cover it.
- **Not run on a real TV.** The Tizen app builds and passes an automated Chromium 63 syntax check.
- **Video needs ffmpeg** (in the image) for thumbnails, remuxing, trimming and seek previews.
- **Docker image: amd64 verified.** The arm64 build is untested.
