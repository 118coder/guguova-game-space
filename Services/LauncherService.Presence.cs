// 独立启动器是否开着 != 游戏本体是否在计时。这里不创建清理范围或任务句柄。
using System.Diagnostics;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using Microsoft.Win32.SafeHandles;
using NovaGameSpace.Models;

namespace NovaGameSpace.Services;

public sealed partial class LauncherService
{
    private Dictionary<string, int> _openLaunchers = new();
    private System.Threading.Timer? _presenceTimer;
    public event Action<string[]>? LaunchersChanged;

    public string[] OpenLaunchers
    {
        get { lock (_gate) return _openLaunchers.Keys.ToArray(); }
    }

    // One read-only snapshot for the whole library, even when the WebView is
    // minimized. Rearm after a pass so two slow scans can never overlap.
    public void StartLauncherMonitor()
    {
        lock (_gate)
        {
            if (_presenceTimer != null) return;
            _presenceTimer = new System.Threading.Timer(_ =>
            {
                try { RefreshLaunchers(); }
                catch (Exception ex) { Log.Error("launcher presence", ex); }
                finally { _presenceTimer?.Change(1500, -1); }
            }, null, -1, -1);
            _presenceTimer.Change(0, -1);
        }
    }

    private GameEntry[] LauncherGames()
    {
        var developer = _store.DeveloperMode;
        return _store.Library.Games.Where(g => (developer || !g.DeveloperOnly) &&
            !string.IsNullOrWhiteSpace(g.LauncherPath) && GameLaunch.ModeFor(g) == GameLaunch.Direct).ToArray();
    }

    private void RefreshLaunchers()
    {
        var games = LauncherGames();
        Dictionary<string, int> previous;
        lock (_gate) previous = _openLaunchers;
        if (games.Length == 0 && previous.Count == 0) return;
        var snapshot = ProcessSnapshot.Read();
        if (snapshot == null) return; // unavailable is not closed

        var open = new Dictionary<string, int>();
        foreach (var game in games)
        {
            var pid = FindLauncherPid(game, games, snapshot);
            if (pid > 0) open[game.Id] = pid;
        }
        lock (_gate) _openLaunchers = open;
        if (open.Count != previous.Count || open.Keys.Any(id => !previous.ContainsKey(id)))
        {
            Log.Write($"open launchers: {string.Join(", ", open.Keys)} (not timed)");
            LaunchersChanged?.Invoke(open.Keys.ToArray());
        }

        // The launcher can outlive the game, or predate GUGUOVA. The normal
        // watcher owns explicit requests. Observe subsequent plays without
        // taking focus, scaling, or acquiring any authority over the login.
        foreach (var game in games)
        {
            if (!open.TryGetValue(game.Id, out var pid) && !previous.TryGetValue(game.Id, out pid)) continue;
            lock (_gate) if (Busy(game.Id)) continue;
            var candidates = BodyProcesses(game, snapshot);
            if (candidates == null || candidates.Count == 0) continue;
            var body = FindBodyProcess(game, candidates, null, DateTime.UtcNow,
                candidate => IsLauncherChild(candidate, pid, snapshot));
            if (body != null) AttachProcess(game, body, observed: true);
        }
    }

    // Called under _gate both before searching and when reserving the PID.
    private bool Busy(string id) => _sessions.ContainsKey(id) || _launchOptions.ContainsKey(id) ||
        _pendingLauncher.Contains(id) || _pendingSteam.Contains(id) || _pendingClient.Contains(id) ||
        _launcherTreeScopes.ContainsKey(id);

    private static bool IsLauncherChild(ProcessSnapshot.Entry candidate, int root, List<ProcessSnapshot.Entry> snapshot)
    {
        if (candidate.Pid == root) return false;
        // A protected DNF.exe is often a grandchild of a second login exe.
        // Never time an unrelated, unreadable process just because it has the same name.
        for (var depth = 0; depth < 4 && candidate.ParentPid > 0; depth++)
        {
            if (candidate.ParentPid == root) return true;
            var parent = candidate.ParentPid;
            candidate = snapshot.FirstOrDefault(p => p.Pid == parent);
        }
        return false;
    }

    private int FindLauncherPid(GameEntry game, GameEntry[] games, List<ProcessSnapshot.Entry> snapshot)
    {
        var expected = SafeFullPath(game.LauncherPath);
        if (expected == null) return 0;
        var name = Path.GetFileName(expected);
        int owned;
        lock (_gate) _launcherTreePids.TryGetValue(game.Id, out owned);
        int exact = 0, window = 0;
        foreach (var row in snapshot)
        {
            if (!string.Equals(name, row.Name, StringComparison.OrdinalIgnoreCase)) continue;
            var path = ImagePath(row.Pid);
            if (path != null)
            {
                // The JP desktop and web helper have the same filename.
                if (!string.Equals(path, expected, StringComparison.OrdinalIgnoreCase)) continue;
                if (row.Pid == owned || GameDisplay.HasLauncherWindow(row.Pid)) return row.Pid;
                exact = row.Pid; // minimized to tray, or still starting
            }
            else if (row.Pid == owned) return row.Pid;
            else if (GameDisplay.HasLauncherWindow(row.Pid) &&
                games.Count(g => string.Equals(Path.GetFileName(g.LauncherPath), name, StringComparison.OrdinalIgnoreCase)) == 1)
                window = row.Pid;
        }
        return exact != 0 ? exact : window;
    }

    public bool FocusLauncher(GameEntry game)
    {
        // An explicit click may focus an existing login. Never trust a PID
        // from the page, nor a cached PID which Windows may have recycled.
        if (IsRunning(game.Id) || string.IsNullOrWhiteSpace(game.LauncherPath)) return false;
        var snapshot = ProcessSnapshot.Read();
        if (snapshot == null) return false;
        var pid = FindLauncherPid(game, LauncherGames(), snapshot);
        return pid > 0 && GameDisplay.TryPresentLauncher(pid) == true;
    }

    // Query only the image name; MainModule often requires more access than
    // a normal desktop app has to an elevated game or patcher.
    private static string? ImagePath(int pid)
    {
        const uint queryLimitedInformation = 0x1000;
        using var handle = OpenProcess(queryLimitedInformation, false, pid);
        if (handle.IsInvalid) return null;
        var size = 1024;
        var buffer = new StringBuilder(size);
        return QueryFullProcessImageName(handle, 0, buffer, ref size) ? buffer.ToString() : null;
    }

    [DllImport("kernel32.dll")]
    private static extern SafeProcessHandle OpenProcess(uint access, bool inherit, int pid);

    [DllImport("kernel32.dll", CharSet = CharSet.Unicode)]
    private static extern bool QueryFullProcessImageName(SafeProcessHandle process, uint flags, StringBuilder path, ref int size);
}
