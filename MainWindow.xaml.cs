using System.Drawing;
using System.Diagnostics;
using System.IO;
using System.Runtime.InteropServices;
using System.Windows;
using WinForms = System.Windows.Forms;
using System.Windows.Input;
using System.Windows.Interop;
using System.Windows.Media;
using Microsoft.Web.WebView2.Core;
using NovaGameSpace.Services;

namespace NovaGameSpace;

public partial class MainWindow : Window
{
    private Task<(LauncherService Launcher, NativeBridge Bridge)>? _startup;
    private bool _initializing;
    private readonly System.Windows.Threading.DispatcherTimer _startupWatch = new() { Interval = TimeSpan.FromSeconds(25) };
    private bool _awaitingFrame = true;
    private bool _shellRequested;

    public MainWindow()
    {
        // We own the profile. Prepare files and plain data while WPF builds
        // the first window. No Window, WebView or control crosses threads.
        _startup = PrepareStartupAsync(Store, Media);
        InitializeComponent();
        try
        {
            ApplyStartupTheme(StartupTheme.Current);
            using var image = StartupScreen.OpenImage();
            StartupArt.Source = System.Windows.Media.Imaging.BitmapFrame.Create(image,
                System.Windows.Media.Imaging.BitmapCreateOptions.None, System.Windows.Media.Imaging.BitmapCacheOption.OnLoad);
        }
        catch (Exception ex)
        {
            Log.Error("startup artwork", ex);
            ShowStartupHelp("正在启动游戏空间", "请稍候。");
        }
        _startupWatch.Tick += (_, _) =>
        {
            if (WindowState != WindowState.Minimized)
            {
                if (_shellRequested) ShowStartupHelp("启动比平时慢", "你可以继续等，也可以重新加载。");
                else ShowStartupHelp("正在准备游戏空间", "如果长时间没有反应，请退出后再试。");
            }
        };
        Closed += (_, _) => _startupWatch.Stop();
        Loaded += async (_, _) => await InitializeShellAsync();
        Closing += OnClosing;
    }

    /// <summary>
    /// The close button is answered by the in-app dialog, so the window never
    /// shows a stock Windows message box. The UI calls back with the choice.
    /// </summary>
    public void RequestClose() => Bridge?.Notify("ask-close", new { });

    public void QuitNow() => ExitApplication();

    public void HideToTray() => MinimizeToTray();

    private void OnClosing(object? sender, System.ComponentModel.CancelEventArgs e)
    {
        // Alt+F4 uses the in-app confirmation only after the web UI can draw it.
        if (_reallyClosing || _awaitingFrame) return;
        e.Cancel = true;
        Bridge?.Notify("ask-close", new { });
    }

    private WinForms.NotifyIcon? _tray;
    private bool _reallyClosing;
    private HwndSource? _hwndSource;
    private bool _hotkeyRegistered;
    private const int ScalingHotkeyId = 0x4E56;
    private StoreService Store { get; } = new();
    private MediaService Media { get; } = new();
    private LauncherService? Launcher { get; set; }
    internal NativeBridge? Bridge { get; set; }

    private static Task<(LauncherService, NativeBridge)> PrepareStartupAsync(StoreService store, MediaService media)
        => Task.Run(() =>
        {
#if NETFRAMEWORK
            AssetBootstrapper.Ensure();
            WebView2Bootstrapper.Ensure();
            try { EngineBootstrapper.Ensure(); }
            catch (Exception ex) { Log.Error("optional engine bootstrap", ex); }
            Log.Stage("payload ready");
#endif
            // Finish cache invalidation and disk reads before creating WebView2.
            // Parallel library + browser I/O used to slow down cold disks.
            ClearRendererCacheIfVersionChanged();
            store.Load();
            Log.Stage("library loaded");
            var launcher = new LauncherService(store);
            var bridge = new NativeBridge(store, media, launcher);
            Log.Stage("startup data ready");
            return (launcher, bridge);
        });

    private async Task InitializeShellAsync()
    {
        if (_initializing) return;
        _initializing = true;
        _startupWatch.Start();
        try
        {
            // Let Show() finish even if the worker won the race.
            await System.Windows.Threading.Dispatcher.Yield(System.Windows.Threading.DispatcherPriority.Background);
            (Launcher, Bridge) = await (_startup ??= PrepareStartupAsync(Store, Media));

            // Native-mode shortcut: the bundled Magpie owns its own hotkey,
            // but the built-in borderless path needs one registered here.
            var handle = new WindowInteropHelper(this).Handle;
            _hwndSource = HwndSource.FromHwnd(handle);
            _hwndSource?.AddHook(WndProc);
            ApplyScalingHotkey(Store.Library.Settings.ScalingHotkey);

            // A moved install would otherwise keep pointing the Run key at the
            // old path; only an already enabled entry is touched.
            if (string.IsNullOrWhiteSpace(Environment.GetEnvironmentVariable("NOVA_DATA_ROOT")))
                _ = Task.Run(() => StartupService.RefreshIfEnabled());

            // Offline daily backup: one pack per day, keep five. Runs after the
            // library is loaded and never blocks the window.
            _ = Task.Run(async () => { await Task.Delay(5000); BackupService.EnsureDailyBackup(Store); });

            var env = await CreateWebViewEnvironmentAsync();
            Log.Stage("webview environment ready");
            await Web.EnsureCoreWebView2Async(env);
            Log.Stage("webview core ready");
            Bridge.Attach(Web);
            ApplyStartupFullscreen();
            Web.CoreWebView2.ProcessFailed += (_, args) =>
            {
                Log.Write($"webview failed: {args.ProcessFailedKind}");

                if (args.ProcessFailedKind == CoreWebView2ProcessFailedKind.RenderProcessExited)
                {
                    Dispatcher.Invoke(() => Web.Reload());
                    return;
                }

                // A dead GPU process is what "GPU process isn't usable.
                // Goodbye." looks like from here. Software rendering is
                // perfectly usable for a launcher — a shader-driven theme is
                // an enhancement, not a requirement — so degrade instead of
                // leaving the player with a white window.
                if (args.ProcessFailedKind == CoreWebView2ProcessFailedKind.GpuProcessExited)
                {
                    Dispatcher.Invoke(() => DegradeToSoftwareRendering(args.ProcessFailedKind.ToString()));
                }
            };

            NavigateShell();

            // Steam's localconfig.vdf can be several megabytes and parsing it
            // sat in front of WebView creation: every cold start paid for a
            // number that only matters once the hero has already rendered.
            // Load it after the shell is up and tell the page to refresh, so
            // the playtime still arrives within a second or two of first paint
            // instead of delaying it.
            _ = Task.Run(() =>
            {
                try
                {
                    var synced = Store.SyncSteamPlaytime();
                    if (synced.Count == 0) return;
                    Log.Write($"steam playtime synced at boot: {synced.Count}");
                    // Same shape as the `syncSteamPlaytime` bridge reply, so the
                    // page can reuse applyPlaytimeUpdates() without a special case.
                    var payload = new
                    {
                        updated = synced.Count,
                        games = synced.Select(game => new
                        {
                            id = game.Id,
                            playtimeSeconds = game.PlaytimeSeconds,
                            lastPlayedUtc = game.LastPlayedUtc
                        }).ToList()
                    };
                    Dispatcher.BeginInvoke(() => Bridge?.Notify("playtime-synced", payload));
                }
                catch (Exception ex)
                {
                    Log.Error("steam playtime boot", ex);
                }
            });
        }
        catch (LibraryLoadException ex)
        {
            // No bridge, hotkeys or daily backup have been installed yet.
            _startup = null;
            _initializing = false;
            var help = ex.InnerException is IOException or UnauthorizedAccessException
                ? "请检查文件是否被占用，关闭占用它的程序后点「重新加载」。"
                : "请检查文件是否完整、版本是否匹配，或从备份恢复后点「重新加载」。";
            ShowStartupHelp("暂时无法读取游戏库", "原文件已保留。" + help + "\n" + AppPaths.LibraryFile);
        }
        catch (Exception ex)
        {
            Log.Error("startup", ex);
            ShowStartupHelp("无法打开游戏空间", "请检查 WebView2 运行环境，退出后再试。\n\n" + ex.Message);
        }
    }

    private void NavigateShell()
    {
        if (_awaitingFrame)
        {
            _shellRequested = true;
            Web.CoreWebView2.NavigationCompleted -= CheckShellNavigation;
            Web.CoreWebView2.NavigationCompleted += CheckShellNavigation;
            _startupWatch.Stop();
            _startupWatch.Start();
        }
        Web.CoreWebView2.Navigate(ShellUrl());
        Log.Stage("shell navigate");
    }

    private void CheckShellNavigation(object? sender, CoreWebView2NavigationCompletedEventArgs e)
    {
        if (!_awaitingFrame || e.IsSuccess || e.WebErrorStatus == CoreWebView2WebErrorStatus.OperationCanceled) return;
        Log.Write("startup navigation failed: " + e.WebErrorStatus);
        ShowStartupHelp("启动页面未能加载", "请重新加载，或退出后再试。");
    }

    private void ApplyStartupTheme(StartupTheme theme)
    {
        if (theme.Id == "nova") return; // Preserve the original starcore, including the help screen.
        static SolidColorBrush BrushFor(string hex) => new((System.Windows.Media.Color)System.Windows.Media.ColorConverter.ConvertFromString(hex));
        var paper = BrushFor(theme.Paper);
        var accent = BrushFor(theme.Accent);
        var ink = BrushFor(theme.Ink);
        var frame = BrushFor(theme.Frame);
        Background = RootBorder.Background = Splash.Background = StartupHelp.Background = paper;
        Web.DefaultBackgroundColor = System.Drawing.Color.FromArgb(255, paper.Color.R, paper.Color.G, paper.Color.B);
        StartupArt.Margin = new Thickness(0); // These plates already include their safe area.
        StartupActivity.Margin = new Thickness(0, 0, 0, 32);
        StartupActivity.Background = new SolidColorBrush(System.Windows.Media.Color.FromArgb(42, ink.Color.R, ink.Color.G, ink.Color.B));
        var edge = System.Windows.Media.Color.FromArgb(0, accent.Color.R, accent.Color.G, accent.Color.B);
        StartupPulse.GradientStops[0].Color = StartupPulse.GradientStops[2].Color = edge;
        StartupPulse.GradientStops[1].Color = accent.Color;
        var colors = Splash.Resources;
        colors["BootFrame"] = colors["BootEdge"] = colors["BootQuiet"] = frame;
        colors["BootStrong"] = colors["BootLabel"] = ink;
        colors["BootFocus"] = colors["BootOutline"] = colors["BootAccent"] = accent;
        colors["BootFace"] = colors["BootOnAccent"] = colors["BootPressed"] = paper;
    }

    private void ShowStartupHelp(string title, string message)
    {
        if (!_awaitingFrame) return;
        _startupWatch.Stop();
        StartupArt.Visibility = StartupActivity.Visibility = Visibility.Collapsed;
        StartupTitle.Text = title;
        StartupMessage.Text = message;
        StartupRetry.Visibility = _shellRequested || _startup == null ? Visibility.Visible : Visibility.Collapsed;
        StartupHelp.Visibility = Visibility.Visible;
        Log.Stage("startup help shown");
    }

    private async void RetryShell(object sender, RoutedEventArgs e)
    {
        if (!_awaitingFrame || (!_shellRequested && _startup != null)) return;
        StartupHelp.Visibility = Visibility.Collapsed;
        StartupArt.Visibility = StartupActivity.Visibility = Visibility.Visible;
        if (!_shellRequested)
        {
            await InitializeShellAsync();
            return;
        }
        try { NavigateShell(); }
        catch (Exception ex) { ShowStartupHelp("重新加载失败", "请退出后再试。\n\n" + ex.Message); }
    }

    private void ExitStartup(object sender, RoutedEventArgs e) => ExitApplication();

    internal void PresentShell()
    {
        if (!_awaitingFrame || !_shellRequested) return;
        Web.RenderTransform = Transform.Identity;
        Web.UpdateLayout();
        Web.UpdateWindowPos();
        _awaitingFrame = false;
        _startupWatch.Stop();
        Web.CoreWebView2.NavigationCompleted -= CheckShellNavigation;
        Splash.Visibility = Visibility.Collapsed;
        StartupArt.Source = null; // Release the full-resolution frame after handoff.
        Log.Stage("shell frame presented");
    }

    /// <summary>A Windows-launched session opens straight into the immersive
    /// shell when the player asked for it. Manual launches are untouched, so
    /// the saved window geometry still wins for normal use.</summary>
    private void ApplyStartupFullscreen()
    {
        try
        {
            var startedByWindows = Environment.GetCommandLineArgs()
                .Any(arg => arg.StartsWith("--startup", StringComparison.OrdinalIgnoreCase));
            if (!startedByWindows || !Store.Library.Settings.StartupFullscreen) return;
            SetFullscreen(true);
            Log.Write("startup fullscreen applied");
        }
        catch (Exception ex)
        {
            Log.Error("startup fullscreen", ex);
        }
    }

    /// <summary>
    /// Renderer cache is disposable and should never sit on the system disk when
    /// another fixed drive is available. NOVA_CACHE_ROOT still wins for dev
    /// sessions; otherwise use the app-data folder when it is already off C:,
    /// then the first writable fixed drive, and only fall back to C: as a last
    /// resort (a single-drive machine).
    /// </summary>
    /// <summary>
    /// The renderer entry, versioned on every load.
    ///
    /// Everything inside index.html already carries ?v=&lt;version&gt;, but the
    /// HTML itself was served unversioned — the one link in the chain where a
    /// stale WebView2 cache entry could outrank the file on disk and open the
    /// previous build's UI. Versioning the shell URL makes a cached old
    /// entry unreachable by construction; the disk-cache wipe on version
    /// change stays as the deeper cleanup.
    /// </summary>
    private static string ShellUrl()
    {
        var version = typeof(MainWindow).Assembly.GetName().Version?.ToString(3) ?? "0.0.0";
        return $"https://nova.site/index.html?v={Uri.EscapeDataString(version)}";
    }

    // Profile, cache validation and WebView must agree on the same drive.
    private static readonly Lazy<string> RendererCache = new(ResolveCacheRoot);
    internal static string CacheRoot() => RendererCache.Value;

    private static string ResolveCacheRoot()
    {
        var over = Environment.GetEnvironmentVariable("NOVA_CACHE_ROOT");
        if (!string.IsNullOrWhiteSpace(over))
        {
            Directory.CreateDirectory(over);
            return over;
        }

        var defaultRoot = Path.Combine(AppPaths.Root, "webview2");
        try
        {
            var systemRoot = Path.GetPathRoot(Environment.SystemDirectory) ?? "C:\\";
            if (!string.Equals(Path.GetPathRoot(defaultRoot), systemRoot, StringComparison.OrdinalIgnoreCase))
            {
                Directory.CreateDirectory(defaultRoot);
                return defaultRoot;
            }

            var drives = DriveInfo.GetDrives();
            for (var i = 0; i < drives.Length; i++)
            {
                var drive = drives[i];
                if (drive.DriveType != DriveType.Fixed || !drive.IsReady) continue;
                if (string.Equals(drive.RootDirectory.FullName, systemRoot, StringComparison.OrdinalIgnoreCase)) continue;
                if (drive.AvailableFreeSpace < 512L * 1024 * 1024) continue;
                var candidate = Path.Combine(drive.RootDirectory.FullName, "NOVA Game Space", "cache", "webview2");
                try
                {
                    Directory.CreateDirectory(candidate);
                    return candidate;
                }
                catch { }
            }
        }
        catch { }

        Directory.CreateDirectory(defaultRoot);
        return defaultRoot;
    }

    /// <summary>
    /// The GPU process died (driver reset, stale shader cache, remote session).
    /// Recreating the WebView with software rendering keeps the launcher
    /// usable; the marker file means the next start goes straight to software
    /// instead of crashing again on every launch.
    ///
    /// This is the safety net behind the WebGPU capability layer: enabling the
    /// GPU is worth it for the cover palette kernel, but it must never be able
    /// to leave a player with a blank window.
    /// </summary>
    private void DegradeToSoftwareRendering(string reason)
    {
        if (_gpuDegraded) return;
        _gpuDegraded = true;
        Log.Write($"gpu degraded to software rendering: {reason}");

        try
        {
            File.WriteAllText(GpuFallbackMarker(), reason);
        }
        catch (Exception ex)
        {
            Log.Error("write gpu fallback marker", ex);
        }

        // Tell the page first so a following reload doesn't re-probe the GPU,
        // then recreate the environment with software rendering enabled.
        try { Bridge?.Notify("gpu-degraded", new { reason }); } catch { }

        Dispatcher.BeginInvoke(new Action(async () =>
        {
            try
            {
                await RestartWebViewSoftwareAsync();
            }
            catch (Exception ex)
            {
                Log.Error("software rendering restart", ex);
                _shellRequested = false;
                ShowStartupHelp("图形界面未能启动", "请退出后重新打开。");
            }
        }));
    }

    private bool _gpuDegraded;

    private static string GpuFallbackMarker() => Path.Combine(AppPaths.Root, "gpu-fallback.txt");

    /// <summary>True when a previous session already lost its GPU process.</summary>
    private static bool GpuFallbackRequested()
    {
        try
        {
            return File.Exists(GpuFallbackMarker())
                && !string.Equals(Environment.GetEnvironmentVariable("NOVA_IGNORE_GPU_FALLBACK"), "1", StringComparison.Ordinal);
        }
        catch
        {
            return false;
        }
    }

    /// <summary>
    /// Rebuilds the WebView2 environment with software rendering. Used after a
    /// GPU process failure; the page state is intentionally reloaded, because
    /// a dead GPU process can leave the compositor without a surface.
    /// </summary>
    private async Task RestartWebViewSoftwareAsync()
    {
        var cdpPort = Environment.GetEnvironmentVariable("NOVA_CDP_PORT");
        var options = new CoreWebView2EnvironmentOptions { AdditionalBrowserArguments = "--disable-gpu --disable-gpu-compositing" };
        if (!string.IsNullOrEmpty(cdpPort))
        {
            options.AdditionalBrowserArguments += $" --remote-debugging-port={cdpPort} --remote-allow-origins=*";
        }

        var fixedRuntime = Path.Combine(AppContext.BaseDirectory, "WebView2Runtime");
        var browserFolder = Directory.Exists(fixedRuntime) && File.Exists(Path.Combine(fixedRuntime, "msedgewebview2.exe")) ? fixedRuntime : null;

        // A WebView2 environment cannot be swapped in place; recreate the
        // control's core so the new arguments actually take effect.
        Web.Dispose();
        var env = await CoreWebView2Environment.CreateAsync(browserFolder, CacheRoot() + "-sw", options);
        await Web.EnsureCoreWebView2Async(env);
        Bridge?.Attach(Web);
        Web.CoreWebView2.ProcessFailed += (_, args) => Log.Write($"webview failed (software): {args.ProcessFailedKind}");
        NavigateShell();
    }

    /// <summary>
    /// WebView2's virtual host caches renderer files aggressively. Wiping the
    /// disk cache on a version bump guarantees that an updated app.js / CSS
    /// actually reaches the screen, without clearing cookies or settings.
    /// </summary>
    /// <summary>
    /// Builds the WebView2 environment without waiting for the library. All
    /// inputs come from the exe location, environment variables or the GPU
    /// fallback marker — none of them depend on the loaded store.
    /// </summary>
    private Task<CoreWebView2Environment> CreateWebViewEnvironmentAsync()
    {
        var cdpPort = Environment.GetEnvironmentVariable("NOVA_CDP_PORT");
        var options = new CoreWebView2EnvironmentOptions();
        var browserArgs = new List<string>();
        if (!string.IsNullOrEmpty(cdpPort))
            browserArgs.Add($"--remote-debugging-port={cdpPort} --remote-allow-origins=*");

        // A previous session lost its GPU process. Start in software mode
        // rather than repeating the crash; NOVA_IGNORE_GPU_FALLBACK=1
        // overrides it after a driver update.
        if (GpuFallbackRequested())
        {
            Log.Write("starting in software rendering (gpu fallback marker present)");
            browserArgs.Add("--disable-gpu --disable-gpu-compositing");
            _gpuDegraded = true;
        }

        // Development escape hatch: a wedged GPU process (driver reset,
        // stale shader cache) otherwise takes the whole WebView down with
        // "GPU process isn't usable. Goodbye." Software rendering is
        // perfectly fine for headless capture.
        var extraArgs = Environment.GetEnvironmentVariable("NOVA_WEBVIEW_ARGS");
        if (!string.IsNullOrWhiteSpace(extraArgs))
            browserArgs.Add(extraArgs);

        if (browserArgs.Count > 0)
            options.AdditionalBrowserArguments = string.Join(" ", browserArgs);

        // A fixed WebView2 runtime can be dropped next to the exe for a
        // fully offline legacy package (Windows 7 uses 109).
        var fixedRuntime = Path.Combine(AppContext.BaseDirectory, "WebView2Runtime");
        var browserFolder = Directory.Exists(fixedRuntime) && File.Exists(Path.Combine(fixedRuntime, "msedgewebview2.exe")) ? fixedRuntime : null;
        return CoreWebView2Environment.CreateAsync(browserFolder, CacheRoot(), options);
    }

    private static void ClearRendererCacheIfVersionChanged()
    {
        try
        {
            var version = typeof(MainWindow).Assembly.GetName().Version?.ToString() ?? "0";
            // The asset content stamp rides along: re-releasing the same
            // version number with different embedded assets must still reset
            // the renderer cache, or the shell URL (?v=<version>) keeps
            // serving the previous build's HTML.
            var key = $"{version}:{Services.AssetBootstrapper.ContentStamp}";
            var root = CacheRoot();
            var marker = Path.Combine(root, ".renderer-version");
            if (Directory.Exists(root) && File.Exists(marker) && File.ReadAllText(marker) == key)
                return;

            var caches = new[]
            {
                Path.Combine(root, "EBWebView", "Default", "Cache"),
                Path.Combine(root, "EBWebView", "Default", "Code Cache"),
                Path.Combine(root, "EBWebView", "Default", "GPUCache"),
                Path.Combine(root, "EBWebView", "GrShaderCache"),
                Path.Combine(root, "EBWebView", "ShaderCache")
            };

            foreach (var dir in caches)
            {
                if (Directory.Exists(dir)) Directory.Delete(dir, true);
            }

            Directory.CreateDirectory(root);
            File.WriteAllText(marker, key);
            Log.Write($"renderer cache reset for {version}");
        }
        catch (Exception ex)
        {
            // A locked cache is not fatal; the next launch will retry.
            Log.Error("clear renderer cache", ex);
        }
    }

    [DllImport("user32.dll")]
    private static extern bool ReleaseCapture();

    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    private static extern IntPtr SendMessage(IntPtr hWnd, int msg, IntPtr wParam, IntPtr lParam);

    private const int WmNclButtonDown = 0x00A1;
    private static readonly IntPtr HtCaption = new(2);

    public void BeginNativeDrag()
    {
        var handle = new WindowInteropHelper(this).Handle;
        if (handle == IntPtr.Zero) return;

        // Dragging a fullscreen window would leave it stuck to the monitor edge,
        // so exit fullscreen first and continue the drag from the restored size.
        if (_isFullscreen) SetFullscreen(false);

        ReleaseCapture();
        SendMessage(handle, WmNclButtonDown, HtCaption, IntPtr.Zero);
    }

    /// <summary>
    /// The maximize button and the fullscreen command share one behaviour:
    /// borderless coverage of the current monitor. Keeping a single code path
    /// avoids two subtly different "fill the screen" modes.
    /// </summary>
    public void ToggleMaximize() => SetFullscreen(!_isFullscreen);

    private bool _isFullscreen;
    private bool _autoMinimizedForGame;
    private bool _gameSessionActive;
    private WindowState _stateBeforeFullscreen = WindowState.Normal;
    private Rect _restoreBounds;
    private bool _hasRestoreBounds;

    /// <summary>Called when a real game process appears. The launcher stops
    /// being topmost immediately, but it stays visible (and foreground) until
    /// the game window is actually found — that is what lets Windows accept
    /// the hand-off instead of keeping the game behind us.</summary>
    public void BeginGameSession()
    {
        _gameSessionActive = true;
        Topmost = false;
    }

    /// <summary>Steps out of the way once the game window is in front.</summary>
    public void MinimizeForGame()
    {
        // A very short session may already be over by the time the window
        // hand-off finishes; never leave the launcher minimized with no game.
        if (!_gameSessionActive || !IsVisible) return;
        _autoMinimizedForGame = true;
        WindowState = WindowState.Minimized;
    }

    /// <summary>Brings the launcher back once the last session ends, but only
    /// if it was this code that minimized it and the player has not already
    /// restored it.</summary>
    public void EndGameSession()
    {
        _gameSessionActive = false;
        var wasAutoMinimized = _autoMinimizedForGame;
        _autoMinimizedForGame = false;

        if (wasAutoMinimized && WindowState == WindowState.Minimized)
        {
            Show();
            WindowState = WindowState.Normal;
            if (_isFullscreen) ApplyMonitorBounds();
            Activate();
        }

        Topmost = _isFullscreen;
    }

    public bool IsGameSessionActive => _gameSessionActive;

    /// <summary>
    /// Borderless fullscreen on the current monitor: no chrome, no taskbar and
    /// no WebView fullscreen API involved, so the whole surface stays under
    /// one visual language.
    /// </summary>
    public void SetFullscreen(bool on)
    {
        if (on == _isFullscreen) return;

        if (on)
        {
            // Capture the windowed geometry so leaving fullscreen returns to it.
            if (WindowState == WindowState.Normal && ActualWidth > 0 && ActualHeight > 0)
            {
                _restoreBounds = new Rect(Left, Top, ActualWidth, ActualHeight);
                _hasRestoreBounds = true;
            }

            _stateBeforeFullscreen = WindowState;
            _isFullscreen = true;
            WindowState = WindowState.Normal;   // leave maximized first
            RootBorder.BorderThickness = new Thickness(0);
            ApplyMonitorBounds();
            // While a game owns the screen the launcher must not sit on top of
            // it, even in immersive mode.
            Topmost = !_gameSessionActive;
        }
        else
        {
            _isFullscreen = false;
            Topmost = false;
            WindowState = WindowState.Normal;

            if (_stateBeforeFullscreen == WindowState.Maximized)
            {
                WindowState = WindowState.Maximized;
                RootBorder.BorderThickness = new Thickness(0);
            }
            else if (_hasRestoreBounds && _restoreBounds.Width > 0 && _restoreBounds.Height > 0)
            {
                Left = _restoreBounds.Left;
                Top = _restoreBounds.Top;
                Width = _restoreBounds.Width;
                Height = _restoreBounds.Height;
                RootBorder.BorderThickness = new Thickness(1);
            }
            else
            {
                Width = 1440;
                Height = 900;
                RootBorder.BorderThickness = new Thickness(1);
                WindowStartupLocation = WindowStartupLocation.CenterScreen;
                Left = (SystemParameters.PrimaryScreenWidth - Width) / 2;
                Top = (SystemParameters.PrimaryScreenHeight - Height) / 2;
            }
        }

        Bridge?.Notify("fullscreen-state", new { fullscreen = _isFullscreen });
    }

    public void ToggleFullscreen() => SetFullscreen(!_isFullscreen);

    public bool IsFullscreen => _isFullscreen;

    private void ApplyMonitorBounds()
    {
        var handle = new WindowInteropHelper(this).Handle;
        var monitor = MonitorFromWindow(handle, MonitorDefaultToNearest);
        var info = new MonitorInfo { Size = Marshal.SizeOf<MonitorInfo>() };
        if (monitor == IntPtr.Zero || !GetMonitorInfo(monitor, ref info))
        {
            // Fall back to the whole virtual desktop when monitor lookup fails.
            WindowState = WindowState.Maximized;
            return;
        }

        var area = info.Monitor;
        WindowState = WindowState.Normal;
        Left = area.Left / DpiScaleX;
        Top = area.Top / DpiScaleY;
        Width = (area.Right - area.Left) / DpiScaleX;
        Height = (area.Bottom - area.Top) / DpiScaleY;
    }

    private double DpiScaleX
    {
        get
        {
            var source = PresentationSource.FromVisual(this);
            return source?.CompositionTarget?.TransformToDevice.M11 ?? 1d;
        }
    }

    private double DpiScaleY
    {
        get
        {
            var source = PresentationSource.FromVisual(this);
            return source?.CompositionTarget?.TransformToDevice.M22 ?? 1d;
        }
    }

    private const uint MonitorDefaultToNearest = 2;

    [StructLayout(LayoutKind.Sequential)]
    private struct MonitorRect
    {
        public int Left;
        public int Top;
        public int Right;
        public int Bottom;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct MonitorInfo
    {
        public int Size;
        public MonitorRect Monitor;
        public MonitorRect Work;
        public uint Flags;
    }

    [DllImport("user32.dll")]
    private static extern IntPtr MonitorFromWindow(IntPtr hwnd, uint flags);

    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    private static extern bool GetMonitorInfo(IntPtr monitor, ref MonitorInfo info);

    public void MinimizeToTray()
    {
        Hide();
        ShowTrayIcon();
    }

    public bool IsHiddenToTray => _tray != null && !IsVisible;

    private void ShowTrayIcon()
    {
        if (_tray != null) return;
        var menu = new WinForms.ContextMenuStrip();
        menu.Items.Add("显示 GUGUOVA", null, (_, _) => RestoreFromTray());

        // Quick launch: the last five games that can still start. The tray menu
        // is the OS's own surface, so a native menu here is the convention.
        foreach (var game in RecentGamesForTray(5))
        {
            var entry = game;
            var item = new WinForms.ToolStripMenuItem(entry.Name)
            {
                Enabled = !string.IsNullOrWhiteSpace(entry.ExePath) || entry.Source == GamePlatform.Steam.Id
            };
            item.Click += (_, _) => LaunchFromTray(entry);
            menu.Items.Add(item);
        }

        menu.Items.Add(new WinForms.ToolStripSeparator());
        menu.Items.Add("退出", null, (_, _) => ExitApplication());
        _tray = new WinForms.NotifyIcon
        {
            Icon = System.Drawing.Icon.ExtractAssociatedIcon(Process.GetCurrentProcess().MainModule?.FileName ?? "") ?? System.Drawing.SystemIcons.Application,
            Text = "GUGUOVA · 游戏空间",
            Visible = true,
            ContextMenuStrip = menu
        };
        _tray.DoubleClick += (_, _) => RestoreFromTray();
    }

    /// <summary>Recently played, existing only, honoring the developer filter.</summary>
    private List<NovaGameSpace.Models.GameEntry> RecentGamesForTray(int take)
    {
        if (Launcher == null) return new List<NovaGameSpace.Models.GameEntry>();
        try
        {
            return Store.Library.Games
                .Where(game => Store.DeveloperMode || !game.DeveloperOnly)
                .OrderByDescending(game => game.LastPlayedUtc ?? "")
                .ThenByDescending(game => game.AddedUtc)
                .Take(take)
                .ToList();
        }
        catch
        {
            return new List<NovaGameSpace.Models.GameEntry>();
        }
    }

    private void LaunchFromTray(NovaGameSpace.Models.GameEntry game)
    {
        if (Launcher == null) return;
        var immersive = IsFullscreen;
        var fullscreen = game.FullscreenScale ?? immersive;
        if (string.Equals(Store.Library.Settings.ScalingEngine, "off", StringComparison.OrdinalIgnoreCase))
            fullscreen = false;

        var result = Launcher.Launch(game, new LaunchOptions(fullscreen));
        if (result.Ok)
        {
            // The game window takes the foreground on its own; the launcher
            // stays in the tray unless the player brings it back.
            return;
        }

        RestoreFromTray();
        Bridge?.Notify("session-failed", new { gameId = game.Id, message = result.Error ?? "启动失败" });
    }

    /// <summary>Files dropped on the window resolve to one launchable exe and
    /// open the editor prefilled (the page cannot read dropped paths itself).</summary>
    private void OnWebDrop(object sender, System.Windows.DragEventArgs e)
    {
        if (!e.Data.GetDataPresent(System.Windows.DataFormats.FileDrop)) return;
        if (e.Data.GetData(System.Windows.DataFormats.FileDrop) is not string[] paths || paths.Length == 0) return;
        e.Handled = true;
        Bridge?.HandleFileDrop(paths);
    }

    public void RestoreFromTray()
    {
        Show();
        WindowState = WindowState.Normal;
        Activate();
        if (_tray != null)
        {
            _tray.Visible = false;
            _tray.Dispose();
            _tray = null;
        }
    }

    /// <summary>Registers the launcher's own scale shortcut only for the
    /// native path. In `auto` mode the bundled engine owns the key, so two
    /// RegisterHotKey calls would fight over it.</summary>
    public void ApplyScalingHotkey(int code)
    {
        var handle = new WindowInteropHelper(this).Handle;
        if (handle == IntPtr.Zero) return;

        if (_hotkeyRegistered)
        {
            UnregisterHotKey(handle, ScalingHotkeyId);
            _hotkeyRegistered = false;
        }

        var engine = Store.Library.Settings.ScalingEngine;
        var useNative = string.Equals(engine, "native", StringComparison.OrdinalIgnoreCase) ||
                        (string.Equals(engine, "auto", StringComparison.OrdinalIgnoreCase) && !ScalingEngine.Supported);
        if (!useNative || code <= 0)
        {
            Log.Write($"native scale hotkey: engine={engine} code={code} registered=false");
            return;
        }

        uint modifiers = 0x4000; // MOD_NOREPEAT
        if ((code & 0x400) != 0) modifiers |= 0x0001; // ALT
        if ((code & 0x200) != 0) modifiers |= 0x0002; // CONTROL
        if ((code & 0x800) != 0) modifiers |= 0x0004; // SHIFT
        if ((code & 0x100) != 0) modifiers |= 0x0008; // WIN

        _hotkeyRegistered = RegisterHotKey(handle, ScalingHotkeyId, modifiers, (uint)(code & 0xFF));
        Log.Write($"native scale hotkey registered={_hotkeyRegistered} code={code} label={ScalingEngine.Label(code)}");
        if (!_hotkeyRegistered)
        {
            Bridge?.Notify("scaling-hotkey", new
            {
                ok = false,
                label = ScalingEngine.Label(code),
                reason = "快捷键注册失败，可能被 Magpie 或其他程序占用"
            });
        }
    }

    private IntPtr WndProc(IntPtr hwnd, int message, IntPtr wParam, IntPtr lParam, ref bool handled)
    {
        if (message == 0x0312 && wParam.ToInt32() == ScalingHotkeyId)
        {
            handled = true;
            ToggleNativeScaling();
        }
        return IntPtr.Zero;
    }

    private void ToggleNativeScaling()
    {
        var sessions = Launcher?.Running;
        if (sessions == null || sessions.Count == 0)
        {
            Bridge?.Notify("scaling-toggled", new { ok = false, reason = "没有正在运行的游戏" });
            return;
        }

        var result = GameDisplay.ToggleBorderlessForSessions(sessions.Select(session => session.ProcessId));
        if (result == null)
        {
            Bridge?.Notify("scaling-toggled", new { ok = false, reason = "没有找到游戏窗口" });
            return;
        }

        var session = sessions.FirstOrDefault(entry => entry.ProcessId == result.Value.Pid);
        Bridge?.Notify("scaling-toggled", new
        {
            ok = true,
            on = result.Value.On,
            gameId = session?.GameId,
            gameName = session?.GameName
        });
    }

    [DllImport("user32.dll", SetLastError = true)]
    private static extern bool RegisterHotKey(IntPtr window, int id, uint modifiers, uint virtualKey);

    [DllImport("user32.dll")]
    private static extern bool UnregisterHotKey(IntPtr window, int id);

    public void ExitApplication()
    {
        if (_hotkeyRegistered)
        {
            UnregisterHotKey(new WindowInteropHelper(this).Handle, ScalingHotkeyId);
            _hotkeyRegistered = false;
        }
        _hwndSource?.RemoveHook(WndProc);
        _reallyClosing = true;
        if (_tray != null)
        {
            _tray.Visible = false;
            _tray.Dispose();
            _tray = null;
        }
        Close();
        System.Windows.Application.Current.Shutdown();
    }

    private void Window_StateChanged(object? sender, EventArgs e)
    {
        if (_isFullscreen) return;
        RootBorder.BorderThickness = WindowState == WindowState.Maximized ? new Thickness(0) : new Thickness(1);
        if (Launcher == null) return;
        var payload = new { maximized = WindowState == WindowState.Maximized || _isFullscreen };
        Bridge?.Notify("window-state", payload);
    }
}
