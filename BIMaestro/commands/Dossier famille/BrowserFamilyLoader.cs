using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Runtime.CompilerServices;
using System.Windows.Interop;
using Autodesk.Revit.DB;
using Autodesk.Revit.UI;
using BIMaestro.Localization;

namespace Famille
{
    internal static class BrowserFamilyLoader
    {
        // false signifie une annulation explicite. Une erreur remonte au bilan de
        // la commande appelante, avec le nom du fichier et, si possible, du type.
        internal static bool TryLoad(UIApplication app, string path, bool overwrite, bool forPlacement,
            out FamilySymbol symbol, out bool loaded, FamilyConflictCheck check = null,
            string preferredType = null, bool tutorial = false)
        {
            symbol = null;
            loaded = false;
            if (!FamilyLibraryFiles.IsCandidate(path) || !File.Exists(path))
                throw new FileNotFoundException(UiLanguage.Get("ReloadFamilyHandler.InvalidFamilyPathOrFileNotFound"), path);

            check ??= FamilyConflictCheck.Prepare(app, new[] { path }, overwrite);
            if (check == null || !check.Allows(path)) return false;
            var doc = app.ActiveUIDocument.Document;
            string name = Path.GetFileNameWithoutExtension(path);
            FamilyTypeCatalog catalog;
            try { catalog = FamilyTypeCatalog.Read(path); }
            catch (InvalidDataException ex)
            {
                throw new InvalidDataException(UiLanguage.T(
                    "Catalogue de types illisible. Vérifiez l’en-tête et les lignes du fichier ",
                    "Invalid type catalog. Check the header and rows in ") + Path.ChangeExtension(path, ".txt"), ex);
            }

            var family = overwrite && catalog.Types.Count == 0 ? null : FindFamily(doc, name);
            IFamilyLoadOptions options = overwrite ? new FamilyLoadOptionOverwrite() : new FamilyLoadOptionKeep();
            if (catalog.Types.Count == 0)
            {
                // Une famille sans TXT peut contenir plusieurs symboles. S'il faut
                // l'importer pour les lire, annuler le groupe si le choix est annulé.
                bool load = overwrite || family == null;
                using var group = load && forPlacement
                    ? new TransactionGroup(doc, UiLanguage.T("Choisir un type de famille", "Choose a family type")) : null;
                group?.Start();
                if (load)
                {
                    using var tx = new Transaction(doc, UiLanguage.T("Charger la famille", "Load family"));
                    tx.Start();
                    loaded = doc.LoadFamily(path, options, out var fromFile);
                    family = fromFile ?? FindFamily(doc, name);
                    if (family == null)
                        throw new InvalidOperationException(UiLanguage.Format("ReloadFamilyHandler.UnableToFind0AfterReloading", name));
                    Commit(tx);
                }
                if (forPlacement)
                {
                    var embedded = Symbols(doc, family).ToDictionary(s => s.Name, StringComparer.OrdinalIgnoreCase);
                    if (embedded.Count == 0) throw MissingType();
                    if (tutorial || (embedded.Count == 1 && string.IsNullOrEmpty(preferredType)))
                        symbol = embedded.Values.First();
                    else
                    {
                        var selected = Choose(app, path, catalog, embedded, overwrite, true, preferredType);
                        if (selected == null)
                        {
                            group?.RollBack();
                            loaded = false;
                            return false;
                        }
                        symbol = embedded[selected[0]];
                    }
                }
                if (group != null && group.Assimilate() != TransactionStatus.Committed)
                    throw new InvalidOperationException(UiLanguage.T("Chargement annulé.", "Load cancelled."));
            }
            else
            {
                var existing = Symbols(doc, family).ToDictionary(s => s.Name, StringComparer.OrdinalIgnoreCase);
                var selected = Choose(app, path, catalog, existing, overwrite, forPlacement, preferredType);
                if (selected == null) return false;
                // Un échec annule tous les types de cette famille, sans toucher aux autres du lot.
                if (overwrite || selected.Any(n => !existing.ContainsKey(n)))
                {
                    using var tx = new Transaction(doc, UiLanguage.T("Charger les types", "Load family types"));
                    tx.Start();
                    foreach (string type in selected)
                    {
                        if (!overwrite && existing.ContainsKey(type)) continue;
                        try
                        {
                            bool changed = doc.LoadFamilySymbol(path, type, options, out var imported);
                            if (imported == null) existing.TryGetValue(type, out imported);
                            if (imported == null || !imported.IsValidObject)
                                imported = Symbols(doc, FindFamily(doc, name)).FirstOrDefault(s =>
                                    string.Equals(s.Name, type, StringComparison.OrdinalIgnoreCase));
                            if (imported == null || !string.Equals(imported.Name, type, StringComparison.OrdinalIgnoreCase))
                                throw new InvalidOperationException(UiLanguage.T(
                                    "Vérifiez les paramètres et les unités du catalogue.", "Check the catalog parameters and units."));
                            existing[type] = imported;
                            family = imported.Family;
                            loaded |= changed;
                        }
                        catch (Autodesk.Revit.Exceptions.OperationCanceledException) { return false; }
                        catch (Exception ex)
                        {
                            throw new InvalidOperationException(UiLanguage.T(
                                "Revit n’a pas pu charger le type « ", "Revit could not load type « ") + type +
                                " » (" + Path.GetFileNameWithoutExtension(path) + ".txt). " + ex.Message, ex);
                        }
                    }
                    Commit(tx);
                }

                // Revit peut remplacer des objets lors d'un rechargement. Retrouver
                // le type choisi par son nom exact, jamais le premier de la famille.
                if (forPlacement)
                {
                    symbol = existing[selected[0]];
                    if (!symbol.IsValidObject)
                        symbol = Symbols(doc, FindFamily(doc, name)).FirstOrDefault(s =>
                            string.Equals(s.Name, selected[0], StringComparison.OrdinalIgnoreCase));
                }
            }

            if (forPlacement && symbol == null) throw MissingType();
            if (loaded) check.Remember(path, family ?? symbol?.Family);
            return true;
        }

        private static InvalidOperationException MissingType() => new InvalidOperationException(UiLanguage.T(
            "Aucun type à placer. Vérifiez la famille et son éventuel catalogue de types.",
            "No type is available to place. Check the family and its type catalog, if any."));

        private static IReadOnlyList<string> Choose(UIApplication app, string path, FamilyTypeCatalog catalog,
            Dictionary<string, FamilySymbol> existing, bool overwrite, bool forPlacement, string preferredType)
        {
            // Seul un favori explicite est direct. Un ancien favori absent, renommé
            // ou ambigu impose un choix manuel, même s'il ne reste qu'un seul type.
            if (!string.IsNullOrEmpty(preferredType))
            {
                IEnumerable<string> names = catalog.Types.Count == 0
                    ? existing.Keys : catalog.Types.Select(row => row[0]);
                string exact = names.FirstOrDefault(n => string.Equals(n, preferredType, StringComparison.OrdinalIgnoreCase));
                if (exact != null && !catalog.IsAmbiguous(exact)) return new[] { exact };
            }
            string last = forPlacement ? LastType(app.ActiveUIDocument.Document, path) : null;
            var picker = new FamilyTypePicker(path, catalog,
                new HashSet<string>(existing.Keys, StringComparer.OrdinalIgnoreCase), overwrite, forPlacement, last, preferredType);
            if (FamilyBrowserCommand.MainWindowRef is { IsVisible: true } owner)
                picker.Owner = owner;
            else
                new WindowInteropHelper(picker).Owner = app.MainWindowHandle;
            return picker.ShowDialog() == true ? picker.SelectedNames : null;
        }

        private static Family FindFamily(Document doc, string name)
        {
            var matches = new FilteredElementCollector(doc).OfClass(typeof(Family)).Cast<Family>()
                .Where(f => string.Equals(f.Name, name, StringComparison.OrdinalIgnoreCase)).Take(2).ToList();
            if (matches.Count > 1)
                throw new InvalidOperationException(UiLanguage.T("Plusieurs familles du projet portent ce nom.",
                    "Several project families have this name."));
            return matches.FirstOrDefault();
        }

        private static IEnumerable<FamilySymbol> Symbols(Document doc, Family family) =>
            family == null ? Enumerable.Empty<FamilySymbol>() :
                family.GetFamilySymbolIds().Select(id => doc.GetElement(id)).OfType<FamilySymbol>();

        private static void Commit(Transaction tx)
        {
            if (tx.Commit() != TransactionStatus.Committed)
                throw new InvalidOperationException(UiLanguage.T(
                    "Revit n’a pas validé la transaction.", "Revit did not commit the transaction."));
        }

        // Les statistiques locales ne doivent pas faire échouer un chargement
        // déjà validé si le dossier de préférences est en lecture seule.
        internal static void RegisterUse(string path, bool recent = true)
        {
            try { FamilyUsageManager.RegisterUse(path); }
            catch (Exception ex) when (ex is IOException || ex is UnauthorizedAccessException ||
                                       ex is System.Security.SecurityException)
            {
                System.Diagnostics.Debug.WriteLine(ex);
            }
            if (recent) FamilyRecentManager.RegisterUse(path);
        }

        // Deux projets non enregistrés peuvent avoir le même titre. Ne pas leur
        // donner une clé persistante commune, ni retenir le document après fermeture.
        private static readonly ConditionalWeakTable<Document, Dictionary<string, string>> SessionTypes = new();

        private static string ProjectKey(Document doc)
        {
            try
            {
                if (doc.IsModelInCloud)
                {
                    using var modelPath = doc.GetCloudModelPath();
                    return "cloud:" + modelPath.GetProjectGUID() + "/" + modelPath.GetModelGUID();
                }
                if (doc.IsWorkshared && !doc.IsDetached)
                {
                    var central = doc.GetWorksharingCentralModelPath();
                    if (central != null) return "central:" + ModelPathUtils.ConvertModelPathToUserVisiblePath(central);
                }
                return doc.PathName;
            }
            catch (Exception ex) { System.Diagnostics.Debug.WriteLine(ex); return null; }
        }

        private static string LastType(Document doc, string path)
        {
            if (SessionTypes.TryGetValue(doc, out var cache) && cache.TryGetValue(path, out var type)) return type;
            string project = ProjectKey(doc);
            return string.IsNullOrEmpty(project) ? null : FamilyTypePreferences.Open().LastType(project, path);
        }

        internal static void Place(UIDocument uidoc, FamilySymbol symbol, string path = null)
        {
            if (!symbol.IsActive)
            {
                using var tx = new Transaction(uidoc.Document, UiLanguage.T("Activer le type", "Activate type"));
                tx.Start();
                symbol.Activate();
                Commit(tx);
            }
            uidoc.Selection.SetElementIds(new List<ElementId> { symbol.Id });
            uidoc.PostRequestForElementTypePlacement(symbol);
            if (!string.IsNullOrEmpty(path))
            {
                var doc = uidoc.Document;
                SessionTypes.GetValue(doc, _ => new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase))[path] = symbol.Name;
                string project = ProjectKey(doc);
                if (!string.IsNullOrEmpty(project)) FamilyTypePreferences.Open().Remember(project, path, symbol.Name);
            }
        }
    }
}
