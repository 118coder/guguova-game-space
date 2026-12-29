// 会话跟踪：进程接管与退出处理、强制结束、空闲暂停计时。
// LauncherService 的 partial 领域分片之一，见 Services/LauncherService.cs 主文件。

using System.Diagnostics;
using System.IO;
using NovaGameSpace.Models;

namespace NovaGameSpace.Services;

public sealed partial class LauncherService
{
    [System.Runtime.InteropServices.DllImport("user32.dll")]
    private static extern bool GetLastInputInfo(ref LASTINPUTINFO info);

    [System.Runtime.InteropServices.StructLayout(System.Runtime.InteropServices.LayoutKind.Sequential)]
    private struct LASTINPUTINFO
    {
        public uint cbSize;
        public uint dwTime;
    }

    /// <summary>Milliseconds since the last keyboard/mouse input, system-wide.
    /// Unsigned subtraction survives the 49-day TickCount wraparound.</summary>
    private static double IdleMilliseconds()
    {
        var info = new LASTINPUTINFO { cbSize = (uint)System.Runtime.InteropServices.Marshal.SizeOf<LASTINPUTINFO>() };
        if (!GetLastInputInfo(ref info)) return 0;
        var idle = (uint)Environment.TickCount - info.dwTime;
        return idle;
    }

    private RunningSessionInfo? AttachProcess(GameEntry game, Process process, bool observed = false)
    {
        string path;
        try
        {
            path = process.MainModule?.FileName ?? game.ExePath;
        }
        catch
        {
            // An elevated game hides its module path; the recorded path is
            // still the right identity for the session.
            path = game.ExePath;
        }

        if (!observed) process = ReopenFullRights(process);
        var now = DateTime.UtcNow;
        var countHere = GameLaunch.ModeFor(game) == GameLaunch.Direct;
        RunningSessionInfo info;
        lock (_gate)
        {
            if (observed && (Busy(game.Id) || _sessions.Values.Any(s => s.ProcessId == process.Id) ||
                !ReferenceEquals(game, _store.Find(game.Id))))
            {
                process.Dispose();
                return null;
            }
            // Steam and protocol clients already recorded their requests.
            // A local launch counts only when the actual body was found.
            if (countHere)
            {
                game.LaunchCount++;
                game.LastPlayedUtc = now.ToString("o");
            }
            info = new RunningSessionInfo(Guid.NewGuid().ToString("N"), game.Id, game.Name,
                path, process.Id, now.ToString("o")) { Observed = observed, LaunchCount = game.LaunchCount };
            _processes[game.Id] = process;
            _sessions[game.Id] = info;
            _sessionStarts[game.Id] = now;
        }

        if (countHere) _store.Save();
        if (observed) EnsureIdleTimer();
        WatchSession(info, process);
        Log.Write($"game body attached {game.Name} pid={info.ProcessId} observed={observed}");
        return info;
    }

    // A restricted exit handle says nothing about whether the game started.
    // Direct and launcher-owned processes must both reach GameStarted, even
    // when we need a different way to observe their eventual exit.
    private void WatchSession(RunningSessionInfo info, Process process)
    {
        try
        {
            process.Exited += (_, _) => HandleExit(info, process);
            process.EnableRaisingEvents = true;
            if (process.HasExited)
            {
                HandleExit(info, process);
                return;
            }
        }
        catch (Exception ex)
        {
            if (!IsCurrent(info)) return;
            Log.Write($"exit watch fallback pid={info.ProcessId} ({ex.Message})");
            _ = PollForExit(info);
        }

        if (!IsCurrent(info)) return;
        if (!info.Observed) GameDisplay.AllowForeground(info.ProcessId);
        GameStarted?.Invoke(info);
    }

    // Do not retry the same denied HasExited query. Only two complete
    // snapshots without this PID can settle a session; a failed snapshot is
    // unknown. The session identity also protects a fast relaunch from an
    // old polling task or a late Exited event.
    private async Task PollForExit(RunningSessionInfo info)
    {
        var misses = 0;
        var lastSeen = DateTime.UtcNow;
        try
        {
            while (IsCurrent(info))
            {
                await Task.Delay(2000).ConfigureAwait(false);
                if (!IsCurrent(info)) return;
                var present = ProcessSnapshot.Contains(info.ProcessId);
                if (present == true) lastSeen = DateTime.UtcNow;
                misses = present == false ? misses + 1 : 0;
                if (misses < 2) continue;
                Log.Write($"game exit confirmed by snapshot pid={info.ProcessId}");
                // The two missing snapshots confirm the exit. Waiting for that
                // confirmation, possibly back on the login screen, is not play.
                SettleSession(info, null, lastSeen);
                return;
            }
        }
        catch (Exception ex)
        {
            Log.Error("poll game exit", ex);
        }
    }

    /// <summary>The host takes the options once, when the session starts. A
    /// later launch overwrites them, so a stale entry can never leak into the
    /// next session.</summary>
    public LaunchOptions TakeLaunchOptions(string gameId)
    {
        lock (_gate)
        {
            if (_launchOptions.TryGetValue(gameId, out var options))
            {
                _launchOptions.Remove(gameId);
                return options;
            }
            return new LaunchOptions(false);
        }
    }

    public bool Stop(string gameId)
    {
        Process? process;
        lock (_gate)
        {
            if (_sessions.TryGetValue(gameId, out var current) && current.Observed) return false;
            _launchOptions.Remove(gameId);
            // A pending client request has no process yet: cancelling it is
            // just dropping the watch, otherwise the button would do nothing.
            if (_pendingSteam.Remove(gameId)) { KillLauncherTree(gameId); return true; }
            if (_pendingClient.Remove(gameId)) return true;
            if (_pendingLauncher.Remove(gameId)) { KillLauncherTree(gameId); return true; }
            if (!_processes.TryGetValue(gameId, out process)) { KillLauncherTree(gameId); return false; }
        }

        // Soft close is best-effort: an elevated child's restricted handle
        // throws on HasExited/CloseMainWindow even from an elevated launcher.
        try
        {
            if (!process.HasExited && process.CloseMainWindow())
            {
                if (process.WaitForExit(6000)) return true;
            }
        }
        catch (Exception ex)
        {
            Log.Write($"stop {gameId}: soft close unavailable ({ex.Message})");
        }

        // Hard kill by PID: taskkill reaches across the elevation boundary
        // whenever this launcher is elevated, and /T takes the child tree.
        try
        {
            var pid = process.Id;
            int self;
            using (var current = Process.GetCurrentProcess()) { self = current.Id; }
            if (pid == self)
            {
                Log.Write($"stop self-guard {gameId} pid={pid}");
                return true;
            }
            using (var killer = Process.Start(new ProcessStartInfo("taskkill", $"/PID {pid} /T /F")
            {
                CreateNoWindow = true,
                UseShellExecute = false
            }))
            {
                killer?.WaitForExit(4000);
            }
            try
            {
                if (process.WaitForExit(2000)) return true;
            }
            catch
            {
                // The restricted handle cannot answer exit queries; taskkill
                // with /F is terminal, so treat the job as done.
                return true;
            }
            return true;
        }
        catch (Exception ex)
        {
            Log.Error($"stop {gameId}: taskkill failed", ex);
        }

        try
        {
#if NETFRAMEWORK
            process.Kill();
#else
            process.Kill(true);
#endif
            return true;
        }
        catch (Exception ex)
        {
            Log.Error($"stop {gameId}: kill failed", ex);
        }
        return false;
    }

    /// <summary>Samples the system idle time once per running session. When
    /// the keyboard and mouse have been quiet past the threshold the session
    /// is marked idle; the stretch is subtracted when it settles. One timer
    /// covers every session because the input state is machine-wide.</summary>
    private void EnsureIdleTimer()
    {
        lock (_gate)
        {
            if (_idleTimer != null) return;
            _idleTimer = new System.Threading.Timer(_ => SampleIdle(), null, TimeSpan.FromSeconds(15), TimeSpan.FromSeconds(15));
        }
    }

    private void SampleIdle()
    {
        List<string> sessionIds;
        lock (_gate) sessionIds = _sessions.Keys.ToList();
        if (sessionIds.Count == 0) return;

        var threshold = Math.Max(0, _store.Library.Settings.IdlePauseMinutes) * 60000d;
        var idle = IdleMilliseconds();
        var now = DateTime.UtcNow;

        foreach (var gameId in sessionIds)
        {
            lock (_gate)
            {
                if (threshold <= 0)
                {
                    // The pause was switched off mid-session: credit what was
                    // parked and stop tracking.
                    // net48 has no Dictionary.Remove(key, out value) overload,
                    // so TryGetValue + Remove it is.
                    if (_idleSince.TryGetValue(gameId, out var open))
                    {
                        _idleSince.Remove(gameId);
                        _pausedSeconds[gameId] = PausedTotal(gameId) + (long)(now - open).TotalSeconds;
                    }
                    continue;
                }

                if (idle >= threshold)
                {
                    if (!_idleSince.ContainsKey(gameId))
                    {
                        _idleSince[gameId] = now;
                        Log.Write($"idle pause started {gameId} after {threshold / 60000}min");
                    }
                }
                else if (_idleSince.TryGetValue(gameId, out var since))
                {
                    _idleSince.Remove(gameId);
                    _pausedSeconds[gameId] = PausedTotal(gameId) + (long)(now - since).TotalSeconds;
                    Log.Write($"idle pause ended {gameId} (+{(long)(now - since).TotalSeconds}s paused)");
                }
            }
        }
    }

    private long PausedTotal(string gameId) =>
        _pausedSeconds.TryGetValue(gameId, out var total) ? total : 0;

    /// <summary>Wall-clock minus the stretches the player was away.</summary>
    private long EffectiveSeconds(string gameId, DateTime started, DateTime ended)
    {
        var wall = (long)Math.Max(0, (ended - started).TotalSeconds);
        long paused = 0;
        lock (_gate)
        {
            paused = PausedTotal(gameId);
            if (_idleSince.TryGetValue(gameId, out var open))
                paused += (long)Math.Max(0, (ended - open).TotalSeconds);
            _pausedSeconds.Remove(gameId);
            _idleSince.Remove(gameId);
        }
        return Math.Max(0, wall - paused);
    }

    private void HandleExit(RunningSessionInfo info, Process? process) =>
        SettleSession(info, process, DateTime.UtcNow);

    private void SettleSession(RunningSessionInfo info, Process? process, DateTime ended)
    {
        var gameId = info.GameId;
        Process? tracked;
        DateTime started;
        lock (_gate)
        {
            if (!_sessions.TryGetValue(gameId, out var current) || current.SessionId != info.SessionId) return;
            _launchOptions.Remove(gameId);
            _sessions.Remove(gameId);
            _processes.TryGetValue(gameId, out tracked);
            _processes.Remove(gameId);
            if (!_sessionStarts.TryGetValue(gameId, out started)) started = DateTime.UtcNow;
            _sessionStarts.Remove(gameId);
        }

        // Freeze playtime before any cleanup. An observed game has no owned
        // process tree; its login and helpers belong to the player.
        var seconds = EffectiveSeconds(gameId, started, ended);
        if (!info.Observed) KillLauncherTree(gameId, preserveLauncher: true);
        var crashed = false;
        if (process != null)
        {
            try
            {
                // Many launchers exit non-zero on a normal shutdown, so only a
                // non-zero code combined with a very short run counts as a crash.
                crashed = process.ExitCode != 0 && seconds < 20;
            }
            catch
            {
                // exit code unavailable (protected process, or pid already gone)
            }
        }

        tracked?.Dispose();
        var game = _store.Find(gameId);
        if (game != null && seconds > 0)
        {
            game.PlaytimeSeconds += seconds;
            game.LastPlayedUtc = ended.ToString("o");
            game.Sessions ??= new List<PlaySession>();
            game.Sessions.Add(new PlaySession
            {
                StartedUtc = started.ToUniversalTime().ToString("o"),
                EndedUtc = ended.ToString("o"),
                Seconds = seconds,
                Crashed = crashed
            });
            if (game.Sessions.Count > 200)
                game.Sessions.RemoveRange(0, game.Sessions.Count - 200);
            _store.Save();
        }

        Log.Write($"exited {game?.Name ?? gameId} after {seconds}s crashed={crashed}");
        try { GameExited?.Invoke(info, crashed, seconds); } catch { }
    }
}
