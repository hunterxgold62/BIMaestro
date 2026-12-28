using BIMaestro.Localization;
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Linq;
using System.IO;
using System.IO.Compression;
using System.Text;
using System.Windows.Controls;
using System.Windows.Data;
using System.Threading;
using System.Threading.Tasks;
using System.Windows;

namespace BIMaestro.VideoGames
{
    // A snapshot comparison is read-only. Only the exported view is observable;
    // a missing row does not establish that the Revit object was deleted.
    internal static class MepPublicationDiff
    {
        private const double MmPerFoot = 304.8;
        private const double Tolerance = 5.0;
        private static string T(string fr, string en) => UiLanguage.T(fr, en);
        private sealed class Manifest
        {
            public string Units { get; set; }
            public double[] SourceOrigin { get; set; }
            public string ViewName { get; set; }
        }

        private sealed class Replay { public Network Graph { get; set; } }
        private sealed class Network { public Part[] Elements { get; set; } }
        private sealed class Part
        {
            public string Key { get; set; }
            public string SystemName { get; set; }
            public string Classification { get; set; }
        }

        internal sealed class Item
        {
            public int Index { get; set; } = -1;
            public double? WallHeight { get; set; }
            public double? WallTopOffset { get; set; }
            internal System.Windows.Media.Media3D.Point3D[] Shape;
            public string Key { get; set; }
            public string StableKey { get; set; }
            public string DocumentTitle { get; set; }
            public string ElementId { get; set; }
            public string TypeName { get; set; }
            public string Category { get; set; }
            public string Name { get; set; }
            public string LevelName { get; set; }
            public double[] Size { get; set; }
            public double[] Center { get; set; }
            [Newtonsoft.Json.JsonIgnore] public string System;
            [Newtonsoft.Json.JsonIgnore] public bool Mep;
            internal bool VisibleWall;
        }

        internal sealed class Row
        {
            public string Status { get; set; }
            public string Id { get; set; }
            public string Category { get; set; }
            public string Type { get; set; }
            public string Level { get; set; }
            public string Network { get; set; }
            public string Changes { get; set; }
            public string Dimensions { get; set; }
            public double? Distance { get; set; }
            public string Offset { get; set; }
            public string StableKey { get; set; }
            public bool IsMep { get; set; }
            public bool Unchanged { get; set; }
            internal Item Before, After;
            internal bool Review, Edited;
            public string Caption => Category + "   ·   " + Id;
            public string Summary => Status + (Offset == null ? "" : "   ·   " + Distance + " mm");
            public bool Includes(string query) => string.IsNullOrEmpty(query) ||
                new[] { Id, Category, Type, Level, Network, Changes, StableKey }
                .Any(value => value?.IndexOf(query, StringComparison.CurrentCultureIgnoreCase) >= 0);
        }

        internal sealed class Report
        {
            public string PreviousView { get; set; }
            public List<Row> Rows { get; } = new List<Row>();
            public int Matched { get; set; }
        }

        private static bool Valid(double[] p) => p?.Length == 3 && p.All(x => !double.IsNaN(x) && !double.IsInfinity(x));
        private static string Pair(string oldText, string newText) =>
            oldText == null ? newText ?? "" : newText == null || oldText == newText ? oldText : oldText + " → " + newText;
        private static string Dimensions(Item item) => !Valid(item?.Size) ? null :
            string.Join(" × ", new[] { 0, 2, 1 }.Select(i => Math.Round(item.Size[i] * MmPerFoot).ToString()));
        private static string Label(Item item) => string.IsNullOrWhiteSpace(item?.TypeName) ? item?.Name : item.TypeName;

        private static Row Detail(Item before, Item now, string status)
        {
            var item = now ?? before;
            return new Row {
                Before = before, After = now,
                Status = status, Id = Pair(before?.ElementId, now?.ElementId), StableKey = item.StableKey,
                Category = Pair(before?.Category, now?.Category), Level = Pair(before?.LevelName, now?.LevelName),
                Type = Pair(Label(before), Label(now)), Network = Pair(before?.System, now?.System),
                Dimensions = Pair(Dimensions(before), Dimensions(now)), IsMep = before?.Mep == true || now?.Mep == true
            };
        }

        private static Row Compare(Item before, Item now)
        {
            var row = Detail(before, now, T("Modifié", "Changed"));
            var changes = new List<string>();
            // Older publications have only visible bounds. Never invent a parameter change for those.
            void WallLength(string label, double? a, double? b)
            {
                if (a.HasValue && b.HasValue && Math.Abs(a.Value - b.Value) * MmPerFoot > Tolerance + 1e-7)
                    changes.Add(label + " " + (a.Value * MmPerFoot).ToString("0.#") + " → " +
                        (b.Value * MmPerFoot).ToString("0.#") + " mm");
            }
            WallLength(T("Hauteur Revit", "Revit height"), before.WallHeight, now.WallHeight);
            WallLength(T("Décalage haut", "Top offset"), before.WallTopOffset, now.WallTopOffset);
            if ((before.Category ?? "") != (now.Category ?? "")) changes.Add(T("Catégorie", "Category"));
            if ((before.TypeName ?? "") != (now.TypeName ?? "")) changes.Add(T("Type", "Type"));
            if (before.System != null && now.System != null && before.System != now.System)
                changes.Add(T("Système MEP", "MEP system"));
            bool comparable = Valid(before.Center) && Valid(now.Center) && Valid(before.Size) && Valid(now.Size);
            if (Valid(before.Center) && Valid(now.Center))
            {
                double distance = Math.Sqrt(before.Center.Zip(now.Center, (a, b) => (a - b) * (a - b)).Sum()) * MmPerFoot;
                row.Distance = Math.Round(distance, 1);
                // In web coordinates Y is vertical. A fixed bottom (or top) and a different
                // height shifts the bounding-box centre by half the change, not the wall itself.
                bool resized = comparable && (now.WallHeight.HasValue || before.WallHeight.HasValue ||
                    (now.VisibleWall && before.VisibleWall))
                    && Math.Abs(now.Size[1] - before.Size[1]) * MmPerFoot > Tolerance + 1e-7
                    && Math.Abs(now.Center[0] - before.Center[0]) * MmPerFoot <= Tolerance
                    && Math.Abs(now.Center[2] - before.Center[2]) * MmPerFoot <= Tolerance
                    && Math.Abs(Math.Abs(now.Center[1] - before.Center[1]) -
                        Math.Abs(now.Size[1] - before.Size[1]) / 2) * MmPerFoot <= Tolerance;
                if (resized)
                {
                    row.Distance = 0;
                    changes.Add(T("Hauteur visible", "Visible height") + " " +
                        (before.Size[1] * MmPerFoot).ToString("0.#") + " → " +
                        (now.Size[1] * MmPerFoot).ToString("0.#") + " mm");
                }
                else if (distance > Tolerance + 1e-7)
                {
                    changes.Add(T("Centre déplacé", "Centre moved"));
                    string Delta(int axis, int sign) => ((now.Center[axis] - before.Center[axis]) * MmPerFoot * sign)
                        .ToString("+0.0;-0.0;0");
                    row.Offset = string.Join(" / ", Delta(0, 1), Delta(2, -1), Delta(1, 1));
                }
            }
            if (Valid(before.Size) && Valid(now.Size) &&
                before.Size.Zip(now.Size, (a, b) => Math.Abs(a - b) * MmPerFoot).Any(d => d > Tolerance + 1e-7))
                changes.Add(T("Dimensions", "Dimensions"));
            if (row.Offset != null && comparable) row.Status = changes.Count == 1
                ? T("Déplacé", "Moved") : T("Modifié et déplacé", "Changed and moved");
            if (changes.Count == 0)
            {
                row.Unchanged = comparable;
                row.Status = comparable ? T("Sans écart", "Unchanged") : T("À vérifier", "Review");
            }
            if (!comparable) changes.Add(T("Géométrie incomplète", "Incomplete geometry"));
            row.Review = !comparable;
            row.Edited = changes.Count > (row.Offset == null ? 0 : 1);
            row.Changes = string.Join(", ", changes);
            return row;
        }

        private static TData Read<TData>(ZipArchive zip, string name, int maxMb, CancellationToken token)
        {
            var entry = zip.Entries.SingleOrDefault(e => e.FullName == name);
            if (entry == null || entry.Length > maxMb * 1024L * 1024)
                throw new InvalidDataException(T("Fichier absent ou trop volumineux ", "Missing or oversized file ") + name);
            using var input = entry.Open();
            using var buffer = new MemoryStream();
            var chunk = new byte[81920];
            int count;
            while ((count = input.Read(chunk, 0, chunk.Length)) > 0)
            {
                token.ThrowIfCancellationRequested();
                if (buffer.Length + count > entry.Length) throw new InvalidDataException(name);
                buffer.Write(chunk, 0, count);
            }
            if (buffer.Length != entry.Length) throw new InvalidDataException(name);
            buffer.Position = 0;
            using var reader = new StreamReader(buffer, Encoding.UTF8);
            using var json = new Newtonsoft.Json.JsonTextReader(reader) { MaxDepth = 64, DateParseHandling = Newtonsoft.Json.DateParseHandling.None };
            return new Newtonsoft.Json.JsonSerializer().Deserialize<TData>(json);
        }

        private static Dictionary<string, List<Item>> Index(Item[] items, double[] origin, IEnumerable<Part> network,
            List<Row> rows, bool previous, CancellationToken token)
        {
            var systems = network.Where(p => !string.IsNullOrWhiteSpace(p?.Key))
                .GroupBy(p => p.Key).Where(g => g.Count() == 1).ToDictionary(g => g.Key, g => g.First());
            var result = new Dictionary<string, List<Item>>(StringComparer.Ordinal);
            foreach (var item in items)
            {
                token.ThrowIfCancellationRequested();
                if (item == null) throw new InvalidDataException("properties.json");
                // The web coordinates are [X,Z,-Y] in feet relative to SourceOrigin.
                if (Valid(item.Center))
                {
                    item.Center[0] += origin[0];
                    item.Center[1] += origin[2];
                    item.Center[2] -= origin[1];
                }
                if (item.Key != null && systems.TryGetValue(item.Key, out var part))
                {
                    item.System = string.Join(" · ", new[] { part.SystemName, part.Classification }.Where(s => !string.IsNullOrWhiteSpace(s)));
                    item.Mep = true;
                }
                else item.Mep = Services.IsMatch(item.Category ?? "");
                if (string.IsNullOrWhiteSpace(item.StableKey) || item.StableKey.StartsWith("|", StringComparison.Ordinal)
                    || item.StableKey.EndsWith("|", StringComparison.Ordinal))
                {
                    rows.Add(Unmatched(item, previous));
                    continue;
                }
                if (!result.TryGetValue(item.StableKey, out var group)) result[item.StableKey] = group = new List<Item>();
                group.Add(item);
            }
            return result;
        }

        private static readonly System.Text.RegularExpressions.Regex Services = new System.Text.RegularExpressions.Regex(
            @"canalis|tuyau|gaine|conduit|raccord|sanitaire|climatique|aération|plomberie|électri|luminaire|câble|sprinkler|pipe|duct|fitting|plumbing|mechanical|electric|cable tray|air terminal",
            System.Text.RegularExpressions.RegexOptions.IgnoreCase);

        private static Row Unmatched(Item item, bool previous)
        {
            var row = Detail(previous ? item : null, previous ? null : item, T("À vérifier", "Review"));
            row.Review = true;
            row.Changes = previous ? T("Clé absente ou répétée · avant", "Missing or repeated key · before")
                : T("Clé absente ou répétée · vue active", "Missing or repeated key · current");
            return row;
        }

        // Whitelist the immediately preceding index. Never copy a nested previous.json,
        // maintenance sheets, arbitrary properties, links, meshes or collaboration state.
        // Compare only the two active property tables. Never follow previous.json or
        // previous.glb recursively, even on the third and subsequent revisions.
        internal static HashSet<int> ReferenceElements(byte[] index, string properties, double[] origin, CancellationToken token)
        {
            using var input = new MemoryStream(index, false);
            using var zip = new ZipArchive(input, ZipArchiveMode.Read);
            var prior = Read<Manifest>(zip, "manifest.json", 24, token);
            var before = Read<Item[]>(zip, "properties.json", 256, token);
            var now = Newtonsoft.Json.JsonConvert.DeserializeObject<Item[]>(properties);
            if (prior?.Units != "revit-internal-feet" || !Valid(prior.SourceOrigin) || !Valid(origin) ||
                now == null || now.Length == 0 || before == null || before.Length == 0)
                throw new InvalidDataException("Référence de comparaison invalide.");
            bool SingleNavis(Item[] set) => set.All(i => i.Key?.StartsWith("navisworks:", StringComparison.Ordinal) == true)
                && set.Select(i => i.DocumentTitle).Distinct().Count() == 1
                && set.Select(i => i.StableKey?.Split('|')[0]).Where(k => !string.IsNullOrEmpty(k)).Distinct().Count() == 1;
            if (SingleNavis(before) && SingleNavis(now))
                foreach (var item in before.Concat(now))
                    if (!string.IsNullOrEmpty(item.StableKey) && item.StableKey.IndexOf('|') > 0)
                        item.StableKey = "navis" + item.StableKey.Substring(item.StableKey.IndexOf('|'));
            var report = new Report();
            var left = Index(before, prior.SourceOrigin, Array.Empty<Part>(), report.Rows, true, token);
            var right = Index(now, origin, Array.Empty<Part>(), report.Rows, false, token);
            Match(report, left, right, token);
            if (report.Matched == 0) return new HashSet<int>();
            var unique = new HashSet<int>(before.GroupBy(x => x.Index).Where(g => g.Key >= 0 && g.Count() == 1).Select(g => g.Key));
            return new HashSet<int>(report.Rows.Where(r => r.Before != null && !r.Unchanged && !r.Review &&
                unique.Contains(r.Before.Index)).Select(r => r.Before.Index));
        }

        internal static TData ReadReferenceManifest<TData>(byte[] index, CancellationToken token)
        {
            using var input = new MemoryStream(index, false);
            using var zip = new ZipArchive(input, ZipArchiveMode.Read);
            return Read<TData>(zip, "manifest.json", 24, token);
        }

        internal static byte[] PreviousIndex(byte[] index, int revision, string title, CancellationToken token)
        {
            using var input = new MemoryStream(index, false);
            using var zip = new ZipArchive(input, ZipArchiveMode.Read);
            var prior = Read<Manifest>(zip, "manifest.json", 24, token);
            var items = Read<Item[]>(zip, "properties.json", 256, token);
            if (prior?.Units != "revit-internal-feet" || !Valid(prior.SourceOrigin) || revision < 1 ||
                items == null || items.Length == 0 || items.Length > 300000 || items.Any(i => i == null) ||
                !items.Any(i => !string.IsNullOrWhiteSpace(i.StableKey)))
                throw new InvalidDataException(T("Référence incompatible. Décochez le comparateur web pour publier sans historique.",
                    "Incompatible reference. Uncheck web comparison to publish without history."));
            using var buffer = new MemoryStream();
            using (var stream = new StreamWriter(buffer, new UTF8Encoding(false), 8192, true))
            using (var writer = new Newtonsoft.Json.JsonTextWriter(stream))
            {
                var serializer = new Newtonsoft.Json.JsonSerializer { NullValueHandling = Newtonsoft.Json.NullValueHandling.Ignore };
                serializer.Serialize(writer, new { revision, title, origin = prior.SourceOrigin, items = items.Select(i => {
                    token.ThrowIfCancellationRequested();
                    return new { index = i.Index, stableKey = i.StableKey, key = i.Key?.StartsWith("navisworks:", StringComparison.Ordinal) == true ? "navisworks:" : null,
                        elementId = i.ElementId, name = i.Name, category = i.Category, typeName = i.TypeName,
                        levelName = i.LevelName, center = i.Center, size = i.Size, wallHeight = i.WallHeight,
                        wallTopOffset = i.WallTopOffset };
                }) });
            }
            if (buffer.Length > 64L * 1024 * 1024) throw new InvalidDataException("Référence web trop volumineuse.");
            return buffer.ToArray();
        }

        internal static Report Analyze(byte[] index, GameSceneData scene, CancellationToken token)
        {
            using var input = new MemoryStream(index, false);
            using var zip = new ZipArchive(input, ZipArchiveMode.Read);
            var manifest = Read<Manifest>(zip, "manifest.json", 24, token);
            if (manifest?.Units != "revit-internal-feet" || !Valid(manifest.SourceOrigin))
                throw new InvalidDataException(T("Repère ou unité de la publication non reconnu.", "Unknown publication units or origin."));
            var before = Read<Item[]>(zip, "properties.json", 256, token);
            var network = zip.GetEntry("mep.json") == null ? null : Read<Replay>(zip, "mep.json", 256, token)?.Graph?.Elements;
            token.ThrowIfCancellationRequested();
            var now = Newtonsoft.Json.JsonConvert.DeserializeObject<Item[]>(scene.WebPropertiesJson ?? "[]");
            var origin = new[] { scene.SourceOrigin.X, scene.SourceOrigin.Y, scene.SourceOrigin.Z };
            if (before == null || before.Length == 0 || now == null || now.Length == 0 || !Valid(origin))
                throw new InvalidDataException(T("Aucun élément comparable dans l’une des vues.", "One view contains no comparable elements."));
            var report = new Report { PreviousView = manifest.ViewName };
            var left = Index(before, manifest.SourceOrigin, network ?? Array.Empty<Part>(), report.Rows, true, token);
            var right = Index(now, origin, scene.MepGraph.Elements.Select(p => new Part {
                Key = p.Key, SystemName = p.SystemName, Classification = p.Classification
            }), report.Rows, false, token);
            Match(report, left, right, token);
            MepComparisonGeometry.Prepare(report, zip, manifest.SourceOrigin, scene.WebOverviewGlb, origin, token);
            return report;
        }

        // Host snapshots are already centred on the same origin and use the viewer axes, in feet.
        internal static Report AnalyzeLocal(Item[] before, Item[] now, string name, CancellationToken token)
        {
            var report = new Report { PreviousView = name };
            var zero = new double[3];
            var left = Index(before, zero, Array.Empty<Part>(), report.Rows, true, token);
            var right = Index(now, zero, Array.Empty<Part>(), report.Rows, false, token);
            Match(report, left, right, token);
            return report;
        }

        private static void Match(Report report, Dictionary<string, List<Item>> left,
            Dictionary<string, List<Item>> right, CancellationToken token)
        {
            foreach (string key in left.Keys.Union(right.Keys, StringComparer.Ordinal))
            {
                token.ThrowIfCancellationRequested();
                left.TryGetValue(key, out var a);
                right.TryGetValue(key, out var b);
                if (a?.Count > 1 || b?.Count > 1)
                {
                    if (a != null) report.Rows.AddRange(a.Select(x => Unmatched(x, true)));
                    if (b != null) report.Rows.AddRange(b.Select(x => Unmatched(x, false)));
                }
                else if (a == null) report.Rows.Add(Detail(null, b[0], T("Ajout apparent", "Apparent addition")));
                else if (b == null) report.Rows.Add(Detail(a[0], null, T("Absence apparente", "Apparent absence")));
                else { report.Rows.Add(Compare(a[0], b[0])); report.Matched++; }
            }
        }
    }

    internal static class MepComparisonTable
    {
        private static string T(string fr, string en) => UiLanguage.T(fr, en);
        internal static void Show(string choice, string current, string file, MepPublicationDiff.Report report, Window owner)
        {
            var popup = new Window {
                Owner = owner, Title = T("Comparer les éléments", "Compare elements") + " · " + choice,
                Width = Math.Min(1170, SystemParameters.WorkArea.Width * .95),
                Height = Math.Min(740, SystemParameters.WorkArea.Height * .92),
                MinWidth = 540, MinHeight = 380, WindowStartupLocation = WindowStartupLocation.CenterOwner,
                FontFamily = owner.FontFamily, FontSize = 13, Background = System.Windows.Media.Brushes.White
            };
            var container = new DockPanel { Margin = new Thickness(18) };
            popup.Content = container;
            void Append(UIElement control, Dock side)
            {
                DockPanel.SetDock(control, side);
                container.Children.Add(control);
            }
            var summary = new TextBlock {
                Text = (report.PreviousView ?? choice) + "  →  " + current + "     ·     " +
                    string.Join("     ", report.Rows.GroupBy(r => r.Status).Select(g => g.Key + "  " + g.Count().ToString("N0"))),
                FontWeight = FontWeights.SemiBold, FontSize = 15, TextWrapping = TextWrapping.Wrap
            };
            Append(summary, Dock.Top);
            Append(new TextBlock {
                Text = (report.Matched * 5 < report.Rows.Count ? T("Peu de clés communes. Vérifiez les vues et les documents liés. ", "Few common keys. Check the views and linked documents. ") : "") +
                    T("Comparaison des clés stables uniques. Tolérance de 5 mm sur le centre et les dimensions de l’enveloppe. Les filtres de vue peuvent expliquer un ajout ou une absence.",
                      "Unique stable keys. Centre and bounding box tolerance is 5 mm. View filters can explain an apparent addition or absence."),
                TextWrapping = TextWrapping.Wrap, Margin = new Thickness(0, 7, 0, 12)
            }, Dock.Top);
            var menu = new WrapPanel { Margin = new Thickness(0, 0, 0, 10) };
            Append(menu, Dock.Top);
            var statuses = new ComboBox { MinWidth = 165, Padding = new Thickness(6), Margin = new Thickness(0, 0, 12, 0) };
            statuses.Items.Add(T("Écarts et vérifications", "Changes and reviews"));
            statuses.Items.Add(T("Tous les éléments", "All elements"));
            foreach (string value in report.Rows.Select(r => r.Status).Distinct()) statuses.Items.Add(value);
            statuses.SelectedIndex = report.Rows.Any(r => !r.Unchanged) ? 0 : 1;
            menu.Children.Add(statuses);
            var mep = new CheckBox { Content = T("MEP uniquement", "MEP only"), VerticalAlignment = VerticalAlignment.Center, Margin = new Thickness(0, 0, 12, 0) };
            menu.Children.Add(mep);
            menu.Children.Add(new TextBlock { Text = T("Recherche", "Search"), VerticalAlignment = VerticalAlignment.Center });
            var search = new TextBox { Width = 190, Padding = new Thickness(5), Margin = new Thickness(6, 0, 12, 0) };
            menu.Children.Add(search);
            var footer = new DockPanel { Margin = new Thickness(0, 10, 0, 0) };
            Append(footer, Dock.Bottom);
            var count = new TextBlock { VerticalAlignment = VerticalAlignment.Center };
            var save = new Button { Content = T("Exporter la sélection filtrée en CSV…", "Export filtered rows as CSV…"), Padding = new Thickness(12, 6, 12, 6) };
            DockPanel.SetDock(save, Dock.Right);
            footer.Children.Add(save);
            footer.Children.Add(count);
            var grid = new DataGrid {
                AutoGenerateColumns = false, IsReadOnly = true, CanUserAddRows = false, EnableRowVirtualization = true,
                GridLinesVisibility = DataGridGridLinesVisibility.Horizontal, HeadersVisibility = DataGridHeadersVisibility.Column,
                AlternatingRowBackground = System.Windows.Media.Brushes.AliceBlue, RowHeight = 28, ColumnHeaderHeight = 32
            };
            var fields = new[] {
                (T("État", "Status"), "Status", 145), ("ID", "Id", 100), (T("Catégorie", "Category"), "Category", 145),
                ("Type", "Type", 185), (T("Écarts", "Changes"), "Changes", 180), (T("Dépl. (mm)", "Offset (mm)"), "Distance", 92),
                ("ΔX / ΔY / ΔZ (mm)", "Offset", 180), ("X × Y × Z (mm)", "Dimensions", 220), (T("Système MEP", "MEP system"), "Network", 165),
                (T("Niveau", "Level"), "Level", 125), (T("Clé stable", "Stable key"), "StableKey", 340)
            };
            foreach (var field in fields)
                grid.Columns.Add(new DataGridTextColumn { Header = field.Item1, Binding = new Binding(field.Item2), Width = field.Item3 });
            container.Children.Add(grid);
            var view = new ListCollectionView(report.Rows);
            grid.ItemsSource = view;
            void Filter()
            {
                string query = search.Text.Trim();
                int mode = statuses.SelectedIndex;
                string status = statuses.SelectedItem as string;
                bool onlyMep = mep.IsChecked == true;
                view.Filter = value => value is MepPublicationDiff.Row row && (!onlyMep || row.IsMep) &&
                    (mode == 0 ? !row.Unchanged : mode == 1 || row.Status == status) && row.Includes(query);
                count.Text = view.Count.ToString("N0") + " / " + report.Rows.Count.ToString("N0");
                save.IsEnabled = view.Count != 0;
            }
            search.TextChanged += (_, __) => Filter();
            mep.Click += (_, __) => Filter();
            statuses.SelectionChanged += (_, __) => Filter();
            Filter();
            save.Click += (_, __) =>
            {
                var dialog = new Microsoft.Win32.SaveFileDialog {
                    Filter = "CSV (*.csv)|*.csv", FileName = file, AddExtension = true
                };
                if (dialog.ShowDialog(popup) != true) return;
                try
                {
                    using var writer = new StreamWriter(dialog.FileName, false, new UTF8Encoding(true));
                    writer.WriteLine(string.Join(";", fields.Select(f => CsvCell(f.Item1))));
                    foreach (MepPublicationDiff.Row r in view)
                        writer.WriteLine(string.Join(";", new[] { r.Status, r.Id, r.Category, r.Type, r.Changes,
                            r.Distance?.ToString(), r.Offset, r.Dimensions, r.Network, r.Level, r.StableKey }.Select(CsvCell)));
                }
                catch (Exception ex) { MessageBox.Show(popup, ex.Message, "CSV", MessageBoxButton.OK, MessageBoxImage.Warning); }
            };
            popup.ShowDialog();
        }

        internal static string CsvCell(string value)
        {
            value = (value ?? "").Replace('\r', ' ').Replace('\n', ' ').Replace('\t', ' ');
            string trimmed = value.TrimStart();
            if (trimmed.Length > 0 && "=+-@".IndexOf(trimmed[0]) >= 0) value = "'" + value;
            return "\"" + value.Replace("\"", "\"\"") + "\"";
        }

    }
}
