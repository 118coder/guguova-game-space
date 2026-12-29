using System.Drawing;
using System.IO;
using System.Runtime.InteropServices;
using System.Runtime.CompilerServices;
using System.Threading;
using System.Windows.Threading;

namespace NovaGameSpace.Services;

/// <summary>First feedback never waits for App, WebView2, full library loading or extraction.</summary>
internal static class StartupScreen
{
    internal static readonly string InstanceId = @"Local\GUGUOVA.GameSpace.SingleInstance" + ProfileSuffix();
    internal static readonly string ActivationId = @"Local\GUGUOVA.GameSpace.Activate" + ProfileSuffix();

    private static string ProfileSuffix()
    {
        var over = Environment.GetEnvironmentVariable("NOVA_DATA_ROOT");
        if (string.IsNullOrWhiteSpace(over)) return "";
        // Preserve the names of existing profiles, including isolated tests.
        var hash = 17;
        foreach (var ch in over.Trim().ToLowerInvariant())
            unchecked { hash = hash * 31 + ch; }
        return "." + Math.Abs((long)hash).ToString("x8");
    }

    private static volatile bool _finished;
    private static volatile Dispatcher? _dispatcher;
    private static long _shownAt;
    private static volatile string? _error;

    [STAThread]
    public static void Main()
    {
        // This is a display hint, not the profile lock. App still handles
        // ownership, activation of a second click and upgrades exactly once.
        try
        {
            if (Mutex.TryOpenExisting(InstanceId, out var owner)) owner.Dispose();
            else
            {
                var thread = new Thread(Show) { IsBackground = true, Name = "GUGUOVA first frame" };
                thread.SetApartmentState(ApartmentState.STA);
                thread.Start();
            }
        }
        catch (Exception ex) { _error = ex.Message; }

        try { RunApplication(); }
        finally { Finish(); }
    }

    // Let the image thread start before the JIT resolves Application and its dependencies.
    [MethodImpl(MethodImplOptions.NoInlining)]
    private static void RunApplication() => App.Main();

    // The first window is a 1:1 bitmap. Reserve the large artwork for the
    // resizable shell; decoding it here would put scaling on the first frame.
    internal static Stream OpenImage(bool compact = false)
    {
        var assembly = typeof(StartupScreen).Assembly;
        var id = StartupTheme.Current.Id;
        if (!compact)
        {
            var plate = OpenPlate(id);
            if (plate != null) return plate;
        }
        else if (id != "nova")
        {
            var card = assembly.GetManifestResourceStream($"NOVA.Startup.{id}.card.png");
            if (card != null) return card;
        }
        return assembly.GetManifestResourceStream(compact ? "NOVA.Startup.Card.png" : "NOVA.Startup.png")
            ?? throw new FileNotFoundException("Embedded startup image missing");
    }

    [MethodImpl(MethodImplOptions.NoInlining)]
    private static Stream? OpenPlate(string id)
    {
        var assembly = typeof(StartupScreen).Assembly;
#if NETFRAMEWORK
        // Keep each full-size plate once in the existing package. Read just its
        // entry for WPF, without waiting for extraction or touching the other
        // themes. The renderer later gets precisely those bytes as a local file.
        using var source = assembly.GetManifestResourceStream("NOVA.Assets.zip");
        if (source == null) return null;
        using var zip = new System.IO.Compression.ZipArchive(source);
        var entry = id == "nova" ? null : zip.GetEntry($"src/assets/startup/{id}.jpg")
            ?? zip.GetEntry($"src/assets/startup/{id}.png");
        entry ??= zip.GetEntry("src/assets/startup.png");
        if (entry == null) return null;
        using var input = entry.Open();
        var result = new MemoryStream((int)entry.Length);
        input.CopyTo(result);
        result.Position = 0;
        return result;
#else
        return assembly.GetManifestResourceStream($"NOVA.Startup.{id}.png");
#endif
    }

    // The built-in STATIC bitmap control needs neither a WPF visual tree nor
    // an installed browser. Don't activate it or make it topmost over a game.
    private const int ToolWindowNoActivate = 0x00000080 | 0x08000000;
    private const int PopupBitmap = unchecked((int)0x80000000) | 0x000E;
    private const int SetImage = 0x0172, ShowNoActivate = 4;

    private static void Show()
    {
        IntPtr window = IntPtr.Zero, bitmap = IntPtr.Zero;
        try
        {
            using var gate = new Mutex(false, InstanceId + ".FirstFrame", out var first);
            if (!first || _finished) return;
            using var file = OpenImage(compact: true);
            using var image = new Bitmap(file);
            var w = image.Width;
            var h = image.Height;
            bitmap = image.GetHbitmap();
            window = CreateWindowEx(ToolWindowNoActivate, "STATIC", "GUGUOVA", PopupBitmap,
                (GetSystemMetrics(0) - w) / 2, (GetSystemMetrics(1) - h) / 2, w, h,
                IntPtr.Zero, IntPtr.Zero, IntPtr.Zero, IntPtr.Zero);
            if (window == IntPtr.Zero) throw new System.ComponentModel.Win32Exception();
            SendMessage(window, SetImage, IntPtr.Zero, bitmap);
            if (_finished) return;
            ShowWindow(window, ShowNoActivate);
            UpdateWindow(window);
            Interlocked.Exchange(ref _shownAt, DateTime.Now.Ticks);
            // Pump messages independently of the WPF startup work. In either
            // ordering, Finish queues a stop or we observe the flag before Run.
            _dispatcher = Dispatcher.CurrentDispatcher;
            if (!_finished) Dispatcher.Run();
        }
        catch (Exception ex) { _error = ex.Message; }
        finally
        {
            _dispatcher = null;
            if (window != IntPtr.Zero)
            {
                // A STATIC control can retain a copy for an alpha bitmap.
                var previous = SendMessage(window, SetImage, IntPtr.Zero, IntPtr.Zero);
                if (previous != IntPtr.Zero && previous != bitmap) DeleteObject(previous);
                DestroyWindow(window);
            }
            if (bitmap != IntPtr.Zero) DeleteObject(bitmap);
        }
    }

    [DllImport("user32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    private static extern IntPtr CreateWindowEx(int exStyle, string cls, string text, int style, int x, int y,
        int width, int height, IntPtr owner, IntPtr menu, IntPtr instance, IntPtr data);
    [DllImport("user32.dll")] private static extern int GetSystemMetrics(int index);
    [DllImport("user32.dll")] private static extern bool ShowWindow(IntPtr window, int command);
    [DllImport("user32.dll")] private static extern bool UpdateWindow(IntPtr window);
    [DllImport("user32.dll")] private static extern bool DestroyWindow(IntPtr window);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    private static extern IntPtr SendMessage(IntPtr window, int msg, IntPtr kind, IntPtr value);
    [DllImport("gdi32.dll")] private static extern bool DeleteObject(IntPtr bitmap);

    internal static void Finish()
    {
        if (_finished) return;
        _finished = true;
        _dispatcher?.BeginInvokeShutdown(DispatcherPriority.Send);
    }

    internal static void OnContentRendered(object? sender, EventArgs e)
    {
        if (_finished) return;
        Finish();
        // Log only after ownership is confirmed, with the original show time.
        var ticks = Interlocked.Read(ref _shownAt);
        if (ticks != 0) Log.Stage("startup image shown", new DateTime(ticks));
        if (_error != null) Log.Write("startup image unavailable: " + _error);
        Log.Stage("startup window rendered");
        Log.Write("startup theme: " + StartupTheme.Current.Id);
    }
}
