using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Globalization;
using System.IO;
using System.Linq;
using System.Text;
using System.Text.RegularExpressions;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Interop;
using System.Windows.Media;
using System.Windows.Threading;
using Autodesk.Revit.DB;
using Autodesk.Revit.UI;
using BIMaestro.Localization;
using Button = System.Windows.Controls.Button;

namespace BIMaestro.MepBooster
{
    /// <summary>
    /// Une ligne du diagnostic : un type de famille, analysé sur un exemplaire représentatif.
    /// Propriétés publiques pour la liaison WPF.
    /// </summary>
    public sealed class MaintenanceDiagnosticRow
    {
        public string Status { get; set; } = "";
        public string Family { get; set; } = "";
        public string Type { get; set; } = "";
        public int Count { get; set; }
        public int WithSheet { get; set; }
        public string Requested { get; set; } = "";
        public string Gesture { get; set; } = "";
        public string Confidence { get; set; } = "";
        public string Size { get; set; } = "";
        public string Reason { get; set; } = "";
        public long Milliseconds { get; set; }
        internal int Rank;
        internal bool Covered, ToConfirm, Motorised;
        internal readonly List<ElementId> Ids = new List<ElementId>();
    }

    /// <summary>
    /// Diagnostic de détection : lance la reconnaissance du bouton « Détecter » sur
    /// toutes les vannes et tous les filtres du document, sans rien modifier.
    /// Un exemplaire par type de famille ; le résultat vaut pour tout le type.
    /// </summary>
    internal static class MaintenanceDiagnostic
    {
        private static readonly Regex FilterName = new Regex(@"filtre|filter|tamis|strainer|pot\s*[àa]\s*boues?|d[ée]sembou|panier", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant);
        private static readonly Regex ValveName = new Regex(@"vanne|robinet|valve|papillon|boisseau|opercule|guillotine|clapet|purgeur|[ée]quilibrage|r[ée]glage|vidange|arr[êe]t", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant);
        // Clapets anti-retour : aucune commande manuelle à manœuvrer.
        private static readonly Regex CheckValve = new Regex(@"clapet\s*(anti[\s-]*retour|de\s*non[\s-]*retour|[àa]\s*battants?)|check\s*valve|non[\s-]*return", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant);
        // Accessoires sans organe à manœuvrer ni pièce à déposer.
        private static readonly Regex NotServiced = new Regex(@"bride|flange|manchon|compensat|dilatat|joint|r[ée]duction|reducer|raccord|union|coupling|thermom|manom|pressostat|sonde|capteur|sensor|doigt de gant|bouchon|cap\b|support|collier", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant);

        internal static Result Run(ExternalCommandData data)
        {
            var doc = data.Application.ActiveUIDocument.Document;
            var groups = Collect(doc, out int skipped);
            if (groups.Count == 0)
            {
                TaskDialog.Show(UiLanguage.Get("MaintenanceDiagnostic.Title"), UiLanguage.Get("MaintenanceDiagnostic.NothingFound"));
                return Result.Cancelled;
            }
            var rows = Analyse(doc, groups, data.Application.MainWindowHandle, out bool stopped);
            if (rows.Count == 0) return Result.Cancelled;
            var window = new MaintenanceDiagnosticWindow(rows, skipped, stopped, doc.Title, data.Application.MainWindowHandle);
            window.ShowDialog();
            if (window.Selection != null && window.Selection.Count > 0)
            {
                var ui = data.Application.ActiveUIDocument;
                ui.Selection.SetElementIds(window.Selection);
                ui.ShowElements(window.Selection);
            }
            return Result.Succeeded;
        }

        private sealed class Group
        {
            internal FamilySymbol Symbol;
            internal MaintenanceAccessOperation Operation;
            internal readonly List<FamilyInstance> Instances = new List<FamilyInstance>();
        }

        /// <summary>Vannes et filtres du document, regroupés par type. `skipped` : exemplaires d'accessoires sans organe.</summary>
        private static List<Group> Collect(Document doc, out int skipped)
        {
            skipped = 0;
            var groups = new Dictionary<ElementId, Group>();
            var categories = new ElementMulticategoryFilter(new[] { BuiltInCategory.OST_PipeAccessory, BuiltInCategory.OST_MechanicalEquipment });
            foreach (var instance in new FilteredElementCollector(doc).OfClass(typeof(FamilyInstance)).WherePasses(categories).Cast<FamilyInstance>())
            {
                var symbol = instance.Symbol;
                if (symbol == null || instance.Category == null) continue;
                var operation = Classify(instance);
                if (operation == null) { if (BoosterIds.Value(instance.Category.Id) == (long)BuiltInCategory.OST_PipeAccessory) skipped++; continue; }
                if (!groups.TryGetValue(symbol.Id, out Group group))
                    groups[symbol.Id] = group = new Group { Symbol = symbol, Operation = operation.Value };
                group.Instances.Add(instance);
            }
            return groups.Values.OrderByDescending(g => g.Instances.Count).ToList();
        }

        /// <summary>
        /// Intervention à rechercher sur un élément : filtre, vanne (volant, levier ou chaîne),
        /// ou null pour un élément sans commande manuelle (clapet, bride, sonde, pompe…).
        /// </summary>
        internal static MaintenanceAccessOperation? Classify(FamilyInstance instance)
        {
            var symbol = instance?.Symbol;
            if (symbol == null || instance.Category == null) return null;
            long category = BoosterIds.Value(instance.Category.Id);
            bool accessory = category == (long)BuiltInCategory.OST_PipeAccessory;
            if (!accessory && category != (long)BuiltInCategory.OST_MechanicalEquipment) return null;
            string name = symbol.Family.Name + " " + symbol.Name;
            bool filter = FilterName.IsMatch(name), valve = ValveName.IsMatch(name);
            // Équipements (pompes, ballons…) : seulement s'ils portent un nom de vanne ou de filtre.
            if (CheckValve.IsMatch(name) || !filter && !valve && (!accessory || NotServiced.IsMatch(name))) return null;
            return filter ? MaintenanceAccessOperation.Filter : MaintenanceAccessOperation.HandwheelValve;
        }

        /// <summary>
        /// Détection assez sûre pour être publiée sans vérification : organe et axe trouvés, une seule
        /// pièce plausible, confiance moyenne ou haute. Pour un levier, seul le sens du quart de tour
        /// reste supposé, comme sur le site.
        /// </summary>
        internal static bool Reliable(MaintenanceFeatureSuggestion feature) =>
            feature != null && feature.HasCommandPoint && feature.HasAxis && feature.Confidence > MaintenanceFeatureConfidence.Low && !feature.Ambiguous
            && (!feature.DirectionAmbiguous || feature.Operation == MaintenanceAccessOperation.LeverValve);

        private static List<MaintenanceDiagnosticRow> Analyse(Document doc, List<Group> groups, IntPtr owner, out bool stopped)
        {
            var rows = new List<MaintenanceDiagnosticRow>();
            bool cancel = false;
            var label = new TextBlock { Text = UiLanguage.Get("MaintenanceDiagnostic.Preparing"), Margin = new Thickness(20, 20, 20, 10), TextWrapping = TextWrapping.Wrap };
            var stop = new Button { Content = UiLanguage.Get("MaintenanceDiagnostic.Stop"), HorizontalAlignment = HorizontalAlignment.Right, Margin = new Thickness(20, 0, 20, 16), Padding = new Thickness(14, 4, 14, 4) };
            stop.Click += (_, __) => { cancel = true; stop.IsEnabled = false; };
            var panel = new StackPanel(); panel.Children.Add(label); panel.Children.Add(stop);
            var wait = new Window { Title = UiLanguage.Get("MaintenanceDiagnostic.Title"), Content = panel, Width = 480, SizeToContent = SizeToContent.Height, ResizeMode = ResizeMode.NoResize, ShowInTaskbar = false, WindowStartupLocation = WindowStartupLocation.CenterOwner };
            new WindowInteropHelper(wait).Owner = owner;
            wait.Show();
            try
            {
                for (int i = 0; i < groups.Count && !cancel; i++)
                {
                    var group = groups[i];
                    label.Text = UiLanguage.Format("MaintenanceDiagnostic.Progress", i + 1, groups.Count, group.Symbol.Family.Name + " / " + group.Symbol.Name);
                    var frame = new DispatcherFrame(); wait.Dispatcher.BeginInvoke(DispatcherPriority.Background, new Action(() => frame.Continue = false)); Dispatcher.PushFrame(frame);
                    if (cancel) break;
                    rows.Add(Inspect(doc, group));
                }
            }
            finally { wait.Close(); }
            stopped = cancel;
            return rows;
        }

        private static MaintenanceDiagnosticRow Inspect(Document doc, Group group)
        {
            var sample = group.Instances[0];
            var row = new MaintenanceDiagnosticRow
            {
                Family = group.Symbol.Family.Name, Type = group.Symbol.Name, Count = group.Instances.Count,
                WithSheet = group.Instances.Count(i => MaintenanceSheetStorage.Read(i) != null),
                Requested = UiLanguage.Get(group.Operation == MaintenanceAccessOperation.Filter ? "MaintenanceDiagnostic.AsFilter" : "MaintenanceDiagnostic.AsValve"),
            };
            row.Ids.AddRange(group.Instances.Select(i => i.Id));
            var watch = Stopwatch.StartNew();
            try
            {
                var feature = MaintenanceFeatureDetection.Detect(doc, sample, group.Operation);
                var state = new MaintenanceWorkbenchState { Operation = group.Operation };
                bool memory = MaintenanceCorrectionMemory.TryApply(doc, sample, state, out _);
                var operation = memory ? state.Operation : feature.Operation;
                row.Gesture = GestureLabel(operation);
                row.Confidence = memory ? UiLanguage.Get("MaintenanceDiagnostic.ConfidenceMemory") : ConfidenceLabel(feature.Confidence);
                // Volant : diamètre ; levier : longueur de poignée.
                if (!memory && feature.HasRadius && operation != MaintenanceAccessOperation.Filter && operation != MaintenanceAccessOperation.Actuator)
                    row.Size = UiLanguage.Format(operation == MaintenanceAccessOperation.LeverValve ? "MaintenanceDiagnostic.LeverLength" : "MaintenanceDiagnostic.WheelDiameter",
                        (feature.Radius * (operation == MaintenanceAccessOperation.LeverValve ? 1 : 2) * 304.8).ToString("0", CultureInfo.CurrentCulture));
                string motor = feature.Warnings.FirstOrDefault(w => w.IndexOf("Commande motorisée reconnue", StringComparison.OrdinalIgnoreCase) >= 0);
                string firstWarning = feature.Warnings.FirstOrDefault(w => !w.StartsWith("Repère proposé depuis la famille", StringComparison.Ordinal)) ?? "";
                if (memory) Set(row, 0, "Memory", UiLanguage.Get("MaintenanceDiagnostic.MemoryReason"), covered: true);
                else if (!feature.HasCommandPoint || !feature.HasAxis)
                {
                    if (motor != null) Motorised(doc, sample, row);
                    else Set(row, 4, "NotDetected", firstWarning.Length > 0 ? firstWarning : UiLanguage.Get("MaintenanceDiagnostic.NoCommandReason"));
                }
                else if (!Reliable(feature))
                    Set(row, 2, "ToConfirm", firstWarning, toConfirm: true);
                else if (operation == MaintenanceAccessOperation.LeverValve)
                    Set(row, 1, "Detected", UiLanguage.Get("MaintenanceDiagnostic.LeverReason"), covered: true);
                else Set(row, 1, "Detected", feature.Evidence.FirstOrDefault() ?? "", covered: true);
            }
            catch (Exception error) when (!(error is OutOfMemoryException))
            {
                Set(row, 5, "Error", error.Message);
            }
            row.Milliseconds = watch.ElapsedMilliseconds;
            return row;
        }

        /// <summary>Vanne motorisée sans manœuvre manuelle : l'intervention est la dépose de l'actionneur.</summary>
        private static void Motorised(Document doc, FamilyInstance sample, MaintenanceDiagnosticRow row)
        {
            var actuator = MaintenanceFeatureDetection.Detect(doc, sample, MaintenanceAccessOperation.Actuator);
            bool found = actuator.HasCommandPoint && actuator.HasAxis && actuator.Confidence > MaintenanceFeatureConfidence.Low;
            row.Gesture = GestureLabel(MaintenanceAccessOperation.Actuator);
            row.Confidence = ConfidenceLabel(actuator.Confidence);
            string warning = actuator.Warnings.FirstOrDefault() ?? "";
            Set(row, found ? 1 : 3, "Motorised", UiLanguage.Get(found ? "MaintenanceDiagnostic.ActuatorFound" : "MaintenanceDiagnostic.ActuatorMissing") + (found ? "" : " " + warning));
            row.Motorised = true;
        }

        private static void Set(MaintenanceDiagnosticRow row, int rank, string status, string reason, bool covered = false, bool toConfirm = false)
        {
            row.Rank = rank; row.Status = UiLanguage.Get("MaintenanceDiagnostic.Status" + status);
            row.Reason = reason ?? ""; row.Covered = covered; row.ToConfirm = toConfirm;
        }

        private static string GestureLabel(MaintenanceAccessOperation operation)
        {
            switch (operation)
            {
                case MaintenanceAccessOperation.LeverValve: return UiLanguage.Get("MaintenanceDiagnostic.GestureLever");
                case MaintenanceAccessOperation.ChainwheelValve: return UiLanguage.Get("MaintenanceDiagnostic.GestureChain");
                case MaintenanceAccessOperation.Filter: return UiLanguage.Get("MaintenanceDiagnostic.GestureFilter");
                case MaintenanceAccessOperation.Actuator: return UiLanguage.Get("MaintenanceDiagnostic.GestureActuator");
                default: return UiLanguage.Get("MaintenanceDiagnostic.GestureWheel");
            }
        }

        private static string ConfidenceLabel(MaintenanceFeatureConfidence confidence) =>
            UiLanguage.Get(confidence == MaintenanceFeatureConfidence.High ? "MaintenanceDiagnostic.ConfidenceHigh"
                : confidence == MaintenanceFeatureConfidence.Medium ? "MaintenanceDiagnostic.ConfidenceMedium"
                : confidence == MaintenanceFeatureConfidence.Low ? "MaintenanceDiagnostic.ConfidenceLow" : "MaintenanceDiagnostic.ConfidenceNone");

        /// <summary>Tableau CSV pour Excel (séparateur point-virgule, UTF-8 avec BOM).</summary>
        internal static void WriteCsv(string path, IEnumerable<MaintenanceDiagnosticRow> rows)
        {
            string Cell(string value) => "\"" + (value ?? "").Replace("\"", "\"\"").Replace("\r", " ").Replace("\n", " ") + "\"";
            var text = new StringBuilder();
            text.AppendLine(string.Join(";", new[] { "Status", "Family", "Type", "Count", "WithSheet", "Requested", "Gesture", "Confidence", "Size", "Reason", "Duration" }
                .Select(key => Cell(UiLanguage.Get("MaintenanceDiagnostic.Column" + key)))));
            foreach (var row in rows)
                text.AppendLine(string.Join(";", Cell(row.Status), Cell(row.Family), Cell(row.Type), row.Count.ToString(CultureInfo.InvariantCulture),
                    row.WithSheet.ToString(CultureInfo.InvariantCulture), Cell(row.Requested), Cell(row.Gesture), Cell(row.Confidence), Cell(row.Size), Cell(row.Reason),
                    row.Milliseconds.ToString(CultureInfo.InvariantCulture)));
            File.WriteAllText(path, text.ToString(), new UTF8Encoding(true));
        }
    }

    internal sealed class MaintenanceDiagnosticWindow : Window
    {
        internal List<ElementId> Selection;

        internal MaintenanceDiagnosticWindow(List<MaintenanceDiagnosticRow> rows, int skipped, bool stopped, string documentTitle, IntPtr owner)
        {
            Title = UiLanguage.Get("MaintenanceDiagnostic.Title"); Width = 1180; Height = 720; MinWidth = 760; MinHeight = 420;
            WindowStartupLocation = WindowStartupLocation.CenterOwner; ShowInTaskbar = false;
            new WindowInteropHelper(this).Owner = owner; BoosterTheme.Attach(this);
            // Problèmes d'abord, classés par nombre d'exemplaires concernés.
            var ordered = rows.OrderByDescending(r => r.Rank >= 2).ThenByDescending(r => r.Count).ThenBy(r => r.Family).ToList();

            int total = rows.Sum(r => r.Count), covered = rows.Where(r => r.Covered).Sum(r => r.Count), confirm = rows.Where(r => r.ToConfirm).Sum(r => r.Count);
            int motorised = rows.Where(r => r.Motorised).Sum(r => r.Count);
            int missing = total - covered - confirm - motorised, sheets = rows.Sum(r => r.WithSheet);
            string Percent(int value) => total == 0 ? "0 %" : Math.Round(100.0 * value / total).ToString("0", CultureInfo.CurrentCulture) + " %";

            var root = new DockPanel { Margin = new Thickness(22) };
            var head = new StackPanel(); DockPanel.SetDock(head, Dock.Top);
            head.Children.Add(new TextBlock { Text = UiLanguage.Format("MaintenanceDiagnostic.Heading", documentTitle), FontSize = 22, FontWeight = FontWeights.SemiBold });
            head.Children.Add(new TextBlock { Text = UiLanguage.Format("MaintenanceDiagnostic.Summary", total, rows.Count, Percent(covered), covered, Percent(motorised), motorised, Percent(confirm), confirm, Percent(missing), missing, sheets),
                TextWrapping = TextWrapping.Wrap, FontSize = 14, Margin = new Thickness(0, 8, 0, 4) });
            string note = UiLanguage.Format("MaintenanceDiagnostic.Method", skipped);
            if (stopped) note += " " + UiLanguage.Get("MaintenanceDiagnostic.Stopped");
            head.Children.Add(new TextBlock { Text = note, TextWrapping = TextWrapping.Wrap, Foreground = Brushes.DimGray, Margin = new Thickness(0, 0, 0, 12) });
            root.Children.Add(head);

            var grid = new DataGrid { ItemsSource = ordered, AutoGenerateColumns = false, IsReadOnly = true, SelectionMode = DataGridSelectionMode.Extended,
                HeadersVisibility = DataGridHeadersVisibility.Column, GridLinesVisibility = DataGridGridLinesVisibility.Horizontal, CanUserAddRows = false };
            void Column(string key, string path, double width, bool wrap = false)
            {
                var column = new DataGridTextColumn { Header = UiLanguage.Get("MaintenanceDiagnostic.Column" + key), Binding = new System.Windows.Data.Binding(path),
                    Width = width > 0 ? new DataGridLength(width) : new DataGridLength(1, DataGridLengthUnitType.Star) };
                if (wrap) column.ElementStyle = new Style(typeof(TextBlock)) { Setters = { new Setter(TextBlock.TextWrappingProperty, TextWrapping.Wrap) } };
                grid.Columns.Add(column);
            }
            Column("Status", "Status", 130); Column("Family", "Family", 190, true); Column("Type", "Type", 150, true);
            Column("Count", "Count", 70); Column("WithSheet", "WithSheet", 60); Column("Gesture", "Gesture", 120);
            Column("Confidence", "Confidence", 95); Column("Size", "Size", 75); Column("Reason", "Reason", 0, true);

            var buttons = new StackPanel { Orientation = System.Windows.Controls.Orientation.Horizontal, HorizontalAlignment = HorizontalAlignment.Right, Margin = new Thickness(0, 12, 0, 0) };
            DockPanel.SetDock(buttons, Dock.Bottom);
            Button AddButton(string key, Action click)
            {
                var button = new Button { Content = UiLanguage.Get("MaintenanceDiagnostic." + key), Margin = new Thickness(8, 0, 0, 0), Padding = new Thickness(14, 6, 14, 6) };
                button.Click += (_, __) => click(); buttons.Children.Add(button); return button;
            }
            var select = AddButton("SelectInstances", () =>
            {
                Selection = grid.SelectedItems.OfType<MaintenanceDiagnosticRow>().SelectMany(r => r.Ids).ToList();
                DialogResult = true;
            });
            select.IsEnabled = false;
            grid.SelectionChanged += (_, __) => select.IsEnabled = grid.SelectedItems.Count > 0;
            AddButton("ExportCsv", () =>
            {
                var dialog = new Microsoft.Win32.SaveFileDialog { Filter = "CSV (*.csv)|*.csv", FileName = "Diagnostic maintenance - " + Safe(documentTitle) + ".csv" };
                if (dialog.ShowDialog(this) != true) return;
                try { MaintenanceDiagnostic.WriteCsv(dialog.FileName, ordered); }
                catch (Exception error) when (error is IOException || error is UnauthorizedAccessException)
                { MessageBox.Show(this, error.Message, Title, MessageBoxButton.OK, MessageBoxImage.Warning); }
            });
            AddButton("Close", () => Close());
            root.Children.Add(buttons);
            root.Children.Add(grid);
            Content = root;
        }

        private static string Safe(string name) => string.Concat((name ?? "").Select(c => Path.GetInvalidFileNameChars().Contains(c) ? '_' : c));
    }
}
