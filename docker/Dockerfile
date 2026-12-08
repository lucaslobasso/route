# syntax=docker/dockerfile:1
# Build context: the repository root.
#   full image:   docker build -f docker/Dockerfile --build-arg ROUTE_COMMIT=$(git rev-parse --short HEAD) -t route .
#   server only:  docker build -f docker/Dockerfile --target server-only -t route-server .   (no client build; for API E2E)

# 1. Web client: client/dist (browser + Windows app) and client/dist-tizen/tv (the TV's in-app update bundle)
FROM node:22-alpine AS web
WORKDIR /src/client
COPY client/package.json client/package-lock.json ./
RUN npm ci
COPY client/ ./
# transit:verify also checks the synced files outside client/ (hash list in client/src/ui/transit/transit.json):
# the server's TransitAuth.cs and the Windows app's icons.
COPY server/Route.Server/Transit/ /src/server/Route.Server/Transit/
COPY windows/Route.Windows/route.ico windows/Route.Windows/tray.ico windows/Route.Windows/tray-16.png windows/Route.Windows/tray-20.png windows/Route.Windows/tray-24.png windows/Route.Windows/tray-32.png /src/windows/Route.Windows/
# The build has no .git: pass the short commit hash so Settings > About shows it (client/build-info.ts); unset shows "dev".
ARG ROUTE_COMMIT=
ENV ROUTE_COMMIT=$ROUTE_COMMIT
RUN npm run transit:verify && npm run build && npm run build:tizen

# 2. Server, Native AOT (musl)
FROM mcr.microsoft.com/dotnet/sdk:11.0-alpine AS server
RUN apk add --no-cache clang build-base zlib-dev
ARG TARGETARCH
WORKDIR /src
COPY server/ server/
RUN case "$TARGETARCH" in \
      arm64) RID=linux-musl-arm64 ;; \
      *)     RID=linux-musl-x64 ;; \
    esac \
 && dotnet publish server/Route.Server -c Release -r "$RID" -o /out \
 && rm -f /out/*.pdb /out/*.dbg

# 3. Runtime base: Alpine + ffmpeg (8.1 on Alpine 3.24: decodes HEIC/HEIF via the mov demuxer + hevc, AVIF via dav1d)
FROM mcr.microsoft.com/dotnet/runtime-deps:11.0-alpine AS runtime-base
LABEL org.opencontainers.image.source="https://github.com/lucaslobasso/route"
LABEL org.opencontainers.image.description="Route: browse and play the raw files in your folders from a phone, TV or PC"
LABEL org.opencontainers.image.licenses="MIT"
RUN apk add --no-cache ffmpeg \
 && addgroup -S route && adduser -S -G route -H -s /sbin/nologin route \
 && mkdir -p /data /roots /transit && chown route:route /data /roots /transit
WORKDIR /app
# The binary plus the native SQLite library (libe_sqlite3.so) published next to it.
COPY --from=server /out/ ./
# ASPNETCORE_HTTP_PORTS cleared: the server binds ROUTE_BIND:ROUTE_PORT itself (no "overriding HTTP_PORTS" warning).
ENV TRANSIT_USERS=/transit/users.json
ENV ROUTE_PORT=7338 ROUTE_DATA=/data ROUTE_WEB_ROOT=/app/wwwroot ASPNETCORE_HTTP_PORTS= \
    ROUTE_ROOTS="Videos=/roots/Videos;Pictures=/roots/Pictures;Downloads=/roots/Downloads;Documents=/roots/Documents"
# Writes to the roots need the bind mounts to be writable for this user (compose may set `user:` to the host owner).
USER route
VOLUME /data
VOLUME /transit
EXPOSE 7338
HEALTHCHECK --interval=30s --timeout=5s --start-period=5s --retries=3 \
  CMD sh -c 'wget -q -O /dev/null "http://127.0.0.1:${ROUTE_PORT}/healthz"' || exit 1
ENTRYPOINT ["/app/route-server"]

# 4a. Server only (API without the web UI): docker build --target server-only
FROM runtime-base AS server-only

# 4b. Full image (default target)
FROM runtime-base
COPY --from=web /src/client/dist ./wwwroot
# The TV app's in-app update bundle (manifest.json, app.js, app.css), served at /tv/.
COPY --from=web /src/client/dist-tizen/tv ./wwwroot/tv
