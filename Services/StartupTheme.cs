using System.IO;
using System.Runtime.CompilerServices;
using System.Text;
using System.Text.Json;

namespace NovaGameSpace.Services;

/// <summary>One immutable choice for the first HWND, WPF and the renderer.
/// Only names from the shipped palette are ever used as paths.</summary>
internal sealed class StartupTheme
{
    private static readonly StartupTheme Default = new("nova", "080806", "776847", "5ED9C6", "FBF4E3");
    private static readonly Lazy<StartupTheme> Selection = new(Choose);
    internal static StartupTheme Current => Selection.Value;
    internal string Id { get; }
    internal string Paper { get; }
    internal string Frame { get; }
    internal string Accent { get; }
    internal string Ink { get; }

    private StartupTheme(string id, string paper, string frame, string accent, string ink)
    {
        Id = id;
        Paper = "#" + paper;
        Frame = "#" + frame;
        Accent = "#" + accent;
        Ink = "#" + ink;
    }

    // The full folder build serves the PNG masters. The single-file build
    // serves the smaller of JPEG and PNG from the extracted web root.
    internal object? Cover => Id == Default.Id ? null : new
    {
        id = Id, paper = Paper, frame = Frame,
        jpeg = File.Exists(Path.Combine(AppPaths.WebRoot, "assets", "startup", Id + ".jpg"))
    };
    private static string HintPath => Path.Combine(AppPaths.Root, "startup-theme.txt");

    // A replaced/restored library invalidates the tiny mirror, including when
    // the player last ran an older build which doesn't know about the mirror.
    private static string Stamp(FileInfo file) => file.Length.ToString("x") + ":" + file.LastWriteTimeUtc.Ticks.ToString("x") + ":";

    private static string? ReadHint(string stamp)
    {
        try
        {
            using var input = new FileStream(HintPath, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete);
            if (input.Length <= stamp.Length || input.Length > 128) return null;
            var bytes = new byte[(int)input.Length];
            if (input.Read(bytes, 0, bytes.Length) != bytes.Length) return null;
            var line = Encoding.ASCII.GetString(bytes);
            return line.StartsWith(stamp, StringComparison.Ordinal) ? line.Substring(stamp.Length) : null;
        }
        catch (IOException) { return null; }
        catch (UnauthorizedAccessException) { return null; }
    }

    // Called under the store lock, only after a successful load or file replace.
    // A failed hint must never undo a real save, or persist a preview.
    internal static void Remember(string? id, bool repair = false)
    {
        try
        {
            var stamp = Stamp(new FileInfo(AppPaths.LibraryFile));
            var name = Find(id)?.Id ?? Default.Id;
            if (repair && ReadHint(stamp) == name) return;
            var tmp = HintPath + ".tmp";
            File.WriteAllText(tmp, stamp + name, Encoding.ASCII);
            if (File.Exists(HintPath)) File.Replace(tmp, HintPath, null);
            else File.Move(tmp, HintPath);
        }
        catch (Exception ex) { Log.Error("startup theme hint", ex); }
    }

    private static StartupTheme Choose()
    {
        try
        {
            var library = new FileInfo(AppPaths.LibraryFile);
            if (!library.Exists) return Default;
            var theme = Find(ReadHint(Stamp(library))) ?? Find(ReadLegacySetting());
            if (theme == null || theme.Id == Default.Id) return Default;
            // On a restored profile themes may not have been seeded yet. Once
            // seeded, respect a removed theme rather than showing a ghost cover.
            if (File.Exists(Path.Combine(AppPaths.Themes, ".bundled-seed")) &&
                (!File.Exists(Path.Combine(AppPaths.Themes, theme.Id, "theme.json")) ||
                 !File.Exists(Path.Combine(AppPaths.Themes, theme.Id, "theme.css")))) return Default;
            return theme;
        }
        catch { return Default; } // Before profile ownership: no writes, not even a log.
    }

    private static readonly Lazy<StartupTheme[]> Palette = new(() =>
    {
        using var input = typeof(StartupTheme).Assembly.GetManifestResourceStream("NOVA.Startup.Palette");
        if (input == null) return new[] { Default };
        using var reader = new StreamReader(input);
        var entries = new List<StartupTheme>();
        while (reader.ReadLine() is string line)
        {
            if (line.StartsWith("#", StringComparison.Ordinal)) continue;
            var fields = line.Split(new[] { ' ' }, StringSplitOptions.RemoveEmptyEntries);
            if (fields.Length == 5) entries.Add(new StartupTheme(fields[0], fields[1], fields[2], fields[3], fields[4]));
        }
        return entries.ToArray();
    });

    private static StartupTheme? Find(string? id)
    {
        if (string.IsNullOrEmpty(id)) return null;
        foreach (var entry in Palette.Value)
            if (string.Equals(entry.Id, id, StringComparison.OrdinalIgnoreCase)) return entry;
        return null;
    }

    // Migration only: the store writes settings last. Never load the games or
    // scan a multi-MB file on the image thread. Older settings-first exports
    // are handled in the same bounded way. Use the JSON reader, not text from
    // a game title or an escaped string containing the word "theme".
    [MethodImpl(MethodImplOptions.NoInlining)]
    private static string? ReadLegacySetting()
    {
        const int limit = 8192;
        using var file = new FileStream(AppPaths.LibraryFile, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete);
        var bytes = new byte[(int)Math.Min(limit, file.Length)];
        if (bytes.Length == 0) return null;
        if (file.Length > limit)
        {
            file.Seek(-limit, SeekOrigin.End);
            if (file.Read(bytes, 0, limit) != limit) return null;
            var tail = Encoding.UTF8.GetString(bytes);
            // The native writer gives every setting its own four-space line.
            // Recognize only this exact shape before paying for the JSON stack
            // on a cold upgrade. Embedded line breaks in strings are escaped.
            const string key = "\n    \"theme\": \"";
            var block = tail.LastIndexOf("\n  \"settings\": {", StringComparison.Ordinal);
            var pos = tail.LastIndexOf(key, StringComparison.Ordinal);
            if (block >= 0 && pos > block && (tail.EndsWith("\n  }\r\n}", StringComparison.Ordinal) ||
                                              tail.EndsWith("\n  }\n}", StringComparison.Ordinal)))
            {
                pos += key.Length;
                var end = tail.IndexOf("\",", pos, StringComparison.Ordinal);
                if (end > pos && end - pos <= 24 && Find(tail.Substring(pos, end - pos)) is { } hit) return hit.Id;
            }
            var start = tail.LastIndexOf("\"settings\"", StringComparison.OrdinalIgnoreCase);
            if (start >= 0)
            {
                var section = Encoding.UTF8.GetBytes("{" + tail.Substring(start));
                return ReadSetting(section, true);
            }
            file.Position = 0;
        }
        if (file.Read(bytes, 0, bytes.Length) != bytes.Length) return null;
        return ReadSetting(bytes, file.Length <= limit);
    }

    [MethodImpl(MethodImplOptions.NoInlining)]
    private static string? ReadSetting(byte[] bytes, bool complete)
    {
        var offset = bytes.Length >= 3 && bytes[0] == 0xef && bytes[1] == 0xbb && bytes[2] == 0xbf ? 3 : 0;
        var reader = new Utf8JsonReader(bytes.AsSpan(offset), complete, default);
        string? result = null;
        var settings = false;
        while (reader.Read())
        {
            if (reader.TokenType != JsonTokenType.PropertyName) continue;
            if (reader.CurrentDepth == 1)
            {
                settings = string.Equals(reader.GetString(), "settings", StringComparison.OrdinalIgnoreCase);
                if (settings && (!reader.Read() || reader.TokenType != JsonTokenType.StartObject)) return null;
            }
            else if (settings && reader.CurrentDepth == 2 && string.Equals(reader.GetString(), "theme", StringComparison.OrdinalIgnoreCase))
            {
                if (!reader.Read() || reader.TokenType != JsonTokenType.String) return null;
                result = reader.GetString();
                if (!complete) break;
            }
        }
        return result;
    }
}
