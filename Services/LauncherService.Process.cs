// 进程发现与清理：等待游戏本体进程、进程身份匹配、启动器进程树清理。
// LauncherService 的 partial 领域分片之一，见 Services/LauncherService.cs 主文件。

using System;
using System.Diagnostics;
using System.IO;
using System.Runtime.InteropServices;
using NovaGameSpace.Models;

namespace NovaGameSpace.Services;

public sealed partial class LauncherService
{
    /// <summary>Polls for the game body process after its own launcher was
    /// started. Launchers may sit on a login screen for a while, so the window
    /// is generous and the wait never blocks the UI thread. When the body
    /// shows up it is attached like any client-launched game. A launcher the
    /// player opens and closes again must not hold the entry pending for the
    /// whole window, so an emptied launcher tree fails the attempt after a
    /// short grace.</summary>
    private void WatchLauncherBody(GameEntry game)
    {
        var gameId = game.Id;
        // Processes of the body exe that already exist are skipped: the watch
        // is waiting for the one THIS launcher start produces.
        var known = new HashSet<int>(BodyProcessPids(game));
        // Player-configurable: 设置 → 启动与关闭. 30 minutes by default;
        // the clamp is repeated here so a hand-edited library.json can never
        // turn the wait into zero (instant kill) or an unbounded hang.
        var timeoutMinutes = Math.Max(1, Math.Min(240, _store.Library.Settings.LauncherKillTimeoutMinutes));
        var budget = TimeSpan.FromMinutes(timeoutMinutes);
        // Closing the login window used to leave the entry pending until the
        // whole budget ran out, and every later click answered 正在等待游戏本体
        // 进程. The body still gets a grace window because a launcher can exit
        // right after spawning it.
        var exitGrace = TimeSpan.FromSeconds(6);
        LauncherJob? launcherJob;
        lock (_gate) _launcherJobs.TryGetValue(gameId, out launcherJob);

        var thread = new System.Threading.Thread(() =>
        {
            var started = DateTime.UtcNow;
            DateTime? launcherGoneAt = null;
            try
            {
                while (DateTime.UtcNow - started < budget)
                {
                    System.Threading.Thread.Sleep(1500);

                    lock (_gate)
                    {
                        if (!_pendingLauncher.Contains(gameId)) return; // stopped or superseded
                    }

                    var process = FindBodyProcess(game, known, started);
                    if (process == null)
                    {
                        // A missing job handle means the OS refused to track the
                        // tree (elevated launcher): keep the full window rather
                        // than calling a live login window closed.
                        var active = launcherJob?.ActiveProcesses();
                        if (active == null || active > 0)
                        {
                            launcherGoneAt = null;
                            continue;
                        }
                        launcherGoneAt ??= DateTime.UtcNow;
                        if (DateTime.UtcNow - launcherGoneAt.Value < exitGrace) continue;

                        lock (_gate)
                        {
                            _pendingLauncher.Remove(gameId);
                            _launchOptions.Remove(gameId);
                        }
                        DisposeLauncherJob(gameId);
                        // No game body ever appeared: this is the one case
                        // where force-closing the stuck launcher is right.
                        KillLauncherTree(gameId, preserveLauncher: false);
                        Log.Write($"launcher closed without body {game.Name} launcher={game.LauncherPath}");
                        GameFailed?.Invoke(gameId,
                            "游戏启动器已经关闭，没有等到游戏本体。重新点开始游戏就会再拉起启动器。");
                        return;
                    }

                    lock (_gate) _pendingLauncher.Remove(gameId);
                    DisposeLauncherJob(gameId);
                    AttachProcess(game, process);
                    return;
                }

                lock (_gate)
                {
                    _pendingLauncher.Remove(gameId);
                    _launchOptions.Remove(gameId);
                }
                DisposeLauncherJob(gameId);
                KillLauncherTree(gameId, preserveLauncher: false);
                Log.Write($"launcher body timeout {game.Name} launcher={game.LauncherPath}");
                GameFailed?.Invoke(gameId,
                    "游戏启动器已运行，但没有等到游戏本体进程。可能需要在启动器中手动开始游戏，或确认“游戏程序”填的是本体 exe。");
            }
            catch (Exception ex)
            {
                lock (_gate)
                {
                    _pendingLauncher.Remove(gameId);
                    _launchOptions.Remove(gameId);
                }
                DisposeLauncherJob(gameId);
                Log.Error("watch launcher body", ex);
            }
        })
        {
            IsBackground = true,
            Name = "NOVA launcher body watcher"
        };
        thread.Start();
    }

    /// <summary>Drops the launcher tree's job handle once the attempt no longer
    /// needs it. Disposing never kills the processes in it: an attached game
    /// keeps running, and a closed launcher has nothing left to kill.</summary>
    private void DisposeLauncherJob(string gameId)
    {
        LauncherJob? job;
        lock (_gate)
        {
            if (!_launcherJobs.TryGetValue(gameId, out job)) return;
            _launcherJobs.Remove(gameId);
        }
        job?.Dispose();
    }

    /// <summary>Every exe path that counts as this game's body. A launcher may
    /// offer two builds of the same game (issue #48) and the player starts
    /// either one from inside it; both must be recognised as this game. The
    /// second path is identity only — launching always uses ExePath / the
    /// registered launcher.</summary>
    private static IEnumerable<string> BodyExePaths(GameEntry game)
    {
        if (!string.IsNullOrWhiteSpace(game.ExePath)) yield return game.ExePath;
        if (!string.IsNullOrWhiteSpace(game.ExePath2) &&
            !string.Equals(game.ExePath2, game.ExePath, StringComparison.OrdinalIgnoreCase))
            yield return game.ExePath2;
    }

    /// <summary>PIDs of currently running processes whose exe path equals one
    /// of the game body paths — the pre-existing set the watch must ignore.</summary>
    private static IEnumerable<int> BodyProcessPids(GameEntry game)
    {
        var result = new List<int>();
        var expected = new HashSet<string>(
            BodyExePaths(game).Select(SafeFullPath).Where(p => p != null)!,
            StringComparer.OrdinalIgnoreCase);
        if (expected.Count == 0) return result;
        foreach (var process in Process.GetProcesses())
        {
            try
            {
                var path = process.MainModule?.FileName;
                if (!string.IsNullOrEmpty(path) && expected.Contains(SafeFullPath(path)!))
                    result.Add(process.Id);
            }
            catch
            {
                // Protected processes reject MainModule; the snapshot pass below
                // still finds them by name.
            }
            process.Dispose();
        }

        // Same blindness as FindBodyProcess: a protected previous instance must
        // still count as "already there", or the watch would adopt it.
        var names = BodyExePaths(game).Select(Path.GetFileName)
            .Where(n => !string.IsNullOrEmpty(n)).ToArray();
        foreach (var (pid, exeName) in ProcessSnapshot.Enumerate())
        {
            if (names.Any(n => string.Equals(exeName, n, StringComparison.OrdinalIgnoreCase)) &&
                !result.Contains(pid))
                result.Add(pid);
        }

        return result;
    }

    /// <summary>Finds the game body process: exact exe-path match first, and
    /// for an elevated body that hides its module path, the file name plus a
    /// fresh start time (processes that existed before the launch are in
    /// `known`).</summary>
    private Process? FindBodyProcess(GameEntry game, HashSet<int> known, DateTime launchedAt)
    {
        var candidates = BodyExePaths(game)
            .Select(p => (Path: SafeFullPath(p), Name: Path.GetFileName(p)))
            .ToArray();

        foreach (var process in Process.GetProcesses())
        {
            var keep = false;
            try
            {
                if (!known.Contains(process.Id))
                {
                    string? path = null;
                    var denied = false;
                    try
                    {
                        path = process.MainModule?.FileName;
                    }
                    catch
                    {
                        // An elevated game rejects MainModule from a lower
                        // integrity level.
                        denied = true;
                    }

                    if (!string.IsNullOrEmpty(path))
                    {
                        keep = candidates.Any(c => c.Path != null &&
                            string.Equals(SafeFullPath(path), c.Path, StringComparison.OrdinalIgnoreCase));
                    }
                    else if (denied)
                    {
                        // Anti-cheat processes (DNF's ACE, many Korean MMOs) refuse
                        // both MainModule and StartTime, so requiring a start time
                        // here made the fallback fail exactly where it was needed:
                        // the body never matched and 计时 never started. `known`
                        // already holds every same-named PID that existed before
                        // this launch, so a name match is identity enough.
                        keep = candidates.Any(c => c.Name != null &&
                            string.Equals(process.ProcessName + ".exe", c.Name, StringComparison.OrdinalIgnoreCase))
                            && StartedAfterOrUnknown(process, launchedAt.AddSeconds(-10));
                    }
                }
            }
            catch
            {
                // Protected processes reject MainModule; skip them.
            }

            if (keep) return process;
            process.Dispose();
        }

        // Second chance through the toolhelp snapshot. A process guarded by an
        // anti-cheat driver can refuse every managed accessor including
        // ProcessName, which leaves the loop above with nothing to compare —
        // DNF's launcher hands the game to a protected process exactly like
        // that, and the body watch then timed out with the game on screen.
        // The snapshot reads the exe name from the kernel with no handle at all.
        var bodyNames = candidates.Where(c => c.Name != null).Select(c => c.Name).ToArray();
        if (bodyNames.Length > 0)
        {
            foreach (var (pid, exeName) in ProcessSnapshot.Enumerate())
            {
                if (!bodyNames.Any(n => string.Equals(exeName, n, StringComparison.OrdinalIgnoreCase))) continue;
                if (known.Contains(pid)) continue;
                try
                {
                    return Process.GetProcessById(pid);
                }
                catch
                {
                    // Exited between the snapshot and now.
                }
            }
        }

        return null;
    }

    /// <summary>Polls for the real game process, then attaches the normal exit
    /// tracking to it. A client that needs to start and log in can take minutes,
    /// so the window is generous and the wait never blocks the UI thread.</summary>
    private void WatchClientLaunch(GameEntry game, string label)
    {
        var gameId = game.Id;
        var known = new HashSet<int>(CurrentSteamGamePids());
        var budget = TimeSpan.FromMinutes(4);

        var thread = new System.Threading.Thread(() =>
        {
            var started = DateTime.UtcNow;
            try
            {
                while (DateTime.UtcNow - started < budget)
                {
                    System.Threading.Thread.Sleep(1500);

                    lock (_gate)
                    {
                        if (!_pendingClient.Contains(gameId)) return; // stopped or superseded
                    }

                    var process = FindGameProcess(gameId, known, started);
                    if (process == null) continue;

                    lock (_gate) _pendingClient.Remove(gameId);
                    AttachProcess(game, process);
                    return;
                }

                lock (_gate)
                {
                    _pendingClient.Remove(gameId);
                    _launchOptions.Remove(gameId);
                }
                Log.Write($"client launch timeout {game.Name} source={game.Source}");
                GameFailed?.Invoke(gameId,
                    $"{label} 已经开始运行，但没有等到游戏进程。可能仍在登录或更新，请稍后重试。");
            }
            catch (Exception ex)
            {
                lock (_gate)
                {
                    _pendingClient.Remove(gameId);
                    _launchOptions.Remove(gameId);
                }
                Log.Error("watch client launch", ex);
            }
        })
        {
            IsBackground = true,
            Name = "NOVA client launch watcher"
        };
        thread.Start();
    }

    /// <summary>Polls for the real game process, then attaches the normal exit
    /// tracking to it. A client that needs to start and log in can take minutes,
    /// so the window is generous and the wait never blocks the UI thread.</summary>
    private void WatchSteamLaunch(GameEntry game, bool clientWasRunning)
    {
        var gameId = game.Id;
        var appId = game.SteamAppId!;
        var known = new HashSet<int>(CurrentSteamGamePids());
        var budget = clientWasRunning ? TimeSpan.FromMinutes(2) : TimeSpan.FromMinutes(6);

        var thread = new System.Threading.Thread(() =>
        {
            var started = DateTime.UtcNow;
            try
            {
                while (DateTime.UtcNow - started < budget)
                {
                    System.Threading.Thread.Sleep(1500);

                    lock (_gate)
                    {
                        if (!_pendingSteam.Contains(gameId)) return; // stopped or superseded
                    }

                    var process = FindGameProcess(gameId, known, started);
                    if (process == null) continue;

                    lock (_gate) _pendingSteam.Remove(gameId);
                    AttachProcess(game, process);
                    return;
                }

                lock (_gate)
                {
                    _pendingSteam.Remove(gameId);
                    _launchOptions.Remove(gameId);
                }
                var state = SteamService.Detect(true);
                Log.Write($"steam launch timeout {game.Name} appid={appId} running={state.Running} signedIn={state.SignedIn}");
                GameFailed?.Invoke(gameId, state.Running
                    ? "Steam 已经运行，但没有等到游戏进程。可能仍在登录或更新，请稍后重试。"
                    : "Steam 没有启动。如果客户端未安装或已损坏，这款游戏无法脱离 Steam 运行。");
            }
            catch (Exception ex)
            {
                lock (_gate)
                {
                    _pendingSteam.Remove(gameId);
                    _launchOptions.Remove(gameId);
                }
                Log.Error("watch steam launch", ex);
            }
        })
        {
            IsBackground = true,
            Name = "NOVA steam launch watcher"
        };
        thread.Start();
    }

    /// <summary>The best identity we have for "the process this launch
    /// produced": the recorded exe path, its file name, or — for a packaged
    /// game whose path is protected — a recently started process of that name.</summary>
    private Process? FindGameProcess(string gameId, HashSet<int> known, DateTime launchedAt)
    {
        // The exe path recorded by the scanner is the best identity we have:
        // it survives renaming and does not depend on the client's window title.
        var game = _store.Find(gameId);
        var candidates = game == null
            ? Array.Empty<(string? Path, string Name)>()
            : BodyExePaths(game)
                .Select(p => (Path: SafeFullPath(p), Name: Path.GetFileName(p)))
                .ToArray();

        foreach (var process in Process.GetProcesses())
        {
            var keep = false;
            try
            {
                if (!known.Contains(process.Id))
                {
                    string? path = null;
                    var denied = false;
                    try
                    {
                        path = process.MainModule?.FileName;
                    }
                    catch
                    {
                        // A game started by an elevated Steam client rejects
                        // MainModule from our lower integrity level.
                        denied = true;
                    }

                    if (!string.IsNullOrEmpty(path))
                    {
                        if (!Path.GetFileName(path).Contains("steam", StringComparison.OrdinalIgnoreCase))
                        {
                            var match = candidates.Any(c => c.Path != null &&
                                string.Equals(SafeFullPath(path), c.Path, StringComparison.OrdinalIgnoreCase));
                            if (!match && candidates.Length == 0)
                            {
                                // No recorded path (eg. the folder moved): fall back to the
                                // file name of any library entry, which is still specific.
                                match = _store.Library.Games.Any(g =>
                                    !string.IsNullOrWhiteSpace(g.ExePath) &&
                                    string.Equals(Path.GetFileName(g.ExePath), Path.GetFileName(path),
                                        StringComparison.OrdinalIgnoreCase));
                            }

                            if (match) keep = true;
                        }
                    }
                    else if (denied && candidates.Length > 0)
                    {
                        // Name + a recent start time is still a safe identity for an
                        // elevated process; processes that already existed are in
                        // `known` or started before this launch. When even StartTime
                        // is refused (anti-cheat), the name has to be enough.
                        keep = candidates.Any(c => c.Name != null &&
                            string.Equals(process.ProcessName + ".exe", c.Name, StringComparison.OrdinalIgnoreCase))
                            && StartedAfterOrUnknown(process, launchedAt.AddSeconds(-10));
                    }
                }
            }
            catch
            {
                // Protected processes reject MainModule; skip them.
            }

            if (keep) return process;
            process.Dispose();
        }
        return null;
    }

    private static bool StartedAfter(Process process, DateTime threshold)
    {
        try
        {
            return process.StartTime >= threshold;
        }
        catch
        {
            return false;
        }
    }

    /// <summary>Same question, but "cannot read it" counts as yes.
    ///
    /// A process protected by an anti-cheat driver rejects the whole accessor
    /// surface — MainModule, StartTime, everything. Treating that as "started
    /// long ago" is what kept DNF from ever being attached (the body watch gave
    /// up after five minutes and the game was never timed). Callers only reach
    /// this branch after the exe name already matched and the PID was not in
    /// the pre-existing set, so the answer is never used on its own.</summary>
    private static bool StartedAfterOrUnknown(Process process, DateTime threshold)
    {
        try
        {
            return process.StartTime >= threshold;
        }
        catch
        {
            return true;
        }
    }

    private static string? SafeFullPath(string path)
    {
        try
        {
            return Path.GetFullPath(path);
        }
        catch
        {
            return null;
        }
    }

    /// <summary>Cleans up after a separated-launcher session. The player's own
    /// launcher is NOT a kill target on a normal exit or an explicit Stop:
    /// closing that window is the player's call. Only a launcher that never
    /// produced a game body (timeout / error) is force-closed, and only after
    /// its PID is verified to be the launcher we actually started.
    ///
    /// The detached-server cleanup stays: a one-click .bat that uses `start`
    /// leaves a headless server holding its ports after cmd is gone. We sweep
    /// only processes that appeared during THIS session under the launcher
    /// folder, and skip the launcher itself, its windowed login processes and
    /// this launcher's own PID.</summary>
    private void KillLauncherTree(string gameId, bool preserveLauncher = true)
    {
        DisposeLauncherJob(gameId);
        var pid = 0;
        LauncherTreeScope? scope = null;
        var active = new HashSet<int>();
        lock (_gate)
        {
            if (_launcherTreePids.TryGetValue(gameId, out var launcherPid))
            {
                pid = launcherPid;
                _launcherTreePids.Remove(gameId);
            }
            if (_launcherTreeScopes.TryGetValue(gameId, out var saved))
            {
                scope = saved;
                _launcherTreeScopes.Remove(gameId);
            }
            // Another session playing from the same folder must survive.
            foreach (var session in _sessions.Values) active.Add(session.ProcessId);
        }

        int self;
        using (var current = Process.GetCurrentProcess()) { self = current.Id; }
        // PIDs get recycled. A stale launcher PID that now belongs to us must
        // never reach taskkill — that is how the launcher itself got closed.
        if (pid == self)
        {
            Log.Write($"launcher tree self-guard {gameId} pid={pid}");
            pid = 0;
        }

        if (!preserveLauncher && pid > 0 && IsStillThisLauncher(pid, scope))
        {
            try
            {
                using (var killer = Process.Start(new ProcessStartInfo("taskkill", $"/PID {pid} /T /F")
                {
                    CreateNoWindow = true,
                    UseShellExecute = false
                }))
                {
                    killer?.WaitForExit(4000);
                }
                Log.Write($"launcher tree killed {gameId} pid={pid}");
            }
            catch (Exception ex)
            {
                Log.Write($"launcher tree kill skipped {gameId} pid={pid}: {ex.Message}");
            }
        }
        else if (pid > 0)
        {
            Log.Write($"launcher tree preserved {gameId} pid={pid}");
        }

        if (scope == null || string.IsNullOrWhiteSpace(scope.Root)) return;
        // The real DNF case proved why /T alone is not enough: the .bat does
        // `start` on the server, cmd exits while the body is still loading,
        // and the server becomes an orphan whose parent PID no longer exists.
        foreach (var orphan in ProcessIdsUnder(scope.Root))
        {
            if (scope.Preexisting.Contains(orphan) || orphan == pid || orphan == self ||
                active.Contains(orphan)) continue;
            if (preserveLauncher && IsLauncherSide(orphan, pid, scope)) continue;
            try
            {
                using var process = Process.GetProcessById(orphan);
                process.Kill();
                Log.Write($"launcher orphan killed {gameId} pid={orphan}");
            }
            catch (Exception ex)
            {
                // Elevated survivors are expected to win; say so plainly.
                Log.Write($"launcher orphan kept {gameId} pid={orphan}: {ex.Message}");
            }
        }
    }

    /// <summary>Guards the force-close path: a dead PID reused by another
    /// program (or by this launcher) is not the launcher we started.</summary>
    private static bool IsStillThisLauncher(int pid, LauncherTreeScope? scope)
    {
        if (scope == null || string.IsNullOrWhiteSpace(scope.LauncherPath)) return true;
        try
        {
            using var process = Process.GetProcessById(pid);
            if (process.HasExited) return false;
            var path = process.MainModule?.FileName;
            if (string.IsNullOrWhiteSpace(path)) return false;
            return string.Equals(Path.GetFullPath(path), Path.GetFullPath(scope.LauncherPath),
                StringComparison.OrdinalIgnoreCase);
        }
        catch
        {
            return false;
        }
    }

    /// <summary>Processes that belong to the player's login side of the
    /// session: the launcher we started, its exe, and windowed processes that
    /// sit in the launcher's own folder (a login window). A server living in a
    /// subfolder — the DNF `start` server, for example — is NOT protected even
    /// when its console happens to be visible.</summary>
    private static bool IsLauncherSide(int candidatePid, int launcherPid, LauncherTreeScope scope)
    {
        if (candidatePid == launcherPid && launcherPid > 0) return true;
        try
        {
            using var process = Process.GetProcessById(candidatePid);
            if (process.HasExited) return false;
            var path = process.MainModule?.FileName;
            if (string.IsNullOrWhiteSpace(path)) return false;

            if (!string.IsNullOrWhiteSpace(scope.LauncherPath) &&
                string.Equals(Path.GetFullPath(path), Path.GetFullPath(scope.LauncherPath),
                    StringComparison.OrdinalIgnoreCase))
                return true;

            if (process.MainWindowHandle == IntPtr.Zero) return false;
            var dir = (Path.GetDirectoryName(Path.GetFullPath(path)) ?? "").TrimEnd('\\', '/');
            var launcherDir = !string.IsNullOrWhiteSpace(scope.LauncherPath)
                ? (Path.GetDirectoryName(Path.GetFullPath(scope.LauncherPath)) ?? "").TrimEnd('\\', '/')
                : Path.GetFullPath(scope.Root).TrimEnd('\\', '/');
            return string.Equals(dir, launcherDir, StringComparison.OrdinalIgnoreCase);
        }
        catch
        {
            // Protected or already gone: do not treat it as a login process.
        }
        return false;
    }

    /// <summary>PIDs whose executable lives under this folder. Protected
    /// processes hide their module path, so they are skipped on purpose.</summary>
    private static IEnumerable<int> ProcessIdsUnder(string root)
    {
        var result = new List<int>();
        if (string.IsNullOrWhiteSpace(root)) return result;

        string prefix;
        try
        {
            prefix = Path.GetFullPath(root)
                .TrimEnd(Path.DirectorySeparatorChar, Path.AltDirectorySeparatorChar)
                + Path.DirectorySeparatorChar;
        }
        catch { return result; }

        foreach (var process in Process.GetProcesses())
        {
            try
            {
                var path = process.MainModule?.FileName;
                if (!string.IsNullOrEmpty(path) &&
                    Path.GetFullPath(path).StartsWith(prefix, StringComparison.OrdinalIgnoreCase))
                    result.Add(process.Id);
            }
            catch
            {
                // Protected or already-exited process: nothing we can identify.
            }
            process.Dispose();
        }
        return result;
    }

    private static IEnumerable<int> CurrentSteamGamePids()
    {
        var result = new List<int>();
        try
        {
            foreach (var process in Process.GetProcesses())
            {
                try
                {
                    var path = process.MainModule?.FileName;
                    if (!string.IsNullOrEmpty(path) &&
                        Path.GetFileName(path).Contains("steam", StringComparison.OrdinalIgnoreCase))
                        result.Add(process.Id);
                }
                catch
                {
                    // ignore
                }
            }
        }
        catch
        {
            // ignore
        }
        return result;
    }

    /// <summary>
    /// ShellExecute hands back a RESTRICTED handle for a child it elevated
    /// (requireAdministrator manifests): HasExited / EnableRaisingEvents /
    /// Kill all throw access-denied on that handle even when this launcher is
    /// elevated itself — the handle is the limit, not our integrity. That
    /// stalled the exit watch and made the force kill impossible. Re-opening
    /// by PID with full rights fixes both when we are elevated; a lower
    /// integrity caller keeps the limited handle and Stop reports honestly.
    /// </summary>
    private static Process ReopenFullRights(Process process)
    {
        try
        {
            var pid = process.Id;
            var reopened = Process.GetProcessById(pid);
            if (string.Equals(reopened.ProcessName, process.ProcessName, StringComparison.OrdinalIgnoreCase))
                return reopened;
        }
        catch
        {
            // The PID may already be gone (fast exit) or unreadable; the
            // original handle still covers the normal path.
        }
        return process;
    }
}

/// <summary>
/// Kernel-level process list (Toolhelp32) — the one view an anti-cheat driver
/// cannot refuse. Every managed property on <see cref="System.Diagnostics.Process"/>
/// needs a handle, so a protected game is invisible to it; this snapshot only
/// needs the exe name and the pid, and works for SYSTEM-level processes from a
/// normal user context. Used as the fallback identity for the game body.
/// </summary>
internal static class ProcessSnapshot
{
    private const uint Th32CsSnapProcess = 0x00000002;
    private static readonly IntPtr InvalidHandleValue = new IntPtr(-1);

    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    private struct ProcessEntry32W
    {
        public uint dwSize;
        public uint cntUsage;
        public uint th32ProcessID;
        public IntPtr th32DefaultHeapID;
        public uint th32ModuleID;
        public uint cntThreads;
        public uint th32ParentProcessID;
        public int pcPriClassBase;
        public uint dwFlags;
        [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 260)]
        public string szExeFile;
    }

    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern IntPtr CreateToolhelp32Snapshot(uint flags, uint processId);

    [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    private static extern bool Process32FirstW(IntPtr snapshot, ref ProcessEntry32W entry);

    [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    private static extern bool Process32NextW(IntPtr snapshot, ref ProcessEntry32W entry);

    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern bool CloseHandle(IntPtr handle);

    public static List<(int Pid, string Name)> Enumerate()
    {
        var result = new List<(int, string)>();
        var snapshot = CreateToolhelp32Snapshot(Th32CsSnapProcess, 0);
        if (snapshot == IntPtr.Zero || snapshot == InvalidHandleValue) return result;
        try
        {
            var entry = new ProcessEntry32W { dwSize = (uint)Marshal.SizeOf(typeof(ProcessEntry32W)) };
            if (!Process32FirstW(snapshot, ref entry)) return result;
            do
            {
                if (!string.IsNullOrEmpty(entry.szExeFile))
                    result.Add(((int)entry.th32ProcessID, entry.szExeFile));
                entry.dwSize = (uint)Marshal.SizeOf(typeof(ProcessEntry32W));
            }
            while (Process32NextW(snapshot, ref entry));
        }
        finally
        {
            CloseHandle(snapshot);
        }
        return result;
    }
}
