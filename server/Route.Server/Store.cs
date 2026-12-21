using Microsoft.Data.Sqlite;

namespace Route.Server;

/// <summary>A trash row: Root = root name, OriginalPath = the virtual path it was deleted from.</summary>
public sealed record TrashRow(string Id, string Root, string Name, string OriginalPath, string DeletedAt, long Size, bool Dir);

/// <summary>An upload session; the partial bytes live in <c>/data/uploads/&lt;id&gt;.part</c>.</summary>
public sealed record UploadRow(string Id, string User, string Dir, string Name, long Size, string Conflict, string Created);

/// <summary>A hidden PIN: base64 PBKDF2-SHA256 hash (32 bytes) and salt (16 bytes), with its iteration count.</summary>
public sealed record HiddenPinRow(string Hash, string Salt, int Iterations);

/// <summary>SQLite storage (<c>/data/route.db</c>). One pooled connection per operation; every statement is parameterised.</summary>
public sealed class Store
{
    private readonly string _connectionString;

    public Store(string dataDir)
    {
        Directory.CreateDirectory(dataDir);
        _connectionString = new SqliteConnectionStringBuilder
        {
            DataSource = Path.Combine(dataDir, "route.db"),
            Pooling = true,
        }.ToString();

        using var c = Open();
        Exec(c, "PRAGMA journal_mode=WAL");
        Exec(c, "CREATE TABLE IF NOT EXISTS trash(id TEXT PRIMARY KEY, root TEXT NOT NULL, name TEXT NOT NULL, original_path TEXT NOT NULL, deleted_at TEXT NOT NULL, size INTEGER NOT NULL, dir INTEGER NOT NULL)");
        Exec(c, "CREATE TABLE IF NOT EXISTS resume(user TEXT NOT NULL, path TEXT NOT NULL, position REAL NOT NULL, duration REAL NOT NULL, updated TEXT NOT NULL, PRIMARY KEY(user, path))");
        Exec(c, "CREATE TABLE IF NOT EXISTS state(user TEXT NOT NULL, key TEXT NOT NULL, json TEXT NOT NULL, updated TEXT NOT NULL, PRIMARY KEY(user, key))");
        Exec(c, "CREATE TABLE IF NOT EXISTS hidden_pins(user TEXT PRIMARY KEY, hash TEXT NOT NULL, salt TEXT NOT NULL, iterations INTEGER NOT NULL, updated TEXT NOT NULL)");
        Exec(c, "CREATE TABLE IF NOT EXISTS uploads(id TEXT PRIMARY KEY, user TEXT NOT NULL, dir TEXT NOT NULL, name TEXT NOT NULL, size INTEGER NOT NULL, conflict TEXT NOT NULL, created TEXT NOT NULL)");
    }

    private SqliteConnection Open()
    {
        var c = new SqliteConnection(_connectionString);
        c.Open();
        return c;
    }

    private static int Exec(SqliteConnection c, string sql, params (string, object?)[] args)
    {
        using var cmd = c.CreateCommand();
        cmd.CommandText = sql;
        foreach (var (k, v) in args) cmd.Parameters.AddWithValue(k, v ?? DBNull.Value);
        return cmd.ExecuteNonQuery();
    }

    private List<T> Query<T>(string sql, Func<SqliteDataReader, T> read, params (string, object?)[] args)
    {
        using var c = Open();
        using var cmd = c.CreateCommand();
        cmd.CommandText = sql;
        foreach (var (k, v) in args) cmd.Parameters.AddWithValue(k, v ?? DBNull.Value);
        using var r = cmd.ExecuteReader();
        var list = new List<T>();
        while (r.Read()) list.Add(read(r));
        return list;
    }

    private static string Now() => Iso.Format(DateTime.UtcNow);

    // ---- trash ----

    private const string TrashCols = "id, root, name, original_path, deleted_at, size, dir";
    private static TrashRow ReadTrash(SqliteDataReader r) =>
        new(r.GetString(0), r.GetString(1), r.GetString(2), r.GetString(3), r.GetString(4), r.GetInt64(5), r.GetInt32(6) != 0);

    public void AddTrash(TrashRow t)
    {
        using var c = Open();
        Exec(c, $"INSERT INTO trash({TrashCols}) VALUES($id, $r, $n, $o, $d, $s, $dir)",
            ("$id", t.Id), ("$r", t.Root), ("$n", t.Name), ("$o", t.OriginalPath), ("$d", t.DeletedAt), ("$s", t.Size), ("$dir", t.Dir ? 1 : 0));
    }

    public List<TrashRow> Trash() => Query($"SELECT {TrashCols} FROM trash ORDER BY deleted_at DESC, id", ReadTrash);

    public TrashRow? TrashItem(string id) => Query($"SELECT {TrashCols} FROM trash WHERE id = $id", ReadTrash, ("$id", id)).FirstOrDefault();

    public void RemoveTrash(string id)
    {
        using var c = Open();
        Exec(c, "DELETE FROM trash WHERE id = $id", ("$id", id));
    }

    // ---- resume (per user) ----

    public ResumeInfo? GetResume(string user, string path) =>
        Query("SELECT position, duration, updated FROM resume WHERE user = $u AND path = $p",
            r => new ResumeInfo(r.GetDouble(0), r.GetDouble(1), r.GetString(2)), ("$u", user), ("$p", path)).FirstOrDefault();

    /// <summary>Every user's resume points, newest first (Smart Hub Preview: the household's "continue watching").</summary>
    public List<(string Path, double Position, double Duration, string Updated)> AllResume() =>
        Query("SELECT path, position, duration, updated FROM resume ORDER BY updated DESC, rowid DESC",
            r => (r.GetString(0), r.GetDouble(1), r.GetDouble(2), r.GetString(3)));

    public void PutResume(string user, string path, double position, double duration)
    {
        using var c = Open();
        Exec(c, "INSERT INTO resume(user, path, position, duration, updated) VALUES($u, $p, $pos, $d, $t) " +
                "ON CONFLICT(user, path) DO UPDATE SET position = $pos, duration = $d, updated = $t",
            ("$u", user), ("$p", path), ("$pos", position), ("$d", duration), ("$t", Now()));
    }

    public void ClearResume(string user, string path)
    {
        using var c = Open();
        Exec(c, "DELETE FROM resume WHERE user = $u AND path = $p", ("$u", user), ("$p", path));
    }

    // ---- per-user state blobs ----

    public string? GetState(string user, string key) =>
        Query("SELECT json FROM state WHERE user = $u AND key = $k", r => r.GetString(0), ("$u", user), ("$k", key)).FirstOrDefault();

    public void PutState(string user, string key, string json)
    {
        using var c = Open();
        Exec(c, "INSERT INTO state(user, key, json, updated) VALUES($u, $k, $j, $t) ON CONFLICT(user, key) DO UPDATE SET json = $j, updated = $t",
            ("$u", user), ("$k", key), ("$j", json), ("$t", Now()));
    }

    // ---- hidden PINs (per transit user; PBKDF2-SHA256, base64 hash + salt) ----

    public HiddenPinRow? GetHiddenPin(string user) =>
        Query("SELECT hash, salt, iterations FROM hidden_pins WHERE user = $u",
            r => new HiddenPinRow(r.GetString(0), r.GetString(1), r.GetInt32(2)), ("$u", user)).FirstOrDefault();

    public void PutHiddenPin(string user, HiddenPinRow pin)
    {
        using var c = Open();
        Exec(c, "INSERT INTO hidden_pins(user, hash, salt, iterations, updated) VALUES($u, $h, $s, $i, $t) " +
                "ON CONFLICT(user) DO UPDATE SET hash = $h, salt = $s, iterations = $i, updated = $t",
            ("$u", user), ("$h", pin.Hash), ("$s", pin.Salt), ("$i", pin.Iterations), ("$t", Now()));
    }

    // ---- uploads ----

    private const string UploadCols = "id, user, dir, name, size, conflict, created";
    private static UploadRow ReadUpload(SqliteDataReader r) =>
        new(r.GetString(0), r.GetString(1), r.GetString(2), r.GetString(3), r.GetInt64(4), r.GetString(5), r.GetString(6));

    public void AddUpload(UploadRow u)
    {
        using var c = Open();
        Exec(c, $"INSERT INTO uploads({UploadCols}) VALUES($id, $u, $d, $n, $s, $c, $t)",
            ("$id", u.Id), ("$u", u.User), ("$d", u.Dir), ("$n", u.Name), ("$s", u.Size), ("$c", u.Conflict), ("$t", u.Created));
    }

    public UploadRow? Upload(string id) => Query($"SELECT {UploadCols} FROM uploads WHERE id = $id", ReadUpload, ("$id", id)).FirstOrDefault();

    public UploadRow? FindUpload(string user, string dir, string name, long size) =>
        Query($"SELECT {UploadCols} FROM uploads WHERE user = $u AND dir = $d AND name = $n AND size = $s ORDER BY created DESC",
            ReadUpload, ("$u", user), ("$d", dir), ("$n", name), ("$s", size)).FirstOrDefault();

    public List<UploadRow> Uploads() => Query($"SELECT {UploadCols} FROM uploads", ReadUpload);

    public void SetUploadConflict(string id, string conflict)
    {
        using var c = Open();
        Exec(c, "UPDATE uploads SET conflict = $c WHERE id = $id", ("$c", conflict), ("$id", id));
    }

    public void RemoveUpload(string id)
    {
        using var c = Open();
        Exec(c, "DELETE FROM uploads WHERE id = $id", ("$id", id));
    }
}
