#!/bin/sh
# Runs inside a throwaway helper container that shares the server container's network namespace.
# /roots = the server's roots (same bind mount), /out = scratch.
set -u
apk add --no-cache curl jq ffmpeg libheif-tools unzip >/dev/null 2>&1 || apk add --no-cache curl jq ffmpeg unzip >/dev/null
B=http://127.0.0.1:7338
V=/roots/Videos
P=/roots/Pictures
O=/out
mkdir -p $O
PASS=0; FAIL=0
ok()   { PASS=$((PASS+1)); echo "PASS $*"; }
bad()  { FAIL=$((FAIL+1)); echo "FAIL $*"; }
check(){ if [ "$2" = "$3" ]; then ok "$1 ($2)"; else bad "$1: got '$2' want '$3'"; fi; }
q() { jq -rn --arg v "$1" '$v|@uri'; }

echo "== ffmpeg: $(ffmpeg -version | head -1)"
# ---- media ----
F="-hide_banner -loglevel error -y"
ffmpeg $F -f lavfi -i testsrc2=size=640x360:rate=30 -f lavfi -i sine=frequency=440 -t 20 -c:v libx264 -g 30 -pix_fmt yuv420p -c:a aac "$V/h264.mp4"
ffmpeg $F -f lavfi -i testsrc2=size=640x360:rate=25 -f lavfi -i sine=frequency=300 -t 10 -c:v libx264 -pix_fmt yuv420p -c:a libopus "$V/opus.mkv"
ffmpeg $F -f lavfi -i testsrc2=size=640x360:rate=25 -f lavfi -i sine=frequency=300 -t 10 -c:v libx264 -pix_fmt yuv420p -c:a ac3 "$V/ac3.mkv"
ffmpeg $F -f lavfi -i testsrc2=size=640x360:rate=30 -f lavfi -i sine=frequency=500 -t 8 -c:v libx264 -pix_fmt yuv420p -c:a aac /tmp/land.mov
# display rotation 90 clockwise (= -90 counter-clockwise), like a phone held upright
ffmpeg $F -display_rotation -90 -i /tmp/land.mov -c copy "$V/portrait.mov"
ffmpeg $F -f lavfi -i testsrc2=size=800x600 -frames:v 1 "$P/photo.jpg"
ffmpeg $F -f lavfi -i testsrc2=size=300x200 -frames:v 1 "$P/pic.png"
ffmpeg $F -f lavfi -i sine=frequency=600 -t 5 -c:a aac "$V/song.m4a"
HEIC=no
if command -v heif-enc >/dev/null; then heif-enc -q 60 -o "$P/img.heic" "$P/pic.png" >/dev/null 2>&1 && HEIC=yes; fi
echo "== media generated (heic: $HEIC)"
chmod -R a+rwX /roots

# ---- browse ----
check healthz "$(curl -s $B/healthz | jq -r .ffmpeg)" true
check roots "$(curl -s $B/api/roots | jq -r '[.[].name]|join(",")')" "Videos,Pictures"
check ls-root "$(curl -s "$B/api/ls?path=/" | jq -r '.entries|length')" 2
check ls-videos-kind "$(curl -s "$B/api/ls?path=/Videos" | jq -r '.entries[]|select(.name=="opus.mkv")|.kind')" video
check search "$(curl -s "$B/api/search?path=/&q=PORTRAIT" | jq -r '.entries[0].path')" /Videos/portrait.mov
check traversal "$(curl -s -o /dev/null -w '%{http_code}' "$B/api/ls?path=$(q /Videos/../..)")" 400

# ---- file ----
H=$(curl -s -D - -o $O/r.bin -r 100-199 "$B/api/file?path=$(q /Videos/h264.mp4)")
check range-status "$(echo "$H" | head -1 | tr -d '\r' | cut -d' ' -f2)" 206
check range-len "$(stat -c %s $O/r.bin)" 100
check range-match "$(dd if=$V/h264.mp4 bs=1 skip=100 count=100 2>/dev/null | md5sum | cut -c1-32)" "$(md5sum < $O/r.bin | cut -c1-32)"
check ctype-mkv "$(curl -s -o /dev/null -w '%{content_type}' "$B/api/file?path=$(q /Videos/opus.mkv)")" video/x-matroska
check ctype-mov "$(curl -s -o /dev/null -w '%{content_type}' "$B/api/file?path=$(q /Videos/portrait.mov)")" video/quicktime
check ctype-m4a "$(curl -s -o /dev/null -w '%{content_type}' "$B/api/file?path=$(q /Videos/song.m4a)")" audio/mp4
ET=$(echo "$H" | grep -i '^etag:' | cut -d' ' -f2 | tr -d '\r')
check etag-304 "$(curl -s -o /dev/null -w '%{http_code}' -H "If-None-Match: $ET" "$B/api/file?path=$(q /Videos/h264.mp4)")" 304

# ---- thumbs ----
for f in /Videos/h264.mp4 /Videos/portrait.mov /Pictures/photo.jpg /Pictures/pic.png; do
  code=$(curl -s -o $O/t.jpg -w '%{http_code}' "$B/api/thumb?path=$(q $f)&size=256")
  check "thumb $f" "$code $(ffprobe -v error -show_entries stream=codec_name -of csv=p=0 $O/t.jpg)" "200 mjpeg"
done
check thumb-portrait-dims "$(curl -s -o $O/t.jpg "$B/api/thumb?path=$(q /Videos/portrait.mov)"; ffprobe -v error -show_entries stream=width,height -of csv=p=0 $O/t.jpg)" "144,256"
if [ $HEIC = yes ]; then
  check thumb-heic "$(curl -s -o $O/h.jpg -w '%{http_code}' "$B/api/thumb?path=$(q /Pictures/img.heic)"; ffprobe -v error -show_entries stream=width,height -of csv=p=0 $O/h.jpg)" "200256,171"
fi
check thumb-none "$(curl -s -o /dev/null -w '%{http_code}' "$B/api/thumb?path=$(q /Videos/song.m4a)")" 404

# ---- probe ----
check probe-mp4 "$(curl -s "$B/api/probe?path=$(q /Videos/h264.mp4)" | jq -c '[.container,.video.codec,.audio[0].codec,.directPlay.web,.directPlay.tizen]')" '["mp4","h264","aac",true,true]'
check probe-opus "$(curl -s "$B/api/probe?path=$(q /Videos/opus.mkv)" | jq -c '[.container,.audio[0].codec,.directPlay.web,.directPlay.tizen]')" '["mkv","opus",false,false]'
check probe-ac3 "$(curl -s "$B/api/probe?path=$(q /Videos/ac3.mkv)" | jq -c '[.audio[0].codec,.directPlay.web,.directPlay.tizen]')" '["ac3",false,true]'
check probe-rotation "$(curl -s "$B/api/probe?path=$(q /Videos/portrait.mov)" | jq -r .video.rotation)" 90

# ---- stream ----
curl -s -o $O/s.mp4 "$B/api/stream?path=$(q /Videos/opus.mkv)&client=web"
check stream-web "$(ffprobe -v error -show_entries stream=codec_name -of csv=p=0 $O/s.mp4 | tr '\n' ,)" "h264,opus,"
curl -s -o $O/s2.mp4 "$B/api/stream?path=$(q /Videos/ac3.mkv)&client=web"
curl -s -o $O/s4.mp4 "$B/api/stream?path=$(q /Videos/h264.mp4)&client=web&start=12"
check stream-web-ac3-to-aac "$(ffprobe -v error -show_entries stream=codec_name -of csv=p=0 $O/s2.mp4 | tr '\n' ,)" "h264,aac,"
D=$(ffprobe -v error -select_streams v -show_entries packet=pts_time -of csv=p=0 $O/s4.mp4 | sort -n | tail -1 | cut -d. -f1)
check stream-start-shortens "$([ "$D" -le 9 ] && echo yes)" yes
curl -s -o $O/s3.mp4 "$B/api/stream?path=$(q /Videos/ac3.mkv)&client=tizen"
check stream-tizen-ac3-copy "$(ffprobe -v error -show_entries stream=codec_name -of csv=p=0 $O/s3.mp4 | cut -d, -f1 | grep . | tr '\n' ,)" "h264,ac3,"
# disconnect kills ffmpeg (checked by the caller with ps in the server container)
curl -s -m 1 -o /dev/null "$B/api/stream?path=$(q /Videos/h264.mp4)&client=tizen&tt=abc" ; true

# ---- sprite ----
check sprite-pending "$(curl -s -o /dev/null -w '%{http_code}' "$B/api/sprite?path=$(q /Videos/h264.mp4)")" 202
for i in $(seq 1 30); do code=$(curl -s -o $O/sp.json -w '%{http_code}' "$B/api/sprite?path=$(q /Videos/h264.mp4)"); [ "$code" = 200 ] && break; sleep 1; done
check sprite-ready "$(jq -c '[.interval,.cols,.rows,.width,.height,.count]' $O/sp.json)" "[2,10,1,160,90,10]"
curl -s -o $O/sp.jpg "$B$(jq -r .url $O/sp.json)"
check sprite-jpg "$(ffprobe -v error -show_entries stream=width,height -of csv=p=0 $O/sp.jpg)" "1600,90"

# ---- trim ----
check trim "$(curl -s -H 'Content-Type: application/json' -d '{"path":"/Videos/h264.mp4","start":5,"end":10}' $B/api/trim | jq -r .path)" "/Videos/h264 (clip).mp4"
check trim-dup "$(curl -s -H 'Content-Type: application/json' -d '{"path":"/Videos/h264.mp4","start":5,"end":10}' $B/api/trim | jq -r .path)" "/Videos/h264 (clip) (1).mp4"
DUR=$(curl -s "$B/api/probe?path=$(q '/Videos/h264 (clip).mp4')" | jq -r '.duration|floor')
check trim-duration "$DUR" 5

# ---- rotate (clockwise) ----
check rotate-mov "$(curl -s -o /dev/null -w '%{http_code}' -H 'Content-Type: application/json' -d '{"path":"/Videos/portrait.mov","degrees":90}' $B/api/rotate)" 204
check rotate-mov-result "$(curl -s "$B/api/probe?path=$(q /Videos/portrait.mov)" | jq -r .video.rotation)" 180
check rotate-mkv "$(curl -s -o /dev/null -w '%{http_code}' -H 'Content-Type: application/json' -d '{"path":"/Videos/opus.mkv","degrees":270}' $B/api/rotate)" 204
check rotate-mkv-result "$(curl -s "$B/api/probe?path=$(q /Videos/opus.mkv)" | jq -r .video.rotation)" 270
check rotate-jpg "$(curl -s -o /dev/null -w '%{http_code}' -H 'Content-Type: application/json' -d '{"path":"/Pictures/photo.jpg","degrees":90}' $B/api/rotate)" 204
check rotate-jpg-thumb "$(curl -s -o $O/rj.jpg "$B/api/thumb?path=$(q /Pictures/photo.jpg)"; ffprobe -v error -show_entries stream=width,height -of csv=p=0 $O/rj.jpg)" "192,256"

# ---- upload: 3 chunks with a resume ----
head -c 2500000 /dev/urandom > $O/up.bin
SIZE=$(stat -c %s $O/up.bin)
export ID; ID=$(curl -s -H 'Content-Type: application/json' -d "{\"dir\":\"/Videos\",\"name\":\"up.bin\",\"size\":$SIZE,\"conflict\":\"rename\"}" $B/api/upload/init | jq -r .id)
dd if=$O/up.bin of=$O/c1 bs=1000000 count=1 2>/dev/null
dd if=$O/up.bin of=$O/c2 bs=1000000 skip=1 count=1 2>/dev/null
dd if=$O/up.bin of=$O/c3 bs=1000000 skip=2 2>/dev/null
check up-c1 "$(curl -s -X PUT --data-binary @$O/c1 "$B/api/upload/$ID?offset=0" | jq -r .offset)" 1000000
RES=$(curl -s -H 'Content-Type: application/json' -d "{\"dir\":\"/Videos\",\"name\":\"up.bin\",\"size\":$SIZE}" $B/api/upload/init)
check up-resume "$(echo $RES | jq -r '.id==env.ID'),$(echo $RES | jq -r .offset)" "true,1000000"
check up-wrong-offset "$(curl -s -o /dev/null -w '%{http_code}' -X PUT --data-binary @$O/c2 "$B/api/upload/$ID?offset=0")" 409
check up-c2 "$(curl -s -X PUT --data-binary @$O/c2 "$B/api/upload/$ID?offset=1000000" | jq -r .offset)" 2000000
check up-c3 "$(curl -s -X PUT --data-binary @$O/c3 "$B/api/upload/$ID?offset=2000000" | jq -r .offset)" $SIZE
check up-finish "$(curl -s -X POST "$B/api/upload/$ID/finish" | jq -r .path)" /Videos/up.bin
check up-bytes "$(md5sum < $V/up.bin | cut -c1-32)" "$(md5sum < $O/up.bin | cut -c1-32)"
head -c 17000000 /dev/zero > $O/big
ID2=$(curl -s -H 'Content-Type: application/json' -d '{"dir":"/Videos","name":"big.bin","size":17000000}' $B/api/upload/init | jq -r .id)
check up-16mb-cap "$(curl -s -o /dev/null -w '%{http_code}' -X PUT --data-binary @$O/big "$B/api/upload/$ID2?offset=0")" 413
check up-cancel "$(curl -s -o /dev/null -w '%{http_code}' -X DELETE "$B/api/upload/$ID2")" 204

# ---- ops + trash ----
J='Content-Type: application/json'
check mkdir "$(curl -s -H "$J" -d '{"op":"mkdir","path":"/Videos/Folder"}' $B/api/ops | jq -r .path)" /Videos/Folder
check copy "$(curl -s -H "$J" -d '{"op":"copy","paths":["/Videos/song.m4a","/Pictures/pic.png"],"to":"/Videos/Folder","conflict":"fail"}' $B/api/ops | jq -c .done)" '["/Videos/Folder/song.m4a","/Videos/Folder/pic.png"]'
check copy-conflict "$(curl -s -H "$J" -d '{"op":"copy","paths":["/Videos/song.m4a"],"to":"/Videos/Folder","conflict":"fail"}' $B/api/ops | jq -c '[.error,.conflicts]')" '["conflict",["/Videos/Folder/song.m4a"]]'
check copy-rename "$(curl -s -H "$J" -d '{"op":"copy","paths":["/Videos/song.m4a"],"to":"/Videos/Folder","conflict":"rename"}' $B/api/ops | jq -r '.done[0]')" "/Videos/Folder/song (1).m4a"
check rename "$(curl -s -H "$J" -d '{"op":"rename","path":"/Videos/Folder/pic.png","name":"renamed.png"}' $B/api/ops | jq -r .path)" /Videos/Folder/renamed.png
check move-cross-root "$(curl -s -H "$J" -d '{"op":"move","paths":["/Videos/Folder"],"to":"/Pictures","conflict":"fail"}' $B/api/ops | jq -r '.done[0]')" /Pictures/Folder
check write "$(curl -s -H "$J" -d '{"op":"write","path":"/Pictures/Folder/notes.txt","text":"hi there"}' $B/api/ops | jq -r .path)" /Pictures/Folder/notes.txt
check delete "$(curl -s -H "$J" -d '{"op":"delete","paths":["/Pictures/Folder"]}' $B/api/ops | jq -r '.done[0]')" /Pictures/Folder
check trash-on-disk "$(ls /roots/Pictures/.route-trash/*/ | grep -c Folder)" 1
check trash-hidden "$(curl -s "$B/api/ls?path=/Pictures&hidden=1" | jq -r '[.entries[].name]|index(".route-trash")')" null
TID=$(curl -s $B/api/trash | jq -r '.[]|select(.name=="Folder")|.id')
check restore "$(curl -s -H "$J" -d "{\"ids\":[\"$TID\"],\"conflict\":\"rename\"}" $B/api/trash/restore | jq -r '.done[0]')" /Pictures/Folder
check restored-file "$(cat /roots/Pictures/Folder/notes.txt)" "hi there"
check purge "$(curl -s -o /dev/null -w '%{http_code}' -X POST $B/api/trash/purge)" 204
check trash-empty "$(curl -s $B/api/trash | jq length)" 0

# ---- zip ----
curl -s -o $O/z.zip "$B/api/zip?path=$(q /Pictures/Folder)&path=$(q /Videos/song.m4a)"
check zip-list "$(unzip -Z1 $O/z.zip | sort | tr '\n' ' ')" "Folder/ Folder/notes.txt Folder/renamed.png Folder/song (1).m4a Folder/song.m4a song.m4a "
check zip-test "$(unzip -tq $O/z.zip >/dev/null 2>&1 && echo ok)" ok
check zip-stored "$(unzip -v $O/z.zip | grep -c Defl)" 0

# ---- state / resume / auth / log ----
check resume-put "$(curl -s -o /dev/null -w '%{http_code}' -X PUT -H "$J" -d '{"path":"/Videos/h264.mp4","position":7,"duration":20}' $B/api/resume)" 204
check resume-get "$(curl -s "$B/api/resume?path=$(q /Videos/h264.mp4)" | jq -r .position)" 7
check state "$(curl -s -o /dev/null -w '%{http_code}' -X PUT -H "$J" -d '{"a":1}' $B/api/state/view)" 204
check auth-state "$(curl -s $B/api/auth/state | jq -c .)" '{"required":false,"signedIn":false,"device":false}'
check log "$(curl -s -o /dev/null -w '%{http_code}' -H "$J" -d '{"device":"e2e","entries":[{"msg":"hello"}]}' $B/api/log)" 204
check cors "$(curl -s -o /dev/null -D - -X OPTIONS -H 'Origin: null' -H 'Access-Control-Request-Method: GET' -H 'Access-Control-Request-Headers: x-transit-device' "$B/api/roots" | grep -ci 'access-control-allow-origin: null')" 1

echo "== RESULT: $PASS passed, $FAIL failed"
