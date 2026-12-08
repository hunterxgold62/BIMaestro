using System;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Text;
using System.Text.RegularExpressions;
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

            var sheets = sheetSet.Views.OfType<ViewSheet>().ToList();
            if (sheets.Count == 0)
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
                ExportAssembled(sheetSet, sheets, exportDir, options);
                Close();
                return;
            }

            var pdfRule = TryGetActivePdfNamingRule(_doc);

            var sw = Stopwatch.StartNew();
            int exported = 0;
            foreach (var vs in sheets)
            {
                string nameFromPdf = pdfRule != null
                    ? BuildNameFromPdfRule(_doc, vs, pdfRule)
                    : null;

                string candidate = !string.IsNullOrWhiteSpace(nameFromPdf)
                    ? nameFromPdf
                    : BuildNameFromCmlParams(vs); // fallback CML_*

                candidate = SanitizeFileName(candidate);
                string unique = EnsureUnique(exportDir, candidate, "dwg");

                bool success = TryExport(vs, exportDir, unique, options);
                if (!success)
                {
                    string fallback = EnsureUnique(
                        exportDir,
                        SanitizeFileName(vs.SheetNumber),
                        "dwg");

                    success = TryExport(vs, exportDir, fallback, options);
                }
                if (success) exported++;
            }
            sw.Stop();
            OperationCounts = new Dictionary<string, int> { ["files_exported"] = exported,
                ["sheets_exported"] = exported, ["items_failed"] = sheets.Count - exported };

            MessageBox.Show(
                UiLanguage.Format("ExportSheetsWindow.xaml.Exported01SheetsIn2MmSs", (object)exported, (object)sheets.Count, (object)sw.Elapsed),
                UiLanguage.Get("ExportSheetsWindow.xaml.Complete"), MessageBoxButton.OK, MessageBoxImage.Information);

            Close();
        }

        /// <summary>
        /// Exporte les feuilles dans un dossier temporaire puis les assemble côte à côte dans un
        /// seul DWG nommé d'après le jeu de feuilles, avec AutoCAD en arrière-plan.
        /// </summary>
        private void ExportAssembled(ViewSheetSet sheetSet, List<ViewSheet> sheets, string exportDir, DWGExportOptions options)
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
            var previousCursor = System.Windows.Input.Mouse.OverrideCursor;
            System.Windows.Input.Mouse.OverrideCursor = System.Windows.Input.Cursors.Wait;

            try
            {
                var inputs = new List<DwgSheetAssembler.SheetInput>();
                int n = 0;
                foreach (var vs in sheets)
                {
                    n++;
                    string name = n.ToString("000");
                    if (!TryExport(vs, sourceDir, name, options)) continue;
                    inputs.Add(new DwgSheetAssembler.SheetInput
                    {
                        DwgPath = Path.Combine(sourceDir, name + ".dwg"),
                        Label = $"{vs.SheetNumber} - {vs.Name}",
                        LayoutName = vs.SheetNumber,
                        Frame = GetTitleBlockFrameMeters(vs)
                    });
                }

                int failed = sheets.Count - inputs.Count;
                if (inputs.Count == 0)
                {
                    MessageBox.Show(UiLanguage.Get("ExportSheetsWindow.xaml.ThisSetContainsNoSheetsToExport"), UiLanguage.Get("ExportSheetsWindow.xaml.Error"),
                        MessageBoxButton.OK, MessageBoxImage.Warning);
                    return;
                }

                string outName = EnsureUnique(exportDir, SanitizeFileName(sheetSet.Name), "dwg");
                string outPath = Path.Combine(exportDir, outName + ".dwg");
                var result = new DwgSheetAssembler(accore).Assemble(inputs, outPath);
                sw.Stop();

                OperationCounts = new Dictionary<string, int>
                {
                    ["files_exported"] = result.Success ? 1 : 0,
                    ["sheets_exported"] = result.Success ? inputs.Count : 0,
                    ["items_failed"] = result.Success ? failed : sheets.Count
                };

                System.Windows.Input.Mouse.OverrideCursor = previousCursor;
                if (!result.Success)
                {
                    MessageBox.Show(UiLanguage.Format("ExportSheetsWindow.xaml.AssemblyFailed01", (object)result.Error, (object)(result.WorkDirectory ?? "")),
                        UiLanguage.Get("ExportSheetsWindow.xaml.Error"), MessageBoxButton.OK, MessageBoxImage.Error);
                    return;
                }

                string message = UiLanguage.Format("ExportSheetsWindow.xaml.Assembled012", (object)inputs.Count, (object)outPath, (object)sw.Elapsed);
                if (result.ImageDirectory != null)
                    message += "\n\n" + UiLanguage.Format("ExportSheetsWindow.xaml.AssemblyImages0", (object)Path.GetFileName(result.ImageDirectory));
                if (failed > 0)
                    message += "\n\n" + UiLanguage.Format("ExportSheetsWindow.xaml.AssemblySkipped0", (object)failed);
                if (result.Warnings.Count > 0)
                    message += "\n\n" + string.Join("\n", result.Warnings.Distinct());
                MessageBox.Show(message, UiLanguage.Get("ExportSheetsWindow.xaml.Complete"), MessageBoxButton.OK, MessageBoxImage.Information);
            }
            finally
            {
                System.Windows.Input.Mouse.OverrideCursor = previousCursor;
                try { Directory.Delete(sourceDir, true); } catch { }
            }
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

        private bool TryExport(ViewSheet vs, string dir, string nameNoExt, DWGExportOptions options)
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
