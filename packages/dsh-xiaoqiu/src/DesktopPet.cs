using System;
using System.Diagnostics;
using System.Globalization;
using System.IO;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Threading;
using System.Windows;
using System.Windows.Automation;
using System.Windows.Controls;
using System.Windows.Input;
using System.Windows.Interop;
using System.Windows.Media;
using System.Windows.Media.Imaging;
using System.Windows.Threading;
using Microsoft.Win32;
using Screen = System.Windows.Forms.Screen;
using Pixel = System.Drawing.Point;
using Bounds = System.Drawing.Rectangle;

[assembly: AssemblyTitle("华秋 DSH 桌面伙伴 · 小秋")]
[assembly: AssemblyVersion("1.1.0.0")]

internal sealed class DesktopPet : Window {
    [StructLayout(LayoutKind.Sequential)] private struct Rect { public int Left, Top, Right, Bottom; }
    [DllImport("user32.dll")] private static extern bool GetCursorPos(out Pixel point);
    [DllImport("user32.dll")] private static extern bool GetWindowRect(IntPtr window, out Rect rect);
    [DllImport("user32.dll")] private static extern bool SetWindowPos(IntPtr window, IntPtr after, int x, int y, int w, int h, uint flags);

    private readonly Image portrait = new Image();
    private readonly TextBlock label = new TextBlock { FontSize = 12, TextAlignment = TextAlignment.Center };
    private readonly Border bubble = new Border();
    private readonly MenuItem rest = new MenuItem();
    private readonly BitmapSource[,] frames = new BitmapSource[15, 12];
    private readonly DispatcherTimer timer = new DispatcherTimer();
    private readonly Stopwatch clock = Stopwatch.StartNew();
    private readonly string positionPath, hiddenPath;
    private IntPtr handle;
    private string activity = "idle", gesture = "";
    private long gestureUntil, lastInteraction;
    private bool pressing, dragging, doubleClick, sleeping, closing, dark, hidden;
    private Pixel anchor, origin;
    private int lastRow = -1, lastFrame = -1;

    [STAThread]
    private static int Main(string[] args) {
        if (args.Length != 1 || !Path.IsPathRooted(args[0])) return 2;
        var app = new Application();
        var pet = new DesktopPet(args[0]);
        // The window is opened by `Start`, not by `Run`: `Run(window)` shows it
        // unconditionally, which is exactly how a hidden pet came back on every
        // restart of the Desktop Host.
        pet.Start();
        app.Run();
        return 0;
    }

    private DesktopPet(string directory) {
        positionPath = Path.Combine(directory, "position.txt");
        hiddenPath = Path.Combine(directory, "hidden.txt");
        hidden = HiddenOnDisk();
        Title = "小秋 · 华秋 DSH 桌面伙伴";
        WindowStyle = WindowStyle.None; ResizeMode = ResizeMode.NoResize;
        AllowsTransparency = true; Background = Brushes.Transparent;
        ShowActivated = false; ShowInTaskbar = false; Topmost = true;
        Width = 132; Height = 145; WindowStartupLocation = WindowStartupLocation.Manual;
        AutomationProperties.SetName(this, Title);

        var grid = new Grid();
        portrait.Width = portrait.Height = 116; portrait.VerticalAlignment = VerticalAlignment.Bottom;
        portrait.Cursor = Cursors.Hand;
        grid.Children.Add(portrait);
        bubble.Child = label; bubble.Padding = new Thickness(7, 2, 7, 3);
        bubble.HorizontalAlignment = HorizontalAlignment.Center; bubble.VerticalAlignment = VerticalAlignment.Top;
        bubble.CornerRadius = new CornerRadius(8); bubble.BorderThickness = new Thickness(1);
        bubble.IsHitTestVisible = false; bubble.Visibility = Visibility.Hidden;
        grid.Children.Add(bubble); Content = grid;
        ContextMenu = new ContextMenu();
        rest.Click += delegate { sleeping = !sleeping; gesture = ""; Touch(); };
        var reset = new MenuItem { Header = "回到主屏" };
        reset.Click += delegate { Home(); SavePosition(); };
        var hide = new MenuItem { Header = "隐藏小秋" };
        hide.Click += delegate {
            ContextMenu.IsOpen = false;
            if (pressing) FinishDrag();
            SetHidden(true);
            timer.Stop();
            Hide();
        };
        ContextMenu.Items.Add(rest); ContextMenu.Items.Add(reset); ContextMenu.Items.Add(hide);
        ContextMenuOpening += delegate {
            rest.Visibility = activity == "idle" ? Visibility.Visible : Visibility.Collapsed;
            rest.Header = sleeping ? "叫醒小秋" : "让小秋打个盹";
            Touch();
        };
        SetTheme(false);
        using (var stream = Assembly.GetExecutingAssembly().GetManifestResourceStream("cat.png")) {
            var atlas = BitmapFrame.Create(stream, BitmapCreateOptions.PreservePixelFormat, BitmapCacheOption.OnLoad);
            for (int row = 0; row < 15; row++)
                for (int frame = 0; frame < 12; frame++) {
                    var crop = new CroppedBitmap(atlas, new Int32Rect(frame * 160, row * 160, 160, 160));
                    crop.Freeze(); frames[row, frame] = crop;
                }
        }
        SourceInitialized += delegate { handle = new WindowInteropHelper(this).Handle; RestorePosition(); };
        Loaded += FirstLoad;
        Closed += delegate {
            closing = true; timer.Stop();
            SystemEvents.DisplaySettingsChanged -= DisplaysChanged;
        };
        MouseLeftButtonDown += Press;
        MouseMove += MovePointer;
        MouseLeftButtonUp += Release;
        LostMouseCapture += delegate { if (pressing) FinishDrag(); };
        MouseEnter += delegate { Touch(); };
        MouseLeave += delegate { Touch(); };
        KeyDown += Keys;
    }

    // Runs before the dispatcher loop, so the window can stay unshown: hiding is a
    // choice the user made, and the Host restarting is no reason to overrule it.
    // The handle is still created here — `EnsureHandle` builds the HWND without
    // making it appear — so the saved position is applied before the first frame
    // and a display change while hidden still has a rectangle to work with.
    private void Start() {
        new WindowInteropHelper(this).EnsureHandle();
        if (hidden) Hide();
        timer.Interval = TimeSpan.FromMilliseconds(80);
        timer.Tick += delegate { Refresh(); };
        SystemEvents.DisplaySettingsChanged += DisplaysChanged;
        var reader = new Thread(ReadHost) { IsBackground = true }; reader.Start();
        if (!hidden) Show();
    }

    private void FirstLoad(object sender, RoutedEventArgs args) {
        Loaded -= FirstLoad;
        RestorePosition(); Refresh();
        timer.Start();
    }

    private void ReadHost() {
        try {
            string line;
            while ((line = Console.In.ReadLine()) != null) {
                string command = line;
                Dispatcher.BeginInvoke(new Action(delegate { Receive(command); }));
            }
        } catch (IOException) { /* Closing the Host releases the input pipe. */ }
        Dispatcher.BeginInvoke(new Action(delegate { Application.Current.Shutdown(); }));
    }

    private void Receive(string command) {
        if (command == "wake") {
            SetHidden(false);
            if (!IsVisible) Show();
            if (WindowState == WindowState.Minimized) WindowState = WindowState.Normal;
            React("wake", 1400); Refresh(); timer.Start();
            return;
        }
        var fields = command.Split(' ');
        if (fields.Length != 2) return;
        string next = fields[0];
        if (next != "idle" && next != "work" && next != "wait" && next != "end") return;
        if (dark != (fields[1] == "dark")) SetTheme(fields[1] == "dark");
        if (next == "end") { activity = "idle"; sleeping = false; React("end", 1800); }
        else if (activity != next) { activity = next; sleeping = false; gesture = ""; Touch(); }
        Refresh();
    }

    private static Brush ColorBrush(string value) {
        var brush = (SolidColorBrush)new BrushConverter().ConvertFromString(value);
        brush.Freeze(); return brush;
    }
    private void SetTheme(bool isDark) {
        dark = isDark;
        var surface = ColorBrush(dark ? "#213229" : "#FCFCF8");
        var text = ColorBrush(dark ? "#F4EDDE" : "#293D32");
        var edge = ColorBrush(dark ? "#688473" : "#B2C2B3");
        bubble.Background = surface; bubble.BorderBrush = edge; label.Foreground = text;
        ContextMenu.Background = surface; ContextMenu.BorderBrush = edge; ContextMenu.Foreground = text;
        var template = new ControlTemplate(typeof(MenuItem));
        var border = new FrameworkElementFactory(typeof(Border));
        border.Name = "tile"; border.SetValue(Border.PaddingProperty, new Thickness(9, 5, 9, 5));
        border.SetValue(Border.BackgroundProperty, surface);
        var content = new FrameworkElementFactory(typeof(ContentPresenter));
        content.SetValue(ContentPresenter.ContentSourceProperty, "Header");
        border.AppendChild(content); template.VisualTree = border;
        var highlight = new Trigger { Property = MenuItem.IsHighlightedProperty, Value = true };
        highlight.Setters.Add(new Setter(Border.BackgroundProperty, ColorBrush(dark ? "#355947" : "#DFEBE1"), "tile"));
        template.Triggers.Add(highlight);
        foreach (MenuItem item in ContextMenu.Items) { item.Template = template; item.Foreground = text; }
    }

    private Bounds WindowBounds() {
        Rect rect; GetWindowRect(handle, out rect);
        return Bounds.FromLTRB(rect.Left, rect.Top, rect.Right, rect.Bottom);
    }
    private void Place(int x, int y) {
        // Desktop pixels, including negative origins. Preserve size, focus and topmost order.
        SetWindowPos(handle, IntPtr.Zero, x, y, 0, 0, 0x0015);
    }
    private static int Limit(int value, int low, int high) { return Math.Max(low, Math.Min(high, value)); }
    private void Fit(Bounds rect, Screen monitor) {
        var bounds = monitor.Bounds;
        Place(Limit(rect.X, bounds.Left, bounds.Right - rect.Width),
              Limit(rect.Y, bounds.Top, bounds.Bottom - rect.Height));
    }
    private void Home() {
        var area = Screen.PrimaryScreen.WorkingArea; var bounds = WindowBounds();
        Place(area.Right - bounds.Width - 18, area.Bottom - bounds.Height - 36);
    }
    private void RestorePosition() {
        try {
            if (File.Exists(positionPath)) {
                var values = File.ReadAllText(positionPath).Split(',');
                int x, y;
                if (values.Length == 2 && int.TryParse(values[0], out x) && int.TryParse(values[1], out y)) {
                    var rect = WindowBounds(); rect.Location = new Pixel(x, y);
                    Fit(rect, Screen.FromRectangle(rect)); return;
                }
            }
        } catch (IOException) {} catch (UnauthorizedAccessException) {}
        Home();
    }
    private void SavePosition() {
        var rect = WindowBounds();
        var temp = positionPath + "." + Process.GetCurrentProcess().Id + ".tmp";
        try {
            Directory.CreateDirectory(Path.GetDirectoryName(positionPath));
            File.WriteAllText(temp, String.Format(CultureInfo.InvariantCulture, "{0},{1}", rect.X, rect.Y));
            if (File.Exists(positionPath)) File.Replace(temp, positionPath, null);
            else File.Move(temp, positionPath);
        } catch (IOException) {} catch (UnauthorizedAccessException) {}
        finally { try { File.Delete(temp); } catch (IOException) {} catch (UnauthorizedAccessException) {} }
    }

    // Visibility survives the session the same way the position does. The file
    // records only the hidden choice, so an install that never hid the pet keeps
    // opening visible, and deleting it is the whole "show again" operation.
    private bool HiddenOnDisk() {
        try { return File.Exists(hiddenPath); }
        catch (IOException) { return false; }
        catch (UnauthorizedAccessException) { return false; }
    }
    private void SetHidden(bool value) {
        hidden = value;
        try {
            if (value) {
                Directory.CreateDirectory(Path.GetDirectoryName(hiddenPath));
                File.WriteAllText(hiddenPath, "hidden");
            } else if (File.Exists(hiddenPath)) File.Delete(hiddenPath);
        } catch (IOException) {} catch (UnauthorizedAccessException) {}
    }
    private void DisplaysChanged(object sender, EventArgs args) {
        Dispatcher.BeginInvoke(new Action(delegate {
            if (closing || pressing || handle == IntPtr.Zero) return;
            var rect = WindowBounds(); Fit(rect, Screen.FromRectangle(rect)); SavePosition();
        }));
    }
    private void Touch() { lastInteraction = clock.ElapsedMilliseconds; }
    private void React(string name, int duration) {
        sleeping = false; gesture = name; Touch(); gestureUntil = lastInteraction + duration;
    }
    private void Press(object sender, MouseButtonEventArgs e) {
        if (pressing || !GetCursorPos(out anchor)) return;
        origin = WindowBounds().Location; doubleClick = e.ClickCount == 2;
        pressing = CaptureMouse(); dragging = false; sleeping = false; Touch(); e.Handled = true;
    }
    private void MovePointer(object sender, MouseEventArgs e) {
        Pixel current;
        if (!pressing || !GetCursorPos(out current)) return;
        int dx = current.X - anchor.X, dy = current.Y - anchor.Y;
        if (!dragging && Math.Abs(dx) < 4 && Math.Abs(dy) < 4) return;
        dragging = true; gesture = "";
        Place(origin.X + dx, origin.Y + dy); Refresh();
    }
    private void FinishDrag() {
        bool moved = dragging;
        pressing = dragging = false;
        if (IsMouseCaptured) ReleaseMouseCapture();
        if (moved) { var rect = WindowBounds(); Fit(rect, Screen.FromRectangle(rect)); SavePosition(); }
        Touch();
    }
    private void Release(object sender, MouseButtonEventArgs e) {
        if (!pressing) return;
        bool moved = dragging; FinishDrag();
        if (!moved) React(doubleClick ? "jump" : "pat", 1250);
        Refresh(); e.Handled = true;
    }
    private void Keys(object sender, KeyEventArgs e) {
        var rect = WindowBounds();
        switch (e.Key) {
            case Key.Space: case Key.Enter: React("pat", 1250); break;
            case Key.Home: Home(); SavePosition(); break;
            case Key.Left: case Key.Right: case Key.Up: case Key.Down:
                rect.Offset(e.Key == Key.Left ? -12 : e.Key == Key.Right ? 12 : 0,
                            e.Key == Key.Up ? -12 : e.Key == Key.Down ? 12 : 0);
                Fit(rect, Screen.FromRectangle(rect)); SavePosition(); break;
            default: return;
        }
        e.Handled = true; Refresh();
    }

    private void Refresh() {
        if (!IsVisible) return;
        long now = clock.ElapsedMilliseconds;
        if (now >= gestureUntil) gesture = "";
        if (activity == "idle" && !pressing && !IsMouseOver && !ContextMenu.IsOpen && now - lastInteraction >= 60000) sleeping = true;
        string pose = dragging ? "drag" : gesture.Length > 0 ? gesture : sleeping ? "sleep" : activity;
        int row;
        string caption;
        switch (pose) {
            case "work": row = 9; caption = "陪你一起工作"; break;
            case "wait": row = 10; caption = "这一步等你确认"; break;
            case "pat": row = 11; caption = "呼噜呼噜～"; break;
            case "wake": row = 11; caption = "我在这儿！"; break;
            case "end": row = 11; caption = "这一轮结束啦"; break;
            case "jump": row = 12; caption = "接住我啦！"; break;
            case "drag": row = 13; caption = ""; break;
            case "sleep": row = 14; caption = "打个小盹…"; break;
            default:
                row = 0; caption = "小秋在这儿";
                Pixel cursor;
                if (GetCursorPos(out cursor)) {
                    var rect = WindowBounds();
                    double dx = cursor.X - rect.Left - rect.Width * .48, dy = cursor.Y - rect.Top - rect.Height * .54;
                    double distance = dx * dx + dy * dy;
                    if (distance > 36 && distance < rect.Width * rect.Width * 6)
                        row = 1 + ((int)Math.Round(Math.Atan2(dy, dx) * 4 / Math.PI) + 8) % 8;
                }
                break;
        }
        int frame = SystemParameters.ClientAreaAnimation ? (int)(now / 100 % 12) : 0;
        if (row < 9 && frame == 11 && now / 1200 % 4 != 0) frame = 0;
        if (row != lastRow || frame != lastFrame) {
            portrait.Source = frames[row, frame]; lastRow = row; lastFrame = frame;
        }
        label.Text = caption;
        bubble.Visibility = !ContextMenu.IsOpen && caption.Length > 0 && (IsMouseOver || gesture.Length > 0 || activity == "wait")
            ? Visibility.Visible : Visibility.Hidden;
    }
}
