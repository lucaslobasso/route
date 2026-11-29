using System.Collections.Concurrent;
using System.Text.Json;
using System.Text.Json.Serialization;

namespace Route.Server;

// ---- ffprobe -print_format json output (only the fields Route reads) ----

public sealed class FfProbeOutput
{
    [JsonPropertyName("streams")] public List<FfStream>? Streams { get; set; }
    [JsonPropertyName("format")] public FfFormat? Format { get; set; }
}

public sealed class FfStream
{
    [JsonPropertyName("index")] public int Index { get; set; }
    [JsonPropertyName("codec_name")] public string? CodecName { get; set; }
    [JsonPropertyName("codec_type")] public string? CodecType { get; set; }
    [JsonPropertyName("width")] public int? Width { get; set; }
    [JsonPropertyName("height")] public int? Height { get; set; }
    [JsonPropertyName("avg_frame_rate")] public string? AvgFrameRate { get; set; }
    [JsonPropertyName("r_frame_rate")] public string? RFrameRate { get; set; }
    [JsonPropertyName("channels")] public int? Channels { get; set; }
    [JsonPropertyName("duration")] public string? Duration { get; set; }
    [JsonPropertyName("tags")] public Dictionary<string, string>? Tags { get; set; }
    [JsonPropertyName("disposition")] public Dictionary<string, int>? Disposition { get; set; }
    [JsonPropertyName("side_data_list")] public List<FfSideData>? SideData { get; set; }
}

public sealed class FfSideData
{
    [JsonPropertyName("side_data_type")] public string? Type { get; set; }
    [JsonPropertyName("rotation")] public double? Rotation { get; set; }
}

public sealed class FfFormat
{
    [JsonPropertyName("format_name")] public string? FormatName { get; set; }
    [JsonPropertyName("duration")] public string? Duration { get; set; }
}

[JsonSourceGenerationOptions(NumberHandling = JsonNumberHandling.AllowReadingFromString)]
[JsonSerializable(typeof(FfProbeOutput))]
internal sealed partial class FfJson : JsonSerializerContext;

/// <summary>ffprobe parsing, the direct-play rules, and the stream / trim / rotate jobs (docs/api.md "Media").</summary>
public sealed class Media(Ffmpeg ff, Ops ops, PathGuard guard)
{
    /// <summary>At most this many /api/stream ffmpeg processes at once.</summary>
    public const int MaxStreams = 3;
    private readonly SemaphoreSlim _streams = new(MaxStreams, MaxStreams);
    private readonly ConcurrentDictionary<string, ProbeResult> _probeCache = new();

    public Ffmpeg Ff => ff;

    // ---- probe ----

    public static string Key(FileInfo f) => $"{f.FullName}|{f.LastWriteTimeUtc.Ticks}|{f.Length}";

    public async Task<ProbeResult> Probe(string fullPath, CancellationToken ct)
    {
        var f = new FileInfo(fullPath);
        if (!f.Exists) throw RouteException.NotFound("file not found");
        var key = Key(f);
        if (_probeCache.TryGetValue(key, out var hit)) return hit;
        ff.RequireAvailable();
        var r = await ff.Probe(["-v", "error", "-print_format", "json", "-show_format", "-show_streams", fullPath], ct);
        if (!r.Ok) throw new RouteException(422, "probe_failed", $"ffprobe could not read the file: {r.Tail}");
        var result = Parse(r.Stdout, Path.GetExtension(fullPath));
        if (_probeCache.Count > 5000) _probeCache.Clear();
        _probeCache[key] = result;
        return result;
    }

    public static ProbeResult Parse(string json, string ext)
    {
        FfProbeOutput? o;
        try { o = JsonSerializer.Deserialize(json, FfJson.Default.FfProbeOutput); }
        catch (JsonException e) { throw new RouteException(422, "probe_failed", "ffprobe output is not valid JSON: " + e.Message); }
        if (o is null) throw new RouteException(422, "probe_failed", "empty ffprobe output");
        var streams = o.Streams ?? [];
        ext = ext.TrimStart('.').ToLowerInvariant();

        var vs = streams.FirstOrDefault(s => s.CodecType == "video" && s.Disposition?.GetValueOrDefault("attached_pic") != 1);
        ProbeVideo? video = vs is null ? null : new ProbeVideo(vs.CodecName ?? "unknown", vs.Width ?? 0, vs.Height ?? 0,
            Fps(vs.AvgFrameRate) is > 0 and var a ? a : Fps(vs.RFrameRate), Rotation(vs));
        var audio = streams.Where(s => s.CodecType == "audio")
            .Select(s => new ProbeAudio(s.Index, s.CodecName ?? "unknown", s.Channels ?? 0, Lang(s))).ToList();
        var subs = streams.Where(s => s.CodecType == "subtitle")
            .Select(s => new ProbeSubtitle(s.Index, s.CodecName ?? "unknown", Lang(s), s.Tags?.GetValueOrDefault("title") is { Length: > 0 } t ? t : null)).ToList();

        var duration = ParseDouble(o.Format?.Duration);
        if (duration <= 0) duration = streams.Select(s => ParseDouble(s.Duration)).DefaultIfEmpty(0).Max();
        var container = Container(o.Format?.FormatName, ext);
        return new ProbeResult(Math.Round(duration, 3), container, video, audio, subs,
            DirectPlayFor(container, video?.Codec, audio.FirstOrDefault()?.Codec));
    }

    private static string? Lang(FfStream s) => s.Tags?.GetValueOrDefault("language") is { Length: > 0 } l && l != "und" ? l : null;

    private static double ParseDouble(string? s) =>
        double.TryParse(s, System.Globalization.NumberStyles.Float, System.Globalization.CultureInfo.InvariantCulture, out var d) && double.IsFinite(d) ? d : 0;

    public static double Fps(string? rate)
    {
        if (string.IsNullOrEmpty(rate)) return 0;
        var parts = rate.Split('/');
        var num = ParseDouble(parts[0]);
        var den = parts.Length > 1 ? ParseDouble(parts[1]) : 1;
        return den > 0 && num > 0 ? Math.Round(num / den, 3) : 0;
    }

    /// <summary>Clockwise degrees to turn the decoded picture for display (0, 90, 180, 270).</summary>
    public static int Rotation(FfStream s)
    {
        double? deg = null;
        // displaymatrix "rotation" is counter-clockwise (e.g. -90 for a phone held upright); tags.rotate is clockwise.
        if (s.SideData?.FirstOrDefault(d => d.Type == "Display Matrix" || d.Type?.Contains("displaymatrix", StringComparison.OrdinalIgnoreCase) == true)?.Rotation is { } r)
            deg = -r;
        else if (s.Tags?.GetValueOrDefault("rotate") is { } t && double.TryParse(t, System.Globalization.CultureInfo.InvariantCulture, out var tr))
            deg = tr;
        if (deg is null) return 0;
        var q = (int)Math.Round(deg.Value / 90.0) * 90;
        return ((q % 360) + 360) % 360;
    }

    /// <summary>Short container name: mp4, m4v, mov, m4a, 3gp, mkv, webm, or ffprobe's first format name.</summary>
    public static string Container(string? formatName, string ext)
    {
        var f = formatName ?? "";
        if (f.Contains("mov") || f.Contains("mp4"))
            return ext is "mp4" or "m4v" or "mov" or "m4a" or "3gp" or "3g2" ? ext : "mp4";
        if (f.Contains("matroska") || f.Contains("webm")) return ext == "webm" ? "webm" : "mkv";
        var first = f.Split(',')[0];
        return first.Length > 0 ? first : ext;
    }

    public static readonly string[] WebAudio = ["aac", "mp3", "opus", "flac"];
    public static readonly string[] TizenAudio = ["aac", "mp3", "ac3", "eac3"];

    /// <summary>
    /// docs/api.md: web = container mp4/m4v/mov/webm + video h264/hevc/vp9/av1 (hevc only in mp4/m4v/mov) + audio aac/mp3/opus/flac
    /// or none; tizen = mp4/m4v/mov/mkv + h264/hevc + aac/mp3/ac3/eac3 or none. Audio-only files: the audio codec decides
    /// (web: aac/mp3/opus/flac plus vorbis/pcm in their own containers; tizen: aac/mp3/ac3/eac3). The first audio track counts.
    /// </summary>
    public static DirectPlay DirectPlayFor(string container, string? video, string? audio)
    {
        if (video is null)
        {
            var webAudioOnly = audio is not null && (WebAudio.Contains(audio) || audio == "vorbis" || audio.StartsWith("pcm_"));
            return new DirectPlay(webAudioOnly, audio is not null && TizenAudio.Contains(audio));
        }
        var mp4Family = container is "mp4" or "m4v" or "mov";
        var web = (mp4Family || container == "webm")
                  && video switch { "h264" or "vp9" or "av1" => true, "hevc" => mp4Family, _ => false }
                  && (audio is null || WebAudio.Contains(audio));
        var tizen = (mp4Family || container == "mkv")
                    && video is "h264" or "hevc"
                    && (audio is null || TizenAudio.Contains(audio));
        return new DirectPlay(web, tizen);
    }

    // ---- stream ----

    /// <summary>ffmpeg arguments for /api/stream: fragmented MP4 on stdout, video copied, audio copied when the client can play it.</summary>
    public static List<string> StreamArgs(string fullPath, ProbeResult probe, string client, int? audioIndex, double start)
    {
        var args = new List<string> { "-hide_banner", "-loglevel", "error", "-nostdin" };
        if (start > 0) args.AddRange(["-ss", Ffmpeg.Num(start)]);
        args.AddRange(["-i", fullPath]);
        ProbeAudio? a = null;
        if (audioIndex is { } ai)
            a = probe.Audio.FirstOrDefault(x => x.Index == ai) ?? throw RouteException.BadRequest($"no audio stream with index {ai}");
        else a = probe.Audio.FirstOrDefault();
        if (probe.Video is not null) args.AddRange(["-map", "0:V:0"]); // V = video that is not cover art
        if (a is not null) args.AddRange(["-map", $"0:{a.Index}"]);
        if (probe.Video is not null)
        {
            args.AddRange(["-c:v", "copy"]);
            if (probe.Video.Codec == "hevc") args.AddRange(["-tag:v", "hvc1"]);
        }
        var flags = "frag_keyframe+empty_moov+default_base_moof";
        if (a is not null)
        {
            var ok = client == "tizen" ? TizenAudio : WebAudio;
            if (ok.Contains(a.Codec))
            {
                args.AddRange(["-c:a", "copy"]);
                // AC-3/E-AC-3 need packet data for their sample entry (dac3/dec3): write the moov with the first fragment.
                if (a.Codec is "ac3" or "eac3") flags += "+delay_moov";
            }
            else args.AddRange(["-c:a", "aac", "-b:a", "192k", "-ac", "2"]);
        }
        args.AddRange(["-sn", "-dn", "-movflags", flags, "-f", "mp4", "pipe:1"]);
        return args;
    }

    /// <summary>Pipes ffmpeg's stdout into the response; kills ffmpeg when the client goes away.</summary>
    public async Task Stream(HttpContext http, string fullPath, string client, int? audioIndex, double start)
    {
        var probe = await Probe(fullPath, http.RequestAborted);
        if (probe.Video is null && probe.Audio.Count == 0) throw new RouteException(422, "no_streams", "nothing to play in that file");
        var args = StreamArgs(fullPath, probe, client, audioIndex, start);
        if (!await _streams.WaitAsync(TimeSpan.FromSeconds(10), http.RequestAborted))
            throw new RouteException(503, "busy", $"already streaming {MaxStreams} files, try again shortly");
        try
        {
            using var p = new System.Diagnostics.Process { StartInfo = Ffmpeg.StartInfo(ff.FfmpegPath, args) };
            p.Start();
            var stderr = p.StandardError.ReadToEndAsync(CancellationToken.None);
            await using var reg = http.RequestAborted.Register(() => Ffmpeg.Kill(p));
            try
            {
                var output = p.StandardOutput.BaseStream;
                var buf = new byte[1 << 16];
                var n = await output.ReadAsync(buf, http.RequestAborted);
                if (n == 0)
                {
                    await p.WaitForExitAsync(http.RequestAborted);
                    throw new RouteException(500, "stream_failed", "ffmpeg produced no output: " + new Ffmpeg.Result(p.ExitCode, "", await stderr).Tail);
                }
                http.Response.StatusCode = 200;
                http.Response.ContentType = probe.Video is null ? "audio/mp4" : "video/mp4";
                http.Response.Headers.CacheControl = "no-store";
                await http.Response.Body.WriteAsync(buf.AsMemory(0, n), http.RequestAborted);
                while ((n = await output.ReadAsync(buf, http.RequestAborted)) > 0)
                    await http.Response.Body.WriteAsync(buf.AsMemory(0, n), http.RequestAborted);
                await p.WaitForExitAsync(http.RequestAborted);
            }
            catch (OperationCanceledException) when (http.RequestAborted.IsCancellationRequested) { }
            catch (IOException) when (http.RequestAborted.IsCancellationRequested) { }
            finally { Ffmpeg.Kill(p); }
        }
        finally { _streams.Release(); }
    }

    // ---- trim ----

    public async Task<string> Trim(TrimBody? body, CancellationToken ct)
    {
        if (body is null) throw RouteException.BadRequest("body is required");
        var src = guard.Resolve(body.Path);
        if (!File.Exists(src.FullPath)) throw RouteException.NotFound("file not found");
        if (FileTypes.Kind(src.Name) is not ("video" or "audio")) throw RouteException.BadRequest("only video and audio files can be trimmed");
        src.RequireWritable();
        if (!double.IsFinite(body.Start) || !double.IsFinite(body.End) || body.Start < 0 || body.End <= body.Start)
            throw RouteException.BadRequest("need 0 <= start < end");
        ff.RequireAvailable();
        var (srcStem, ext) = Names.Split(src.Name);
        var stem = srcStem;
        if (!string.IsNullOrWhiteSpace(body.Name))
        {
            stem = body.Name.Trim();
            if (ext.Length > 0 && stem.EndsWith(ext, StringComparison.OrdinalIgnoreCase)) stem = stem[..^ext.Length];
        }
        var dirFull = Path.GetDirectoryName(src.FullPath)!;
        var parent = guard.Resolve(src.ParentVirtual);
        var wanted = $"{stem} (clip){ext}";
        Names.Validate(wanted);
        var temp = Path.Combine(dirFull, ".route-tmp-" + Ops.NewId() + ext);
        try
        {
            var r = await ff.Run(["-hide_banner", "-loglevel", "error", "-nostdin", "-y",
                "-ss", Ffmpeg.Num(body.Start), "-to", Ffmpeg.Num(body.End), "-i", src.FullPath,
                "-map", "0:v?", "-map", "0:a?", "-map", "0:s?", "-c", "copy", "-map_metadata", "0",
                "-avoid_negative_ts", "make_zero", temp], ct);
            if (!r.Ok || !File.Exists(temp) || new FileInfo(temp).Length == 0)
                throw new RouteException(422, "trim_failed", "ffmpeg could not cut the file: " + r.Tail);
            var target = guard.Child(parent, Names.FreeName(dirFull, wanted, false));
            File.Move(temp, target.FullPath);
            return target.Virtual;
        }
        finally { Ops.TryDelete(temp); }
    }

    // ---- rotate ----

    public async Task Rotate(RotateBody? body, CancellationToken ct)
    {
        if (body is null) throw RouteException.BadRequest("body is required");
        if (body.Degrees is not (90 or 180 or 270)) throw RouteException.BadRequest("degrees must be 90, 180 or 270");
        var src = guard.Resolve(body.Path);
        if (!File.Exists(src.FullPath)) throw RouteException.NotFound("file not found");
        src.RequireWritable();
        var ext = FileTypes.Ext(src.Name);
        var kind = FileTypes.Kind(src.Name);
        var dirFull = Path.GetDirectoryName(src.FullPath)!;
        var temp = Path.Combine(dirFull, ".route-tmp-" + Ops.NewId() + "." + ext);
        try
        {
            if (ext is "jpg" or "jpeg")
            {
                var bytes = await File.ReadAllBytesAsync(src.FullPath, ct);
                await File.WriteAllBytesAsync(temp, Jpeg.Rotate(bytes, body.Degrees), ct);
            }
            else if (ext == "png")
            {
                ff.RequireAvailable();
                var filter = body.Degrees switch { 90 => "transpose=1", 180 => "hflip,vflip", _ => "transpose=2" };
                var r = await ff.Run(["-hide_banner", "-loglevel", "error", "-nostdin", "-y", "-i", src.FullPath, "-vf", filter, "-frames:v", "1", temp], ct);
                if (!r.Ok) throw new RouteException(422, "rotate_failed", "ffmpeg could not rotate the image: " + r.Tail);
            }
            else if (kind == "video")
            {
                var probe = await Probe(src.FullPath, ct);
                if (probe.Video is null) throw RouteException.BadRequest("no video stream to rotate");
                var cw = (probe.Video.Rotation + body.Degrees) % 360;
                await RotateVideo(src.FullPath, temp, cw, ct);
            }
            else throw RouteException.BadRequest("rotate supports videos, JPEG and PNG", "unsupported");

            ops.TrashFull(src.Root, src.FullPath, src.Virtual);
            File.Move(temp, src.FullPath);
        }
        finally { Ops.TryDelete(temp); }
    }

    /// <summary>Stream copy with a new display rotation (clockwise degrees). Verified with ffprobe afterwards.</summary>
    private async Task RotateVideo(string src, string temp, int cw, CancellationToken ct)
    {
        ff.RequireAvailable();
        var ccw = (360 - cw) % 360;
        // ffmpeg >= 7: -display_rotation (counter-clockwise) overrides the input's display matrix; copied into the output.
        var r = await ff.Run(["-hide_banner", "-loglevel", "error", "-nostdin", "-y", "-display_rotation:v:0", ccw.ToString(System.Globalization.CultureInfo.InvariantCulture),
            "-i", src, "-map", "0:v", "-map", "0:a?", "-map", "0:s?", "-c", "copy", "-map_metadata", "0", temp], ct);
        if (r.Ok && await RotationOf(temp, ct) == cw) return;
        // Older ffmpeg: the legacy rotate tag (mp4/mov only).
        var legacy = await ff.Run(["-hide_banner", "-loglevel", "error", "-nostdin", "-y", "-i", src,
            "-map", "0:v", "-map", "0:a?", "-map", "0:s?", "-c", "copy", "-map_metadata", "0",
            "-metadata:s:v:0", "rotate=" + cw.ToString(System.Globalization.CultureInfo.InvariantCulture), temp], ct);
        if (legacy.Ok && await RotationOf(temp, ct) == cw) return;
        throw new RouteException(422, "rotate_failed", "this container cannot store a display rotation: " + (r.Ok ? "rotation not kept" : r.Tail));
    }

    private async Task<int?> RotationOf(string path, CancellationToken ct)
    {
        if (!File.Exists(path)) return null;
        var r = await ff.Probe(["-v", "error", "-print_format", "json", "-show_streams", path], ct);
        if (!r.Ok) return null;
        return Parse(r.Stdout, Path.GetExtension(path)).Video?.Rotation;
    }
}
