using System.Buffers.Binary;
using System.IO.Hashing;
using System.Text;

namespace Route.Server;

/// <summary>
/// Streams a ZIP (method "stored", no compression) to a non-seekable stream: each file's CRC goes into a data descriptor
/// after its bytes, sizes are known up front, ZIP64 records are written when a size, offset or count needs them.
/// Names are UTF-8 (flag bit 11).
/// </summary>
public sealed class ZipStream(Stream output)
{
    private const uint Max32 = 0xFFFFFFFF;
    private readonly List<CentralEntry> _entries = [];
    private long _pos;

    private sealed record CentralEntry(byte[] Name, bool Dir, uint Crc, long Size, long Offset, ushort Time, ushort Date, bool Descriptor);

    private async Task Write(byte[] data, CancellationToken ct)
    {
        await output.WriteAsync(data, ct);
        _pos += data.Length;
    }

    private static (ushort Time, ushort Date) Dos(DateTime utc)
    {
        var t = utc.ToLocalTime();
        if (t.Year < 1980) t = new DateTime(1980, 1, 1);
        if (t.Year > 2107) t = new DateTime(2107, 12, 31);
        return ((ushort)((t.Hour << 11) | (t.Minute << 5) | (t.Second / 2)), (ushort)(((t.Year - 1980) << 9) | (t.Month << 5) | t.Day));
    }

    public async Task AddDirectory(string name, DateTime mtimeUtc, CancellationToken ct)
    {
        var nameBytes = Encoding.UTF8.GetBytes(name.TrimEnd('/') + "/");
        var (time, date) = Dos(mtimeUtc);
        var offset = _pos;
        await Write(LocalHeader(nameBytes, time, date, 0, descriptor: false, zip64: false), ct);
        _entries.Add(new CentralEntry(nameBytes, true, 0, 0, offset, time, date, false));
    }

    public async Task AddFile(string name, string fullPath, CancellationToken ct)
    {
        var nameBytes = Encoding.UTF8.GetBytes(name);
        await using var fs = new FileStream(fullPath, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete, 1 << 16, useAsync: true);
        var size = fs.Length;
        var (time, date) = Dos(File.GetLastWriteTimeUtc(fullPath));
        var zip64 = size >= Max32;
        var offset = _pos;
        await Write(LocalHeader(nameBytes, time, date, size, descriptor: true, zip64), ct);
        var crc = new Crc32();
        var buf = new byte[1 << 17];
        long copied = 0;
        int n;
        while (copied < size && (n = await fs.ReadAsync(buf.AsMemory(0, (int)Math.Min(buf.Length, size - copied)), ct)) > 0)
        {
            crc.Append(buf.AsSpan(0, n));
            await output.WriteAsync(buf.AsMemory(0, n), ct);
            copied += n;
        }
        // A file that shrank while zipping: pad so the sizes in the headers stay true.
        if (copied < size)
        {
            var zero = new byte[Math.Min(buf.Length, size - copied)];
            while (copied < size)
            {
                var m = (int)Math.Min(zero.Length, size - copied);
                crc.Append(zero.AsSpan(0, m));
                await output.WriteAsync(zero.AsMemory(0, m), ct);
                copied += m;
            }
        }
        _pos += size;
        var crcValue = crc.GetCurrentHashAsUInt32();
        // Data descriptor: signature, crc, sizes (8 bytes each with ZIP64).
        var dd = new byte[zip64 ? 24 : 16];
        BinaryPrimitives.WriteUInt32LittleEndian(dd, 0x08074b50);
        BinaryPrimitives.WriteUInt32LittleEndian(dd.AsSpan(4), crcValue);
        if (zip64)
        {
            BinaryPrimitives.WriteInt64LittleEndian(dd.AsSpan(8), size);
            BinaryPrimitives.WriteInt64LittleEndian(dd.AsSpan(16), size);
        }
        else
        {
            BinaryPrimitives.WriteUInt32LittleEndian(dd.AsSpan(8), (uint)size);
            BinaryPrimitives.WriteUInt32LittleEndian(dd.AsSpan(12), (uint)size);
        }
        await Write(dd, ct);
        _entries.Add(new CentralEntry(nameBytes, false, crcValue, size, offset, time, date, true));
    }

    private static byte[] LocalHeader(byte[] name, ushort time, ushort date, long size, bool descriptor, bool zip64)
    {
        var extra = zip64 ? 20 : 0;
        var h = new byte[30 + name.Length + extra];
        var s = h.AsSpan();
        BinaryPrimitives.WriteUInt32LittleEndian(s, 0x04034b50);
        BinaryPrimitives.WriteUInt16LittleEndian(s[4..], (ushort)(zip64 ? 45 : 20));
        BinaryPrimitives.WriteUInt16LittleEndian(s[6..], (ushort)((descriptor ? 0x0008 : 0) | 0x0800));
        BinaryPrimitives.WriteUInt16LittleEndian(s[8..], 0); // stored
        BinaryPrimitives.WriteUInt16LittleEndian(s[10..], time);
        BinaryPrimitives.WriteUInt16LittleEndian(s[12..], date);
        BinaryPrimitives.WriteUInt32LittleEndian(s[14..], 0); // crc: in the data descriptor
        BinaryPrimitives.WriteUInt32LittleEndian(s[18..], zip64 ? Max32 : (uint)size);
        BinaryPrimitives.WriteUInt32LittleEndian(s[22..], zip64 ? Max32 : (uint)size);
        BinaryPrimitives.WriteUInt16LittleEndian(s[26..], (ushort)name.Length);
        BinaryPrimitives.WriteUInt16LittleEndian(s[28..], (ushort)extra);
        name.CopyTo(h, 30);
        if (zip64)
        {
            var e = s[(30 + name.Length)..];
            BinaryPrimitives.WriteUInt16LittleEndian(e, 0x0001);
            BinaryPrimitives.WriteUInt16LittleEndian(e[2..], 16);
            BinaryPrimitives.WriteInt64LittleEndian(e[4..], size);
            BinaryPrimitives.WriteInt64LittleEndian(e[12..], size);
        }
        return h;
    }

    /// <summary>Writes the central directory and the end records.</summary>
    public async Task Finish(CancellationToken ct)
    {
        var cdStart = _pos;
        foreach (var e in _entries)
        {
            var bigSize = e.Size >= Max32;
            var bigOffset = e.Offset >= Max32;
            var extraLen = (bigSize ? 16 : 0) + (bigOffset ? 8 : 0);
            var extra = extraLen > 0 ? extraLen + 4 : 0;
            var h = new byte[46 + e.Name.Length + extra];
            var s = h.AsSpan();
            BinaryPrimitives.WriteUInt32LittleEndian(s, 0x02014b50);
            BinaryPrimitives.WriteUInt16LittleEndian(s[4..], (3 << 8) | 45); // made by: Unix, 4.5
            BinaryPrimitives.WriteUInt16LittleEndian(s[6..], (ushort)(extra > 0 ? 45 : 20));
            BinaryPrimitives.WriteUInt16LittleEndian(s[8..], (ushort)((e.Descriptor ? 0x0008 : 0) | 0x0800));
            BinaryPrimitives.WriteUInt16LittleEndian(s[10..], 0);
            BinaryPrimitives.WriteUInt16LittleEndian(s[12..], e.Time);
            BinaryPrimitives.WriteUInt16LittleEndian(s[14..], e.Date);
            BinaryPrimitives.WriteUInt32LittleEndian(s[16..], e.Crc);
            BinaryPrimitives.WriteUInt32LittleEndian(s[20..], bigSize ? Max32 : (uint)e.Size);
            BinaryPrimitives.WriteUInt32LittleEndian(s[24..], bigSize ? Max32 : (uint)e.Size);
            BinaryPrimitives.WriteUInt16LittleEndian(s[28..], (ushort)e.Name.Length);
            BinaryPrimitives.WriteUInt16LittleEndian(s[30..], (ushort)extra);
            BinaryPrimitives.WriteUInt16LittleEndian(s[32..], 0); // comment
            BinaryPrimitives.WriteUInt16LittleEndian(s[34..], 0); // disk
            BinaryPrimitives.WriteUInt16LittleEndian(s[36..], 0); // internal attrs
            var mode = e.Dir ? 0x41ED : 0x81A4; // drwxr-xr-x / -rw-r--r--
            BinaryPrimitives.WriteUInt32LittleEndian(s[38..], (uint)(mode << 16) | (e.Dir ? 0x10u : 0u));
            BinaryPrimitives.WriteUInt32LittleEndian(s[42..], bigOffset ? Max32 : (uint)e.Offset);
            e.Name.CopyTo(h, 46);
            if (extra > 0)
            {
                var x = s[(46 + e.Name.Length)..];
                BinaryPrimitives.WriteUInt16LittleEndian(x, 0x0001);
                BinaryPrimitives.WriteUInt16LittleEndian(x[2..], (ushort)extraLen);
                var o = 4;
                if (bigSize)
                {
                    BinaryPrimitives.WriteInt64LittleEndian(x[o..], e.Size); o += 8;
                    BinaryPrimitives.WriteInt64LittleEndian(x[o..], e.Size); o += 8;
                }
                if (bigOffset) BinaryPrimitives.WriteInt64LittleEndian(x[o..], e.Offset);
            }
            await Write(h, ct);
        }
        var cdSize = _pos - cdStart;
        var count = _entries.Count;
        var needs64 = count >= 0xFFFF || cdStart >= Max32 || cdSize >= Max32;
        if (needs64)
        {
            var z64Start = _pos;
            var r = new byte[56];
            BinaryPrimitives.WriteUInt32LittleEndian(r, 0x06064b50);
            BinaryPrimitives.WriteInt64LittleEndian(r.AsSpan(4), 44);
            BinaryPrimitives.WriteUInt16LittleEndian(r.AsSpan(12), (3 << 8) | 45);
            BinaryPrimitives.WriteUInt16LittleEndian(r.AsSpan(14), 45);
            BinaryPrimitives.WriteInt64LittleEndian(r.AsSpan(24), count);
            BinaryPrimitives.WriteInt64LittleEndian(r.AsSpan(32), count);
            BinaryPrimitives.WriteInt64LittleEndian(r.AsSpan(40), cdSize);
            BinaryPrimitives.WriteInt64LittleEndian(r.AsSpan(48), cdStart);
            await Write(r, ct);
            var loc = new byte[20];
            BinaryPrimitives.WriteUInt32LittleEndian(loc, 0x07064b50);
            BinaryPrimitives.WriteInt64LittleEndian(loc.AsSpan(8), z64Start);
            BinaryPrimitives.WriteUInt32LittleEndian(loc.AsSpan(16), 1);
            await Write(loc, ct);
        }
        var end = new byte[22];
        BinaryPrimitives.WriteUInt32LittleEndian(end, 0x06054b50);
        BinaryPrimitives.WriteUInt16LittleEndian(end.AsSpan(8), (ushort)Math.Min(count, 0xFFFF));
        BinaryPrimitives.WriteUInt16LittleEndian(end.AsSpan(10), (ushort)Math.Min(count, 0xFFFF));
        BinaryPrimitives.WriteUInt32LittleEndian(end.AsSpan(12), cdSize >= Max32 ? Max32 : (uint)cdSize);
        BinaryPrimitives.WriteUInt32LittleEndian(end.AsSpan(16), cdStart >= Max32 ? Max32 : (uint)cdStart);
        await Write(end, ct);
        await output.FlushAsync(ct);
    }

    /// <summary>Adds resolved files/folders: folders recursively (links skipped, the trash never included), top-level names de-duplicated.</summary>
    public async Task AddAll(IEnumerable<Resolved> items, CancellationToken ct)
    {
        var used = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        foreach (var r in items)
        {
            var name = r.Name;
            var isDir = Directory.Exists(r.FullPath);
            for (var i = 1; !used.Add(name); i++) name = Names.Numbered(r.Name, i, isDir);
            if (!isDir) { await AddFile(name, r.FullPath, ct); continue; }
            await AddTree(name, new DirectoryInfo(r.FullPath), ct);
        }
    }

    private async Task AddTree(string prefix, DirectoryInfo dir, CancellationToken ct)
    {
        await AddDirectory(prefix, dir.LastWriteTimeUtc, ct);
        List<FileSystemInfo> items;
        try { items = dir.EnumerateFileSystemInfos("*", Files.Shallow).OrderBy(f => f.Name, StringComparer.Ordinal).ToList(); }
        catch (Exception e) when (e is IOException or UnauthorizedAccessException) { return; }
        foreach (var fsi in items)
        {
            if (Files.IsLink(fsi) || fsi.Name.Equals(PathGuard.TrashDir, StringComparison.OrdinalIgnoreCase)) continue;
            var name = prefix + "/" + fsi.Name;
            if (fsi is DirectoryInfo d) await AddTree(name, d, ct);
            else
            {
                try { await AddFile(name, fsi.FullName, ct); }
                catch (Exception e) when (e is FileNotFoundException or UnauthorizedAccessException) { /* vanished or unreadable: skip */ }
            }
        }
    }
}
