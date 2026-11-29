using System.IO.Compression;

namespace Route.Server.Tests;

public class SettingsTests
{
    [Fact]
    public void ParseRoots_reads_names_paths_and_ro()
    {
        var sep = Path.DirectorySeparatorChar;
        var abs = OperatingSystem.IsWindows() ? @"C:\roots" : "/roots";
        var roots = RouteSettings.ParseRoots($" Videos={abs}{sep}Videos ; Pictures={abs}{sep}Pictures:ro;Docs={abs}{sep}Docs{sep}:rw ;");
        Assert.Equal(3, roots.Count);
        Assert.Equal(new RootDef("Videos", $"{abs}{sep}Videos", false), roots[0]);
        Assert.Equal(new RootDef("Pictures", $"{abs}{sep}Pictures", true), roots[1]);
        Assert.Equal(new RootDef("Docs", $"{abs}{sep}Docs", false), roots[2]); // trailing separator trimmed
    }

    [Fact]
    public void ParseRoots_accepts_the_documented_container_form()
    {
        if (OperatingSystem.IsWindows()) return; // /roots/... is not fully qualified on Windows
        var roots = RouteSettings.ParseRoots("Videos=/roots/Videos;Pictures=/roots/Pictures;Downloads=/roots/Downloads;Documents=/roots/Documents:ro");
        Assert.Equal(["Videos", "Pictures", "Downloads", "Documents"], roots.Select(r => r.Name));
        Assert.True(roots[3].ReadOnly);
        Assert.Equal("/roots/Documents", roots[3].Path);
    }

    [Fact]
    public void ParseRoots_accepts_windows_drive_paths_for_dev()
    {
        if (!OperatingSystem.IsWindows()) return;
        var roots = RouteSettings.ParseRoots("V=C:/media/videos;P=D:\\pics:ro");
        Assert.Equal(@"C:\media\videos", roots[0].Path);
        Assert.Equal(@"D:\pics", roots[1].Path);
        Assert.True(roots[1].ReadOnly);
    }

    [Theory]
    [InlineData("Videos")] // no =
    [InlineData("=/x")] // no name
    [InlineData("Videos=relative/path")]
    [InlineData("Videos=")]
    [InlineData("A/B=/x")]
    [InlineData("..=/x")]
    [InlineData(".route-trash=/x")]
    [InlineData("V=/a;v=/b")] // duplicate ignoring case
    public void ParseRoots_rejects_bad_entries(string raw)
    {
        if (OperatingSystem.IsWindows()) raw = raw.Replace("=/", "=C:/");
        Assert.Throws<InvalidOperationException>(() => RouteSettings.ParseRoots(raw));
    }

    [Fact]
    public void Empty_roots_are_allowed()
    {
        Assert.Empty(RouteSettings.ParseRoots(null));
        Assert.Empty(RouteSettings.ParseRoots(" "));
    }
}

public class FileTypeTests
{
    [Theory]
    [InlineData("a.mkv", "video", "video/x-matroska")]
    [InlineData("a.MOV", "video", "video/quicktime")]
    [InlineData("a.mp4", "video", "video/mp4")]
    [InlineData("a.3gp", "video", "video/3gpp")]
    [InlineData("a.m4a", "audio", "audio/mp4")]
    [InlineData("a.opus", "audio", "audio/ogg")]
    [InlineData("a.amr", "audio", "audio/amr")]
    [InlineData("a.heic", "image", "image/heic")]
    [InlineData("a.jpeg", "image", "image/jpeg")]
    [InlineData("notes.md", "text", "text/markdown; charset=utf-8")]
    [InlineData("doc.pdf", "pdf", "application/pdf")]
    [InlineData("x.7z", "archive", "application/x-7z-compressed")]
    [InlineData("page.html", "other", "text/plain; charset=utf-8")]
    [InlineData("README", "other", "application/octet-stream")]
    [InlineData(".bashrc", "other", "application/octet-stream")]
    public void Kind_and_content_type(string name, string kind, string type)
    {
        Assert.Equal(kind, FileTypes.Kind(name));
        Assert.Equal(type, FileTypes.ContentType(name));
    }

    [Fact]
    public void Natural_sort_orders_numbers_by_value()
    {
        var names = new List<string> { "ep10.mkv", "ep2.mkv", "Ep1.mkv", "ep02b.mkv", "a" };
        names.Sort(NaturalComparer.Instance);
        Assert.Equal(["a", "Ep1.mkv", "ep2.mkv", "ep02b.mkv", "ep10.mkv"], names);
    }

    [Fact]
    public void Sort_puts_folders_first_in_every_order()
    {
        var e = new List<Entry>
        {
            new("b.txt", "/R/b.txt", false, 10, "2026-01-02T00:00:00Z", "text", "txt"),
            new("z", "/R/z", true, 0, "2026-01-01T00:00:00Z", "other", ""),
            new("a.mkv", "/R/a.mkv", false, 99, "2026-01-03T00:00:00Z", "video", "mkv"),
            new("c", "/R/c", true, 0, "2026-01-05T00:00:00Z", "other", ""),
        };
        Assert.Equal(["c", "z", "a.mkv", "b.txt"], Files.Sort(e, "name", "asc").Select(x => x.Name));
        Assert.Equal(["z", "c", "b.txt", "a.mkv"], Files.Sort(e, "name", "desc").Select(x => x.Name));
        Assert.Equal(["c", "z", "b.txt", "a.mkv"], Files.Sort(e, "size", "asc").Select(x => x.Name));
        Assert.Equal(["c", "z", "a.mkv", "b.txt"], Files.Sort(e, "date", "desc").Select(x => x.Name));
        Assert.Equal(["c", "z", "a.mkv", "b.txt"], Files.Sort(e, "type", "asc").Select(x => x.Name));
    }

    [Theory]
    [InlineData("null", true)]
    [InlineData("file://", true)]
    [InlineData("http://localhost:5173", true)]
    [InlineData("http://127.0.0.1:7338", true)]
    [InlineData("https://evil.example", false)]
    [InlineData("http://192.168.1.10:7338", false)]
    [InlineData("chrome-extension://abc", false)]
    public void Cors_allows_tizen_and_loopback_only(string origin, bool allowed) =>
        Assert.Equal(allowed, CorsRules.Allowed(origin, []));

    [Fact]
    public void Cors_extra_origins_from_config() =>
        Assert.True(CorsRules.Allowed("https://nas.example", ["https://nas.example"]));
}

public class ProbeTests
{
    [Fact]
    public void Mp4_h264_aac_is_direct_play_everywhere()
    {
        var p = Media.Parse(Tools.Fixture("a.mp4.json"), ".mp4");
        Assert.Equal("mp4", p.Container);
        Assert.Equal(12, p.Duration, 0);
        Assert.Equal(new ProbeVideo("h264", 640, 360, 30, 0), p.Video);
        Assert.Equal([new ProbeAudio(1, "aac", 1, null)], p.Audio);
        Assert.Empty(p.Subtitles);
        Assert.Equal(new DirectPlay(true, true), p.DirectPlay);
    }

    [Fact]
    public void Mkv_with_opus_and_subtitles()
    {
        var p = Media.Parse(Tools.Fixture("b.mkv.json"), ".mkv");
        Assert.Equal("mkv", p.Container);
        Assert.Equal(25, p.Video!.Fps);
        Assert.Equal("opus", p.Audio[0].Codec);
        Assert.Equal("eng", p.Audio[0].Lang);
        Assert.Equal(new ProbeSubtitle(2, "subrip", "spa", "Spanish"), p.Subtitles[0]);
        Assert.Equal(new DirectPlay(false, false), p.DirectPlay); // mkv is not web; opus is not tizen
    }

    [Fact]
    public void Portrait_mov_rotation_comes_from_the_display_matrix()
    {
        var p = Media.Parse(Tools.Fixture("portrait.mov.json"), ".mov");
        Assert.Equal("mov", p.Container);
        Assert.Equal(90, p.Video!.Rotation); // displaymatrix rotation -90 = turn 90 clockwise
        Assert.Equal(new DirectPlay(true, true), p.DirectPlay);
    }

    [Fact]
    public void Audio_only_m4a_has_no_video()
    {
        var p = Media.Parse(Tools.Fixture("song.m4a.json"), ".m4a");
        Assert.Null(p.Video);
        Assert.Equal("m4a", p.Container);
        Assert.Equal(new DirectPlay(true, true), p.DirectPlay);
    }

    [Theory]
    [InlineData("""{"streams":[{"index":0,"codec_type":"video","codec_name":"h264","width":1920,"height":1080,"tags":{"rotate":"90"}}],"format":{"format_name":"mov,mp4,m4a,3gp,3g2,mj2","duration":"1.5"}}""", 90)]
    [InlineData("""{"streams":[{"index":0,"codec_type":"video","codec_name":"h264","width":1920,"height":1080,"side_data_list":[{"side_data_type":"Display Matrix","displaymatrix":"...","rotation":90}]}],"format":{"format_name":"mov"}}""", 270)]
    [InlineData("""{"streams":[{"index":0,"codec_type":"video","codec_name":"h264","width":1920,"height":1080,"side_data_list":[{"side_data_type":"Display Matrix","rotation":-180}]}],"format":{"format_name":"mov"}}""", 180)]
    [InlineData("""{"streams":[{"index":0,"codec_type":"video","codec_name":"h264","width":1920,"height":1080}],"format":{"format_name":"mov"}}""", 0)]
    public void Rotation_sources(string json, int expected) => Assert.Equal(expected, Media.Parse(json, ".mp4").Video!.Rotation);

    [Fact]
    public void Cover_art_is_not_the_video_stream_and_strings_parse()
    {
        var json = """
            {"streams":[{"index":0,"codec_type":"audio","codec_name":"mp3","channels":"2"},
                        {"index":1,"codec_type":"video","codec_name":"mjpeg","width":500,"height":500,"disposition":{"attached_pic":1}}],
             "format":{"format_name":"mp3","duration":"200.5"}}
            """;
        var p = Media.Parse(json, ".mp3");
        Assert.Null(p.Video);
        Assert.Equal(2, p.Audio[0].Channels);
        Assert.Equal("mp3", p.Container);
        Assert.Equal(200.5, p.Duration);
        Assert.True(p.DirectPlay.Web);
    }

    [Fact]
    public void Bad_json_is_a_422() =>
        Assert.Equal(422, Assert.Throws<RouteException>(() => Media.Parse("nope", ".mp4")).Status);

    [Theory]
    // container, video, audio, web, tizen
    [InlineData("mp4", "h264", "aac", true, true)]
    [InlineData("mp4", "h264", null, true, true)]
    [InlineData("m4v", "h264", "aac", true, true)]
    [InlineData("mov", "hevc", "aac", true, true)]
    [InlineData("mp4", "hevc", "ac3", false, true)]
    [InlineData("mp4", "hevc", "eac3", false, true)]
    [InlineData("webm", "vp9", "opus", true, false)]
    [InlineData("webm", "av1", "opus", true, false)]
    [InlineData("webm", "hevc", "opus", false, false)] // hevc only via mov/mp4
    [InlineData("mkv", "h264", "aac", false, true)]
    [InlineData("mkv", "hevc", "eac3", false, true)]
    [InlineData("mkv", "h264", "opus", false, false)]
    [InlineData("mkv", "h264", "dts", false, false)]
    [InlineData("mp4", "h264", "flac", true, false)]
    [InlineData("mp4", "h264", "mp3", true, true)]
    [InlineData("mp4", "av1", "aac", true, false)]
    [InlineData("mp4", "vp9", "aac", true, false)]
    [InlineData("mp4", "mpeg4", "aac", false, false)]
    [InlineData("avi", "h264", "mp3", false, false)]
    [InlineData("mpegts", "h264", "aac", false, false)]
    [InlineData("3gp", "h264", "aac", false, false)]
    public void Direct_play_table(string container, string video, string? audio, bool web, bool tizen) =>
        Assert.Equal(new DirectPlay(web, tizen), Media.DirectPlayFor(container, video, audio));

    [Theory]
    [InlineData("aac", true, true)]
    [InlineData("mp3", true, true)]
    [InlineData("opus", true, false)]
    [InlineData("flac", true, false)]
    [InlineData("vorbis", true, false)]
    [InlineData("pcm_s16le", true, false)]
    [InlineData("amr_nb", false, false)]
    [InlineData("wmav2", false, false)]
    [InlineData("ac3", false, true)]
    public void Direct_play_for_audio_only(string audio, bool web, bool tizen) =>
        Assert.Equal(new DirectPlay(web, tizen), Media.DirectPlayFor("whatever", null, audio));

    [Theory]
    [InlineData("mov,mp4,m4a,3gp,3g2,mj2", "mov", "mov")]
    [InlineData("mov,mp4,m4a,3gp,3g2,mj2", "mp4", "mp4")]
    [InlineData("mov,mp4,m4a,3gp,3g2,mj2", "bin", "mp4")]
    [InlineData("matroska,webm", "mkv", "mkv")]
    [InlineData("matroska,webm", "webm", "webm")]
    [InlineData("avi", "avi", "avi")]
    [InlineData("mpegts", "ts", "mpegts")]
    public void Container_names(string format, string ext, string expected) => Assert.Equal(expected, Media.Container(format, ext));

    [Fact]
    public void Fps_parses_rationals()
    {
        Assert.Equal(29.97, Media.Fps("30000/1001"));
        Assert.Equal(25, Media.Fps("25/1"));
        Assert.Equal(0, Media.Fps("0/0"));
        Assert.Equal(0, Media.Fps(null));
    }

    [Fact]
    public void Stream_args_copy_video_and_pick_audio_per_client()
    {
        var p = Media.Parse(Tools.Fixture("b.mkv.json"), ".mkv");
        var web = Media.StreamArgs("/x/b.mkv", p, "web", null, 0);
        Assert.Equal(["-c:v", "copy"], web.SkipWhile(a => a != "-c:v").Take(2));
        Assert.Equal(["-c:a", "copy"], web.SkipWhile(a => a != "-c:a").Take(2)); // opus plays on the web
        Assert.DoesNotContain("-ss", web);
        Assert.Equal("frag_keyframe+empty_moov+default_base_moof", web[web.IndexOf("-movflags") + 1]);
        Assert.Equal("pipe:1", web[^1]);
        Assert.Equal("0:1", web[web.LastIndexOf("-map") + 1]);

        var tv = Media.StreamArgs("/x/b.mkv", p, "tizen", 1, 12.5);
        Assert.Equal(["-c:a", "aac", "-b:a", "192k"], tv.SkipWhile(a => a != "-c:a").Take(4));
        Assert.True(tv.IndexOf("-ss") < tv.IndexOf("-i"), "-ss goes before -i (input seek)");
        Assert.Equal("12.5", tv[tv.IndexOf("-ss") + 1]);

        Assert.Equal(400, Assert.Throws<RouteException>(() => Media.StreamArgs("/x", p, "web", 7, 0)).Status);

        // AC-3 copied for Tizen: the moov waits for the first fragment (dac3 needs packet data).
        var ac3 = p with { Audio = [new ProbeAudio(1, "ac3", 6, null)] };
        var t = Media.StreamArgs("/x/b.mkv", ac3, "tizen", null, 0);
        Assert.Equal(["-c:a", "copy"], t.SkipWhile(a => a != "-c:a").Take(2));
        Assert.Equal("frag_keyframe+empty_moov+default_base_moof+delay_moov", t[t.IndexOf("-movflags") + 1]);
    }

    [Fact]
    public void Sprite_layout_follows_the_contract()
    {
        var a = Sprites.Layout("u", 12, 640, 360);
        Assert.Equal(new SpriteInfo("u", 2, 10, 1, 160, 90, 6), a);
        var b = Sprites.Layout("u", 3600, 1920, 1080);
        Assert.Equal(36, b.Interval);
        Assert.Equal(100, b.Count);
        Assert.Equal(10, b.Rows);
        var portrait = Sprites.Layout("u", 60, 1080, 1920);
        Assert.Equal(284, portrait.Height);
        Assert.Equal(30, portrait.Count);
        Assert.Equal(3, portrait.Rows);
    }
}

public class JpegTests
{
    private static byte[] MinimalJpeg() => [0xFF, 0xD8, 0xFF, 0xE0, 0x00, 0x04, 0x4A, 0x46, 0xFF, 0xDA, 0x00, 0x02, 0x11, 0x22, 0xFF, 0xD9];

    [Theory]
    [InlineData(1, 90, 6)]
    [InlineData(1, 180, 3)]
    [InlineData(1, 270, 8)]
    [InlineData(6, 90, 3)]
    [InlineData(6, 270, 1)]
    [InlineData(8, 90, 1)]
    [InlineData(3, 180, 1)]
    [InlineData(2, 90, 7)]
    [InlineData(7, 90, 4)]
    [InlineData(4, 90, 5)]
    [InlineData(5, 90, 2)]
    public void Orientation_composition(int current, int degrees, int expected) => Assert.Equal(expected, Jpeg.Compose(current, degrees));

    [Fact]
    public void Rotating_twice_by_180_or_four_times_by_90_is_identity()
    {
        for (var o = 1; o <= 8; o++)
        {
            Assert.Equal(o, Jpeg.Compose(Jpeg.Compose(o, 180), 180));
            Assert.Equal(o, Jpeg.Compose(Jpeg.Compose(Jpeg.Compose(Jpeg.Compose(o, 90), 90), 90), 90));
        }
    }

    [Fact]
    public void A_jpeg_without_exif_gets_one_after_app0_and_then_is_patched_in_place()
    {
        var src = MinimalJpeg();
        Assert.Equal(1, Jpeg.Orientation(src));
        var once = Jpeg.Rotate(src, 90);
        Assert.Equal(6, Jpeg.Orientation(once));
        Assert.Equal(src.Length + 4 + 6 + 26, once.Length);
        Assert.Equal(0xE1, once[9]); // inserted after the 6-byte APP0 segment
        var twice = Jpeg.Rotate(once, 90);
        Assert.Equal(once.Length, twice.Length);
        Assert.Equal(3, Jpeg.Orientation(twice));
        Assert.Equal(src.AsSpan(^6).ToArray(), twice.AsSpan(^6).ToArray()); // scan data untouched
    }

    [Fact]
    public void Big_endian_exif_is_patched()
    {
        // APP1 Exif, MM, IFD0 with one entry: orientation = 8
        byte[] tiff = [0x4D, 0x4D, 0x00, 0x2A, 0x00, 0x00, 0x00, 0x08, 0x00, 0x01, 0x01, 0x12, 0x00, 0x03, 0x00, 0x00, 0x00, 0x01, 0x00, 0x08, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00];
        byte[] app1 = [.. "Exif\0\0"u8, .. tiff];
        byte[] jpeg = [0xFF, 0xD8, 0xFF, 0xE1, (byte)((app1.Length + 2) >> 8), (byte)(app1.Length + 2), .. app1, 0xFF, 0xD9];
        Assert.Equal(8, Jpeg.Orientation(jpeg));
        Assert.Equal(1, Jpeg.Orientation(Jpeg.Rotate(jpeg, 90)));
    }

    [Fact]
    public void Not_a_jpeg_is_400() => Assert.Equal(400, Assert.Throws<RouteException>(() => Jpeg.Rotate([1, 2, 3, 4], 90)).Status);
}

public class ZipStreamTests
{
    [Fact]
    public async Task Writes_a_stored_zip_that_standard_readers_open()
    {
        var d = Directory.CreateTempSubdirectory("route-zip-").FullName;
        try
        {
            Directory.CreateDirectory(Path.Combine(d, "R", "folder", "sub"));
            File.WriteAllText(Path.Combine(d, "R", "folder", "a.txt"), "hello");
            File.WriteAllBytes(Path.Combine(d, "R", "folder", "sub", "b.bin"), Enumerable.Range(0, 300_000).Select(i => (byte)i).ToArray());
            File.WriteAllText(Path.Combine(d, "R", "top 日本.txt"), "top");
            var guard = new PathGuard(RouteSettings.ParseRoots($"R={Path.Combine(d, "R")}"));

            using var ms = new NonSeekable();
            var zip = new ZipStream(ms);
            await zip.AddAll([guard.Resolve("/R/folder"), guard.Resolve("/R/top 日本.txt"), guard.Resolve("/R/top 日本.txt")], CancellationToken.None);
            await zip.Finish(CancellationToken.None);

            using var read = new ZipArchive(new MemoryStream(ms.ToArray()), ZipArchiveMode.Read);
            var names = read.Entries.Select(e => e.FullName).ToArray();
            Assert.Equal(["folder/", "folder/a.txt", "folder/sub/", "folder/sub/b.bin", "top 日本.txt", "top 日本 (1).txt"], names);
            Assert.All(read.Entries, e => Assert.Equal(e.Length, e.CompressedLength)); // stored
            using (var s = new StreamReader(read.GetEntry("folder/a.txt")!.Open())) Assert.Equal("hello", s.ReadToEnd());
            using var bin = new MemoryStream();
            using (var s = read.GetEntry("folder/sub/b.bin")!.Open()) s.CopyTo(bin); // CRC is verified while reading
            Assert.Equal(300_000, bin.Length);
        }
        finally { Directory.Delete(d, true); }
    }

    /// <summary>Like the response body: write-only, no seeking.</summary>
    private sealed class NonSeekable : MemoryStream
    {
        public override bool CanSeek => false;
        public override long Position { get => base.Position; set => throw new NotSupportedException(); }
        public override long Seek(long offset, SeekOrigin loc) => throw new NotSupportedException();
    }
}
