# Route

<p align="center"><img src="client/public/icons/icon-192.png" width="96" alt=""></p>

[![License: MIT](https://img.shields.io/badge/license-MIT-blue)](LICENSE)
![Platforms](https://img.shields.io/badge/platforms-web%20%7C%20Windows%20%7C%20Samsung%20TV-informational)
![Docker](https://img.shields.io/badge/server-Docker-2496ED)
![.NET 11](https://img.shields.io/badge/.NET-11-512BD4)

<p align="center"><img src="docs/screenshots/desktop-grid.webp" alt="Route on the desktop: a folder of photos as a grid" width="760"></p>

A self-hosted file manager and media player for the phone, the PC and a Samsung TV. Route shows the folders you give it (videos, pictures, downloads, documents), opens what is in them, and lets you move, rename, upload, trim and clean up, with a trash that keeps mistakes recoverable.

It works on raw files: there is no library and no metadata scraping. One small server in Docker serves the same web app to every device.

**[What you get](#what-you-get) · [How it looks](#how-it-looks) · [Install](#install) · [Configuration](#configuration) · [Using it](#using-it) · [How it works](#how-it-works) · [Troubleshooting](#troubleshooting) · [Development](#development) · [Status and limits](#status-and-limits)**

The API contract is in [`docs/api.md`](docs/api.md).

## What you get

- **Raw files, no library.** Browse folders as they are. Sort, search, and pick a grid or list view per folder.
- **Opens what you have.** Images with zoom and swipe, text (editable), PDF, audio with a queue, and video with a full player: resume, seek thumbnails, gestures, audio track choice. Videos the browser cannot play (mkv, AC-3) are remuxed on the fly.
- **Manages them too.** Upload (chunked, resumable), move, copy, rename, zip download, trim a video, rotate a photo or video. Deleted items go to a trash for 30 days.
- **Sources.** Any number of folders, each optionally read-only or hidden.
- **Hidden sources.** A source marked `hidden` disappears from every list. It opens only from Settings behind a second, per-user PIN, and locks again when you leave, switch apps or stop using it for 5 minutes.
- **One sign-in for the family of apps.** A PIN gate shared with Terminal, Tube and Line (see [The transit family](#the-transit-family)).
- **Phone first.** Touch on phones and tablets, mouse and keyboard on the PC, the remote (arrows, Enter, Back) on the TV.

## How it looks

Route is phone first, so the phone views come first. The pictures show a real folder of photos and game clips.

<p>
  <img src="docs/screenshots/phone-folders.webp" alt="Phone: the sources" width="19%">
  <img src="docs/screenshots/phone-list.webp" alt="Phone: a folder with video thumbnails" width="19%">
  <img src="docs/screenshots/phone-grid.webp" alt="Phone: grid view" width="19%">
  <img src="docs/screenshots/phone-player.webp" alt="Phone: the video player" width="19%">
  <img src="docs/screenshots/phone-image.webp" alt="Phone: the image viewer" width="19%">
</p>

On the desktop the same app has a side rail and denser grids:

<p>
  <img src="docs/screenshots/desktop-list.webp" alt="Desktop: list view" width="49%">
  <img src="docs/screenshots/desktop-player.webp" alt="Desktop: the video player" width="49%">
</p>

Settings (account, trash, view, server, about, hidden files):

<p><img src="docs/screenshots/phone-settings.webp" alt="Phone: Settings" width="24%"></p>

## Requirements

- Docker with Compose, on a machine that can reach your folders. The Dockerfile builds the web app and the server, so no local Node or .NET is needed for the server.
- Optional clients: a Samsung TV with Tizen 5.0 or newer, and Windows 10 or 11 with the WebView2 runtime.
- Building the TV package needs Node.js 22. Building the Windows app needs the .NET 11 SDK.

## Install

### Server (Docker)

A prebuilt image is published to the GitHub Container Registry as `ghcr.io/lucaslobasso/route` (`latest` follows `main`, version tags follow releases; linux/amd64). In a folder for the deployment, add a `compose.yaml` and a `.env`.

`compose.yaml`:

```yaml
services:
  route:
    image: ghcr.io/lucaslobasso/route:latest
    # Or build from source instead (git clone https://github.com/lucaslobasso/route.git next to this file):
    # build:
    #   context: ./route
    #   dockerfile: docker/Dockerfile
    #   args:
    #     ROUTE_COMMIT: ${ROUTE_COMMIT:-dev}   # shown in Settings > About
    restart: unless-stopped
    ports:
      - "7338:7338"
    environment:
      # Name=/container/path[:ro][:hidden], separated by ;  (see "Sources" below)
      ROUTE_ROOTS: >
        Videos=/roots/Videos;
        Pictures=/roots/Pictures;
        NAS Videos=/roots/NAS Videos:ro;
        Internal=/roots/Internal:hidden;
      TRANSIT_SECRET: ${TRANSIT_SECRET:-}
      TRANSIT_DEVICE_KEY: ${TRANSIT_DEVICE_KEY:-}
    volumes:
      - /srv/videos:/roots/Videos
      - /srv/pictures:/roots/Pictures
      - /mnt/nas/videos:/roots/NAS Videos
      - /srv/private:/roots/Internal
      - route-data:/data        # database, thumbnails, upload staging
      - transit:/transit        # users file, shared with the other transit apps
    # user: "1000:1000"         # uncomment so writes land as your host user

volumes:
  route-data:
  transit:
```

`.env` (leave both empty to run without a PIN, on a trusted network only):

```bash
# Any long random string. The same value in every transit app.
TRANSIT_SECRET=change-me-to-a-long-random-string
# Any long random string. Lets the TV and the Windows app skip the PIN screen.
TRANSIT_DEVICE_KEY=change-me-too
```

Start it and open `http://<your-host>:7338`:

```bash
docker compose up -d route
```

Without Compose, the same thing as one command:

```bash
docker run -d --name route -p 7338:7338 \
  -e ROUTE_ROOTS="Videos=/roots/Videos;Pictures=/roots/Pictures" \
  -v /srv/videos:/roots/Videos -v /srv/pictures:/roots/Pictures \
  -v route-data:/data -v transit:/transit ghcr.io/lucaslobasso/route:latest
```

To build the image yourself (any architecture), from a clone of this repo:

```bash
docker build -f docker/Dockerfile --build-arg ROUTE_COMMIT=$(git rev-parse --short HEAD) -t route .
```

#### Sources

A source is one folder mounted into the container plus one `ROUTE_ROOTS` entry that names it. Any number of sources works.

- **Entry form:** `Name=/container/path`, optionally followed by flags: `Name=/container/path:ro:hidden`. Entries are separated by `;`.
- **Names** are what the app shows. They may contain spaces (`NAS Videos`), but not `/ \ : ; =`, and they must be unique ignoring case. `.route-trash` is reserved.
- **Paths** are paths inside the container and must be absolute.
- **Flags**, in any order: `ro` (read-only), `hidden` (see [Hidden files](#hidden-files)), `rw` (writable, the default).
- **Spacing** around entries, names, paths and flags is trimmed, and empty entries (a trailing `;`) are ignored. That is why the folded YAML block (`>`) in the example works: it turns line breaks into spaces.

To add a normal source, add a `Name=/roots/Name` entry and a matching volume. To add a hidden source, do the same with `:hidden` at the end of the entry (`Internal` in the example). Then run `docker compose up -d route` again. At startup the server logs every source; one whose folder is missing is marked `(missing)` and shows as empty.

Writes to a source need the mounted folder to be writable for the container user (`route`), or set `user:` in Compose to the owner of the folders.

#### First user

The PIN gate is on once `TRANSIT_SECRET` is set and there is at least one user. Create the first user from the host (the PIN is read from stdin, 4 to 8 digits):

```bash
printf '1234\n' | docker exec -i route /app/route-server --transit-set-pin alex
```

Or open **Settings > Account** while there are no users and add one there. The same users and PINs work in the other transit apps when they share the `/transit` volume.

### Samsung TV

Route is not in the Samsung store. You sideload it once; after that it updates itself from your Route server.

1. Put the TV in Developer Mode: open **Apps**, type `12345` on the remote, turn **Developer mode** on, enter the IP address of the PC that will run Apps2Samsung as the host PC, then restart the TV.
2. Build the package with the server's device key inside it (the key is never in the public update bundle):

   ```bash
   cd client
   npm ci
   TRANSIT_DEVICE_KEY=<the key> npm run wgt     # writes dist-tizen/Route.wgt (unsigned)
   ```

3. Open [Apps2Samsung](https://github.com/Apps2Samsung/Apps2Samsung), pick the TV, choose a custom `.wgt` and select `client/dist-tizen/Route.wgt`. Keep the default certificate and install.
4. Open Route on the TV and enter the address of your server (host and port, for example `192.168.1.20:7338`).

**Home bar preview (optional).** With the TV's focus on Route in the Smart Hub bar, the TV can show "Continue watching" tiles: the videos you started and did not finish (every user's resume points, newest first, up to 20, with "12 min left"). A click opens the folder and the video at the saved position. Hidden sources never appear. Build the package with the preview URL (your PC's LAN address; the device key is added as `?k=` automatically):

```bash
TRANSIT_DEVICE_KEY=<the key> TRANSIT_PREVIEW_URL=http://<pc-ip>:7338/tv/preview.json npm run wgt
```

The TV fetches that JSON about every 10 minutes; tile images come from `/tv/preview/img`. Samsung documents Smart Hub Preview for 2016-2021 TVs, and whether a sideloaded app shows the tiles is not confirmed. Without `TRANSIT_PREVIEW_URL` the package has no preview and nothing changes.

The whole interface works with the remote (arrows, Enter, Back). The TV sends a short-lived media token with thumbnails and video, so the PIN stays on.

Signing with your own Tizen Studio certificate, setup and debugging are in [`client/shells/tizen/README.md`](client/shells/tizen/README.md).

### Windows app

A small WebView2 window that shows the Route server. It never starts a server: Docker runs it.

```powershell
pwsh windows/publish.ps1                          # builds dist-windows\Route and a zip (needs the .NET 11 SDK)
pwsh windows/install.ps1 -DeviceKey <the key>     # installs to %LOCALAPPDATA%\Programs\Route with a Start menu shortcut
```

`-DeviceKey` is the server's `TRANSIT_DEVICE_KEY` value. With it the window skips the PIN screen. Leave `-DeviceKey` out and the script uses the `TRANSIT_DEVICE_KEY` environment variable, or reads it from a `.env` file you name with `-EnvFile <path>`. Other switches: `-DesktopShortcut` and `-Uninstall`.

The server address and the optional device key are in `route.json` next to `Route.exe`. The default is `http://localhost:7338`. When the server does not answer, the window shows the reason and a **Retry** button.

### Browser, phone and PWA

Open `http://<your-host>:7338` in a current browser and sign in with your PIN. On a phone, use **Add to Home screen** (or **Install**) to get it as an app. Browsers only allow installing a PWA from `https://` or `localhost`, so put a reverse proxy with TLS in front of Route if you want that.

## Configuration

These are the environment variables of the server container.

| Variable | Default | Meaning |
| --- | --- | --- |
| `ROUTE_ROOTS` | `Videos=/roots/Videos;Pictures=/roots/Pictures;Downloads=/roots/Downloads;Documents=/roots/Documents` (set by the image) | The sources: `Name=/container/path[:flags]`, semicolon-separated. Flags `ro`, `rw`, `hidden`, in any order. See [Sources](#sources). |
| `ROUTE_DATA` | `/data` in the image, `./data` outside a container | SQLite database (`route.db`), thumbnails, seek sprites, upload staging. |
| `ROUTE_PORT` | `7338` | Listening port. |
| `ROUTE_BIND` | `0.0.0.0` in a container, `127.0.0.1` outside | Address to bind. Ignored when `ASPNETCORE_URLS` is set. |
| `ROUTE_CORS_ORIGINS` | empty | Extra browser origins allowed to call the API, `;`-separated. `file://`, `null` and loopback origins are always allowed. |
| `ROUTE_WEB_ROOT` | `/app/wwwroot` in the image | Folder with the built web app. |
| `ROUTE_FFMPEG` | `ffmpeg` | ffmpeg executable (on `PATH` in the image). |
| `ROUTE_FFPROBE` | `ffprobe` | ffprobe executable (on `PATH` in the image). |
| `TRANSIT_SECRET` | unset | Turns the PIN gate on (a user is needed too). The same value in every transit app. |
| `TRANSIT_DEVICE_KEY` | unset | The key the TV and the Windows app send to skip the PIN screen. |
| `TRANSIT_USERS` | `/transit/users.json` | The users file, shared by the transit apps. |

The image declares two volumes, `/data` and `/transit`, and exposes port 7338.

## Using it

- **Files** shows your sources. Open a folder to browse. Pick grid or list, sort, and select several items to move, copy, zip or delete them.
- **Recent** lists what you opened lately and where video and audio left off.
- **Search** looks through all visible sources.
- **Upload** from the Files screen. Large files go in chunks and resume after a dropped connection.
- **Trash.** Deleting, and overwriting by a move, copy, restore or upload, put the old item in the trash for 30 days. It lives in `.route-trash` inside each source.
- **Video.** Drag along the bar for seek thumbnails, use the gestures, and pick an audio track. Trim and rotate write a new file and send the original to the trash.
- **Settings** has the account and users, hidden files, and About (with the TV app update controls).

### Sign-in

Five wrong PINs lock that name for a minute. **Settings > Account** also signs you out and manages the other users.

### Hidden files

A source with the `hidden` flag never shows in Files, Search, Recent or the trash, and the API answers as if it did not exist. To open it:

1. **Settings > Hidden files.** The first time, choose a hidden PIN (4 to 8 digits, entered twice). Each user has their own, separate from the sign-in PIN. On the TV and in the Windows app, pick the user first.
2. The **Hidden** page shows the hidden sources with the usual browser, viewers and players. Move and copy can also target normal folders.
3. It locks again when you leave the page, when the app goes to the background, after 5 minutes without use (a playing video counts as use), or with **Lock**. A server restart locks it too.

Five wrong hidden PINs lock that user out for a minute. **Settings > Change hidden PIN** needs the current one. Nothing from a hidden source is kept on the device: no Recent entries, no saved positions or folder settings in the browser, no offline cache, and the lock screen player says "Route" instead of the file name.

## How it works

```
 Browser / phone (PWA) ─┐
 Windows app ───────────┼──> Route server (port 7338) ──> sources: /roots/Videos, /roots/Pictures, ...
 Samsung TV ────────────┘     serves the web app, the API,
                              thumbnails, streams (ffmpeg), trash and resume points (SQLite)
```

- **One origin.** Every client talks only to the Route server: the web app and `/api/*`.
- **Sources.** The server only sees the folders listed in `ROUTE_ROOTS`. Every client path goes through one guard that resolves links and refuses anything outside a source.
- **Server:** a small .NET 11 Native AOT minimal API with SQLite and ffmpeg. **Client:** TypeScript and Preact, one codebase for the browser, Windows and the TV.
- **TV updates.** The installed TV app is a small loader plus a copy of the interface. The server image also carries the current TV interface (served at `/tv/`). After you deploy a new image the TV shows **Update available**, or use **Settings > About > TV app > Check for updates**. Reinstall with Apps2Samsung only when the app says **A new TV app is needed**.

## Troubleshooting

- **Every call fails with 401.** The PIN gate is on and you have no session. Sign in, or give the TV and the Windows app the right `TRANSIT_DEVICE_KEY`.
- **A source is empty.** Check the startup log (`docker logs route`): a source whose folder is missing is marked `(missing)`. Check that the mount path exists on the host.
- **Writes fail.** The mounted folder is not writable for the container user. Set `user:` in Compose to the folder's owner, or fix the permissions. A source with `:ro` is read-only on purpose.
- **A video does not play.** Remuxing, thumbnails and seek previews need ffmpeg. It is in the image; outside Docker, install ffmpeg and ffprobe or set `ROUTE_FFMPEG` and `ROUTE_FFPROBE`.
- **The TV sends its errors to the server log:** `docker logs route | grep tvlog`.
- **A TV update does not start.** The app restarts on the previous version and says so. **Settings > About > TV app > Use bundled version** drops downloaded updates.
- **The Windows app cannot reach the server.** Check `server` in `route.json` next to `Route.exe`, then press **Retry**.

## Update

```bash
docker compose pull route && docker compose up -d route
```

Built from source instead: `cd route && git pull && cd .. && docker compose up -d --build route`.

Your data (`route-data`, `transit`) stays. TVs update themselves. For the Windows app, run `publish.ps1` and `install.ps1` again (an existing `route.json` is kept).

## Uninstall

```bash
docker compose down            # add -v to also delete the database and the users file
```

Your files are never touched. On Windows: `pwsh windows/install.ps1 -Uninstall`. On the TV, remove the app from the Apps screen.

## Development

Client (Node.js 22, in `client/`):

```bash
npm ci
npm run dev             # Vite on http://127.0.0.1:5173; add ?mock=1 for an in-memory fake server
npm test                # unit tests (Vitest)
npm run typecheck
npm run build           # web build into dist/
npm run build:tizen     # TV build into dist-tizen/, with the Chromium 63 compatibility guard
npm run transit:verify  # check the vendored transit-ui copy (design system, icons, auth) is unchanged
```

Server (.NET 11 SDK): `dotnet test server/Route.slnx`. Tests that need ffmpeg skip without it on `PATH`. Windows app: `dotnet build windows/Route.Windows`.

[`CLAUDE.md`](CLAUDE.md) lists the conventions and the constraints the code follows. The files synced from transit-ui (design system, icons, PIN gate, TV shell) are never edited here.

### Project layout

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
docs/                   API contract (api.md)
```

## Status and limits

- **Early version, v0.2.0.** Unit and API tests, a Docker API E2E (72 checks) and a headless Chromium run (sign-in, browsing, image, remuxed video, Settings) cover it.
- **Not run on a real TV.** The Tizen app builds and passes an automated Chromium 63 syntax check. Expect rough edges.
- **Video needs ffmpeg** (in the image) for thumbnails, remuxing, trimming and seek previews.
- **Docker image: amd64 verified.** The arm64 build is untested.
- **Registry image is amd64 only.** On arm64, build it from the repo.

## The transit family

Four self-hosted apps that share one look ([transit-ui](https://github.com/lucaslobasso/transit-ui)), one PIN gate and the same
clients: a Samsung TV (Tizen) app, a Windows app and the browser.

| App | What it plays | Port |
| --- | --- | --- |
| [Terminal](https://github.com/lucaslobasso/terminal) | Series, anime and movies from Jellyfin | 7335 |
| [Tube](https://github.com/lucaslobasso/tube) | YouTube Music | 7336 |
| [Line](https://github.com/lucaslobasso/line) | Manga (Suwayomi sources) and PDF/EPUB/CBZ books | 7337 |
| [Route](https://github.com/lucaslobasso/route) | Your own folders: raw files and a player | 7338 |

## License

MIT, see [LICENSE](LICENSE). Bundles Fira Code (SIL Open Font License 1.1, see `client/src/ui/transit/fonts/OFL.txt`).
