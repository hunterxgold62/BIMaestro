using System;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading.Tasks;
using System.Windows;
using Microsoft.WindowsAPICodePack.Dialogs;
using System.Collections.Generic;
using Autodesk.Revit.DB;
using Autodesk.Revit.UI;
using MessageBox = System.Windows.MessageBox;
using BIMaestro.Localization;

namespace Visualisation
{
    public partial class ExportWindow : Window
    {
        private readonly Document _doc;
        internal IDictionary<string, int> OperationCounts { get; private set; }
        private readonly List<ViewSheetSet> _sheetSets;
        private const string HelpUrl = "https://www.bimaestro.fr/visualisation?outil=dwg-export";

        public ExportWindow(ExternalCommandData cmdData)
        {
            ThemeManager.EnsureThemeLoaded();
            InitializeComponent();
            _doc = cmdData.Application.ActiveUIDocument.Document;

            _sheetSets = new FilteredElementCollector(_doc)
                .OfClass(typeof(ViewSheetSet))
                .Cast<ViewSheetSet>()
                .ToList();

            SheetSetComboBox.ItemsSource = _sheetSets
                .Select(s => s.Name)
                .OrderBy(n => n);
        }

        private void BrowseButton_Click(object sender, RoutedEventArgs e)
        {
            var dlg = new CommonOpenFileDialog
            {
                Title = UiLanguage.Get("ExportSheetsWindow.xaml.ChooseTheDWGExportFolder"),
                IsFolderPicker = true,
                AllowNonFileSystemItems = false,
                EnsurePathExists = true,
                EnsureValidNames = true
            };
            if (dlg.ShowDialog() == CommonFileDialogResult.Ok)
                FolderTextBox.Text = dlg.FileName;
        }

        private void CancelButton_Click(object sender, RoutedEventArgs e) => Close();

        private void HelpButton_Click(object sender, RoutedEventArgs e)
        {
            try
            {
                Process.Start(new ProcessStartInfo(HelpUrl) { UseShellExecute = true });
            }
            catch (Exception ex)
            {
                MessageBox.Show(UiLanguage.Format("ExportSheetsWindow.xaml.UnableToOpenTheHelpPage0", (object)ex.Message), "BIMaestro",
                    MessageBoxButton.OK, MessageBoxImage.Warning);
            }
        }
        private void ExportButton_Click(object sender, RoutedEventArgs e)
        {
            string setName = SheetSetComboBox.Text?.Trim();
            if (string.IsNullOrEmpty(setName))
            {
                MessageBox.Show(UiLanguage.Get("ExportSheetsWindow.xaml.EnterASheetSetName"), UiLanguage.Get("ExportSheetsWindow.xaml.Error"),
                    MessageBoxButton.OK, MessageBoxImage.Warning);
                return;
            }

            var sheetSet = _sheetSets
                .FirstOrDefault(s => s.Name.Equals(setName, StringComparison.OrdinalIgnoreCase));

            if (sheetSet == null)
            {
                MessageBox.Show(UiLanguage.Format("ExportSheetsWindow.xaml.TheSheetSet0DoesNotExist", (object)setName), UiLanguage.Get("ExportSheetsWindow.xaml.Error"),
                    MessageBoxButton.OK, MessageBoxImage.Error);
                return;
            }

            string exportDir = FolderTextBox.Text;
            if (string.IsNullOrEmpty(exportDir) || !Directory.Exists(exportDir))
            {
                MessageBox.Show(UiLanguage.Get("ExportSheetsWindow.xaml.ChooseAValidExportFolder"), UiLanguage.Get("ExportSheetsWindow.xaml.Error"),
                    MessageBoxButton.OK, MessageBoxImage.Warning);
                return;
            }

            ExportButton.IsEnabled = false;
            CancelButton.IsEnabled = false;

            // Ordre du DWG assemblé et de ses présentations : feuilles par numéro (A2 avant A10),
            // puis vues par nom. L'ordre interne du jeu Revit n'a pas de sens pour l'utilisateur.
            var all = sheetSet.Views.OfType<View>().Where(v => !v.IsTemplate).ToList();
            var sheets = all.OfType<ViewSheet>().OrderBy(s => s.SheetNumber, NaturalComparer.Instance).ThenBy(s => s.Name).ToList();
            // Plans, coupes, élévations, vues de dessin… Les nomenclatures ne s'exportent pas seules en DWG.
            var views = all.Where(v => !(v is ViewSheet) && !(v is ViewSchedule))
                .OrderBy(v => v.Name, NaturalComparer.Instance).ToList();
            if (views.Count > 0 && !ConfirmViews(views))
                views.Clear();

            var items = sheets.Cast<View>().Concat(views).ToList();
            if (items.Count == 0)
            {
                MessageBox.Show(UiLanguage.Get("ExportSheetsWindow.xaml.ThisSetContainsNoSheetsToExport"), UiLanguage.Get("ExportSheetsWindow.xaml.Information"),
                    MessageBoxButton.OK, MessageBoxImage.Information);
                Close();
                return;
            }

            var options = new DWGExportOptions
            {
                MergedViews = true,
                TargetUnit = ExportUnit.Meter,
                Colors = ExportColorMode.TrueColorPerView
            };

            if (SingleDwgCheckBox.IsChecked == true)
            {
                ExportAssembled(sheetSet, items, exportDir, options);
                Close();
                return;
            }

            var pdfRule = TryGetActivePdfNamingRule(_doc);

            var sw = Stopwatch.StartNew();
            int exported = 0, sheetsExported = 0;
            foreach (var view in items)
            {
                bool success;
                if (view is ViewSheet vs)
                {
                    string nameFromPdf = pdfRule != null
                        ? BuildNameFromPdfRule(_doc, vs, pdfRule)
                        : null;

                    string candidate = !string.IsNullOrWhiteSpace(nameFromPdf)
                        ? nameFromPdf
                        : BuildNameFromCmlParams(vs); // fallback CML_*

                    candidate = SanitizeFileName(candidate);
                    string unique = EnsureUnique(exportDir, candidate, "dwg");

                    success = TryExport(vs, exportDir, unique, options);
                    if (!success)
                    {
                        string fallback = EnsureUnique(
                            exportDir,
                            SanitizeFileName(vs.SheetNumber),
                            "dwg");

                        success = TryExport(vs, exportDir, fallback, options);
                    }
                    if (success) sheetsExported++;
                }
                else
                {
                    // Vue seule : nommée d'après la vue (la règle de nommage PDF vise les feuilles).
                    success = TryExport(view, exportDir, EnsureUnique(exportDir, SanitizeFileName(view.Name), "dwg"), options);
                }
                if (success) exported++;
            }
            sw.Stop();
            OperationCounts = new Dictionary<string, int> { ["files_exported"] = exported,
                ["sheets_exported"] = sheetsExported, ["views_exported"] = exported - sheetsExported,
                ["items_failed"] = items.Count - exported };

            MessageBox.Show(
                UiLanguage.Format("ExportSheetsWindow.xaml.Exported01SheetsIn2MmSs", (object)exported, (object)items.Count, (object)sw.Elapsed),
                UiLanguage.Get("ExportSheetsWindow.xaml.Complete"), MessageBoxButton.OK, MessageBoxImage.Information);

            Close();
        }

        /// <summary>
        /// Le jeu contient des vues qui ne sont pas des feuilles (souvent ajoutées par mégarde) :
        /// on demande s'il faut aussi les exporter.
        /// </summary>
        /// <summary>Tri « naturel » : les suites de chiffres sont comparées comme des nombres (2 avant 10).</summary>
        private sealed class NaturalComparer : IComparer<string>
        {
            public static readonly NaturalComparer Instance = new NaturalComparer();
            private static readonly Regex Chunks = new Regex(@"\d+|\D+");

            public int Compare(string a, string b)
            {
                var x = Chunks.Matches(a ?? "");
                var y = Chunks.Matches(b ?? "");
                for (int i = 0; i < Math.Min(x.Count, y.Count); i++)
                {
                    string p = x[i].Value, q = y[i].Value;
                    int c;
                    if (char.IsDigit(p[0]) && char.IsDigit(q[0]))
                    {
                        string pn = p.TrimStart('0'), qn = q.TrimStart('0');
                        c = pn.Length != qn.Length ? pn.Length.CompareTo(qn.Length) : string.CompareOrdinal(pn, qn);
                    }
                    else
                    {
                        c = string.Compare(p, q, StringComparison.CurrentCultureIgnoreCase);
                    }
                    if (c != 0) return c;
                }
                return x.Count.CompareTo(y.Count);
            }
        }

        private static bool ConfirmViews(List<View> views)
        {
            const int shown = 10;
            var lines = views.Take(shown).Select(v => "• " + v.Name).ToList();
            if (views.Count > shown) lines.Add(UiLanguage.Format("ExportSheetsWindow.xaml.AndNMore0", (object)(views.Count - shown)));
            return MessageBox.Show(
                UiLanguage.Format("ExportSheetsWindow.xaml.ViewsDetected01", (object)views.Count, (object)string.Join("\n", lines)),
                UiLanguage.Get("ExportSheetsWindow.xaml.Information"),
                MessageBoxButton.YesNo, MessageBoxImage.Question, MessageBoxResult.Yes) == MessageBoxResult.Yes;
        }

        /// <summary>
        /// Exporte les feuilles et vues dans un dossier temporaire (Revit, avec une fenêtre
        /// d'avancement qui permet d'annuler), puis lance l'assemblage AutoCAD en arrière-plan :
        /// la commande se termine et Revit redevient utilisable pendant qu'AutoCAD travaille.
        /// </summary>
        private void ExportAssembled(ViewSheetSet sheetSet, List<View> items, string exportDir, DWGExportOptions options)
        {
            string accore = DwgSheetAssembler.FindAccoreConsole();
            if (accore == null)
            {
                MessageBox.Show(UiLanguage.Get("ExportSheetsWindow.xaml.AutoCADNotFound"), UiLanguage.Get("ExportSheetsWindow.xaml.Error"),
                    MessageBoxButton.OK, MessageBoxImage.Warning);
                return;
            }

            var sw = Stopwatch.StartNew();
            string sourceDir = Path.Combine(Path.GetTempPath(), "BIMaestro_DWG_src_" + Guid.NewGuid().ToString("N").Substring(0, 8));
            Directory.CreateDirectory(sourceDir);
            bool assemblyStarted = false;

            // Une vue 3D reste en 3D dans le DWG : elle ne se pose pas à plat à côté des feuilles.
            var toExport = items.Where(v => !(v is View3D)).ToList();
            int skipped3D = items.Count - toExport.Count;
            var notes = new List<string>();
            if (skipped3D > 0)
                notes.Add(UiLanguage.Format("ExportSheetsWindow.xaml.Assembly3DSkipped0", (object)skipped3D));

            // Étapes : un export Revit par élément, puis une préparation AutoCAD par élément et l'assemblage.
            double totalSteps = toExport.Count * 2 + 1;
            var progress = new DwgAssemblyProgressWindow(sheetSet.Name);
            progress.Show();

            try
            {
                var inputs = new List<DwgSheetAssembler.SheetInput>();
                for (int i = 0; i < toExport.Count; i++)
                {
                    var view = toExport[i];
                    string label = view is ViewSheet sheet ? $"{sheet.SheetNumber} - {sheet.Name}" : view.Name;
                    progress.Report(i / totalSteps, UiLanguage.T(
                        $"Export Revit {i + 1}/{toExport.Count} : {label}",
                        $"Revit export {i + 1}/{toExport.Count}: {label}"));
                    progress.Pump();
                    if (progress.IsCancelled) break;

                    string name = (i + 1).ToString("000");
                    if (!TryExport(view, sourceDir, name, options)) continue;
                    var input = new DwgSheetAssembler.SheetInput { DwgPath = Path.Combine(sourceDir, name + ".dwg"), Label = label };
                    if (view is ViewSheet vs)
                    {
                        input.LayoutName = vs.SheetNumber;
                        input.Frame = GetTitleBlockFrameMeters(vs);
                    }
                    else
                    {
                        input.LayoutName = view.Name;
                        input.ViewScale = Math.Max(1, view.Scale);
                    }
                    inputs.Add(input);
                }

                progress.Pump();
                if (progress.IsCancelled)
                {
                    OperationCounts = new Dictionary<string, int> { ["files_exported"] = 0, ["cancelled"] = 1 };
                    return;
                }

                int failed = toExport.Count - inputs.Count;
                if (inputs.Count == 0)
                {
                    progress.Finish();
                    MessageBox.Show(string.Join("\n\n", new[] { UiLanguage.Get("ExportSheetsWindow.xaml.ThisSetContainsNoSheetsToExport") }.Concat(notes)),
                        UiLanguage.Get("ExportSheetsWindow.xaml.Error"), MessageBoxButton.OK, MessageBoxImage.Warning);
                    return;
                }

                string outName = EnsureUnique(exportDir, SanitizeFileName(sheetSet.Name), "dwg");
                string outPath = Path.Combine(exportDir, outName + ".dwg");

                // Résultat connu côté Revit ; l'assemblage AutoCAD se termine après la commande.
                OperationCounts = new Dictionary<string, int>
                {
                    ["files_exported"] = 1,
                    ["sheets_exported"] = inputs.Count(x => x.ViewScale <= 0),
                    ["views_exported"] = inputs.Count(x => x.ViewScale > 0),
                    ["items_failed"] = failed
                };

                double revitDone = toExport.Count;
                var assembler = new DwgSheetAssembler(accore);
                var token = progress.Token;
                assemblyStarted = true;
                Task.Run(() =>
                {
                    try
                    {
                        return assembler.Assemble(inputs, outPath, (done, total, label) =>
                            progress.Report((revitDone + done) / totalSteps, label != null
                                ? UiLanguage.T($"AutoCAD : préparation {done + 1}/{total - 1} : {label}",
                                               $"AutoCAD: preparing {done + 1}/{total - 1}: {label}")
                                : UiLanguage.T("AutoCAD : assemblage et présentations…", "AutoCAD: combining and creating layouts…")),
                            token);
                    }
                    finally
                    {
                        try { Directory.Delete(sourceDir, true); } catch { }
                    }
                }).ContinueWith(task =>
                {
                    sw.Stop();
                    progress.Finish();
                    if (task.IsFaulted)
                    {
                        MessageBox.Show(UiLanguage.Format("ExportSheetsWindow.xaml.AssemblyFailed01", (object)task.Exception?.GetBaseException().Message, (object)""),
                            UiLanguage.Get("ExportSheetsWindow.xaml.Error"), MessageBoxButton.OK, MessageBoxImage.Error);
                        return;
                    }
                    ShowAssemblyResult(task.Result, inputs.Count, failed, notes, outPath, sw.Elapsed);
                }, TaskScheduler.FromCurrentSynchronizationContext());
            }
            finally
            {
                if (!assemblyStarted)
                {
                    progress.Finish();
                    try { Directory.Delete(sourceDir, true); } catch { }
                }
            }
        }

        private static void ShowAssemblyResult(DwgSheetAssembler.AssemblyResult result, int count, int failed, List<string> notes, string outPath, TimeSpan elapsed)
        {
            if (result.Cancelled) return;
            if (!result.Success)
            {
                MessageBox.Show(UiLanguage.Format("ExportSheetsWindow.xaml.AssemblyFailed01", (object)result.Error, (object)(result.WorkDirectory ?? "")),
                    UiLanguage.Get("ExportSheetsWindow.xaml.Error"), MessageBoxButton.OK, MessageBoxImage.Error);
                return;
            }

            string message = UiLanguage.Format("ExportSheetsWindow.xaml.Assembled012", (object)count, (object)outPath, (object)elapsed);
            if (result.ImageDirectory != null)
                message += "\n\n" + UiLanguage.Format("ExportSheetsWindow.xaml.AssemblyImages0", (object)Path.GetFileName(result.ImageDirectory));
            if (failed > 0)
                message += "\n\n" + UiLanguage.Format("ExportSheetsWindow.xaml.AssemblySkipped0", (object)failed);
            foreach (var note in notes)
                message += "\n\n" + note;
            if (result.Warnings.Count > 0)
                message += "\n\n" + string.Join("\n", result.Warnings.Distinct());
            MessageBox.Show(message, UiLanguage.Get("ExportSheetsWindow.xaml.Complete"), MessageBoxButton.OK, MessageBoxImage.Information);
        }

        /// <summary>
        /// Emprise du cartouche sur la feuille, en mètres (unité de l'export DWG), ou null.
        /// </summary>
        private double[] GetTitleBlockFrameMeters(ViewSheet vs)
        {
            try
            {
                var titleBlock = new FilteredElementCollector(_doc, vs.Id)
                    .OfCategory(BuiltInCategory.OST_TitleBlocks)
                    .WhereElementIsNotElementType()
                    .FirstElement();
                var bb = titleBlock?.get_BoundingBox(vs);
                if (bb == null) return null;
                const double feetToMeters = 0.3048;
                return new[] { bb.Min.X * feetToMeters, bb.Min.Y * feetToMeters, bb.Max.X * feetToMeters, bb.Max.Y * feetToMeters };
            }
            catch
            {
                return null;
            }
        }

        private bool TryExport(View vs, string dir, string nameNoExt, DWGExportOptions options)
        {
            try
            {
                if (!_doc.Export(dir, nameNoExt, new List<ElementId> { vs.Id }, options)) return false;
                string pcp = Path.Combine(dir, nameNoExt + ".pcp");
                if (File.Exists(pcp)) File.Delete(pcp);
                return true;
            }
            catch (Exception ex)
            {
                Debug.WriteLine($"Export failed '{nameNoExt}' : {ex.Message}");
                return false;
            }
        }

        private static string EnsureUnique(string dir, string baseNameNoExt, string extNoDot)
        {
            string path = Path.Combine(dir, baseNameNoExt + "." + extNoDot);
            if (!File.Exists(path)) return baseNameNoExt;
            int i = 1;
            while (File.Exists(Path.Combine(dir, $"{baseNameNoExt} ({i}).{extNoDot}"))) i++;
            return $"{baseNameNoExt} ({i})";
        }

        private static string SanitizeFileName(string name)
        {
            var invalid = Path.GetInvalidFileNameChars();
            var regex = new Regex($"[{Regex.Escape(new string(invalid))}]");
            var clean = regex.Replace(name, "_").Trim().TrimEnd('.');
            return clean.Length <= 120 ? clean : clean.Substring(0, 120);
        }

        // ----------- RÈGLE PDF -----------
        private static IList<TableCellCombinedParameterData> TryGetActivePdfNamingRule(Document doc)
        {
            ExportPDFSettings settings = ExportPDFSettings.GetActivePredefinedSettings(doc);
            if (settings == null)
            {
                var names = ExportPDFSettings.ListNames(doc);
                if (names != null && names.Count > 0)
                    settings = ExportPDFSettings.FindByName(doc, names[0]);
            }
            if (settings == null) return null;

            var opts = settings.GetOptions();
            var rule = opts.GetNamingRule();
            return (rule != null && rule.Count > 0) ? rule : null;
        }

        private static string BuildNameFromPdfRule(
            Document doc,
            ViewSheet sheet,
            IList<TableCellCombinedParameterData> rule)
        {
            // Viewport principal pour les paramètres "titre sur feuille", n° de détail, etc.
            var viewports = sheet.GetAllViewports()
                .Select(id => doc.GetElement(id) as Viewport)
                .Where(vp => vp != null)
                .ToList();

            Viewport primaryViewport = viewports.FirstOrDefault();
            View primaryView = primaryViewport != null
                ? doc.GetElement(primaryViewport.ViewId) as View
                : null;

            var sb = new StringBuilder();
            bool hasRealParamValue = false;

            for (int i = 0; i < rule.Count; i++)
            {
                var cell = rule[i];
                string value = string.Empty;

                // 1) Cellule liée à un paramètre : on essaie VRAIMENT de le lire
                if (cell.ParamId != null && cell.ParamId != ElementId.InvalidElementId)
                {
                    ElementId pid = cell.ParamId;

                    // Ordre : viewport -> vue -> feuille -> infos projet
                    if (primaryViewport != null)
                        value = ResolveParam(doc, primaryViewport, pid);

                    if (string.IsNullOrWhiteSpace(value) && primaryView != null)
                        value = ResolveParam(doc, primaryView, pid);

                    if (string.IsNullOrWhiteSpace(value))
                        value = ResolveParam(doc, sheet, pid);

                    if (string.IsNullOrWhiteSpace(value) && doc.ProjectInformation != null)
                        value = ResolveParam(doc, doc.ProjectInformation, pid);

                    if (!string.IsNullOrWhiteSpace(value))
                        hasRealParamValue = true;
                }

                // 2) Cellule "texte fixe" (pas de paramètre) → SampleValue
                if (string.IsNullOrWhiteSpace(value) &&
                    (cell.ParamId == null || cell.ParamId == ElementId.InvalidElementId) &&
                    !string.IsNullOrEmpty(cell.SampleValue))
                {
                    value = cell.SampleValue;
                }

                if (string.IsNullOrEmpty(value))
                    continue;

                if (!string.IsNullOrEmpty(cell.Prefix)) sb.Append(cell.Prefix);
                sb.Append(value);
                if (!string.IsNullOrEmpty(cell.Suffix)) sb.Append(cell.Suffix);
                if (!string.IsNullOrEmpty(cell.Separator) && i < rule.Count - 1)
                    sb.Append(cell.Separator);
            }

            // Si on n'a JAMAIS lu de vrai paramètre, on considère que la règle est inutilisable
            // → on renvoie "" pour déclencher le fallback CML_*
            if (!hasRealParamValue)
                return string.Empty;

            return sb.ToString();
        }

        /// <summary>
        /// Résout un ParamId de la règle PDF : BuiltInParameter ou ParameterElement.
        /// Essaie sur l’instance puis sur le type. Retourne AsString() ou AsValueString().
        /// </summary>
        private static string ResolveParam(Document doc, Element target, ElementId paramId)
        {
            if (target == null || paramId == null || paramId == ElementId.InvalidElementId)
                return string.Empty;

            // 1) – Cas BuiltInParameter (enum)
            try
            {
                var bip = (BuiltInParameter)paramId.GetIdValue();
                Parameter p = target.get_Parameter(bip);
                if (p == null)
                {
                    var type = doc.GetElement(target.GetTypeId()) as ElementType;
                    if (type != null) p = type.get_Parameter(bip);
                }
                if (p != null) return p.AsString() ?? p.AsValueString() ?? "";
            }
            catch
            {
                // pas un BIP valide → on tente ParameterElement
            }

            // 2) – Cas ParameterElement (paramètre partagé/projet)
            if (doc.GetElement(paramId) is ParameterElement pe)
            {
                Definition def = pe.GetDefinition();
                if (def != null)
                {
                    Parameter p = target.get_Parameter(def);
                    if (p == null)
                    {
                        var type = doc.GetElement(target.GetTypeId()) as ElementType;
                        if (type != null) p = type.get_Parameter(def);
                    }
                    if (p != null) return p.AsString() ?? p.AsValueString() ?? "";

                    // Dernier filet : Lookup par nom (selon def.Name)
                    var byName = target.LookupParameter(def.Name) ??
                                 (doc.GetElement(target.GetTypeId()) as ElementType)?
                                    .LookupParameter(def.Name);
                    if (byName != null) return byName.AsString() ?? byName.AsValueString() ?? "";
                }
            }

            return "";
        }

        // ----------- Fallback CML_* -----------
        private static string BuildNameFromCmlParams(ViewSheet sheet)
        {
            string P(string n) =>
                sheet.LookupParameter(n) is Parameter p && p.HasValue
                    ? (p.AsString() ?? "").Trim()
                    : "";

            var parts = new[]
            {
                P("CML_Projet"),
                P("CML_Phase"),
                P("CML_Emetteur"),
                P("CML_Lot"),
                P("CML_Nature"),
                P("Numéro de la feuille"),
                !string.IsNullOrEmpty(P("Révisions sur feuille"))
                    ? P("Révisions sur feuille")
                    : P("Révision actuelle"),
                sheet.Name
            }.Where(s => !string.IsNullOrEmpty(s)).ToArray();

            return string.Join("-", parts);
        }
    }
}
