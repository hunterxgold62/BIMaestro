using Autodesk.Revit.DB;
using Autodesk.Revit.UI;
using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Runtime.CompilerServices;
using static BIMaestro.Localization.UiLanguage;
using static Famille.FamilyLibraryDiagnostics;

namespace Famille
{
    // Appelé sur le thread Revit avant toute transaction, une fois pour un lot.
    internal sealed class FamilyConflictCheck
    {
        private sealed class Origin
        {
            internal Guid Version;
            internal string LoadedFrom;
            internal string AcceptedReuse;
        }

        // L'API ne fournit pas le chemin RFA d'origine d'une famille du projet.
        // On ne conserve que les chargements observés dans le document ouvert.
        private static readonly ConditionalWeakTable<Document, Dictionary<string, Origin>> Origins = new();
        private readonly Dictionary<string, Origin> _origins;
        private readonly HashSet<string> _allowed;

        private FamilyConflictCheck(Document doc, IEnumerable<string> paths)
        {
            _origins = Origins.GetOrCreateValue(doc);
            _allowed = new HashSet<string>(paths.Where(FamilyLibraryFiles.IsCandidate), StringComparer.OrdinalIgnoreCase);
        }

        internal bool Allows(string path) => _allowed.Contains(path);

        internal void Remember(string path, Family family)
        {
            if (family == null || !family.IsValidObject || !Allows(path)) return;
            _origins[family.UniqueId] = new Origin { LoadedFrom = path, Version = family.VersionGuid };
        }

        internal static FamilyConflictCheck Prepare(UIApplication app, IEnumerable<string> paths, bool overwrite)
        {
            var doc = app?.ActiveUIDocument?.Document;
            if (doc == null) return null;
            var check = new FamilyConflictCheck(doc, paths);
            if (check._allowed.Count == 0) return check;

            var selected = check._allowed.ToLookup(p => Path.GetFileNameWithoutExtension(p), StringComparer.OrdinalIgnoreCase);
            var project = new FilteredElementCollector(doc).OfClass(typeof(Family)).Cast<Family>()
                .Where(f => selected.Contains(f.Name)).ToLookup(f => f.Name, StringComparer.OrdinalIgnoreCase);
            if (project.Count == 0 && selected.Count == check._allowed.Count) return check;

            var index = FamilyBrowserCommand.MainWindowRef?.LibraryIndex;
            var candidates = (index?.GetAll() ?? Enumerable.Empty<FamilyIndexService.Entry>())
                .Where(e => selected.Contains(e.Name)).ToLookup(e => e.Name, StringComparer.OrdinalIgnoreCase);
            var warnings = new List<string>();
            var blocked = new List<string>();
            var confirmations = new List<Action>();
            foreach (var group in selected)
            {
                string name = group.Key;
                string path = group.First();
                var matches = project[name];
                var family = matches.FirstOrDefault();
                string category = family?.FamilyCategory?.Name;
                var file = candidates[name].FirstOrDefault(e => SamePath(path, e.Path));
                var other = candidates[name].FirstOrDefault(e => !SamePath(path, e.Path));
                Origin origin = null;
                if (family != null && (!check._origins.TryGetValue(family.UniqueId, out origin) ||
                                        origin.Version != family.VersionGuid))
                    check._origins[family.UniqueId] = origin = new Origin { Version = family.VersionGuid };

                var risk = CheckConflict(group.Count(), matches.Count(), path, origin?.LoadedFrom,
                    file?.FileCategory, category, other != null);
                if (risk == Conflict.None) continue;

                if (risk == Conflict.Batch)
                {
                    blocked.Add(name + Environment.NewLine + string.Join(Environment.NewLine, group));
                    continue;
                }
                if (risk == Conflict.Project)
                {
                    blocked.Add(name + " — " + string.Join(", ", matches.Select(f => f.FamilyCategory?.Name)));
                    continue;
                }

                // L'utilisateur a explicitement choisi de réutiliser cette version
                // pour ce chemin. Ce choix n'autorise jamais un écrasement futur.
                if (!overwrite && SamePath(origin.AcceptedReuse, path)) continue;
                var details = new List<string>
                {
                    T("Fichier choisi", "Selected file") + Category(file?.FileCategory) + " — " + path,
                    T("Dans le projet", "In the project") + Category(category) + " — " +
                        (origin.LoadedFrom ?? T("fichier d’origine inconnu", "source file unknown"))
                };
                if (other != null && !SamePath(other.Path, origin.LoadedFrom))
                    details.Add(T("Autre fichier", "Other file") + Category(other.FileCategory) + " — " + other.Path);
                warnings.Add(string.Join(Environment.NewLine, details));
                if (!overwrite) confirmations.Add(() => origin.AcceptedReuse = path);
            }

            string title = T("Familles homonymes", "Families with the same name");
            if (blocked.Count > 0)
            {
                new TaskDialog(title)
                {
                    MainInstruction = T("Plusieurs familles portent le même nom dans la sélection ou le projet.",
                                        "Several families share a name in the selection or project."),
                    MainContent = T("Aucun fichier chargé. Gardez un seul fichier par nom dans votre sélection ou renommez les familles concernées dans le projet.",
                                    "Nothing loaded. Keep one file per name in the selection or rename the affected project families.") +
                                  Environment.NewLine + Environment.NewLine + blocked[0],
                    ExpandedContent = string.Join(Environment.NewLine + Environment.NewLine, blocked.Skip(1)),
                    CommonButtons = TaskDialogCommonButtons.Close
                }.Show();
                return null;
            }
            if (warnings.Count == 0) return check;

            var dialog = new TaskDialog(title)
            {
                MainInstruction = overwrite
                    ? T("Le rechargement peut remplacer un autre modèle et ses paramètres.", "Reloading may replace another model and its parameters.")
                    : T("Une famille du projet porte déjà ce nom.", "A project family already has this name."),
                MainContent = warnings[0] + Environment.NewLine + Environment.NewLine +
                    (overwrite
                        ? T("Vérifiez le fabricant et le dossier avant de continuer.", "Check the manufacturer and folder before continuing.")
                        : T("Revit réutilisera les types déjà chargés. Pour changer de modèle, annulez et choisissez Recharger.",
                            "Revit will reuse existing types. To switch models, cancel and choose Reload.")),
                ExpandedContent = string.Join(Environment.NewLine + Environment.NewLine, warnings.Skip(1)),
                CommonButtons = TaskDialogCommonButtons.Cancel,
                DefaultButton = TaskDialogResult.Cancel
            };
            dialog.AddCommandLink(TaskDialogCommandLinkId.CommandLink1, overwrite
                ? T("Confirmer le rechargement", "Confirm reload") + " (" + warnings.Count + ")"
                : T("Réutiliser la famille du projet pour ce fichier", "Use the project family for this file"));
            if (dialog.Show() != TaskDialogResult.CommandLink1) return null;
            foreach (var remember in confirmations) remember();
            return check;
        }

        private static string Category(string value) => string.IsNullOrWhiteSpace(value) ? "" : " (" + value + ")";
        private static bool SamePath(string a, string b) => string.Equals(a, b, StringComparison.OrdinalIgnoreCase);
    }
}
