namespace Route.Server.Tests;

/// <summary>Ops + trash against real temp folders (no HTTP).</summary>
public sealed class OpsTests : IDisposable
{
    private readonly string _base = Directory.CreateTempSubdirectory("route-ops-").FullName;
    private readonly PathGuard _guard;
    private readonly Store _store;
    private readonly Ops _ops;

    public OpsTests()
    {
        foreach (var r in new[] { "A", "B", "Ro" }) Directory.CreateDirectory(Path.Combine(_base, "roots", r));
        _guard = new PathGuard(RouteSettings.ParseRoots($"A={P("A")};B={P("B")};Ro={P("Ro")}:ro"));
        _store = new Store(Path.Combine(_base, "data"));
        _ops = new Ops(_guard, _store);
    }

    public void Dispose()
    {
        Microsoft.Data.Sqlite.SqliteConnection.ClearAllPools();
        try { Directory.Delete(_base, true); } catch (IOException) { }
    }

    private string P(string rel) => Path.Combine(_base, "roots", rel.Replace('/', Path.DirectorySeparatorChar));

    private string W(string rel, string text = "x")
    {
        Directory.CreateDirectory(Path.GetDirectoryName(P(rel))!);
        File.WriteAllText(P(rel), text);
        return P(rel);
    }

    private static int StatusOf(Action a) => Assert.ThrowsAny<RouteException>(a).Status;

    [Fact]
    public void Mkdir_creates_once_and_needs_the_parent()
    {
        Assert.Equal("/A/New", _ops.Mkdir("/A/New"));
        Assert.True(Directory.Exists(P("A/New")));
        Assert.Equal(409, StatusOf(() => _ops.Mkdir("/A/New")));
        Assert.Equal(404, StatusOf(() => _ops.Mkdir("/A/missing/child")));
        Assert.Equal(400, StatusOf(() => _ops.Mkdir("/A/bad.")));
        Assert.Equal(403, StatusOf(() => _ops.Mkdir("/Ro/x")));
    }

    [Fact]
    public void Rename_files_and_folders()
    {
        W("A/f/one.txt");
        W("A/two.txt");
        Assert.Equal("/A/f/uno.txt", _ops.Rename("/A/f/one.txt", "uno.txt"));
        Assert.True(File.Exists(P("A/f/uno.txt")));
        Assert.Equal("/A/g", _ops.Rename("/A/f", "g"));
        Assert.True(File.Exists(P("A/g/uno.txt")));
        Assert.Equal(409, StatusOf(() => _ops.Rename("/A/two.txt", "g")));
        Assert.Equal(400, StatusOf(() => _ops.Rename("/A/two.txt", "x/y")));
        Assert.Equal(400, StatusOf(() => _ops.Rename("/A/two.txt", "..")));
        Assert.Equal(400, StatusOf(() => _ops.Rename("/A", "Z")));
        Assert.Equal(404, StatusOf(() => _ops.Rename("/A/nope", "x")));
    }

    [Fact]
    public void Rename_can_change_only_the_case()
    {
        W("A/photo.JPG");
        Assert.Equal("/A/photo.jpg", _ops.Rename("/A/photo.JPG", "photo.jpg"));
        Assert.Contains("photo.jpg", Directory.GetFiles(P("A")).Select(Path.GetFileName));
    }

    [Fact]
    public void Copy_with_each_conflict_mode()
    {
        W("A/src/a.txt", "new");
        W("A/src/b.txt", "new-b");
        W("B/dst/a.txt", "old");

        var fail = Assert.Throws<ConflictException>(() => _ops.Transfer(false, ["/A/src/a.txt", "/A/src/b.txt"], "/B/dst", ConflictMode.Fail));
        Assert.Equal(["/B/dst/a.txt"], fail.Conflicts);
        Assert.False(File.Exists(P("B/dst/b.txt"))); // fail: nothing happens

        var skip = _ops.Transfer(false, ["/A/src/a.txt", "/A/src/b.txt"], "/B/dst", ConflictMode.Skip);
        Assert.Equal(["/B/dst/b.txt"], skip.Done);
        Assert.Equal(["/A/src/a.txt"], skip.Skipped);
        Assert.Equal(["/B/dst/a.txt"], skip.Conflicts);
        Assert.Equal("old", File.ReadAllText(P("B/dst/a.txt")));

        var rename = _ops.Transfer(false, ["/A/src/a.txt"], "/B/dst", ConflictMode.Rename);
        Assert.Equal(["/B/dst/a (1).txt"], rename.Done);
        var rename2 = _ops.Transfer(false, ["/A/src/a.txt"], "/B/dst", ConflictMode.Rename);
        Assert.Equal(["/B/dst/a (2).txt"], rename2.Done);

        var over = _ops.Transfer(false, ["/A/src/a.txt"], "/B/dst", ConflictMode.Overwrite);
        Assert.Equal(["/B/dst/a.txt"], over.Done);
        Assert.Equal("new", File.ReadAllText(P("B/dst/a.txt")));
        Assert.True(File.Exists(P("A/src/a.txt"))); // copy keeps the source
        var trashed = Assert.Single(_ops.ListTrash()); // the overwritten file is recoverable
        Assert.Equal("/B/dst/a.txt", trashed.OriginalPath);
    }

    [Fact]
    public void Copying_into_the_same_folder_with_rename_makes_numbered_copies()
    {
        W("A/clip.mkv");
        Assert.Equal(["/A/clip (1).mkv"], _ops.Transfer(false, ["/A/clip.mkv"], "/A", ConflictMode.Rename).Done);
        Assert.Equal(["/A/clip (2).mkv"], _ops.Transfer(false, ["/A/clip.mkv"], "/A", ConflictMode.Rename).Done);
        Assert.Equal(["/A/clip.mkv"], _ops.Transfer(false, ["/A/clip.mkv"], "/A", ConflictMode.Overwrite).Skipped);
    }

    [Fact]
    public void Recursive_folder_copy_and_move_across_roots()
    {
        W("A/tree/one.txt", "1");
        W("A/tree/sub/two.txt", "2");
        Directory.CreateDirectory(P("A/tree/empty"));
        var copy = _ops.Transfer(false, ["/A/tree"], "/B", ConflictMode.Fail);
        Assert.Equal(["/B/tree"], copy.Done);
        Assert.Equal("2", File.ReadAllText(P("B/tree/sub/two.txt")));
        Assert.True(Directory.Exists(P("B/tree/empty")));

        var move = _ops.Transfer(true, ["/A/tree"], "/B", ConflictMode.Rename);
        Assert.Equal(["/B/tree (1)"], move.Done);
        Assert.False(Directory.Exists(P("A/tree")));
        Assert.Equal("1", File.ReadAllText(P("B/tree (1)/one.txt")));
    }

    [Fact]
    public void Move_within_a_root_and_onto_itself()
    {
        W("A/x/file.txt", "f");
        Directory.CreateDirectory(P("A/y"));
        Assert.Equal(["/A/y/file.txt"], _ops.Transfer(true, ["/A/x/file.txt"], "/A/y", ConflictMode.Fail).Done);
        Assert.Equal(["/A/y/file.txt"], _ops.Transfer(true, ["/A/y/file.txt"], "/A/y", ConflictMode.Fail).Skipped);
    }

    [Fact]
    public void A_folder_cannot_go_inside_itself()
    {
        Directory.CreateDirectory(P("A/f/inner"));
        Assert.Equal(400, StatusOf(() => _ops.Transfer(true, ["/A/f"], "/A/f/inner", ConflictMode.Fail)));
        Assert.Equal(400, StatusOf(() => _ops.Transfer(false, ["/A/f"], "/A/f", ConflictMode.Rename)));
    }

    [Fact]
    public void Read_only_roots_block_moves_out_and_writes_in()
    {
        W("Ro/keep.txt");
        W("A/a.txt");
        Assert.Equal(403, StatusOf(() => _ops.Transfer(true, ["/Ro/keep.txt"], "/A", ConflictMode.Fail)));
        Assert.Equal(403, StatusOf(() => _ops.Transfer(false, ["/A/a.txt"], "/Ro", ConflictMode.Fail)));
        Assert.Equal(["/A/keep.txt"], _ops.Transfer(false, ["/Ro/keep.txt"], "/A", ConflictMode.Fail).Done); // copying out is fine
        Assert.Equal(403, StatusOf(() => _ops.Delete(["/Ro/keep.txt"])));
    }

    [Fact]
    public void Delete_moves_into_the_root_trash_and_restore_brings_it_back()
    {
        W("A/dir/a.txt", "content");
        W("A/dir/sub/b.txt", "bb");
        _ops.Delete(["/A/dir/a.txt", "/A/dir/sub"]);
        Assert.False(File.Exists(P("A/dir/a.txt")));
        var items = _ops.ListTrash();
        Assert.Equal(2, items.Count);
        var file = items.Single(i => i.Name == "a.txt");
        Assert.Equal("/A/dir/a.txt", file.OriginalPath);
        Assert.Equal(7, file.Size);
        Assert.False(file.Dir);
        var dir = items.Single(i => i.Name == "sub");
        Assert.True(dir.Dir);
        Assert.Equal(2, dir.Size);
        Assert.True(File.Exists(P($"A/{PathGuard.TrashDir}/{file.Id}/a.txt")));

        var restored = _ops.Restore([file.Id, dir.Id], ConflictMode.Fail);
        Assert.Equal(["/A/dir/a.txt", "/A/dir/sub"], restored.Done);
        Assert.Equal("content", File.ReadAllText(P("A/dir/a.txt")));
        Assert.Equal("bb", File.ReadAllText(P("A/dir/sub/b.txt")));
        Assert.Empty(_ops.ListTrash());
        Assert.Empty(Directory.GetDirectories(P($"A/{PathGuard.TrashDir}")));
    }

    [Fact]
    public void Restore_conflicts_and_missing_parents()
    {
        W("A/deep/er/f.txt", "old");
        _ops.Delete(["/A/deep/er/f.txt"]);
        W("A/deep/er/f.txt", "newer");
        var id = _ops.ListTrash()[0].Id;

        var c = Assert.Throws<ConflictException>(() => _ops.Restore([id], ConflictMode.Fail));
        Assert.Equal(["/A/deep/er/f.txt"], c.Conflicts);
        Assert.Equal([id], _ops.Restore([id], ConflictMode.Skip).Skipped);
        Assert.Equal(["/A/deep/er/f (1).txt"], _ops.Restore([id], ConflictMode.Rename).Done);
        Assert.Equal("old", File.ReadAllText(P("A/deep/er/f (1).txt")));

        _ops.Delete(["/A/deep"]);
        var deep = _ops.ListTrash().Single();
        Assert.Equal(["/A/deep"], _ops.Restore([deep.Id], ConflictMode.Fail).Done);

        // A deleted folder's parent is gone: restore recreates it.
        W("A/p/q/r.txt");
        _ops.Delete(["/A/p/q/r.txt"]);
        Directory.Delete(P("A/p"), true);
        var r = _ops.ListTrash().Single();
        Assert.Equal(["/A/p/q/r.txt"], _ops.Restore([r.Id], ConflictMode.Fail).Done);
    }

    [Fact]
    public void Purge_by_id_and_everything()
    {
        W("A/1.txt");
        W("A/2.txt");
        W("B/3.txt");
        _ops.Delete(["/A/1.txt", "/A/2.txt", "/B/3.txt"]);
        var one = _ops.ListTrash().Single(t => t.Name == "1.txt");
        _ops.Purge([one.Id]);
        Assert.Equal(2, _ops.ListTrash().Count);
        Assert.False(Directory.Exists(P($"A/{PathGuard.TrashDir}/{one.Id}")));
        Directory.CreateDirectory(P($"B/{PathGuard.TrashDir}/stray"));
        _ops.Purge(null);
        Assert.Empty(_ops.ListTrash());
        Assert.Empty(Directory.GetDirectories(P($"B/{PathGuard.TrashDir}")));
    }

    [Fact]
    public void Old_trash_is_purged_after_30_days()
    {
        W("A/old.txt");
        W("A/new.txt");
        _ops.Delete(["/A/old.txt", "/A/new.txt"]);
        var old = _ops.ListTrash().Single(t => t.Name == "old.txt");
        // Age one row by rewriting it.
        var row = _store.TrashItem(old.Id)!;
        _store.RemoveTrash(old.Id);
        _store.AddTrash(row with { DeletedAt = Iso.Format(DateTime.UtcNow.AddDays(-31)) });
        Assert.Equal(1, _ops.PurgeOld(DateTime.UtcNow));
        Assert.Equal("new.txt", Assert.Single(_ops.ListTrash()).Name);
        Assert.False(Directory.Exists(P($"A/{PathGuard.TrashDir}/{old.Id}")));
    }

    [Fact]
    public void Trash_rows_whose_files_vanished_are_dropped()
    {
        W("A/gone.txt");
        _ops.Delete(["/A/gone.txt"]);
        var id = _ops.ListTrash().Single().Id;
        Directory.Delete(P($"A/{PathGuard.TrashDir}/{id}"), true);
        Assert.Empty(_ops.ListTrash());
        Assert.Null(_store.TrashItem(id));
    }

    [Fact]
    public void Write_text_creates_and_replaces_text_files_only()
    {
        Assert.Equal("/A/notes.md", _ops.WriteText("/A/notes.md", "# hi"));
        Assert.Equal("# hi", File.ReadAllText(P("A/notes.md")));
        _ops.WriteText("/A/notes.md", "changed ✓");
        Assert.Equal("changed ✓", File.ReadAllText(P("A/notes.md")));
        Assert.Equal(400, StatusOf(() => _ops.WriteText("/A/movie.mkv", "x")));
        Assert.Equal(413, StatusOf(() => _ops.WriteText("/A/big.txt", new string('x', Ops.MaxTextBytes + 1))));
        Assert.Equal(404, StatusOf(() => _ops.WriteText("/A/missing/x.txt", "x")));
        Assert.Equal(403, StatusOf(() => _ops.WriteText("/Ro/x.txt", "x")));
        Assert.Empty(Directory.GetFiles(P("A"), ".route-tmp-*"));
    }

    [Fact]
    public void Conflict_parsing()
    {
        Assert.Equal(ConflictMode.Fail, Ops.ParseConflict(null));
        Assert.Equal(ConflictMode.Rename, Ops.ParseConflict(null, ConflictMode.Rename));
        Assert.Equal(ConflictMode.Overwrite, Ops.ParseConflict("overwrite"));
        Assert.Equal(400, StatusOf(() => Ops.ParseConflict("merge")));
        Assert.Equal(400, StatusOf(() => Ops.ParseConflict("skip", allowSkip: false)));
    }
}
