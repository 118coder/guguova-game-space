using System.IO;

namespace NovaGameSpace.Services;

/// <summary>Keep the pre-edit bytes until library.json commits. Only track the
/// files this operation writes. The temporary copies stay outside media so a
/// concurrent backup cannot accidentally export them.</summary>
internal sealed class MediaRollback : IDisposable
{
    private readonly string _folder = Path.Combine(AppPaths.Root, ".media-edit-" + Guid.NewGuid().ToString("N"));
    private readonly Dictionary<string, string?> _originals = new(StringComparer.OrdinalIgnoreCase);
    private bool _committed;

    internal void TrackArt(string id)
    {
        Track(Path.Combine(AppPaths.Media, id, "cover.jpg"));
        Track(Path.Combine(AppPaths.Media, id, "hero.jpg"));
    }

    internal void Track(string path)
    {
        path = Path.GetFullPath(path);
        if (!path.StartsWith(AppPaths.Media + Path.DirectorySeparatorChar, StringComparison.OrdinalIgnoreCase))
            throw new IOException("媒体路径无效");
        if (_originals.ContainsKey(path)) return;
        string? copy = null;
        if (File.Exists(path))
        {
            Directory.CreateDirectory(_folder);
            copy = Path.Combine(_folder, _originals.Count.ToString());
            File.Copy(path, copy);
        }
        _originals.Add(path, copy);
    }

    internal void Commit() => _committed = true;

    public void Dispose()
    {
        var restored = true;
        if (!_committed)
        {
            foreach (var file in _originals)
            {
                try
                {
                    if (file.Value != null) File.Copy(file.Value, file.Key, true);
                    else if (File.Exists(file.Key)) File.Delete(file.Key);
                }
                catch (Exception ex)
                {
                    restored = false;
                    Log.Error($"restore media {file.Key} from {file.Value}", ex);
                }
            }
        }
        try { if (restored && Directory.Exists(_folder)) Directory.Delete(_folder, true); }
        catch (Exception ex) { Log.Error("clean media edit", ex); }
    }
}
