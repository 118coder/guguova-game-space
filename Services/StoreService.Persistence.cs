using System.IO;
using System.Text.Json;
using NovaGameSpace.Models;

namespace NovaGameSpace.Services;

internal sealed class LibraryLoadException : IOException
{
    internal LibraryLoadException(Exception cause)
        : base("游戏库读取失败，原文件已保留。", cause) { }
}

/// <summary>Only publish a player edit after the corresponding file replacement
/// succeeds. The launcher retains live GameEntry references during play.</summary>
public sealed partial class StoreService
{
    private static readonly JsonSerializerOptions JsonOptions = new(StoreJsonContext.Default.Options);
    private bool _ready;

    public void Load()
    {
        lock (_gate)
        {
            _ready = false;
            try
            {
                string json;
                try { json = File.ReadAllText(AppPaths.LibraryFile); }
                catch (FileNotFoundException)
                {
                    // File.Exists also returns false for access errors. Only a
                    // missing file is a first run; other failures must stop boot.
                    _library = new LibraryFile();
                    _ready = true;
                    return;
                }
                var loaded = ReadLibrary(json);
                Normalize(loaded);
                _library = loaded;
                _ready = true;
                StartupTheme.Remember(loaded.Settings.Theme, repair: true);
            }
            catch (Exception ex)
            {
                Log.Error("load library", ex);
                throw new LibraryLoadException(ex);
            }
        }
    }

    internal static LibraryFile ReadLibrary(string json)
    {
        var library = JsonSerializer.Deserialize<LibraryFile>(json, JsonOptions);
        if (library?.Games == null || library.Games.Any(game => game == null ||
            game.Sessions?.Any(session => session == null) == true))
            throw new InvalidDataException("游戏库内容不完整");
        if (library.Schema != 1) throw new InvalidDataException("无法识别游戏库版本，请检查启动器版本");
        library.Settings ??= new PlayerSettings();
        return library;
    }

    // Background bookkeeping can retry on the next save. Interactive commands
    // below stage their changes separately so a failed edit never leaks into it.
    public bool Save()
    {
        lock (_gate) return WriteLocked(_library);
    }

    private bool WriteLocked(LibraryFile next)
    {
        if (!_ready) return false;
        try
        {
            var json = JsonSerializer.Serialize(next, JsonOptions);
            var file = AppPaths.LibraryFile;
            var temp = file + ".tmp";
            File.WriteAllText(temp, json);
            if (File.Exists(file)) File.Replace(temp, file, null);
            else File.Move(temp, file);
            StartupTheme.Remember(next.Settings.Theme);
            return true;
        }
        catch (Exception ex)
        {
            Log.Error("save library", ex);
            return false;
        }
    }

    private LibraryFile Draft() => new()
    {
        Schema = _library.Schema,
        CurrentGameId = _library.CurrentGameId,
        Settings = _library.Settings,
        Games = _library.Games
    };

    internal bool TryUpdateSettings(Action<PlayerSettings> edit, string? currentId = null)
    {
        lock (_gate)
        {
            var next = Draft();
            next.Settings = next.Settings.Draft();
            edit(next.Settings);
            if (currentId != null) next.CurrentGameId = currentId;
            if (!WriteLocked(next)) return false;
            _library.Settings = next.Settings;
            _library.CurrentGameId = next.CurrentGameId;
            return true;
        }
    }

    // apply must only assign metadata from already validated input. No I/O,
    // increments or session updates: it runs on the draft and then the live entry.
    internal bool TryEditGame(GameEntry game, Action<GameEntry> apply) =>
        TryEditGames(new Dictionary<GameEntry, Action<GameEntry>> { [game] = apply });

    internal bool TryEditGames(IReadOnlyDictionary<GameEntry, Action<GameEntry>> edits)
    {
        if (edits.Count == 0) return true;
        lock (_gate)
        {
            var next = Draft();
            next.Games = new List<GameEntry>(_library.Games);
            var matched = 0;
            for (var i = 0; i < next.Games.Count; i++)
            {
                var game = next.Games[i];
                if (!edits.TryGetValue(game, out var apply)) continue;
                var draft = game.Draft();
                apply(draft);
                next.Games[i] = draft;
                matched++;
            }
            if (matched != edits.Count || !WriteLocked(next)) return false;
            foreach (var edit in edits) edit.Value(edit.Key);
            return true;
        }
    }

    internal bool TryAddGames(IReadOnlyList<GameEntry> games, bool selectFirst = false)
    {
        if (games.Count == 0) return true;
        return TryChangeList(next =>
        {
            next.Games.AddRange(games);
            if (selectFirst) next.CurrentGameId = games[0].Id;
            return true;
        });
    }

    internal bool TryRemove(GameEntry game) => TryChangeList(next =>
    {
        if (!next.Games.Remove(game)) return false;
        if (next.CurrentGameId == game.Id) next.CurrentGameId = next.Games.FirstOrDefault()?.Id;
        return true;
    });

    // Pack merges append sessions and edit metadata. Keep both detached until
    // the complete candidate is durable; a failed merge must not leak on exit.
    internal bool TryImport(LibraryFile imported, bool replace, Action<LibraryFile> merge)
    {
        lock (_gate)
        {
            var next = imported;
            if (!replace)
            {
                next = Draft();
                next.Games = _library.Games.Select(game =>
                {
                    var copy = game.Draft();
                    copy.Sessions = new List<PlaySession>(game.Sessions);
                    return copy;
                }).ToList();
                merge(next);
            }
            Normalize(next);
            if (!WriteLocked(next)) return false;
            _library = next;
            return true;
        }
    }

    private bool TryChangeList(Func<LibraryFile, bool> change)
    {
        lock (_gate)
        {
            var next = Draft();
            next.Games = new List<GameEntry>(_library.Games);
            if (!change(next) || !WriteLocked(next)) return false;
            _library.Games = next.Games;
            _library.CurrentGameId = next.CurrentGameId;
            return true;
        }
    }
}
