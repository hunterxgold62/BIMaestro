using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using System.Windows;
using System.Windows.Controls;
using static BIMaestro.Localization.UiLanguage;
using static Famille.FamilyLibraryDiagnostics;

namespace Famille
{
    internal partial class FamilyDiagnosticsWindow : Window
    {
        private readonly FamilyIndexService _index;
        private readonly int _version;
        private readonly CancellationTokenSource _lifetime;
        private List<Row> _rows = new();
        private bool _busy;
        private bool _started;

        internal string SelectedPath { get; private set; }

        internal FamilyDiagnosticsWindow(FamilyIndexService index, int currentVersion)
        {
            _index = index ?? throw new ArgumentNullException(nameof(index));
            _version = currentVersion;
            _lifetime = CancellationTokenSource.CreateLinkedTokenSource(index.Cancellation);
            InitializeComponent();
            Title = T("BIMaestro – Diagnostic de la bibliothèque", "BIMaestro – Library diagnostics");
            SearchLabel.Content = T("_Rechercher", "_Search");
            Search.ToolTip = T("Nom, catégorie ou chemin", "Name, category or path");
            RunButton.Content = T("Réexaminer", "Check again");
            RunButton.ToolTip = T("Relire les résultats de l’index. Utilisez F5 dans le navigateur pour réindexer les fichiers.",
                                  "Read the current index again. Use F5 in the browser to reindex the files.");
            CopyButton.Content = T("Copier le chemin", "Copy path");
            CloseButton.Content = T("Fermer", "Close");
            LocateButton.Content = T("Voir le dossier", "Show folder");
            string[] columns = { T("Signalement", "Finding"), T("Famille", "Family"), T("Dossier", "Folder"),
                                 T("Catégorie", "Category"), "Revit", "Types" };
            for (int i = 0; i < columns.Length; i++) Table.Columns[i].Header = columns[i];
            Loaded += (_, __) =>
            {
                _index.IndexUpdated += IndexUpdated;
                _lifetime.Token.Register(() => Dispatcher.BeginInvoke(new Action(() => { if (IsVisible) Close(); })));
                TryStart();
            };
        }

        protected override void OnClosed(EventArgs e)
        {
            _index.IndexUpdated -= IndexUpdated;
            _lifetime.Cancel();
            _lifetime.Dispose();
            base.OnClosed(e);
        }

        private void IndexUpdated() => Dispatcher.BeginInvoke(new Action(TryStart));

        private void TryStart()
        {
            if (_started || !IsVisible || _lifetime.IsCancellationRequested) return;
            if (!_index.IsReady)
            {
                RunButton.IsEnabled = false;
                Summary.Text = T("Préparation du diagnostic", "Preparing diagnostics");
                Coverage.Text = _index.StatusText;
                return;
            }
            _started = true;
            _ = RunAsync();
        }

        private void Run_Click(object sender, RoutedEventArgs e) => _ = RunAsync();

        private async Task RunAsync()
        {
            if (_busy || _lifetime.IsCancellationRequested) return;
            _busy = true;
            RunButton.IsEnabled = false;
            Progress.Visibility = Visibility.Visible;
            Summary.Text = T("Vérification de la bibliothèque…", "Checking the library…");
            Coverage.Text = T("Comparaison des familles et lecture des catalogues de types.", "Comparing families and reading type catalogs.");
            var token = _lifetime.Token;
            try
            {
                var report = await Task.Run(() =>
                {
                    var items = _index.GetAll().Select(e => new Item
                    {
                        File = e.Path, Version = e.RevitSavedVersion, Category = e.FileCategory,
                        CatalogCount = e.CatalogTypeCount, HasImage = e.ImageChecked ? e.HasCatalogImage : (bool?)null,
                        Hash = FamilyFreshnessTracker.KnownHash(_index.FamiliesRoot, e.Path, e.FileSizeBytes, e.LastModifiedUtc)
                    }).ToList();
                    var findings = Analyze(items, _version, token);
                    return (items, findings);
                }, token);
                if (token.IsCancellationRequested || !IsVisible) return;
                _rows = report.findings.Select(f => new Row(f, _version, _index.FamiliesRoot)).ToList();
                var files = report.items;
                int count = files.Count;
                Summary.Text = T("Familles examinées", "Families checked") + " " + count +
                    "   ·   " + T("Familles signalées", "Flagged families") + " " +
                    _rows.Select(r => r.File).Distinct(StringComparer.OrdinalIgnoreCase).Count();
                Coverage.Text = T("Empreintes", "Fingerprints") + " " + files.Count(f => !string.IsNullOrEmpty(f.Hash)) + "/" + count +
                    "  ·  " + T("Versions connues", "Known versions") + " " + files.Count(f => !string.IsNullOrEmpty(f.Version)) + "/" + count +
                    "  ·  " + T("Images vérifiées", "Images checked") + " " + files.Count(f => f.HasImage.HasValue) + "/" + count;
                if (!_index.AllFoldersRead)
                    Coverage.Text += T("  ·  Certains dossiers sont inaccessibles.", "  ·  Some folders could not be read.");
                if (files.Any(f => !f.HasImage.HasValue || f.Hash == null))
                    Coverage.Text += T("  ·  Résultats partiels. Réexaminez après l’indexation.", "  ·  Partial results. Check again after indexing.");
                int filter = Filter.SelectedIndex;
                Filter.Items.Clear();
                Filter.Items.Add(T("Tous les signalements", "All findings") + " (" + _rows.Count + ")");
                foreach (Issue issue in Enum.GetValues(typeof(Issue)))
                    Filter.Items.Add(LabelFor(issue) + " (" + _rows.Count(r => r.Kind == issue) + ")");
                Filter.SelectedIndex = Math.Max(0, filter);
            }
            catch (OperationCanceledException) { }
            catch (Exception ex)
            {
                if (token.IsCancellationRequested) return;
                Summary.Text = T("Diagnostic interrompu", "Diagnostics interrupted");
                Coverage.Text = ex.Message;
            }
            finally
            {
                _busy = false;
                if (!token.IsCancellationRequested)
                {
                    RunButton.IsEnabled = true;
                    Progress.Visibility = Visibility.Hidden;
                    ApplyFilter();
                }
            }
        }

        private void Search_Changed(object sender, TextChangedEventArgs e) => ApplyFilter();
        private void Filter_Changed(object sender, SelectionChangedEventArgs e) => ApplyFilter();

        private void ApplyFilter()
        {
            if (_busy || Table == null) return;
            string term = Search.Text.Trim();
            int filter = Filter.SelectedIndex;
            var rows = _rows.Where(r => (filter <= 0 || (int)r.Kind == filter - 1) &&
                (r.File.IndexOf(term, StringComparison.OrdinalIgnoreCase) >= 0 ||
                 r.Category.IndexOf(term, StringComparison.OrdinalIgnoreCase) >= 0)).ToList();
            Table.ItemsSource = rows;
            Table.SelectedIndex = rows.Count == 0 ? -1 : 0;
            Empty.Text = rows.Count == 0 ? T("Aucun signalement pour cette sélection.", "No findings for this selection.") : "";
            CountLabel.Text = rows.Count + " / " + _rows.Count + T(" signalements", " findings");
            ShowSelection();
        }

        private void Table_Changed(object sender, SelectionChangedEventArgs e) => ShowSelection();

        private void ShowSelection()
        {
            if (LocateButton == null) return;
            var row = Table.SelectedItem as Row;
            CurrentPath.Text = row?.File ?? "";
            Explanation.Text = row?.Explanation ?? "";
            LocateButton.IsEnabled = CopyButton.IsEnabled = row != null;
        }

        private void Locate_Click(object sender, RoutedEventArgs e)
        {
            if (Table.SelectedItem is not Row row || _lifetime.IsCancellationRequested) return;
            SelectedPath = row.File;
            DialogResult = true;
        }

        private void Copy_Click(object sender, RoutedEventArgs e)
        {
            if (Table.SelectedItem is not Row row || _lifetime.IsCancellationRequested) return;
            try
            {
                Clipboard.SetText(row.File);
                CountLabel.Text = T("Chemin copié", "Path copied");
            }
            catch (System.Runtime.InteropServices.ExternalException)
            {
                CountLabel.Text = T("Presse-papiers indisponible", "Clipboard unavailable");
            }
        }

        private static string LabelFor(Issue issue) => issue switch
        {
            Issue.Homonym => T("Noms identiques", "Same names"),
            Issue.Duplicate => T("RFA identiques", "Identical RFA files"),
            Issue.InvalidCatalog => T("Catalogue à vérifier", "Catalog issue"),
            Issue.Incompatible => T("Revit plus récent", "Newer Revit"),
            _ => T("Image absente", "Missing image")
        };

        private sealed class Row
        {
            internal Issue Kind { get; }
            internal string File { get; }
            internal string Explanation { get; }
            public string Label => LabelFor(Kind);
            public string Name { get; }
            public string Folder { get; }
            public string Category { get; }
            public string Version { get; }
            public string Types { get; }

            internal Row(Finding finding, int currentVersion, string root)
            {
                Item family = finding.Family;
                Kind = finding.Issue;
                File = family.File;
                Name = family.Name;
                string folder = Path.GetDirectoryName(File);
                string prefix = root.TrimEnd(Path.DirectorySeparatorChar) + Path.DirectorySeparatorChar;
                Folder = folder.StartsWith(prefix, StringComparison.OrdinalIgnoreCase)
                    ? folder.Substring(prefix.Length) : folder;
                Category = family.Category ?? "—";
                Version = family.Version ?? "—";
                Types = family.CatalogCount > 0 ? family.CatalogCount.ToString() : "—";

                switch (Kind)
                {
                    case Issue.Homonym:
                        Explanation = finding.Count + T(" familles de même nom. Vérifiez le fabricant, le dossier et les types avant de recharger.",
                            " families with this name. Check the manufacturer, folder and types before reloading.") +
                            Environment.NewLine + finding.OtherFile;
                        break;
                    case Issue.Duplicate:
                        Explanation = finding.Count + T(" copies du même RFA. Les catalogues de types peuvent différer.",
                            " copies of the same RFA file. Type catalogs may differ.") + Environment.NewLine + finding.OtherFile;
                        break;
                    case Issue.Incompatible:
                        Explanation = T("Ce fichier nécessite Revit ", "This file requires Revit ") + Version +
                            T(" ou une version ultérieure. Version active ", " or later. Current version ") + currentVersion + ".";
                        break;
                    case Issue.InvalidCatalog:
                        Explanation = Path.ChangeExtension(File, ".txt") + Environment.NewLine;
                        if (finding.AmbiguousType != null)
                            Explanation += T("Plusieurs définitions pour le type ", "Conflicting definitions for type ") + "« " + finding.AmbiguousType + " ». ";
                        if (finding.InvalidRows > 0)
                            Explanation += T("Lignes invalides ", "Invalid rows ") + finding.InvalidRows + ".";
                        if (finding.AmbiguousType == null && finding.InvalidRows == 0)
                            Explanation += T("Vérifiez l’accès au TXT, son en-tête, son séparateur et les noms de types.",
                                "Check TXT access, the header, delimiter and type names.");
                        break;
                    default:
                        Explanation = T("Aucune image PNG ou JPEG trouvée. Générez un aperçu ou ajoutez une image du même nom. L’aperçu natif peut rester disponible.",
                            "No PNG or JPEG found. Generate a preview or add a matching image. The native preview may still be available.");
                        break;
                }
            }
        }
    }
}
