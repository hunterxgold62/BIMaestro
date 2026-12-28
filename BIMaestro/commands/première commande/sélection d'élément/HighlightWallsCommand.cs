using Autodesk.Revit.Attributes;
using Autodesk.Revit.DB;
using Autodesk.Revit.UI;
using System;
using System.Collections.Generic;
using System.Linq;
using BIMaestro.Localization;
#if REVIT2025_OR_GREATER || REVIT2024
using BIMaestro.VideoGames;
#endif
using Licensing;

namespace Visualisation
{
    [Transaction(TransactionMode.ReadOnly)]
    public class HighlightElementsByCategoriesCommand : BaseTrackedCommand
    {
        protected override string ButtonId => "HighlightElementsByCategoriesCommand";

        protected override Result OnExecute(ExternalCommandData data, ref string message, ElementSet elements)
        {
            UIDocument uidoc = data.Application.ActiveUIDocument;
            Document doc = uidoc.Document;
            var selIds = uidoc.Selection.GetElementIds();
            if (selIds.Count == 0)
            {
                TaskDialog.Show(UiLanguage.Get("HighlightWallsCommand.Selection"), UiLanguage.Get("HighlightWallsCommand.SelectAtLeastOneElement"));
                return Result.Cancelled;
            }

            var categories = new HashSet<ElementId>();
            bool selectionContainsTag = false;
            var scopes = new HashSet<string>(StringComparer.Ordinal);
            var selectedFamilies = new HashSet<string>(StringComparer.CurrentCultureIgnoreCase);
            foreach (var id in selIds)
            {
                var element = doc.GetElement(id);
                var imported = ImportedFamily(doc, element);
                if (imported.HasValue)
                {
                    scopes.Add(imported.Value.Scope);
                    selectedFamilies.Add(imported.Value.Family);
                    continue;
                }
                if (element is IndependentTag) selectionContainsTag = true;
                if (element?.Category != null) categories.Add(element.Category.Id);
            }

            // Une seule description par occurrence pour l'arbre, le filtrage et le bilan.
            var candidates = new List<(ElementId Id, string Family, string FullName, bool InView)>();
            void Collect(ElementFilter filter, Func<Element, (string Family, string Type)?> describe)
            {
                using var view = new FilteredElementCollector(doc, uidoc.ActiveView.Id);
                using var model = new FilteredElementCollector(doc);
                var visible = new HashSet<ElementId>(view.WhereElementIsNotElementType().WherePasses(filter).ToElementIds());
                foreach (var element in model.WhereElementIsNotElementType().WherePasses(filter))
                {
                    var description = describe(element);
                    if (!description.HasValue) continue;
                    var (family, type) = description.Value;
                    var id = element.Id;
                    candidates.Add((id, family, FullName(family, type), visible.Contains(id)));
                }
            }

            if (categories.Count > 0)
            {
                using var filter = new ElementMulticategoryFilter(categories.ToList());
                Collect(filter, element =>
                {
                    // Ne pas compter à la fois un groupe d'arbres et ses membres.
                    if (scopes.Count > 0 && ImportedFamily(doc, element).HasValue) return null;
                    return NativeFamily(doc, element);
                });
            }

            var uncheckedFamilies = new HashSet<string>(StringComparer.CurrentCultureIgnoreCase);
            if (scopes.Count > 0)
            {
                using var filter = new ElementClassFilter(typeof(DirectShape));
                Collect(filter, element =>
                {
                    var imported = ImportedFamily(doc, element);
                    if (!imported.HasValue) return null;
                    var (scope, family, type) = imported.Value;
                    if (!scopes.Contains(scope)) return null;
                    // Montrer les autres calques de la même scène sans les cocher d'office.
                    if (!selectedFamilies.Contains(family)) uncheckedFamilies.Add(family);
                    return (family, type);
                });
            }

            if (candidates.Count == 0)
            {
                TaskDialog.Show(UiLanguage.Get("HighlightWallsCommand.Selection"),
                    UiLanguage.T("Aucun élément compatible avec cette sélection.", "No matching elements for this selection."));
                return Result.Cancelled;
            }

            var win = new FamilySelectionWindow(
                candidates.Where(c => c.InView).Select(c => c.FullName),
                candidates.Select(c => c.FullName), uncheckedFamilies);
            if (win.ShowDialog() != true) return Result.Cancelled;

            bool entireModel = win.ScopeEntireModel;
            var comparer = StringComparer.CurrentCultureIgnoreCase;
            var parents = new HashSet<string>(win.SelectedParentFamilies, comparer);
            var subs = new HashSet<string>(win.SelectedSubFamilies, comparer);
            var excluded = new HashSet<string>(win.ExcludedSubFamilies, comparer);
            var finalSel = new HashSet<ElementId>();
            var famCount = new Dictionary<string, int>(comparer);

            void IncludeIfSelected(ElementId id, string family, string fullName)
            {
                bool selected = parents.Contains(family) ? !excluded.Contains(fullName) : subs.Contains(fullName);
                if (!selected || !finalSel.Add(id)) return;
                famCount.TryGetValue(family, out int count);
                famCount[family] = count + 1;
            }

            foreach (var candidate in candidates)
            {
                if (entireModel || candidate.InView)
                    IncludeIfSelected(candidate.Id, candidate.Family, candidate.FullName);
            }

            // Conserver la recherche des étiquettes de même famille dans les autres catégories.
            if (selectionContainsTag)
            {
                using var tags = entireModel
                    ? new FilteredElementCollector(doc)
                    : new FilteredElementCollector(doc, uidoc.ActiveView.Id);
                foreach (var tag in tags.OfClass(typeof(IndependentTag)).WhereElementIsNotElementType())
                {
                    if (tag.Category == null || categories.Contains(tag.Category.Id)) continue;
                    var description = NativeFamily(doc, tag);
                    if (!description.HasValue) continue;
                    var (family, type) = description.Value;
                    IncludeIfSelected(tag.Id, family, FullName(family, type));
                }
            }

            uidoc.Selection.SetElementIds(finalSel);
            string msg = UiLanguage.Get("HighlightWallsCommand.Scope") +
                         (entireModel ? UiLanguage.Get("HighlightWallsCommand.EntireModel") : UiLanguage.Get("HighlightWallsCommand.ActiveView")) + "\n" +
                         UiLanguage.Get("HighlightWallsCommand.TotalNumberOfSelectedElements") + finalSel.Count + "\n\n";
            msg += UiLanguage.Get("HighlightWallsCommand.NumberOfElementsByFamily");
            foreach (var kv in famCount.OrderBy(k => k.Key, comparer))
                msg += $"- {kv.Value} × {kv.Key}\n";

            TaskDialog.Show(UiLanguage.Get("HighlightWallsCommand.MyPluginSelection"), msg);
            return Result.Succeeded;
        }

        // La portée détermine ce qui est proposé. La famille détermine les cases
        // précochées. Les identifiants de lot ou d'occurrence ne sont pas des types.
        private static (string Scope, string Family, string Type)? ImportedFamily(Document doc, Element element)
        {
#if REVIT2025_OR_GREATER || REVIT2024
            // Revit peut renvoyer le groupe entier au premier clic sur un arbre.
            if (element is Group group && GameSiteImport.TreeGroupPublication(group) is Guid grove)
                return SiteFamily(grove, "tree", "");
#endif
            if (!(element is DirectShape shape)) return null;
            string app = shape.ApplicationId ?? "";
            string data = shape.ApplicationDataId ?? "";
            if (app == "BIMaestro.WebSite" || app == "BIMaestro.WebReservations")
            {
                int separator = data.IndexOf('|');
                if (separator > 0 && Guid.TryParse(data.Substring(0, separator), out var publication))
                {
                    string id = data.Substring(separator + 1);
                    if (!string.IsNullOrWhiteSpace(id))
                    {
                        if (app == "BIMaestro.WebReservations")
                            return SiteFamily(publication, "reservations", "");

                        string layer = id.StartsWith("tree|", StringComparison.Ordinal) ? "tree" :
                            id.StartsWith("ground|", StringComparison.Ordinal) ? "ground" :
                            id.StartsWith("civil|", StringComparison.Ordinal) ? "civil" : "building";
                        return SiteFamily(publication, layer, WithoutPrefix(shape.Name, "BIMaestro · "));
                    }
                }
            }

            // Une seule scène de chaque sorte par projet. Le nom du calque est
            // commun à tous les lots, y compris les traits et les maillages découpés.
            if (app == "BIMaestro.Atelier" && data.StartsWith("atelier|", StringComparison.Ordinal))
                return (app, ShapeLabel(shape, "BIMaestro · Atelier"), "");
            if (app == "BIMaestro.Giration" && data.StartsWith("giration|", StringComparison.Ordinal))
                return (app, ShapeLabel(shape, "BIMaestro · Giration"), "");

            // Conserver les familles typées. Pour les autres formes, séparer
            // les applications et les catégories, même si les noms se ressemblent.
            if (NativeFamily(doc, shape).HasValue || shape.Category == null) return null;
            string category = shape.Category.Name;
            string origin = string.IsNullOrWhiteSpace(app) ? "DirectShape" : app;
            return ($"shape|{shape.Category.Id}|{app}", ShapeLabel(shape, $"{category} · {origin}"), "");
        }

        private static (string Scope, string Family, string Type) SiteFamily(Guid publication, string layer, string type)
        {
            string label = layer switch
            {
                "tree" => UiLanguage.T("Arbres", "Trees"),
                "ground" => UiLanguage.T("Sols", "Ground"),
                "civil" => UiLanguage.T("Ouvrages", "Structures"),
                "reservations" => UiLanguage.T("Réservations", "Openings"),
                _ => UiLanguage.T("Bâtiments", "Buildings")
            };
            string origin = layer == "reservations" ? "BIMaestro" : "Site BIMaestro";
            return ($"{layer}|{publication:D}", $"{origin} · {label} · {publication.ToString("N").Substring(0, 8)}", type);
        }

        private static string ShapeLabel(DirectShape shape, string prefix)
        {
            string name = WithoutPrefix(shape.Name, prefix + " · ");
            if (name.Length == 0) name = UiLanguage.T("Sans nom", "Unnamed");
            // Le deux-points est le séparateur famille/type de la fenêtre.
            return $"{prefix} · {name}".Replace(':', '∶');
        }

        private static string WithoutPrefix(string name, string prefix)
        {
            name = name?.Trim() ?? "";
            return name.StartsWith(prefix, StringComparison.Ordinal) ? name.Substring(prefix.Length).Trim() : name;
        }

        private static (string Family, string Type)? NativeFamily(Document doc, Element element)
        {
            if (!(doc.GetElement(element.GetTypeId()) is ElementType type)) return null;
            string family = type.FamilyName?.Trim();
            if (string.IsNullOrEmpty(family)) return null;
            return (family, type.Name?.Trim() ?? "");
        }

        private static string FullName(string family, string type) =>
            string.IsNullOrEmpty(type) ? family : $"{family} : {type}";
    }
}
