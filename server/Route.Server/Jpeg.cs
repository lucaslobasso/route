using System.Buffers.Binary;

namespace Route.Server;

/// <summary>
/// Lossless JPEG rotation: rewrites the EXIF Orientation tag (IFD0 0x0112), or inserts a minimal EXIF segment when the file
/// has none. The pixels are untouched; viewers (and ffmpeg >= 7 for thumbnails) apply the orientation.
/// </summary>
public static class Jpeg
{
    // Orientation -> (mirrored, clockwise degrees), as exiftool describes the values.
    private static readonly (bool Mirror, int Cw)[] Table =
    [
        (false, 0), // unused 0
        (false, 0), (true, 0), (false, 180), (true, 180), (true, 270), (false, 90), (true, 90), (false, 270),
    ];

    /// <summary>The orientation after turning a picture with <paramref name="current"/> orientation by <paramref name="degrees"/> clockwise.</summary>
    public static int Compose(int current, int degrees)
    {
        if (current is < 1 or > 8) current = 1;
        var (mirror, cw) = Table[current];
        var target = (mirror, ((cw + degrees) % 360 + 360) % 360);
        for (var i = 1; i <= 8; i++)
            if (Table[i] == target) return i;
        return 1;
    }

    /// <summary>Reads the EXIF orientation (1 when absent).</summary>
    public static int Orientation(byte[] jpeg) => Find(jpeg) is { ValueAt: >= 0 } f ? f.Value : 1;

    public static byte[] Rotate(byte[] jpeg, int degrees)
    {
        var f = Find(jpeg);
        if (f is { ValueAt: >= 0 })
        {
            var copy = (byte[])jpeg.Clone();
            var v = (ushort)Compose(f.Value, degrees);
            if (f.LittleEndian) BinaryPrimitives.WriteUInt16LittleEndian(copy.AsSpan(f.ValueAt), v);
            else BinaryPrimitives.WriteUInt16BigEndian(copy.AsSpan(f.ValueAt), v);
            return copy;
        }
        if (f is { HasExif: true })
            throw new RouteException(422, "rotate_failed", "this JPEG has EXIF data without an orientation tag; it cannot be rotated losslessly");
        return Insert(jpeg, (ushort)Compose(1, degrees), f?.InsertAt ?? 2);
    }

    private sealed record Found(bool HasExif, int ValueAt, int Value, bool LittleEndian, int InsertAt);

    /// <summary>Walks the markers up to the image data. Null when this is not a JPEG.</summary>
    private static Found? Find(byte[] d)
    {
        if (d.Length < 4 || d[0] != 0xFF || d[1] != 0xD8) throw RouteException.BadRequest("not a JPEG file", "unsupported");
        var pos = 2;
        var insertAt = 2;
        while (pos + 4 <= d.Length)
        {
            if (d[pos] != 0xFF) break;
            var marker = d[pos + 1];
            if (marker == 0xFF) { pos++; continue; }
            if (marker is 0xD9 or 0xDA) break; // EOI / start of scan
            var len = BinaryPrimitives.ReadUInt16BigEndian(d.AsSpan(pos + 2));
            if (len < 2 || pos + 2 + len > d.Length) break;
            var seg = d.AsSpan(pos + 4, len - 2);
            if (marker == 0xE0) insertAt = pos + 2 + len; // after JFIF APP0
            if (marker == 0xE1 && seg.Length >= 14 && seg[..6].SequenceEqual("Exif\0\0"u8))
            {
                var tiffStart = pos + 4 + 6;
                var tiff = d.AsSpan(tiffStart, len - 2 - 6);
                var le = tiff[0] == 'I' && tiff[1] == 'I';
                if (!le && !(tiff[0] == 'M' && tiff[1] == 'M')) return new Found(true, -1, 1, false, insertAt);
                var ifd = (int)U32(tiff, 4, le);
                if (ifd < 8 || ifd + 2 > tiff.Length) return new Found(true, -1, 1, le, insertAt);
                int count = U16(tiff, ifd, le);
                for (var i = 0; i < count; i++)
                {
                    var e = ifd + 2 + i * 12;
                    if (e + 12 > tiff.Length) break;
                    if (U16(tiff, e, le) == 0x0112 && U16(tiff, e + 2, le) == 3)
                        return new Found(true, tiffStart + e + 8, U16(tiff, e + 8, le), le, insertAt);
                }
                return new Found(true, -1, 1, le, insertAt);
            }
            pos += 2 + len;
        }
        return new Found(false, -1, 1, false, insertAt);
    }

    private static ushort U16(ReadOnlySpan<byte> s, int o, bool le) =>
        le ? BinaryPrimitives.ReadUInt16LittleEndian(s[o..]) : BinaryPrimitives.ReadUInt16BigEndian(s[o..]);

    private static uint U32(ReadOnlySpan<byte> s, int o, bool le) =>
        le ? BinaryPrimitives.ReadUInt32LittleEndian(s[o..]) : BinaryPrimitives.ReadUInt32BigEndian(s[o..]);

    /// <summary>A new APP1 segment: "Exif\0\0" + little-endian TIFF header + IFD0 with only the Orientation tag.</summary>
    private static byte[] Insert(byte[] jpeg, ushort orientation, int at)
    {
        var tiff = new byte[8 + 2 + 12 + 4];
        "II"u8.CopyTo(tiff);
        BinaryPrimitives.WriteUInt16LittleEndian(tiff.AsSpan(2), 42);
        BinaryPrimitives.WriteUInt32LittleEndian(tiff.AsSpan(4), 8);
        BinaryPrimitives.WriteUInt16LittleEndian(tiff.AsSpan(8), 1);
        BinaryPrimitives.WriteUInt16LittleEndian(tiff.AsSpan(10), 0x0112);
        BinaryPrimitives.WriteUInt16LittleEndian(tiff.AsSpan(12), 3);
        BinaryPrimitives.WriteUInt32LittleEndian(tiff.AsSpan(14), 1);
        BinaryPrimitives.WriteUInt16LittleEndian(tiff.AsSpan(18), orientation);
        // next IFD offset (bytes 22..25) stays 0
        var payload = new byte[6 + tiff.Length];
        "Exif\0\0"u8.CopyTo(payload);
        tiff.CopyTo(payload, 6);
        var seg = new byte[4 + payload.Length];
        seg[0] = 0xFF;
        seg[1] = 0xE1;
        BinaryPrimitives.WriteUInt16BigEndian(seg.AsSpan(2), (ushort)(payload.Length + 2));
        payload.CopyTo(seg, 4);
        return [.. jpeg.AsSpan(0, at), .. seg, .. jpeg.AsSpan(at)];
    }
}
