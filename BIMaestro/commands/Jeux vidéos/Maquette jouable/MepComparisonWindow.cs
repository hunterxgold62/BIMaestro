using BIMaestro.Localization;
using Newtonsoft.Json.Linq;
using System;
using System.Collections.Generic;
using System.IO;
using System.IO.Compression;
using System.Linq;
using System.Threading;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Controls.Primitives;
using System.Windows.Data;
using System.Windows.Input;
using System.Windows.Media;
using System.Windows.Media.Media3D;
using Item = BIMaestro.VideoGames.MepPublicationDiff.Item;
using Row = BIMaestro.VideoGames.MepPublicationDiff.Row;
using Report = BIMaestro.VideoGames.MepPublicationDiff.Report;

namespace BIMaestro.VideoGames
{
    // Only the two small BIMaestro overviews are read. No remote meshes, textures or scripts.
    internal static class MepComparisonGeometry
    {
        private const int MaxBytes = 36 * 1024 * 1024;
        internal static Rect3D Bounds(Item item)
        {
            if (item?.Center?.Length != 3 || item.Size?.Length != 3) return Rect3D.Empty;
            var p = item.Center;
            var s = item.Size;
            for (int i = 0; i < 3; i++)
                if (!(Math.Abs(p[i]) < 1e9 && s[i] >= 0 && s[i] < 1e7)) return Rect3D.Empty;
            double x = Math.Max(.025, s[0]), y = Math.Max(.025, s[1]), z = Math.Max(.025, s[2]);
            return new Rect3D(p[0]-x/2, p[1]-y/2, p[2]-z/2, x, y, z);
        }

        internal static void Prepare(Report report, ZipArchive zip, double[] oldOrigin, byte[] current, double[] origin, CancellationToken token)
        {
            // Centre on the same origin even when the visible extents changed between exports.
            var shift = new Vector3D(origin[0], origin[2], -origin[1]);
            foreach (var row in report.Rows)
            foreach (var item in new[] { row.Before, row.After })
                if (item?.Center?.Length == 3)
                {
                    item.Center[0] -= shift.X;
                    item.Center[1] -= shift.Y;
                    item.Center[2] -= shift.Z;
                }
            try
            {
                var entry = zip.GetEntry("overview.glb");
                if (entry != null && entry.Length > 0 && entry.Length <= MaxBytes)
                {
                    var bytes = new byte[(int)entry.Length];
                    using (var stream = entry.Open())
                    {
                        for (int pos = 0; pos < bytes.Length;)
                        {
                            token.ThrowIfCancellationRequested();
                            int count = stream.Read(bytes, pos, Math.Min(65536, bytes.Length-pos));
                            if (count == 0) throw new EndOfStreamException();
                            pos += count;
                        }
                    }
                    Decode(bytes, report.Rows.Select(r => r.Before),
                        new Vector3D(oldOrigin[0], oldOrigin[2], -oldOrigin[1]) - shift, token);
                }
            }
            catch (IOException) { }
            catch (InvalidDataException) { }
            Decode(current, report.Rows.Select(r => r.After), new Vector3D(), token);
        }

        private static void Decode(byte[] data, IEnumerable<Item> items, Vector3D shift, CancellationToken token)
        {
            if (data == null || data.Length < 28 || data.Length > MaxBytes) return;
            try
            {
                int Int(int i) => BitConverter.ToInt32(data, i);
                int length = Int(12);
                if (Int(0) != 0x46546C67 || Int(4) != 2 || Int(8) != data.Length ||
                    length < 2 || length > Math.Min(data.Length-28, 4*1024*1024) ||
                    Int(16) != 0x4E4F534A || Int(24+length) != 0x004E4942) return;
                var doc = JObject.Parse(System.Text.Encoding.UTF8.GetString(data, 20, length));
                var map = items.Where(i => i != null && i.Index >= 0 && !Bounds(i).IsEmpty)
                    .GroupBy(i => i.Index).Where(g => g.Count() == 1).ToDictionary(g => g.Key, g => g.First());
                var shapes = new Dictionary<Item, List<Point3D>>();
                int Offset(JToken id, int type, int stride, out int count)
                {
                    var accessor = doc["accessors"][(int)id];
                    var view = doc["bufferViews"][(int)accessor["bufferView"]];
                    count = (int)accessor["count"];
                    int start = checked(28 + length + (int)view["byteOffset"]);
                    if ((int)accessor["componentType"] != type || (int)view["buffer"] != 0 ||
                        start < 28 + length || count < 0 || count > (data.Length-start)/stride ||
                        (int)view["byteLength"] != count*stride || ((int?)accessor["byteOffset"] ?? 0) != 0)
                        throw new InvalidDataException();
                    return start;
                }
                int remaining = 1600000;
                foreach (var mesh in doc["meshes"])
                foreach (var part in mesh["primitives"])
                {
                    token.ThrowIfCancellationRequested();
                    int p = Offset(part["attributes"]["POSITION"], 5126, 12, out int vertices);
                    int e = Offset(part["attributes"]["_ELEMENT"], 5125, 4, out int ids);
                    int t = Offset(part["indices"], 5125, 4, out int count);
                    if (vertices != ids || count % 3 != 0 || (remaining -= count) < 0) return;
                    Point3D PointAt(int i)
                    {
                        int offset = p + i*12;
                        return new Point3D(BitConverter.ToSingle(data, offset), BitConverter.ToSingle(data, offset+4),
                            BitConverter.ToSingle(data, offset+8)) + shift;
                    }
                    for (int i = 0; i < count; i += 3)
                    {
                        if (i % 12288 == 0) token.ThrowIfCancellationRequested();
                        int a = Int(t+i*4), b = Int(t+i*4+4), c = Int(t+i*4+8);
                        if ((uint)a >= vertices || (uint)b >= vertices || (uint)c >= vertices) return;
                        int index = Int(e+a*4);
                        if (Int(e+b*4) != index || Int(e+c*4) != index || !map.TryGetValue(index, out var item)) continue;
                        if (!shapes.TryGetValue(item, out var points)) shapes[item] = points = new List<Point3D>();
                        if (points == null) continue;
                        var box = Bounds(item);
                        var pa = PointAt(a); var pb = PointAt(b); var pc = PointAt(c);
                        var padded = new Rect3D(box.X-.08, box.Y-.08, box.Z-.08, box.SizeX+.16, box.SizeY+.16, box.SizeZ+.16);
                        if (points.Count >= 18000 || !padded.Contains(pa) || !padded.Contains(pb) || !padded.Contains(pc))
                        { shapes[item] = null; continue; }
                        points.Add(pa); points.Add(pb); points.Add(pc);
                    }
                }
                foreach (var pair in shapes) pair.Key.Shape = pair.Value?.ToArray();
            }
            // Optional, versioned data. Missing or unsupported primitives use the element's envelope.
            catch (Exception ex) when (!(ex is OperationCanceledException) && !(ex is OutOfMemoryException)) { }
        }
    }

    internal sealed class MepComparisonWindow : Window
    {
        private static string T(string fr, string en) => UiLanguage.T(fr, en);
        private static SolidColorBrush Ink(string hex)
        {
            var brush = new SolidColorBrush((Color)ColorConverter.ConvertFromString("#" + hex));
            brush.Freeze();
            return brush;
        }

        private enum State { All, Added, Removed, Moved, Edited, Review, Same }
        private enum Mode { Diff, Before, Swipe, After }
        private readonly Report report;
        private readonly string[] colors = { "116D63", "049969", "DE384B", "2474D2", "E48408", "8356C2", "8498A9" };
        private readonly string[] titles = { T("Écarts","Changes"), T("Ajouts","Added"), T("Retraits","Removed"),
            T("Déplacés","Moved"), T("Modifiés","Edited"), T("À vérifier","Check"), T("Identiques","Unchanged") };
        private readonly Dictionary<State, Button> filters = new Dictionary<State, Button>();
        private readonly Dictionary<Mode, Button> modes = new Dictionary<Mode, Button>();
        private readonly ComboBox discipline = new ComboBox { SelectedIndex = 0, MinHeight = 29, VerticalContentAlignment = VerticalAlignment.Center };
        private readonly TextBox search = new TextBox { Padding = new Thickness(6,4,6,4) };
        private readonly CheckBox context = new CheckBox { Content = T("Contexte", "Context"), IsChecked = true, VerticalAlignment = VerticalAlignment.Center };
        private readonly ListBox list = new ListBox { BorderThickness = new Thickness(0), HorizontalContentAlignment = HorizontalAlignment.Stretch };
        private readonly TextBlock details = Label("",12), hint = Label("",12), countText = Label("",12);
        private readonly Grid stage = new Grid { ClipToBounds = true, Background = Ink("ECF2F6") };
        private readonly ComparisonSurface front = new ComparisonSurface(), back = new ComparisonSurface();
        private Image first => front.View;
        private Image second => back.View;
        private readonly System.Windows.Threading.DispatcherTimer settle = new System.Windows.Threading.DispatcherTimer
            { Interval = TimeSpan.FromMilliseconds(145) };
        private bool cameraPending;
        private readonly OrthographicCamera camera = new OrthographicCamera();
        private readonly Canvas split = new Canvas { IsHitTestVisible = false };
        private readonly Border divider = new Border { Width = 3, Background = Ink("126E66") };
        private readonly Border knob = Badge(" ‹   › ");
        private readonly Border beforeTag = Badge(T("AVANT","BEFORE")), afterTag = Badge(T("APRÈS","AFTER"));
        private readonly List<Row> picks = new List<Row>();
        private State filter;
        private Mode mode;
        private List<Row> visible = new List<Row>();
        private Row selected;
        private bool updating;
        private double fraction = .5, yaw = .55, pitch = .52, width = 100;
        private Point3D target;
        private Point start, last;
        private bool sliding, pan, dragged;

        private static TextBlock Label(string text, double size = 13, string color = "193448") =>
            new TextBlock { Text = text, FontSize = size, Foreground = Ink(color), VerticalAlignment = VerticalAlignment.Center };
        private static Border Badge(string text) => new Border {
            Background = Ink("123C42"), Padding = new Thickness(11,6,11,6), CornerRadius = new CornerRadius(5),
            Child = Label(text,13,"FFFFFF"), IsHitTestVisible = false };
        private static Button ButtonOf(string text, Action click)
        {
            var b = new Button { Content = text, Cursor = Cursors.Hand, Padding = new Thickness(9,6,9,6),
                Margin = new Thickness(2), Background = Brushes.White, Foreground = Ink("173848"),
                BorderBrush = Ink("CBD9DF"), BorderThickness = new Thickness(1), FontWeight = FontWeights.SemiBold };
            b.Click += (_, __) => click();
            return b;
        }
        private static void DockTo(DockPanel parent, UIElement child, Dock side)
        {
            DockPanel.SetDock(child, side);
            parent.Children.Add(child);
        }
        private static void Highlight(Button b, bool active, string color)
        {
            b.Background = active ? Ink(color) : Brushes.White;
            b.Foreground = active ? Brushes.White : Ink(color);
            b.BorderBrush = active ? Ink(color) : Ink("CBD9DF");
        }

        internal MepComparisonWindow(Report data, string previous, string current, Action<Window> table)
        {
            report = data;
            Title = T("BIMaestro  ·  Comparateur 3D", "BIMaestro  ·  3D comparison");
            WindowStartupLocation = WindowStartupLocation.CenterOwner;
            Width = Math.Min(1340, SystemParameters.WorkArea.Width*.96);
            Height = Math.Min(850, SystemParameters.WorkArea.Height*.94);
            MinWidth = 790; MinHeight = 545; FontFamily = new FontFamily("Segoe UI"); FontSize = 13;
            Background = Brushes.White; Foreground = Ink("193448");
            var root = new DockPanel { Background = Brushes.White };
            Content = root;
            var header = new DockPanel { LastChildFill = true };
            DockTo(root, new Border { Background = Ink("102E37"), Padding = new Thickness(17,12,16,12), Child = header }, Dock.Top);
            DockTo(header, ButtonOf(T("Tableau et CSV", "Table and CSV"), () => table(this)), Dock.Right);
            DockTo(header, acceleration, Dock.Right);
            acceleration.Click += (_, __) => { if (acceleration.IsChecked == true) StartGpu(); else StopGpu(); };
            Loaded += (_, __) => StartGpu();
            var heading = new StackPanel();
            var title = Label(T("Comparaison 3D", "3D comparison"), 21, "FFFFFF");
            title.FontWeight = FontWeights.SemiBold;
            heading.Children.Add(title);
            var subtitle = Label(previous + "    →    " + current, 13, "AEDDD8");
            subtitle.TextTrimming = TextTrimming.CharacterEllipsis;
            subtitle.ToolTip = subtitle.Text;
            heading.Children.Add(subtitle);
            header.Children.Add(heading);

            var bar = new WrapPanel { Margin = new Thickness(12,10,10,9) };
            DockTo(root, bar, Dock.Top);
            foreach (State s in Enum.GetValues(typeof(State)))
            {
                if (s == State.Review && !data.Rows.Any(r => r.Review)) continue;
                var b = ButtonOf("", () => { filter = s; Refresh(); });
                filters.Add(s,b);
                bar.Children.Add(b);
            }
            var side = new DockPanel { Margin = new Thickness(15,9,15,12), Width = 256 };
            DockTo(root, new Border { Child = side, BorderThickness = new Thickness(1,0,0,0), BorderBrush = Ink("DCE6EB") }, Dock.Right);
            var controls = new StackPanel();
            DockTo(side, controls, Dock.Top);
            discipline.ItemsSource = new[] { T("Tous les lots","All disciplines"), T("Bâtiment / GC", "Building / civil"), T("Réseaux / MEP","Services / MEP") };
            discipline.SelectedIndex = 0;
            controls.Children.Add(discipline);
            var caption = Label(T("Rechercher par ID, famille, niveau…", "Find ID, family, level…"),12);
            caption.Margin = new Thickness(0,10,0,4);
            controls.Children.Add(caption);
            controls.Children.Add(search);
            countText.Margin = new Thickness(0,10,0,6);
            countText.FontWeight = FontWeights.SemiBold;
            controls.Children.Add(countText);
            details.TextWrapping = TextWrapping.Wrap;
            details.Margin = new Thickness(0,8,0,2);
            DockTo(side, new ScrollViewer { Content = details, MaxHeight = 124, VerticalScrollBarVisibility = ScrollBarVisibility.Auto }, Dock.Bottom);
            ScrollViewer.SetHorizontalScrollBarVisibility(list, ScrollBarVisibility.Disabled);
            VirtualizingPanel.SetVirtualizationMode(list, VirtualizationMode.Recycling);
            var item = new FrameworkElementFactory(typeof(StackPanel));
            item.SetValue(MarginProperty, new Thickness(3,5,0,5));
            foreach (string field in new[] { "Caption", "Summary" })
            {
                var line = new FrameworkElementFactory(typeof(TextBlock));
                line.SetBinding(TextBlock.TextProperty, new Binding(field));
                line.SetValue(TextBlock.TextTrimmingProperty, TextTrimming.CharacterEllipsis);
                if (field == "Caption") line.SetValue(TextBlock.FontWeightProperty, FontWeights.SemiBold);
                else line.SetBinding(TextBlock.ForegroundProperty, new Binding { Converter = new RowInk(this) });
                item.AppendChild(line);
            }
            list.ItemTemplate = new DataTemplate { VisualTree = item };
            side.Children.Add(list);

            var main = new DockPanel();
            root.Children.Add(main);
            var toolbar = new WrapPanel { Margin = new Thickness(12,0,0,7) };
            DockTo(main, toolbar, Dock.Top);
            var names = new[] { T("Écarts 3D","3D changes"), T("Avant","Before"), T("Balayer","Swipe"), T("Après","After") };
            foreach (Mode m in Enum.GetValues(typeof(Mode)))
            {
                var button = ButtonOf(names[(int)m], () => { mode = m; Draw(); });
                modes.Add(m,button);
                toolbar.Children.Add(button);
            }
            toolbar.Children.Add(ButtonOf(T("Recadrer","Fit view"), () => { list.SelectedItem = null; yaw = .55; pitch = .52; Frame(); }));
            context.Foreground = Ink("193448");
            context.Margin = new Thickness(9,0,4,0);
            toolbar.Children.Add(context);
            var foot = new StackPanel { Margin = new Thickness(14,7,8,9) };
            DockTo(main, foot, Dock.Bottom);
            hint.TextWrapping = TextWrapping.Wrap;
            foot.Children.Add(hint);
            bool legacy = data.Rows.Any(r => r.Before != null && !r.Before.WallHeight.HasValue && r.After?.WallHeight != null);
            var note = Label(T("Seuil de 5 mm. Un filtre de visibilité peut expliquer une absence.",
                "5 mm tolerance. Visibility filters may explain missing items.") +
                (legacy ? T(" Ancienne publication · seules les hauteurs visibles des murs sont comparables.",
                    " Legacy publication · only visible wall heights can be compared.") : ""),12,"516975");
            note.TextWrapping = TextWrapping.Wrap;
            foot.Children.Add(note);
            main.Children.Add(stage);
            settle.Tick += (_, __) => { settle.Stop(); RenderViews(false); };
            Closed += (_, __) => { closing=true; StopGpu(); settle.Stop(); CompositionTarget.Rendering -= MoveCamera; };
            RenderOptions.SetBitmapScalingMode(first, BitmapScalingMode.Linear);
            RenderOptions.SetBitmapScalingMode(second, BitmapScalingMode.Linear);
            stage.Children.Add(first); stage.Children.Add(second);
            split.Children.Add(divider); split.Children.Add(knob);
            stage.Children.Add(split);
            foreach (var tag in new[] { beforeTag, afterTag })
            {
                tag.VerticalAlignment = VerticalAlignment.Top;
                tag.HorizontalAlignment = tag == beforeTag ? HorizontalAlignment.Left : HorizontalAlignment.Right;
                tag.Margin = new Thickness(14);
                stage.Children.Add(tag);
            }
            stage.SizeChanged += (_, __) => { UpdateSplit(); if (!framed) Frame(); else RequestCamera(); };
            stage.MouseDown += BeginDrag;
            stage.MouseMove += Drag;
            stage.MouseUp += EndDrag;
            stage.MouseWheel += Zoom;
            discipline.SelectionChanged += (_, __) => Refresh();
            search.TextChanged += (_, __) => Refresh();
            context.Click += (_, __) => Draw();
            list.SelectionChanged += (_, __) =>
            {
                if (updating) return;
                selected = list.SelectedItem as Row;
                Draw(); Frame();
            };
            PreviewKeyDown += (_, e) => {
                if (e.Key != Key.Escape) return;
                if (selected != null) list.SelectedItem = null; else Close();
                e.Handled = true;
            };
            if (data.Rows.All(r => r.Unchanged))
            {
                filter = State.Same; mode = Mode.Swipe;
                title.Text += T("   ·   Aucun écart détecté", "   ·   No differences detected");
            }
            Refresh();
        }

        private sealed class RowInk : IValueConverter
        {
            private readonly MepComparisonWindow window;
            public RowInk(MepComparisonWindow owner) { window = owner; }
            public object Convert(object value, Type type, object arg, System.Globalization.CultureInfo culture) =>
                value is Row r ? Ink(window.TextColor(window.Tone(r))) : Brushes.Black;
            public object ConvertBack(object value, Type type, object arg, System.Globalization.CultureInfo culture) => Binding.DoNothing;
        }

        private string TextColor(State s) => s == State.Edited ? "A25500" : s == State.Same ? "536D7E" :
            s == State.Added ? "057953" : s == State.Removed ? "C42D40" : colors[(int)s];

        private State Tone(Row r) => r.Review ? State.Review : r.Unchanged ? State.Same :
            r.Before == null ? State.Added : r.After == null ? State.Removed :
            r.Edited && (r.Offset == null || filter != State.Moved) ? State.Edited : State.Moved;

        private bool Matches(Row r, State s)
        {
            if (s == State.All) return !r.Unchanged;
            if (s == State.Moved) return !r.Review && r.Offset != null;
            if (s == State.Edited) return !r.Review && r.Edited;
            return Tone(r) == s;
        }

        private void Refresh()
        {
            string query = search.Text.Trim();
            var candidates = report.Rows.Where(r => (discipline.SelectedIndex <= 0 ||
                r.IsMep == (discipline.SelectedIndex == 2)) && r.Includes(query)).ToList();
            foreach (var pair in filters)
            {
                pair.Value.Content = titles[(int)pair.Key] + "   " + candidates.Count(r => Matches(r,pair.Key)).ToString("N0");
                Highlight(pair.Value, filter == pair.Key, TextColor(pair.Key));
            }
            visible = candidates.Where(r => Matches(r,filter)).OrderBy(Tone).ThenBy(r => r.Category).ThenBy(r => r.Id).ToList();
            updating = true;
            selected = null; list.SelectedItem = null;
            list.ItemsSource = visible;
            updating = false;
            countText.Text = visible.Count.ToString("N0") + (visible.Count == 1 ? T(" élément", " element") : T(" éléments"," elements"))
                + T("  ·  Cliquer pour cadrer", "  ·  Click to focus");
            Draw();
            Frame();
        }

        private readonly HashSet<Row> boxes = new HashSet<Row>(), notDrawn = new HashSet<Row>();
        private static bool IsTerrain(Row row) => (row.Category ?? "").IndexOf("topo", StringComparison.OrdinalIgnoreCase) >= 0;
        private void Scene(ComparisonSurface viewport, bool old)
        {
            int triangles = 124000;
            void Append(Row row, Item item, int key)
            {
                if (item == null) return;
                var box = MepComparisonGeometry.Bounds(item);
                if (box.IsEmpty) { if (key >= 0) notDrawn.Add(row); return; }
                bool detailed = item.Shape != null && item.Shape.Length <= Math.Min(triangles*3, key < 0 ? 1200 : 18000);
                if (!detailed && key >= 0) boxes.Add(row);
                if (detailed) triangles -= item.Shape.Length/3;
                if (key == (int)State.Same && selected == null && IsTerrain(row)) key = -3;
                if (key >= 0) picks.Add(row);
                int color = key == -2 ? 0x438EE9 : key < 0 ? 0x8499A9 : Convert.ToInt32(colors[key],16);
                viewport.Add(box, detailed ? item.Shape : null, color, picks.Count, key < 0);
            }
            foreach (var r in selected == null ? (IEnumerable<Row>)visible : new[] { selected })
            {
                var item = old ? r.Before : r.After;
                if (mode == Mode.Diff) item = r.After ?? r.Before;
                Append(r, item, (int)Tone(r));
                if (mode == Mode.Diff && r.Offset != null && !r.Edited) Append(r, r.Before, -2);
            }
            if (context.IsChecked == true && (filter != State.Same || selected != null || visible.Count != report.Rows.Count))
            {
                var active = selected == null ? new HashSet<Row>(visible) : new HashSet<Row> { selected };
                foreach (var r in report.Rows)
                {
                    if (active.Contains(r) || (!r.Unchanged && selected == null) ||
                        (discipline.SelectedIndex != 0 && r.IsMep != (discipline.SelectedIndex == 2))) continue;
                    Append(r, old ? r.Before : r.After, -1);
                }
            }

        }

        private void Draw()
        {
            foreach (var pair in modes) Highlight(pair.Value, pair.Key == mode, "116D63");
            gpu?.InvalidateScene();
            front.Clear(); back.Clear(); picks.Clear();
            boxes.Clear(); notDrawn.Clear();
            Scene(front, mode == Mode.Before || mode == Mode.Swipe);
            if (mode == Mode.Swipe) Scene(back, false);
            UpdateSplit();
            RequestCamera();
            var r = selected;
            bool absent = r != null && ((mode == Mode.Before && r.Before == null) || (mode == Mode.After && r.After == null));
            hint.Text = (absent ? T("Absent de cette vue. ", "Missing in this view. ") : "") +
                (mode == Mode.Swipe ? T("Glisser la séparation. ", "Drag the divider. ") : "") +
                T("Glisser pour tourner · Molette pour zoomer · Clic droit pour déplacer", "Drag to orbit · Wheel to zoom · Right-drag to pan");
            if (boxes.Count > 0) hint.Text += T("   ·   Enveloppes ", "   ·   Boxes ") + boxes.Count;
            if (notDrawn.Count > 0) hint.Text += T(" · Non tracés ", " · Not drawn ") + notDrawn.Count;
            if (r != null)
                details.Text = string.Join("\n", new[] { r.Type, r.Level, r.Network, r.Changes, WallNote(r),
                    r.Offset == null ? null : "ΔX / Y / Z   " + r.Offset + " mm", r.Dimensions + " mm",
                    T("Échap pour revenir aux résultats", "Esc to return to results") }.Where(s => !string.IsNullOrWhiteSpace(s)));
            else if (visible.Count == 0) details.Text = T("Aucun résultat avec ces filtres.", "No results with these filters.");
            else if (visible.Any(x => x.Edited && x.Offset != null))
                details.Text = T("Une modification peut aussi décaler le centre. Ces éléments figurent dans les deux filtres et comptent une seule fois dans les écarts.",
                    "Changing size can shift the centre. Such items match both filters but count only once in the total.");
            else details.Text = T("Géométrie simplifiée. Cliquez sur un objet dans la vue ou dans la liste pour l’examiner.",
                "Simplified geometry. Click an object or list entry to inspect it.");
        }

        private static string WallNote(Row row)
        {
            var a = row.Before;
            var b = row.After;
            if (a?.Size?.Length != 3 || b?.Size?.Length != 3 ||
                Math.Abs(a.Size[1] - b.Size[1]) * 304.8 > 5) return null;
            bool Different(double? x, double? y) => x.HasValue && y.HasValue && Math.Abs(x.Value - y.Value) * 304.8 > 5;
            return Different(a.WallHeight,b.WallHeight) || Different(a.WallTopOffset,b.WallTopOffset)
                ? T("Hauteur visible inchangée · ", "Visible height unchanged · ") + (b.Size[1]*304.8).ToString("0.#") + " mm"
                : null;
        }

        private readonly CheckBox acceleration = new CheckBox {
            Content = "GPU", Foreground = Ink("AEDDD8"), VerticalAlignment = VerticalAlignment.Center,
            Margin = new Thickness(10,0,16,0), IsChecked = true
        };
        private System.Windows.Forms.Integration.WindowsFormsHost gpuHost;
        private ComparisonPanel panel;
        private ComparisonGpu gpu;
        private bool closing, queued, dirty, pressed;
        private int generation;

        private void StartGpu()
        {
            if (closing || gpuHost != null || acceleration.IsChecked != true) return;
            try
            {
                panel = new ComparisonPanel();
                gpuHost = new System.Windows.Forms.Integration.WindowsFormsHost { Child=panel, Focusable=false };
                stage.Children.Add(gpuHost);
                int ticket = ++generation;
                Dispatcher.BeginInvoke(System.Windows.Threading.DispatcherPriority.Loaded, new Action(() =>
                {
                    if (ticket != generation || closing) return;
                    try
                    {
                        gpu = new ComparisonGpu(panel.Handle, beforeText, afterText);
                        acceleration.ToolTip = "Direct3D 11 · " + gpu.AdapterName;
                        settle.Stop();
                        panel.MouseDown += (_, e) => {
                            if (pressed) return;
                            pressed = true;
                            StartPointer(Local(e),e.Button != System.Windows.Forms.MouseButtons.Left ||
                                Keyboard.Modifiers.HasFlag(ModifierKeys.Shift));
                            panel.Capture = true;
                        };
                        panel.MouseMove += (_, e) => {
                            var p=Local(e);
                            panel.Cursor = sliding && pressed || OnDivider(p) ?
                                System.Windows.Forms.Cursors.SizeWE : System.Windows.Forms.Cursors.Hand;
                            if (pressed && panel.Capture) MovePointer(p);
                        };
                        panel.MouseUp += (_, e) => {
                            if (!pressed) return;
                            pressed = false; panel.Capture = false;
                            if (dragged || sliding || pan || gpu == null) return;
                            int id;
                            try { id = gpu.Pick(e.X,e.Y); }
                            catch (Exception ex) { StopGpu(ex); return; }
                            SelectHit(id);
                        };
                        panel.MouseCaptureChanged += (_, __) => { if (panel == null || !panel.Capture) pressed = false; };
                        panel.MouseWheel += (_, e) => ZoomAt(Local(e),e.Delta);
                        panel.Resize += (_, __) => QueueGpu(false);
                        panel.Paint += (_, __) => QueueGpu(true);
                        panel.HandleDestroyed += (_, __) => {
                            if (ticket == generation && !closing) StopGpu(new InvalidOperationException("HWND"));
                        };
                        first.Visibility=Visibility.Hidden;
                        split.Visibility=beforeTag.Visibility=afterTag.Visibility=second.Visibility=Visibility.Collapsed;
                        QueueGpu(false);
                    }
                    catch (Exception ex) { StopGpu(ex); }
                }));
            }
            catch (Exception ex) { StopGpu(ex); }
        }
        private readonly string beforeText=T("AVANT","BEFORE"), afterText=T("APRÈS","AFTER");
        private Point Local(System.Windows.Forms.MouseEventArgs e) =>
            new Point(e.X*stage.ActualWidth/Math.Max(1,panel.ClientSize.Width),
                      e.Y*stage.ActualHeight/Math.Max(1,panel.ClientSize.Height));

        private void StopGpu(Exception failure=null)
        {
            generation++;
            pressed=queued=dirty=false;
            var old=gpu; gpu=null;
            try { old?.Dispose(); } catch (SharpDX.SharpDXException) { }
            var host=gpuHost; gpuHost=null;
            if (host!=null) { stage.Children.Remove(host); host.Dispose(); }
            panel=null;
            if (closing) return;
            acceleration.IsChecked=false;
            acceleration.ToolTip=failure == null ? T("Activer Direct3D","Enable Direct3D") :
                T("Rendu logiciel · Direct3D indisponible","Software rendering · Direct3D unavailable") +
                " (" + failure.GetType().Name + ")";
            if (failure!=null) System.Diagnostics.Debug.WriteLine(failure);
            first.Visibility=Visibility.Visible;
            UpdateSplit();
            RequestCamera();
        }

        // Coalesce mouse events without waiting for WPF's software composition clock.
        private void QueueGpu(bool wipeOnly)
        {
            if (gpu==null || closing) return;
            dirty |= !wipeOnly;
            if (queued) return;
            int ticket=generation;
            queued=true;
            Dispatcher.BeginInvoke(System.Windows.Threading.DispatcherPriority.Background,new Action(() =>
            {
                if (ticket!=generation || closing) return;
                queued=false;
                bool only=!dirty;
                dirty=false;
                if (only) PresentGpu(true); else SetCamera();
            }));
        }
        private void PresentGpu(bool wipeOnly)
        {
            if (gpu==null || closing || !IsVisible || WindowState==WindowState.Minimized) return;
            try
            {
                var size=panel.ClientSize;
                gpu.Draw(size.Width,size.Height,front,back,target,width,yaw,pitch,
                    mode==Mode.Swipe ? 2 : mode==Mode.Before ? 1 : mode==Mode.After ? 3 : 0,
                    fraction,(float)(size.Width/Math.Max(1,stage.ActualWidth)),wipeOnly);
            }
            catch (Exception ex) { StopGpu(ex); }
        }

        private void UpdateSplit()
        {
            if (gpu != null) { QueueGpu(true); return; }
            bool swipe = mode == Mode.Swipe;
            split.Visibility = second.Visibility = swipe ? Visibility.Visible : Visibility.Collapsed;
            beforeTag.Visibility = swipe || mode == Mode.Before ? Visibility.Visible : Visibility.Collapsed;
            afterTag.Visibility = swipe || mode == Mode.After ? Visibility.Visible : Visibility.Collapsed;
            double w = stage.ActualWidth, h = stage.ActualHeight, x = fraction*w;
            first.Clip = swipe ? new RectangleGeometry(new Rect(0,0,x,h)) : null;
            second.Clip = swipe ? new RectangleGeometry(new Rect(x,0,w-x,h)) : null;
            divider.Height = h;
            Canvas.SetLeft(divider,x-1.5);
            Canvas.SetLeft(knob,x-22); Canvas.SetTop(knob,h/2-14);
        }

        private bool framed;
        private void Frame()
        {
            var bounds = Rect3D.Empty;
            void Include(Row r)
            {
                var a = MepComparisonGeometry.Bounds(r.Before);
                var b = MepComparisonGeometry.Bounds(r.After);
                if (!a.IsEmpty) bounds.Union(a);
                if (!b.IsEmpty) bounds.Union(b);
            }
            if (selected != null) Include(selected);
            else foreach (var r in visible) if (!r.Unchanged || !IsTerrain(r)) Include(r);
            if (bounds.IsEmpty) foreach (var r in visible) Include(r);
            if (bounds.IsEmpty) foreach (var r in report.Rows) Include(r);
            if (bounds.IsEmpty) return;
            framed = stage.ActualHeight > 1 && stage.ActualWidth > 1;
            target = new Point3D(bounds.X + bounds.SizeX/2, bounds.Y + bounds.SizeY/2, bounds.Z + bounds.SizeZ/2);
            double aspect = framed ? stage.ActualWidth/stage.ActualHeight : 1.4;
            double horizontal = Math.Abs(Math.Cos(yaw))*bounds.SizeX + Math.Abs(Math.Sin(yaw))*bounds.SizeZ;
            double depth = Math.Abs(Math.Sin(yaw))*bounds.SizeX + Math.Abs(Math.Cos(yaw))*bounds.SizeZ;
            width = Math.Max(1,1.26*Math.Max(horizontal,(Math.Cos(pitch)*bounds.SizeY+Math.Abs(Math.Sin(pitch))*depth)*aspect));
            SetCamera();
        }

        private void SetCamera()
        {
            var eye = new Vector3D(Math.Sin(yaw)*Math.Cos(pitch), Math.Sin(pitch), Math.Cos(yaw)*Math.Cos(pitch));
            camera.Width = width;
            double distance = Math.Max(500, width*3);
            camera.Position = target + eye*distance;
            camera.LookDirection = -eye;
            camera.UpDirection = new Vector3D(0,1,0);
            camera.NearPlaneDistance = .01;
            camera.FarPlaneDistance = distance*2;
            if (gpu != null) { PresentGpu(false); return; }
            if (!IsLoaded && acceleration.IsChecked==true) return;
            RenderViews(true);
            settle.Stop(); settle.Start();
        }

        private void RequestCamera()
        {
            if (gpu!=null) { QueueGpu(false); return; }
            if (closing || cameraPending || !IsLoaded) return;
            cameraPending = true;
            CompositionTarget.Rendering += MoveCamera;
        }
        private void MoveCamera(object sender, EventArgs args)
        {
            CompositionTarget.Rendering -= MoveCamera;
            cameraPending = false;
            SetCamera();
        }

        private void RenderViews(bool moving)
        {
            double w = stage.ActualWidth, h = stage.ActualHeight;
            if (w < 2 || h < 2) return;
            bool pair = mode == Mode.Swipe;
            double pixels = moving ? (pair ? 210000 : 360000) : 1800000;
            double ratio = Math.Min(moving ? 1 : 1.65, Math.Sqrt(pixels/(w*h)));
            int x = Math.Max(1,(int)Math.Round(w*ratio)), y = Math.Max(1,(int)Math.Round(h*ratio));
            front.Render(x,y,target,width,yaw,pitch,moving);
            if (pair) back.Render(x,y,target,width,yaw,pitch,moving);
        }
        private Vector3D Plane(double x, double y)
        {
            var right = new Vector3D(Math.Cos(yaw),0,-Math.Sin(yaw));
            return right*x + Vector3D.CrossProduct(right,camera.LookDirection)*y;
        }
        private void Zoom(object sender, MouseWheelEventArgs e)
        {
            ZoomAt(e.GetPosition(stage),e.Delta); e.Handled = true;
        }
        private void ZoomAt(Point p, int delta)
        {
            double w = Math.Max(1,stage.ActualWidth), old = width;
            width = Math.Max(.15,Math.Min(1e7,width*Math.Pow(.84,delta/120.0)));
            target += Plane(p.X-w/2,stage.ActualHeight/2-p.Y)*((old-width)/w);
            RequestCamera();
        }
        private bool OnDivider(Point p) => mode == Mode.Swipe &&
            Math.Abs(p.X-stage.ActualWidth*fraction) < (Math.Abs(p.Y-stage.ActualHeight/2) < 20 ? 25 : 10);
        private void BeginDrag(object sender, MouseButtonEventArgs e)
        {
            StartPointer(e.GetPosition(stage),e.ChangedButton != MouseButton.Left || Keyboard.Modifiers.HasFlag(ModifierKeys.Shift));
            stage.CaptureMouse(); e.Handled = true;
        }
        private void StartPointer(Point p, bool translate)
        {
            start = last = p;
            pan = translate;
            sliding = !pan && OnDivider(start);
            dragged = false;
        }
        private void Drag(object sender, MouseEventArgs e)
        {
            var p = e.GetPosition(stage);
            stage.Cursor = OnDivider(p) ? Cursors.SizeWE : Cursors.Hand;
            if (stage.IsMouseCaptured) MovePointer(p);
        }
        private void MovePointer(Point p)
        {
            if (!dragged && (p-start).Length < 3) return;
            dragged = true;
            var delta = p-last; last = p;
            if (sliding)
            {
                fraction = Math.Max(.02,Math.Min(.98,p.X/Math.Max(1,stage.ActualWidth)));
                UpdateSplit(); return;
            }
            if (pan) target += Plane(-delta.X,delta.Y)*(width/Math.Max(1,stage.ActualWidth));
            else
            {
                yaw -= delta.X*.009;
                pitch = Math.Max(-1.5,Math.Min(1.55,pitch+delta.Y*.009));
            }
            RequestCamera();
        }
        private void EndDrag(object sender, MouseButtonEventArgs e)
        {
            if (!stage.IsMouseCaptured) return;
            stage.ReleaseMouseCapture();
            if (dragged || sliding || pan) return;
            var viewport = mode == Mode.Swipe && start.X > stage.ActualWidth*fraction ? back : front;
            SelectHit(viewport.Pick(start));
        }
        private void SelectHit(int id)
        {
            Row found = id > 0 && id <= picks.Count ? picks[id-1] : null;
            list.SelectedItem = found;
            if (found != null) list.ScrollIntoView(found);
        }
    }
}
