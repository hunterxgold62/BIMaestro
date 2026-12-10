using Autodesk.Revit.DB;
using System;
using System.Collections.Generic;
using System.Linq;

namespace BIMaestro.Codex
{
    /// <summary>
    /// Plan d'une représentation simplifiée au niveau de détail Faible : une boîte
    /// d'encombrement visible seulement en Faible, les pièces détaillées masquées en Faible.
    /// Appliqué par défaut aux familles créées, sauf si la description règle déjà
    /// elle-même les niveaux de détail de ses composants.
    /// </summary>
    internal sealed class CoarseEnvelope
    {
        internal const string ElementName = "Représentation simplifiée (Faible)";
        internal readonly LengthExpression[] Min = new LengthExpression[3], Max = new LengthExpression[3];
        internal string Material, SkipReason;
        internal readonly HashSet<string> Hidden = new HashSet<string>();
        internal readonly List<string> Notes = new List<string>();
        internal bool Applies => SkipReason == null;
        internal object Report() => Applies
            ? (object)new { applied = true, element = ElementName, coarse_only = true, hidden_in_coarse = Hidden.OrderBy(n => n).ToArray(), notes = Notes.ToArray(),
                rule = "En Faible : boîte d'encombrement seule. En Moyen et Fin : géométrie détaillée." }
            : new { applied = false, reason = SkipReason };
    }

    internal static class CodexCoarseRepresentation
    {
        private const double Tolerance = 0.5; // mm

        internal static CoarseEnvelope Skip(string reason) => new CoarseEnvelope { SkipReason = reason };

        /// <summary>Calcule le plan à partir de la description paramétrique, avant toute construction.</summary>
        internal static CoarseEnvelope Plan(CodexParametricDesign design)
        {
            bool explicitDisplay(FamilyDisplaySpec d) => !(d.Coarse && d.Medium && d.Fine);
            if (design.Registry?.Displays.Any(explicitDisplay) == true ||
                design.Arrays.Any(a => a.Grid != null && a.Grid.Components.Any(c => !(c.Coarse && c.Medium && c.Fine))))
                return Skip("Niveaux de détail réglés par la description : représentation Faible conservée telle quelle.");
            if (design.Parts.Count == 0) return Skip("Aucune pièce principale pour définir une boîte d'encombrement.");
            if (design.SolidCount <= 1) return Skip("Famille déjà réduite à un seul volume.");

            var cases = new List<Dictionary<string, double>> { design.Initial };
            cases.AddRange(design.Registry != null ? design.Registry.Cases().Select(c => c.Numeric) : design.TestCases());
            string visibility(string component) => design.Registry?.Displays.FirstOrDefault(d => d.Component == component)?.VisibleParameter;
            bool visible(string component, Dictionary<string, double> values)
            {
                var name = visibility(component);
                return string.IsNullOrEmpty(name) || !values.TryGetValue(name, out var v) || v != 0;
            }

            var plan = new CoarseEnvelope();
            for (int axis = 0; axis < 3; axis++)
                for (int side = 0; side < 2; side++)
                {
                    // Candidates ordered: unconditional parts first, so the box follows permanent geometry.
                    var candidates = design.Parts.OrderBy(p => string.IsNullOrEmpty(visibility(p.Name)) ? 0 : 1)
                        .Select(p => side == 0 ? p.Min[axis] : p.Max[axis])
                        .GroupBy(e => e.Formula()).Select(g => g.First()).ToList();
                    double target(Dictionary<string, double> values)
                    {
                        var shown = design.Parts.Where(p => visible(p.Name, values)).ToList();
                        if (shown.Count == 0) return double.NaN;
                        return side == 0 ? shown.Min(p => p.Min[axis].Value(values)) : shown.Max(p => p.Max[axis].Value(values));
                    }
                    var targets = cases.Select(target).ToList();
                    var chosen = candidates.FirstOrDefault(e => cases.Select((values, i) => double.IsNaN(targets[i]) || Math.Abs(e.Value(values) - targets[i]) < 0.01).All(ok => ok));
                    if (chosen == null)
                    {
                        var initial = design.Initial;
                        chosen = side == 0 ? candidates.OrderBy(e => e.Value(initial)).First() : candidates.OrderByDescending(e => e.Value(initial)).First();
                        plan.Notes.Add("Boîte Faible, " + (side == 0 ? "minimum " : "maximum ") + "XYZ"[axis] + " : suit « " + chosen.Formula() + " », extrême dans le type initial mais pas dans tous les scénarios testés.");
                    }
                    if (side == 0) plan.Min[axis] = chosen; else plan.Max[axis] = chosen;
                }
            if (cases.Any(values => Enumerable.Range(0, 3).Any(a => plan.Max[a].Value(values) - plan.Min[a].Value(values) < 1)))
                return Skip("Encombrement trop mince dans au moins un scénario pour une boîte Faible.");

            foreach (var part in design.Parts) plan.Hidden.Add(part.Name);
            foreach (var array in design.Arrays)
            {
                bool inside = true;
                foreach (var values in cases)
                {
                    int count;
                    try { count = array.Count(values); } catch (OverflowException) { inside = false; break; }
                    if (count <= 0 || !visible(array.Name, values)) continue;
                    foreach (var index in new[] { 0, count - 1 })
                        foreach (var corner in array.Corners(values, index))
                            for (int a = 0; a < 3; a++)
                                if (corner[a] < plan.Min[a].Value(values) - Tolerance || corner[a] > plan.Max[a].Value(values) + Tolerance) inside = false;
                }
                if (inside) plan.Hidden.Add(array.Name);
                else plan.Notes.Add("Le réseau « " + array.Name + " » dépasse la boîte d'encombrement : il reste visible en Faible.");
            }
            var biggest = design.Parts.OrderByDescending(p => Enumerable.Range(0, 3).Aggregate(1d, (v, a) => v * Math.Max(0, p.Max[a].Value(design.Initial) - p.Min[a].Value(design.Initial)))).First();
            plan.Material = biggest.Material;
            return plan;
        }

        /// <summary>Reporte le masquage en Faible dans les réglages de visibilité de la description.</summary>
        internal static void ApplyToDesign(CodexParametricDesign design, CoarseEnvelope plan)
        {
            if (plan == null || !plan.Applies) return;
            if (design.Registry != null)
                foreach (var name in plan.Hidden)
                {
                    var display = design.Registry.Displays.FirstOrDefault(d => d.Component == name);
                    if (display == null) design.Registry.Displays.Add(display = new FamilyDisplaySpec { Component = name });
                    display.Coarse = false;
                }
            foreach (var array in design.Arrays.Where(a => a.Grid != null && plan.Hidden.Contains(a.Name)))
                foreach (var component in array.Grid.Components) component.Coarse = false;
        }

        /// <summary>Réglage d'affichage à appliquer aux barres imbriquées sans registre de paramètres.</summary>
        internal static FamilyDisplaySpec AutoDisplay(CodexParametricDesign design, string component) =>
            design.CoarseEnvelope?.Applies == true && design.CoarseEnvelope.Hidden.Contains(component) ? new FamilyDisplaySpec { Coarse = false } : null;

        internal static void HideInCoarse(GenericForm form)
        {
            using (var visibility = form.GetVisibility())
            {
                visibility.IsShownInCoarse = false;
                form.SetVisibility(visibility);
            }
        }

        internal static void ShowOnlyInCoarse(GenericForm form)
        {
            using (var visibility = form.GetVisibility())
            {
                visibility.IsShownInCoarse = true; visibility.IsShownInMedium = false; visibility.IsShownInFine = false;
                form.SetVisibility(visibility);
            }
        }

        internal static Category Subcategory(Document family)
        {
            var category = family.OwnerFamily.FamilyCategory;
            var name = CodexFamilyBuilder.SafeName(CoarseEnvelope.ElementName);
            return category.SubCategories.Cast<Category>().FirstOrDefault(c => c.Name == name) ?? family.Settings.Categories.NewSubcategory(category, name);
        }

        /// <summary>
        /// Familles à géométrie fixe : boîte fixe englobant les solides créés, matériau
        /// du plus gros solide. Retourne l'élément créé (null si non applicable).
        /// </summary>
        internal static FreeFormElement ApplyFixed(Document family, IList<Element> created, CodexFamilyBuilder.Bounds bounds, List<string> notes, out object report)
        {
            var forms = created.OfType<GenericForm>().Where(f => f.IsSolid).ToList();
            report = null;
            if (forms.Count <= 1) { report = Skip("Famille déjà réduite à un seul volume.").Report(); return null; }
            var size = bounds.Max - bounds.Min;
            if (size.X * 304.8 < 1 || size.Y * 304.8 < 1 || size.Z * 304.8 < 1) { report = Skip("Encombrement trop mince pour une boîte Faible.").Report(); return null; }

            var corners = new[] { bounds.Min, new XYZ(bounds.Max.X, bounds.Min.Y, bounds.Min.Z), new XYZ(bounds.Max.X, bounds.Max.Y, bounds.Min.Z), new XYZ(bounds.Min.X, bounds.Max.Y, bounds.Min.Z) };
            var loop = new CurveLoop();
            for (int i = 0; i < 4; i++) loop.Append(CodexCreationGuard.CreateLine(corners[i], corners[(i + 1) % 4]));
            FreeFormElement box;
            using (var solid = GeometryCreationUtilities.CreateExtrusionGeometry(new List<CurveLoop> { loop }, XYZ.BasisZ, size.Z))
                box = FreeFormElement.Create(family, solid);
            box.Subcategory = Subcategory(family);
            box.get_Parameter(BuiltInParameter.ALL_MODEL_INSTANCE_COMMENTS)?.Set(CoarseEnvelope.ElementName);

            var manager = family.FamilyManager;
            var biggest = forms.OrderByDescending(f => { var b = f.get_BoundingBox(null); if (b == null) return 0; var d = b.Max - b.Min; return d.X * d.Y * d.Z; }).First();
            var source = biggest.get_Parameter(BuiltInParameter.MATERIAL_ID_PARAM);
            var target = box.get_Parameter(BuiltInParameter.MATERIAL_ID_PARAM);
            var familyMaterial = source == null ? null : manager.GetAssociatedFamilyParameter(source);
            if (target != null && !target.IsReadOnly)
            {
                if (familyMaterial != null) manager.AssociateElementParameterToFamilyParameter(target, familyMaterial);
                else if (source != null) target.Set(source.AsElementId());
            }
            foreach (var form in forms) HideInCoarse(form);
            ShowOnlyInCoarse(box);
            report = new { applied = true, element = CoarseEnvelope.ElementName, coarse_only = true, hidden_in_coarse = forms.Count + " solides détaillés",
                notes = notes.ToArray(), rule = "En Faible : boîte d'encombrement seule. En Moyen et Fin : géométrie détaillée." };
            return box;
        }
    }
}
