using System.Text.Json.Serialization;

namespace Route.Server;

public sealed record ApiError(string Error, string Message);
public sealed record ConflictError(string Error, string Message, List<string> Conflicts);
public sealed record OffsetError(string Error, string Message, long Offset);

public sealed record Health(bool Ok, string Version, bool Ffmpeg);

public sealed record RootInfo(string Name, bool Writable, long Free, long Total);
public sealed record Entry(string Name, string Path, bool Dir, long Size, string Mtime, string Kind, string Ext);
public sealed record Listing(string Path, List<Entry> Entries);
public sealed record SearchResult(List<Entry> Entries, bool Truncated);
public sealed record PathResult(string Path);

public sealed record OpBody(string? Op, string? Path, string? Name, List<string>? Paths, string? To, string? Conflict, string? Text);
public sealed record OpResult(List<string> Done, List<string> Skipped, List<string> Conflicts);

public sealed record TrashItem(string Id, string Name, string OriginalPath, string DeletedAt, long Size, bool Dir);
public sealed record RestoreBody(List<string>? Ids, string? Conflict);
public sealed record PurgeBody(List<string>? Ids);

public sealed record UploadInit(string? Dir, string? Name, long Size, string? Conflict);
public sealed record UploadStarted(string Id, long Offset);
public sealed record UploadOffset(long Offset);

public sealed record ResumeBody(string? Path, double Position, double Duration);
public sealed record ResumeInfo(double Position, double Duration, string Updated);

public sealed record TrimBody(string? Path, double Start, double End, string? Name);
public sealed record RotateBody(string? Path, int Degrees);

public sealed record ProbeVideo(string Codec, int Width, int Height, double Fps, int Rotation);
public sealed record ProbeAudio(int Index, string Codec, int Channels,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] string? Lang);
public sealed record ProbeSubtitle(int Index, string Codec,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] string? Lang,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] string? Title);
public sealed record DirectPlay(bool Web, bool Tizen);
public sealed record ProbeResult(double Duration, string Container,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] ProbeVideo? Video,
    List<ProbeAudio> Audio, List<ProbeSubtitle> Subtitles, DirectPlay DirectPlay);

public sealed record SpriteInfo(string Url, double Interval, int Cols, int Rows, int Width, int Height, int Count);

public sealed record AuthState(bool Required, bool SignedIn,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] string? Name, bool Device);
public sealed record AuthUser(string Name);

[JsonSourceGenerationOptions(PropertyNamingPolicy = JsonKnownNamingPolicy.CamelCase, PropertyNameCaseInsensitive = true)]
[JsonSerializable(typeof(ApiError))]
[JsonSerializable(typeof(ConflictError))]
[JsonSerializable(typeof(OffsetError))]
[JsonSerializable(typeof(Health))]
[JsonSerializable(typeof(List<RootInfo>))]
[JsonSerializable(typeof(Listing))]
[JsonSerializable(typeof(SearchResult))]
[JsonSerializable(typeof(PathResult))]
[JsonSerializable(typeof(OpBody))]
[JsonSerializable(typeof(OpResult))]
[JsonSerializable(typeof(List<TrashItem>))]
[JsonSerializable(typeof(RestoreBody))]
[JsonSerializable(typeof(PurgeBody))]
[JsonSerializable(typeof(UploadInit))]
[JsonSerializable(typeof(UploadStarted))]
[JsonSerializable(typeof(UploadOffset))]
[JsonSerializable(typeof(ResumeBody))]
[JsonSerializable(typeof(ResumeInfo))]
[JsonSerializable(typeof(TrimBody))]
[JsonSerializable(typeof(RotateBody))]
[JsonSerializable(typeof(ProbeResult))]
[JsonSerializable(typeof(SpriteInfo))]
[JsonSerializable(typeof(PendingResponse))]
[JsonSerializable(typeof(AuthState))]
[JsonSerializable(typeof(List<AuthUser>))]
internal sealed partial class RouteJson : JsonSerializerContext;

public sealed record PendingResponse(bool Pending);

public static class Iso
{
    /// <summary>UTC, second precision, e.g. 2026-11-28T20:01:33Z.</summary>
    public static string Format(DateTime utc) => utc.ToUniversalTime().ToString("yyyy-MM-dd'T'HH:mm:ss'Z'", System.Globalization.CultureInfo.InvariantCulture);
    public static string Format(DateTimeOffset t) => Format(t.UtcDateTime);
}
