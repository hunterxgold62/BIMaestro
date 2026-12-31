using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using Autodesk.Revit.UI;
using BIMaestro.Localization;

namespace Famille
{
    public class ReloadFamilyHandler : IExternalEventHandler
    {
        public string FamilyPath { get; set; }
        internal string PreferredType { get; set; }
        public List<string> FamilyPaths { get; set; } = new List<string>();

        public void Execute(UIApplication uiapp)
        {
            var paths = FamilyPaths?.Where(p => !string.IsNullOrWhiteSpace(p)).ToList() ?? new List<string>();
            if (paths.Count == 0 && !string.IsNullOrWhiteSpace(FamilyPath)) paths.Add(FamilyPath);
            LoadBatch(uiapp, paths, collection: false, PreferredType);
        }

        // Les deux commandes remplacent les valeurs de type. Seul un rechargement
        // individuel lance le placement, jamais le chargement d'une collection.
        internal static void LoadBatch(UIApplication app, IEnumerable<string> paths, bool collection, string preferredType = null)
        {
            var uidoc = app?.ActiveUIDocument;
            if (uidoc == null) return;
            string title = collection ? "Collections" : UiLanguage.Get("ReloadFamilyHandler.BIMaestroReload");
            var targets = (paths ?? Enumerable.Empty<string>()).Distinct(StringComparer.OrdinalIgnoreCase).ToList();
            if (targets.Count == 0)
            {
                TaskDialog.Show(title, UiLanguage.Get("ReloadFamilyHandler.InvalidFamilyPathOrFileNotFound"));
                return;
            }

            FamilyConflictCheck check;
            try { check = FamilyConflictCheck.Prepare(app, targets, overwrite: true); }
            catch (Exception ex) { TaskDialog.Show(title, ex.Message); return; }
            if (check == null) return;

            bool single = !collection && targets.Count == 1;
            int changed = 0, unchanged = 0, failed = 0;
            string firstError = null;
            foreach (string path in targets)
            {
                try
                {
                    if (!BrowserFamilyLoader.TryLoad(app, path, overwrite: true, forPlacement: single,
                            out var symbol, out bool loaded, check, single ? preferredType : null)) break;

                    if (loaded) changed++;
                    else unchanged++;
                    if (!collection || loaded) BrowserFamilyLoader.RegisterUse(path, recent: !collection);

                    if (single)
                    {
                        string message = loaded
                            ? UiLanguage.T("Famille rechargée.", "Family reloaded.")
                            : UiLanguage.T("Revit ne signale aucune modification.", "Revit reports no changes.");
                        TaskDialog.Show(title, Path.GetFileName(path) + Environment.NewLine + message);
                        BrowserFamilyLoader.Place(uidoc, symbol, path);
                    }
                }
                catch (Autodesk.Revit.Exceptions.OperationCanceledException) { break; }
                catch (Exception ex)
                {
                    failed++;
                    firstError ??= path + Environment.NewLine + ex.Message;
                }
            }

            Licensing.OperationTelemetry.Track("FamilyBrowserCommand", "Navigateur de familles",
                collection ? "load_collection" : "reload_families", false,
                new Dictionary<string, int> { [collection ? "families_loaded" : "families_reloaded"] = changed,
                    ["families_unchanged"] = unchanged, ["items_failed"] = failed });
            if (single)
            {
                if (firstError != null)
                    TaskDialog.Show(UiLanguage.Get("ReloadFamilyHandler.BIMaestroReloadError"), firstError);
                return;
            }

            string summary = UiLanguage.Format("LoadCollectionHandler.FamiliesLoaded0UnchangedFamilies1Failures2",
                changed, unchanged, failed);
            int skipped = targets.Count - changed - unchanged - failed;
            if (skipped > 0)
                summary += Environment.NewLine + UiLanguage.T("Traitement interrompu. Familles restantes", "Stopped. Families remaining") + " (" + skipped + ").";
            if (firstError != null)
                summary += UiLanguage.Format("ReloadFamilyHandler.FirstErrorDetail0", firstError);
            TaskDialog.Show(title, summary);
        }

        public string GetName() => "ReloadFamilyHandler";
    }
}
