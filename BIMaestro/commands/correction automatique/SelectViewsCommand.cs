using System;
using System.Collections.Generic;
using System.Linq;
using System.Threading.Tasks;
using Autodesk.Revit.Attributes;
using Autodesk.Revit.DB;
using Autodesk.Revit.UI;
using Licensing;
using BIMaestro.Localization;

namespace ScanTextRevit
{
    [Transaction(TransactionMode.Manual)]
    public class SelectViewsCommand : BaseTrackedCommand
    {
        protected override string ButtonId => "SelectViewsCommand";

        protected override Result OnExecute(ExternalCommandData data, ref string message, ElementSet elements)
        {
            var commandData = data;
            UIApplication uiApp = commandData.Application;
            Document doc = uiApp.ActiveUIDocument.Document;

            // Récupère le JWT de licence pour les appels IA
            string jwt = BIMaestroApp.LicenseJwt;

            // Mode « sélection » : des textes / étiquettes sont déjà sélectionnés → on ne relit qu'eux
            // (remplace l'ancien bouton « Corr. IA »). Sinon, choix des vues et feuilles.
            UIDocument uiDoc = uiApp.ActiveUIDocument;
            ICollection<ElementId> preselection = uiDoc.Selection.GetElementIds();
            if (preselection != null && preselection.Count > 0)
            {
                var selectionResults = new ScanService().ScanSelectedAnnotations(doc, uiDoc.ActiveView, preselection);
                if (selectionResults.Count > 0)
                {
                    StartAnalysis(uiApp, jwt, selectionResults);
                    return Result.Succeeded;
                }
            }

            // 1) Récupération de toutes les vues (hors feuilles) et toutes les feuilles
            var allViews = new FilteredElementCollector(doc)
                .OfClass(typeof(View))
                .Cast<View>()
                .Where(v => !v.IsTemplate && !(v is ViewSheet))
                .OrderBy(v => v.ViewType)
                .ThenBy(v => v.Name)
                .ToList();

            var allSheets = new FilteredElementCollector(doc)
                .OfClass(typeof(ViewSheet))
                .Cast<ViewSheet>()
                .OrderBy(s => s.SheetNumber)
                .ToList();

            // 2) Affichage de la fenêtre de sélection
            SelectViewsWindow wpf = new SelectViewsWindow(allViews, allSheets, doc);
            var helper = new System.Windows.Interop.WindowInteropHelper(wpf);
            helper.Owner = System.Diagnostics.Process.GetCurrentProcess().MainWindowHandle;
            bool? dialogResult = wpf.ShowDialog();
            if (dialogResult != true)
                return Result.Cancelled;

            // 3) Récupération de la sélection
            List<ElementId> selectedIds = wpf.GetSelectedElementIds();
            if (selectedIds.Count == 0)
            {
                TaskDialog.Show("Info", UiLanguage.Get("SelectViewsCommand.NoViewOrSheetWasSelected"));
                return Result.Cancelled;
            }

            // ------------------------------
            //    ÉTAPE-CLÉ : DÉDUPLICATION
            // ------------------------------
            // Si l'utilisateur a sélectionné une feuille + la vue indépendante correspondante,
            // on retire la vue indépendante pour éviter un double scan.
            var placedViewIdsOnSelectedSheets = new HashSet<ElementId>();

            // 3.1) Parcourir chaque feuille sélectionnée pour récupérer les vues placées
            foreach (ElementId sheetId in selectedIds.ToList())
            {
                var sheet = doc.GetElement(sheetId) as ViewSheet;
                if (sheet != null)
                {
                    // Récupère les vues placées sur cette feuille
                    var vports = new FilteredElementCollector(doc, sheet.Id)
                        .OfClass(typeof(Viewport))
                        .Cast<Viewport>()
                        .ToList();

                    foreach (var vp in vports)
                    {
                        placedViewIdsOnSelectedSheets.Add(vp.ViewId);
                    }
                }
            }

            // 3.2) Retirer de la sélection toutes les vues indépendantes qui se trouvent déjà sur une feuille sélectionnée
            selectedIds.RemoveAll(id => placedViewIdsOnSelectedSheets.Contains(id));

            // S'il ne reste plus rien après la déduplication
            if (selectedIds.Count == 0)
            {
                TaskDialog.Show("Info", UiLanguage.Get("SelectViewsCommand.AfterRemovingDuplicatesNoViewOrSheetRemains"));
                return Result.Cancelled;
            }

            // 4) Lancement du scan
            ScanService service = new ScanService();
            var scanResults = service.ScanSelectedViewsAndSheets(doc, selectedIds);
            if (scanResults.Count == 0 || !scanResults.Any(kvp => kvp.Value != null && kvp.Value.Count > 0))
            {
                TaskDialog.Show("Info", UiLanguage.Get("SelectViewsCommand.NoTextWasFound"));
                return Result.Cancelled;
            }

            StartAnalysis(uiApp, jwt, scanResults);
            return Result.Succeeded;
        }

        private static void StartAnalysis(UIApplication uiApp, string jwt, Dictionary<string, List<ScannedTextItem>> scanResults)
        {
            // 5) Affichage de la fenêtre de résultat
            CorrectionResultWindow resultWindow = new CorrectionResultWindow(uiApp.ActiveUIDocument, jwt);
            var helper2 = new System.Windows.Interop.WindowInteropHelper(resultWindow);
            helper2.Owner = System.Diagnostics.Process.GetCurrentProcess().MainWindowHandle;
            resultWindow.Show();

            // 6) Configuration du AiGrammarChecker et abonnements
            AiGrammarChecker grammarChecker = new AiGrammarChecker(jwt);
            grammarChecker.ChunkProcessed += (key, partialCorrections) =>
            {
                resultWindow.Dispatcher.Invoke(() =>
                {
                    resultWindow.AddPartialResults(key, partialCorrections);
                });
            };
            grammarChecker.ProgressUpdated += (percent) =>
            {
                resultWindow.Dispatcher.Invoke(() =>
                {
                    resultWindow.UpdateProgressBar(percent);
                });
            };
            grammarChecker.OnAllChunksCompleted += () =>
            {
                resultWindow.Dispatcher.Invoke(() =>
                {
                    resultWindow.OnAllChunksCompleted();
                });
            };

            // 7) Traitement asynchrone
            Task.Run(async () =>
            {
                try
                {
                    var finalResults = await grammarChecker.CheckGrammarInChunksAsync(scanResults);
                }
                catch (Exception ex)
                {
                    resultWindow.Dispatcher.Invoke(() =>
                    {
                        resultWindow.AddPartialResults("Analyse IA", new List<CorrectionItem>
                        {
                            new CorrectionItem
                            {
                                LineNumber = 0,
                                OriginalText = "Analyse interrompue",
                                CorrectedText = "Erreur pendant l'analyse IA",
                                Explanation = ex.Message,
                                Category = "Erreur"
                            }
                        });
                        resultWindow.OnAllChunksCompleted();
                    });
                }
            });
        }
    }
}
