namespace Route.Server.Tests;

public sealed class PathGuardTests : IDisposable
{
    private readonly string _base = Directory.CreateTempSubdirectory("route-guard-").FullName;
    private readonly string _videos;
    private readonly string _outside;
    private readonly PathGuard _guard;

    public PathGuardTests()
    {
        _videos = Path.Combine(_base, "roots", "Videos");
        _outside = Path.Combine(_base, "outside");
        Directory.CreateDirectory(Path.Combine(_videos, "OBS"));
        Directory.CreateDirectory(Path.Combine(_videos, PathGuard.TrashDir, "abc"));
        Directory.CreateDirectory(Path.Combine(_base, "roots", "Videos2"));
        Directory.CreateDirectory(_outside);
        File.WriteAllText(Path.Combine(_outside, "secret.txt"), "secret");
        File.WriteAllText(Path.Combine(_videos, "OBS", "clip.mkv"), "x");
        _guard = new PathGuard(RouteSettings.ParseRoots($"Videos={_videos};Pics={Path.Combine(_base, "roots", "Videos2")}:ro"));
    }

    public void Dispose()
    {
        try { Directory.Delete(_base, true); } catch (IOException) { }
    }

    private static int StatusOf(Action a) => Assert.ThrowsAny<RouteException>(a).Status;

    [Fact]
    public void Resolves_a_normal_path_to_the_host_path()
    {
        var r = _guard.Resolve("/Videos/OBS/clip.mkv");
        Assert.Equal(Path.Combine(_videos, "OBS", "clip.mkv"), r.FullPath);
        Assert.Equal("/Videos/OBS/clip.mkv", r.Virtual);
        Assert.Equal("OBS/clip.mkv", r.Rel);
        Assert.Equal("clip.mkv", r.Name);
        Assert.Equal("/Videos/OBS", r.ParentVirtual);
        Assert.False(r.IsRoot);
    }

    [Fact]
    public void The_root_itself_and_a_trailing_slash_resolve()
    {
        var r = _guard.Resolve("/Videos/");
        Assert.True(r.IsRoot);
        Assert.Equal(_videos, r.FullPath);
        Assert.Equal("/Videos", r.Virtual);
        Assert.Equal("/", r.ParentVirtual);
        Assert.Equal("/Videos/OBS", _guard.Resolve("/Videos/OBS/").Virtual);
    }

    [Fact]
    public void Non_existent_tails_resolve_so_creates_can_use_them()
    {
        var r = _guard.Resolve("/Videos/new/deeper/file.txt");
        Assert.Equal(Path.Combine(_videos, "new", "deeper", "file.txt"), r.FullPath);
    }

    [Theory]
    [InlineData("/Videos/..")]
    [InlineData("/Videos/../outside/secret.txt")]
    [InlineData("/Videos/OBS/../../outside")]
    [InlineData("/Videos/./OBS")]
    [InlineData("/Videos//OBS")]
    [InlineData("/Videos/OBS\\..\\..\\outside")]
    [InlineData("/Videos/a\0b")]
    [InlineData("Videos/OBS")]
    [InlineData("")]
    [InlineData(null)]
    public void Bad_syntax_is_400(string? path) => Assert.Equal(400, StatusOf(() => _guard.Resolve(path)));

    [Theory]
    [InlineData("/Videos/.route-trash")]
    [InlineData("/Videos/.route-trash/abc")]
    [InlineData("/Videos/OBS/.route-trash/x")]
    [InlineData("/Videos/.ROUTE-TRASH/abc")]
    [InlineData("/Videos/.Route-Trash")]
    public void The_trash_is_never_reachable(string path) => Assert.Equal(403, StatusOf(() => _guard.Resolve(path)));

    [Fact]
    public void Unknown_roots_are_404_and_slash_is_not_a_folder()
    {
        Assert.Equal(404, StatusOf(() => _guard.Resolve("/Nope/x")));
        Assert.Equal(400, StatusOf(() => _guard.Resolve("/")));
        // A root whose name is a prefix of another root's folder name is still only itself.
        Assert.Equal(404, StatusOf(() => _guard.Resolve("/Videos2/x")));
    }

    [Fact]
    public void Root_names_match_ignoring_case_but_the_virtual_path_uses_the_configured_name()
    {
        var r = _guard.Resolve("/videos/OBS");
        Assert.Equal("/Videos/OBS", r.Virtual);
    }

    [Fact]
    public void Read_only_roots_refuse_writes_with_403()
    {
        var r = _guard.Resolve("/Pics/x.jpg");
        Assert.True(r.Root.ReadOnly);
        Assert.Equal(403, Assert.Throws<RouteException>(r.RequireWritable).Status);
        _guard.Resolve("/Videos/x.jpg").RequireWritable(); // no throw
    }

    [Fact]
    public void Drive_like_segments_are_rejected_on_windows()
    {
        if (!OperatingSystem.IsWindows()) return;
        Assert.Equal(400, StatusOf(() => _guard.Resolve("/Videos/C:")));
        Assert.Equal(400, StatusOf(() => _guard.Resolve("/Videos/C:/Windows")));
        Assert.Equal(400, StatusOf(() => _guard.Resolve("/Videos/file.txt:stream")));
    }

    [Fact]
    public void Unicode_names_resolve_unchanged()
    {
        var name = "日本語 ファイル – café 🎬.mkv";
        File.WriteAllText(Path.Combine(_videos, name), "x");
        var r = _guard.Resolve("/Videos/" + name);
        Assert.True(File.Exists(r.FullPath));
        Assert.Equal("/Videos/" + name, r.Virtual);
    }

    [Fact]
    public void Case_of_the_relative_part_is_kept_as_given()
    {
        var r = _guard.Resolve("/Videos/obs/CLIP.MKV");
        Assert.Equal("/Videos/obs/CLIP.MKV", r.Virtual);
        Assert.StartsWith(_videos, r.FullPath, StringComparison.OrdinalIgnoreCase);
    }

    [SymlinkFact]
    public void A_symlink_pointing_outside_the_root_is_403()
    {
        Directory.CreateSymbolicLink(Path.Combine(_videos, "escape"), _outside);
        File.CreateSymbolicLink(Path.Combine(_videos, "secret-link.txt"), Path.Combine(_outside, "secret.txt"));
        Assert.Equal(403, StatusOf(() => _guard.Resolve("/Videos/escape")));
        Assert.Equal(403, StatusOf(() => _guard.Resolve("/Videos/escape/secret.txt")));
        Assert.Equal(403, StatusOf(() => _guard.Resolve("/Videos/escape/new-file.txt")));
        Assert.Equal(403, StatusOf(() => _guard.Resolve("/Videos/secret-link.txt")));
    }

    [SymlinkFact]
    public void A_relative_symlink_climbing_out_is_403()
    {
        Directory.CreateSymbolicLink(Path.Combine(_videos, "OBS", "up"), Path.Combine("..", "..", "..", "outside"));
        Assert.Equal(403, StatusOf(() => _guard.Resolve("/Videos/OBS/up/secret.txt")));
    }

    [SymlinkFact]
    public void A_chain_of_links_ending_outside_is_403()
    {
        Directory.CreateSymbolicLink(Path.Combine(_base, "hop"), _outside);
        Directory.CreateSymbolicLink(Path.Combine(_videos, "chain"), Path.Combine(_base, "hop"));
        Assert.Equal(403, StatusOf(() => _guard.Resolve("/Videos/chain/secret.txt")));
    }

    [SymlinkFact]
    public void A_symlink_inside_the_root_is_followed()
    {
        Directory.CreateSymbolicLink(Path.Combine(_videos, "obs-link"), Path.Combine(_videos, "OBS"));
        var r = _guard.Resolve("/Videos/obs-link/clip.mkv");
        Assert.Equal(Path.Combine(_videos, "OBS", "clip.mkv"), r.FullPath);
        Assert.Equal("/Videos/obs-link/clip.mkv", r.Virtual);
    }

    [SymlinkFact]
    public void A_symlink_into_the_trash_is_403()
    {
        Directory.CreateSymbolicLink(Path.Combine(_videos, "sneaky"), Path.Combine(_videos, PathGuard.TrashDir));
        Assert.Equal(403, StatusOf(() => _guard.Resolve("/Videos/sneaky/abc")));
    }

    [SymlinkFact]
    public void A_link_loop_is_403_not_a_hang()
    {
        Directory.CreateSymbolicLink(Path.Combine(_videos, "loop-a"), Path.Combine(_videos, "loop-b"));
        Directory.CreateSymbolicLink(Path.Combine(_videos, "loop-b"), Path.Combine(_videos, "loop-a"));
        Assert.Equal(403, StatusOf(() => _guard.Resolve("/Videos/loop-a/x")));
    }

    [SymlinkFact]
    public void A_root_that_is_itself_a_symlink_works()
    {
        var link = Path.Combine(_base, "videos-link");
        Directory.CreateSymbolicLink(link, _videos);
        var g = new PathGuard(RouteSettings.ParseRoots($"V={link}"));
        var r = g.Resolve("/V/OBS/clip.mkv");
        Assert.True(File.Exists(r.FullPath));
        Assert.Equal(400, StatusOf(() => g.Resolve("/V/OBS/../../outside")));
    }

    [Fact]
    public void Within_compares_whole_segments()
    {
        var sep = Path.DirectorySeparatorChar;
        Assert.True(PathGuard.Within($"{sep}roots{sep}a", $"{sep}roots{sep}a"));
        Assert.True(PathGuard.Within($"{sep}roots{sep}a", $"{sep}roots{sep}a{sep}b"));
        Assert.False(PathGuard.Within($"{sep}roots{sep}a", $"{sep}roots{sep}ab"));
        Assert.False(PathGuard.Within($"{sep}roots{sep}a", $"{sep}roots"));
    }

    [Fact]
    public void Child_validates_the_new_name()
    {
        var dir = _guard.Resolve("/Videos/OBS");
        Assert.Equal("/Videos/OBS/new.txt", _guard.Child(dir, "new.txt").Virtual);
        Assert.Equal(400, StatusOf(() => _guard.Child(dir, "../x")));
        Assert.Equal(400, StatusOf(() => _guard.Child(dir, "..")));
        Assert.Equal(400, StatusOf(() => _guard.Child(dir, ".route-trash")));
    }

    [Fact]
    public void ToVirtual_maps_host_paths_back()
    {
        var root = _guard.Root("Videos")!;
        Assert.Equal("/Videos/OBS/clip.mkv", _guard.ToVirtual(root, Path.Combine(_videos, "OBS", "clip.mkv")));
        Assert.Equal("/Videos", _guard.ToVirtual(root, _videos));
    }
}

public class NamesTests
{
    [Theory]
    [InlineData("clip.mkv")]
    [InlineData("My Folder")]
    [InlineData(".hidden")]
    [InlineData("日本語.txt")]
    [InlineData("emoji 🎬.mp4")]
    [InlineData("a..b")]
    [InlineData(" leading space")]
    [InlineData("CONSOLE.txt")]
    public void Valid_names(string name) => Assert.Null(Names.Check(name));

    [Theory]
    [InlineData("")]
    [InlineData(null)]
    [InlineData(".")]
    [InlineData("..")]
    [InlineData("a/b")]
    [InlineData("a\\b")]
    [InlineData("a\0b")]
    [InlineData("trailing.")]
    [InlineData("trailing ")]
    [InlineData("   ")]
    [InlineData("CON")]
    [InlineData("con.txt")]
    [InlineData("NUL")]
    [InlineData("com1.log")]
    [InlineData("LPT9")]
    [InlineData("tab\tname")]
    [InlineData("what?.txt")]
    [InlineData("a:b")]
    [InlineData(".route-trash")]
    [InlineData(".ROUTE-TRASH")]
    public void Invalid_names(string? name) => Assert.NotNull(Names.Check(name));

    [Fact]
    public void Names_are_limited_to_255_utf8_bytes()
    {
        Assert.Null(Names.Check(new string('a', 255)));
        Assert.NotNull(Names.Check(new string('a', 256)));
        Assert.Null(Names.Check(new string('é', 127))); // 254 bytes
        Assert.NotNull(Names.Check(new string('é', 128))); // 256 bytes
    }

    [Theory]
    [InlineData("clip.mkv", 1, false, "clip (1).mkv")]
    [InlineData("clip.mkv", 2, false, "clip (2).mkv")]
    [InlineData("archive.tar.gz", 1, false, "archive.tar (1).gz")]
    [InlineData("README", 1, false, "README (1)")]
    [InlineData(".bashrc", 1, false, ".bashrc (1)")]
    [InlineData("My.Folder", 1, true, "My.Folder (1)")]
    public void Numbered_names(string name, int n, bool dir, string expected) => Assert.Equal(expected, Names.Numbered(name, n, dir));

    [Fact]
    public void FreeName_picks_the_first_gap()
    {
        var d = Directory.CreateTempSubdirectory("route-names-").FullName;
        try
        {
            Assert.Equal("a.txt", Names.FreeName(d, "a.txt", false));
            File.WriteAllText(Path.Combine(d, "a.txt"), "");
            Assert.Equal("a (1).txt", Names.FreeName(d, "a.txt", false));
            File.WriteAllText(Path.Combine(d, "a (1).txt"), "");
            Assert.Equal("a (2).txt", Names.FreeName(d, "a.txt", false));
            Assert.Equal("a (2).txt", Names.FreeName(d, "a.txt", false, tryPlain: false));
            Directory.CreateDirectory(Path.Combine(d, "dir"));
            Assert.Equal("dir (1)", Names.FreeName(d, "dir", true));
        }
        finally { Directory.Delete(d, true); }
    }
}
