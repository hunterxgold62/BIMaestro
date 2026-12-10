using Autodesk.Revit.DB;
using Autodesk.Revit.DB.Architecture;
using Autodesk.Revit.UI;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;
using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;

namespace BIMaestro.Codex
{
    // A Revit railing is a SYSTEM family: it cannot be saved as one RFA. This builder
    // creates the loadable pieces it is made of (balusters, posts, glass panels and rail
    // profiles) from bounded declarative shapes, loads them into the active project, then
    // duplicates and configures a native RailingType. Everything runs in one transaction
    // group: a failure, or validate_only, leaves the project exactly as it was.
    internal static class CodexRailingBuilder
    {
        internal const string ToolName = "revit_create_railing_type";
        private static readonly string[] Kinds = { "baluster", "post", "panel" };
        private static readonly string[] Shapes = { "square", "rectangle", "round" };

        // ---------- Schema ----------
        internal static JObject Tool()
        {
            var profile = Obj(new JObject {
                ["shape"] = Enum("rectangle", "round"),
                ["width_mm"] = Num(5, 500, "Largeur horizontale de la section (diamètre pour round)."),
                ["depth_mm"] = Num(5, 500, "Hauteur verticale de la section (ignorée pour round : mettre la même valeur que width_mm).") });
            var reference = new JObject { ["type"] = "string", ["minLength"] = 1, ["maxLength"] = 60,
                ["description"] = "host (sol / support), top_rail (main courante) ou le nom exact d'une lisse déclarée dans rails." };
            var placed = new JObject {
                ["component"] = Text(60, "Nom d'un élément de components."),
                ["base"] = reference.DeepClone(), ["base_offset_mm"] = Num(-3000, 3000, "Décalage du bas par rapport à base."),
                ["top"] = reference.DeepClone(), ["top_offset_mm"] = Num(-3000, 3000, "Décalage du haut par rapport à top (négatif = sous la main courante)."),
                ["offset_mm"] = Num(-1000, 1000, "Décalage latéral par rapport au tracé.") };
            var balusterEntry = (JObject)placed.DeepClone();
            balusterEntry["spacing_mm"] = Num(1, 5000, "Distance depuis l'élément précédent du motif (pour le premier : depuis le début du motif). Entraxe des barreaux.");
            var postEntry = (JObject)placed.DeepClone();
            postEntry["position"] = Enum("start", "corner", "end");
            var properties = new JObject
            {
                ["name"] = Text(80, "Nom du nouveau type de garde-corps (unique dans le projet)."),
                ["description"] = Text(1500, "Ce qui a été observé sur les photos (sous-ensembles, proportions, matériaux) et les hypothèses retenues pour les cotes non visibles."),
                ["materials"] = Arr(Obj(new JObject { ["name"] = Text(60), ["rgb"] = new JObject { ["type"] = "array", ["minItems"] = 3, ["maxItems"] = 3, ["items"] = new JObject { ["type"] = "integer", ["minimum"] = 0, ["maximum"] = 255 } },
                    ["transparency"] = new JObject { ["type"] = "integer", ["minimum"] = 0, ["maximum"] = 90 } }), 1, 10),
                ["components"] = Arr(Obj(new JObject {
                    ["name"] = Text(60),
                    ["kind"] = Enum(Kinds),
                    ["shape"] = Enum(Shapes),
                    ["width_mm"] = Num(3, 3000, "Dimension le long du tracé (diamètre pour round, largeur du panneau pour panel)."),
                    ["depth_mm"] = Num(3, 500, "Dimension perpendiculaire au tracé (épaisseur du verre pour panel ; même valeur que width_mm pour round/square)."),
                    ["material"] = Text(60) }), 1, 8),
                ["top_rail"] = Obj(new JObject { ["height_mm"] = Num(300, 2500, "Hauteur du DESSUS de la main courante depuis le support (garde-corps français : souvent 1000 mm)."),
                    ["profile"] = profile.DeepClone(), ["material"] = Text(60) }),
                ["rails"] = Arr(Obj(new JObject { ["name"] = Text(40, "Nom unique de la lisse, réutilisable dans base/top des barreaux."),
                    ["height_mm"] = Num(10, 2500, "Hauteur de l'AXE de la lisse depuis le support."), ["offset_mm"] = Num(-1000, 1000, "Décalage latéral."),
                    ["profile"] = profile.DeepClone(), ["material"] = Text(60) }), 0, 10),
                ["baluster_pattern"] = Obj(new JObject {
                    ["entries"] = Arr(Obj(balusterEntry), 1, 10),
                    ["justification"] = Enum("beginning", "center", "end", "spread"),
                    ["break_pattern_at_segment_ends"] = new JObject { ["type"] = "boolean" } }),
                ["posts"] = Arr(Obj(postEntry), 0, 3),
                ["preview_length_mm"] = Num(0, 20000, "0 = pas d'aperçu. Sinon pose un garde-corps droit de cette longueur dans la vue active pour contrôler le résultat."),
                ["preview_origin_mm"] = new JObject { ["type"] = "array", ["minItems"] = 2, ["maxItems"] = 2, ["items"] = Num(-10000000, 10000000),
                    ["description"] = "Point de départ [X,Y] de l'aperçu, coordonnées internes Revit en mm. Le tracé part vers +X." },
                ["validate_only"] = new JObject { ["type"] = "boolean", ["description"] = "true : construit tout dans le projet puis annule entièrement (aucun RFA enregistré)." }
            };
            return new JObject { ["type"] = "function", ["name"] = ToolName,
                ["description"] = "Crée un VRAI type de garde-corps Revit (famille système Garde-corps) dans le PROJET actif, par exemple d'après des photos : " +
                    "familles de barreaux / poteaux / panneaux vitrés (catégorie Garde-corps : balustres, hauteur pilotée par le garde-corps), profils de main courante et de lisses, " +
                    "puis duplication d'un type existant configuré (main courante, structure des lisses, motif des barreaux, poteaux de début / angle / fin). " +
                    "Le type suit ensuite n'importe quel tracé ou escalier. Ne crée pas de main courante secondaire (supports muraux) ni de motifs décoratifs : les représenter par un panneau. " +
                    "Une seule annulation (Ctrl+Z) ; validate_only=true pour tester sans rien garder.",
                ["inputSchema"] = Obj(properties) };
        }

        // ---------- Parsed design ----------
        private sealed class MaterialSpec { internal string Name; internal byte[] Rgb; internal int Transparency; }
        private sealed class ProfileSpec { internal string Shape; internal double Width, Depth; }
        private sealed class ComponentSpec { internal string Name, Kind, Shape, Material; internal double Width, Depth; }
        private sealed class RailSpec { internal string Name, Material; internal double Height, Offset; internal ProfileSpec Profile; }
        private sealed class PlacedSpec { internal string Component, Base, Top, Position; internal double BaseOffset, TopOffset, Offset, Spacing; }
        private sealed class Design
        {
            internal string Name, Description, Justification;
            internal bool BreakAtEnds, ValidateOnly;
            internal double PreviewLength; internal double[] PreviewOrigin;
            internal readonly Dictionary<string, MaterialSpec> Materials = new Dictionary<string, MaterialSpec>(StringComparer.OrdinalIgnoreCase);
            internal readonly Dictionary<string, ComponentSpec> Components = new Dictionary<string, ComponentSpec>(StringComparer.OrdinalIgnoreCase);
            internal RailSpec TopRail;
            internal readonly List<RailSpec> Rails = new List<RailSpec>();
            internal readonly List<PlacedSpec> Pattern = new List<PlacedSpec>();
            internal readonly List<PlacedSpec> Posts = new List<PlacedSpec>();
            internal JObject Source;
        }

        internal static bool IsValidateOnly(JObject args) => args?["validate_only"]?.Type == JTokenType.Boolean && (bool)args["validate_only"];

        internal static string Summary(JObject args)
        {
            var d = Parse(args);
            return "Type « " + d.Name + " » : main courante à " + d.TopRail.Height + " mm, " + d.Rails.Count + " lisse(s), " +
                d.Components.Count + " famille(s) de barreaux/poteaux/panneaux, motif de " + d.Pattern.Count + " élément(s), " + d.Posts.Count + " poteau(x) d'extrémité/angle" +
                (d.PreviewLength > 0 ? ", aperçu de " + d.PreviewLength + " mm" : "") + ".\n\n" + d.Description;
        }

        private static Design Parse(JObject args)
        {
            CodexFamilyDesign.Keys(args, "name", "description", "materials", "components", "top_rail", "rails", "baluster_pattern", "posts", "preview_length_mm", "preview_origin_mm", "validate_only");
            var d = new Design { Source = (JObject)args.DeepClone() };
            d.Name = Name(CodexFamilyDesign.String(args, "name", 80), "name");
            d.Description = CodexFamilyDesign.String(args, "description", 1500);
            if (args["validate_only"]?.Type != JTokenType.Boolean) throw new InvalidOperationException("validate_only doit être un booléen.");
            d.ValidateOnly = (bool)args["validate_only"];
            foreach (JObject m in CodexFamilyDesign.Items(args, "materials", 1, 10).Cast<JObject>())
            {
                CodexFamilyDesign.Keys(m, "name", "rgb", "transparency");
                var rgb = CodexFamilyDesign.Items(m, "rgb", 3, 3).Select(t => (byte)CodexFamilyDesign.Scalar(t, "rgb", 0, 255)).ToArray();
                var spec = new MaterialSpec { Name = Name(CodexFamilyDesign.String(m, "name", 60), "materials.name"), Rgb = rgb, Transparency = (int)CodexFamilyDesign.Scalar(m["transparency"], "transparency", 0, 90) };
                if (d.Materials.ContainsKey(spec.Name)) throw new InvalidOperationException("Matériau en double : " + spec.Name);
                d.Materials.Add(spec.Name, spec);
            }
            string Material(JObject o) { string n = CodexFamilyDesign.String(o, "material", 60); if (!d.Materials.ContainsKey(n)) throw new InvalidOperationException("Matériau non déclaré dans materials : " + n); return n; }
            foreach (JObject c in CodexFamilyDesign.Items(args, "components", 1, 8).Cast<JObject>())
            {
                CodexFamilyDesign.Keys(c, "name", "kind", "shape", "width_mm", "depth_mm", "material");
                var spec = new ComponentSpec { Name = Name(CodexFamilyDesign.String(c, "name", 60), "components.name"), Kind = Choice(c, "kind", Kinds), Shape = Choice(c, "shape", Shapes),
                    Width = CodexFamilyDesign.Scalar(c["width_mm"], "width_mm", 3, 3000), Depth = CodexFamilyDesign.Scalar(c["depth_mm"], "depth_mm", 3, 500), Material = Material(c) };
                if (spec.Kind != "panel" && spec.Width > 500) throw new InvalidOperationException("Barreau/poteau « " + spec.Name + " » : largeur limitée à 500 mm. Utiliser kind=panel pour un remplissage.");
                if (spec.Shape == "round" || spec.Shape == "square") spec.Depth = spec.Width;
                if (spec.Kind == "panel" && spec.Shape == "round") throw new InvalidOperationException("Un panneau est rectangulaire.");
                if (d.Components.ContainsKey(spec.Name)) throw new InvalidOperationException("Composant en double : " + spec.Name);
                d.Components.Add(spec.Name, spec);
            }
            var top = (JObject)args["top_rail"]; CodexFamilyDesign.Keys(top, "height_mm", "profile", "material");
            d.TopRail = new RailSpec { Name = "Main courante", Height = CodexFamilyDesign.Scalar(top["height_mm"], "top_rail.height_mm", 300, 2500), Profile = Profile(top), Material = Material(top) };
            foreach (JObject r in CodexFamilyDesign.Items(args, "rails", 0, 10).Cast<JObject>())
            {
                CodexFamilyDesign.Keys(r, "name", "height_mm", "offset_mm", "profile", "material");
                var spec = new RailSpec { Name = Name(CodexFamilyDesign.String(r, "name", 40), "rails.name"), Height = CodexFamilyDesign.Scalar(r["height_mm"], "rails.height_mm", 10, 2500),
                    Offset = CodexFamilyDesign.Scalar(r["offset_mm"], "rails.offset_mm", -1000, 1000), Profile = Profile(r), Material = Material(r) };
                if (d.Rails.Any(x => x.Name.Equals(spec.Name, StringComparison.OrdinalIgnoreCase)) || spec.Name.Equals("host", StringComparison.OrdinalIgnoreCase) || spec.Name.Equals("top_rail", StringComparison.OrdinalIgnoreCase))
                    throw new InvalidOperationException("Nom de lisse en double ou réservé : " + spec.Name);
                if (spec.Height >= d.TopRail.Height) throw new InvalidOperationException("La lisse « " + spec.Name + " » doit être sous la main courante.");
                d.Rails.Add(spec);
            }
            var pattern = (JObject)args["baluster_pattern"]; CodexFamilyDesign.Keys(pattern, "entries", "justification", "break_pattern_at_segment_ends");
            d.Justification = Choice(pattern, "justification", "beginning", "center", "end", "spread");
            if (pattern["break_pattern_at_segment_ends"]?.Type != JTokenType.Boolean) throw new InvalidOperationException("break_pattern_at_segment_ends doit être un booléen.");
            d.BreakAtEnds = (bool)pattern["break_pattern_at_segment_ends"];
            foreach (JObject e in CodexFamilyDesign.Items(pattern, "entries", 1, 10).Cast<JObject>())
            {
                CodexFamilyDesign.Keys(e, "component", "base", "base_offset_mm", "top", "top_offset_mm", "offset_mm", "spacing_mm");
                var spec = Placed(d, e); spec.Spacing = CodexFamilyDesign.Scalar(e["spacing_mm"], "spacing_mm", 1, 5000);
                if (d.Components[spec.Component].Kind == "post") throw new InvalidOperationException("Le motif accepte des barreaux ou des panneaux ; déclarer les poteaux dans posts.");
                d.Pattern.Add(spec);
            }
            foreach (JObject p in CodexFamilyDesign.Items(args, "posts", 0, 3).Cast<JObject>())
            {
                CodexFamilyDesign.Keys(p, "component", "base", "base_offset_mm", "top", "top_offset_mm", "offset_mm", "position");
                var spec = Placed(d, p); spec.Position = Choice(p, "position", "start", "corner", "end");
                if (d.Posts.Any(x => x.Position == spec.Position)) throw new InvalidOperationException("Poteau en double : " + spec.Position);
                d.Posts.Add(spec);
            }
            d.PreviewLength = CodexFamilyDesign.Scalar(args["preview_length_mm"], "preview_length_mm", 0, 20000);
            if (d.PreviewLength > 0 && d.PreviewLength < 300) throw new InvalidOperationException("Aperçu : 300 mm minimum, ou 0 sans aperçu.");
            d.PreviewOrigin = CodexFamilyDesign.Items(args, "preview_origin_mm", 2, 2).Select(t => CodexFamilyDesign.Scalar(t, "preview_origin_mm", -10000000, 10000000)).ToArray();
            var unused = d.Components.Keys.Where(k => !d.Pattern.Concat(d.Posts).Any(p => p.Component.Equals(k, StringComparison.OrdinalIgnoreCase))).ToArray();
            if (unused.Length > 0) throw new InvalidOperationException("Composants déclarés mais jamais utilisés : " + string.Join(", ", unused));
            return d;
        }
        private static PlacedSpec Placed(Design d, JObject o)
        {
            string component = CodexFamilyDesign.String(o, "component", 60);
            if (!d.Components.TryGetValue(component, out var spec)) throw new InvalidOperationException("Composant inconnu : " + component);
            string Ref(string key)
            {
                string value = CodexFamilyDesign.String(o, key, 60);
                if (value.Equals("host", StringComparison.OrdinalIgnoreCase)) return "host";
                if (value.Equals("top_rail", StringComparison.OrdinalIgnoreCase)) return "top_rail";
                var rail = d.Rails.FirstOrDefault(r => r.Name.Equals(value, StringComparison.OrdinalIgnoreCase));
                if (rail == null) throw new InvalidOperationException("Référence inconnue « " + value + " » : utiliser host, top_rail ou le nom d'une lisse.");
                return rail.Name;
            }
            return new PlacedSpec { Component = spec.Name, Base = Ref("base"), Top = Ref("top"),
                BaseOffset = CodexFamilyDesign.Scalar(o["base_offset_mm"], "base_offset_mm", -3000, 3000), TopOffset = CodexFamilyDesign.Scalar(o["top_offset_mm"], "top_offset_mm", -3000, 3000),
                Offset = CodexFamilyDesign.Scalar(o["offset_mm"], "offset_mm", -1000, 1000) };
        }
        private static ProfileSpec Profile(JObject owner)
        {
            var p = owner["profile"] as JObject ?? throw new InvalidOperationException("profile manquant.");
            CodexFamilyDesign.Keys(p, "shape", "width_mm", "depth_mm");
            var spec = new ProfileSpec { Shape = Choice(p, "shape", "rectangle", "round"), Width = CodexFamilyDesign.Scalar(p["width_mm"], "width_mm", 5, 500), Depth = CodexFamilyDesign.Scalar(p["depth_mm"], "depth_mm", 5, 500) };
            if (spec.Shape == "round") spec.Depth = spec.Width;
            return spec;
        }
        private static string Choice(JObject o, string key, params string[] allowed)
        {
            string value = CodexFamilyDesign.String(o, key, 30);
            if (!allowed.Contains(value)) throw new InvalidOperationException(key + " doit valoir : " + string.Join(", ", allowed));
            return value;
        }
        private static string Name(string value, string field)
        {
            if (value.IndexOfAny("{}[]|;<>?`~\\:".ToCharArray()) >= 0) throw new InvalidOperationException(field + " contient un caractère interdit par Revit : " + value);
            return value;
        }

        // ---------- Creation ----------
        internal static object Create(UIApplication app, Document project, JObject args, string outputRoot)
        {
            var d = Parse(args);
            if (project == null || project.IsFamilyDocument || project.IsReadOnly || project.IsModifiable)
                throw new InvalidOperationException("Ouvrez un projet Revit modifiable, hors de toute autre commande : un type de garde-corps vit dans le projet.");
            var sourceType = new FilteredElementCollector(project).OfClass(typeof(RailingType)).Cast<RailingType>()
                .OrderByDescending(t => t.TopRailType != ElementId.InvalidElementId).FirstOrDefault()
                ?? throw new InvalidOperationException("Le projet ne contient aucun type de garde-corps à dupliquer. Chargez un gabarit de projet standard ou créez un garde-corps une fois.");
            if (new FilteredElementCollector(project).OfClass(typeof(RailingType)).Any(t => t.Name.Equals(d.Name, StringComparison.OrdinalIgnoreCase)))
                throw new InvalidOperationException("Un type de garde-corps « " + d.Name + " » existe déjà. Choisir un autre nom ; aucun type existant n'est modifié.");

            var warnings = new List<string>();
            string prefix = CodexFamilyBuilder.SafeName("GC " + d.Name);
            string folder = Path.Combine(outputRoot, prefix + "_" + Guid.NewGuid().ToString("N").Substring(0, 8));
            var built = new List<object>();
            var symbols = new Dictionary<string, FamilySymbol>(StringComparer.OrdinalIgnoreCase);
            var profiles = new Dictionary<string, FamilySymbol>(StringComparer.OrdinalIgnoreCase);
            using (var guard = new CodexCreationGuard(app.Application, d.Name))
            using (var group = new TransactionGroup(project, "BIMaestro — type de garde-corps « " + d.Name + " »"))
            {
                group.Start();
                try
                {
                    // 1. Loadable pieces, each in its own temporary family document.
                    foreach (var component in d.Components.Values)
                    {
                        CodexCreationGuard.Check("famille « " + component.Name + " »");
                        var result = BuildComponent(app, project, d, component, Unique(project, prefix + " " + component.Name), d.ValidateOnly ? null : folder, warnings);
                        symbols[component.Name] = result.Item1; built.Add(result.Item2);
                    }
                    foreach (var rail in new[] { d.TopRail }.Concat(d.Rails))
                    {
                        CodexCreationGuard.Check("profil « " + rail.Name + " »");
                        bool isTop = ReferenceEquals(rail, d.TopRail);
                        var result = BuildProfile(app, project, rail.Profile, isTop, Unique(project, prefix + " Profil " + rail.Name), d.ValidateOnly ? null : folder);
                        profiles[rail.Name] = result.Item1; built.Add(result.Item2);
                    }

                    // 2. Native railing type.
                    RailingType type; ElementId previewId = null;
                    using (var transaction = Begin(project, "BIMaestro — configuration du garde-corps", warnings))
                    {
                        foreach (var symbol in symbols.Values.Concat(profiles.Values)) if (!symbol.IsActive) symbol.Activate();
                        var materials = d.Materials.Values.ToDictionary(m => m.Name, m => ProjectMaterial(project, m), StringComparer.OrdinalIgnoreCase);
                        type = (RailingType)sourceType.Duplicate(d.Name);
                        ConfigureTopRail(project, type, sourceType, d, profiles[d.TopRail.Name], materials[d.TopRail.Material], warnings);
                        type.PrimaryHandRailPosition = HandRailPosition.None;
                        type.SecondaryHandRailPosition = HandRailPosition.None;
                        var placement = type.BalusterPlacement;
                        // Detach every baluster/post from the old rails before rebuilding them.
                        var allInfos = Enumerable.Range(0, placement.BalusterPattern.GetBalusterCount()).Select(i => placement.BalusterPattern.GetBaluster(i))
                            .Concat(new[] { placement.PostPattern.StartPost, placement.PostPattern.CornerPost, placement.PostPattern.EndPost }).ToList();
                        foreach (var info in allInfos) { info.BaseReferenceName = BalusterInfo.GetReferenceNameForHost(); info.TopReferenceName = BalusterInfo.GetReferenceNameForTopRail(); }
                        var structure = type.RailStructure;
                        while (structure.GetNonContinuousRailCount() > 0) structure.RemoveNonContinuousRail(0);
                        foreach (var rail in d.Rails)
                        {
                            var added = structure.AddNonContinuousRail(rail.Name, Feet(rail.Height), Feet(rail.Offset));
                            added.ProfileId = profiles[rail.Name].Id;
                            added.MaterialId = materials[rail.Material];
                        }
                        ConfigurePattern(placement.BalusterPattern, d, symbols);
                        ConfigurePosts(placement.PostPattern, d, symbols, warnings);
                        project.Regenerate();
                        if (d.PreviewLength > 0) previewId = Preview(app, project, type, d);
                        if (transaction.Commit() != TransactionStatus.Committed)
                            throw new InvalidOperationException("Revit a refusé la configuration du garde-corps : " + string.Join(" ; ", warnings.Distinct().Take(10)));
                    }
                    var report = new
                    {
                        validated = true, applied = !d.ValidateOnly, railing_type = d.Name, railing_type_id = d.ValidateOnly ? null : type.Id.ToString(),
                        duplicated_from = sourceType.Name, top_rail_height_mm = d.TopRail.Height, rails = d.Rails.Select(r => new { r.Name, height_mm = r.Height }).ToArray(),
                        pattern_entries = d.Pattern.Count, posts = d.Posts.Select(p => p.Position).ToArray(), families = built.ToArray(),
                        preview_railing_id = d.ValidateOnly ? null : previewId?.ToString(),
                        rfa_folder = d.ValidateOnly ? null : folder, warnings = warnings.Distinct().ToArray(),
                        note = d.ValidateOnly ? "Test complet réussi puis annulé : le projet est inchangé. Relancer avec validate_only=false pour garder le type."
                            : "Type de garde-corps natif créé : il s'utilise avec Architecture > Garde-corps (tracé ou escalier). Un Ctrl+Z annule tout, familles chargées comprises.",
                        undo = "Un Ctrl+Z annule le lot complet."
                    };
                    if (d.ValidateOnly) group.RollBack();
                    else
                    {
                        if (group.Assimilate() != TransactionStatus.Committed) throw new InvalidOperationException("Revit a annulé la création du garde-corps.");
                        try { File.WriteAllText(Path.Combine(folder, "construction.json"), d.Source.ToString(Formatting.Indented)); File.WriteAllText(Path.Combine(folder, "rapport.json"), JsonConvert.SerializeObject(report, Formatting.Indented)); }
                        catch (IOException) { /* The project changes are already committed. */ }
                    }
                    guard.Complete();
                    return report;
                }
                catch
                {
                    if (group.HasStarted() && !group.HasEnded()) group.RollBack();
                    throw;
                }
            }
        }

        private static void ConfigureTopRail(Document doc, RailingType type, RailingType source, Design d, FamilySymbol profile, ElementId material, List<string> warnings)
        {
            var template = (source.TopRailType != ElementId.InvalidElementId ? doc.GetElement(source.TopRailType) as TopRailType : null)
                ?? new FilteredElementCollector(doc).OfClass(typeof(TopRailType)).Cast<TopRailType>().FirstOrDefault()
                ?? throw new InvalidOperationException("Aucun type de main courante (TopRailType) dans le projet à dupliquer.");
            string name = d.Name + " — main courante";
            int n = 2; while (new FilteredElementCollector(doc).OfClass(typeof(TopRailType)).Any(t => t.Name.Equals(name, StringComparison.OrdinalIgnoreCase))) name = d.Name + " — main courante " + n++;
            var top = (TopRailType)template.Duplicate(name);
            top.ProfileId = profile.Id;
            var parameter = top.get_Parameter(BuiltInParameter.MATERIAL_ID_PARAM) ?? top.LookupParameter("Matériau") ?? top.LookupParameter("Material");
            if (parameter != null && !parameter.IsReadOnly && parameter.StorageType == StorageType.ElementId) parameter.Set(material);
            else warnings.Add("Matériau de la main courante non modifiable par l'API sur ce type ; à régler dans les propriétés du type de main courante.");
            type.TopRailType = top.Id;
            type.TopRailHeight = Feet(d.TopRail.Height);
        }

        private static void ConfigurePattern(BalusterPattern pattern, Design d, Dictionary<string, FamilySymbol> symbols)
        {
            if (pattern.GetBalusterCount() == 0) throw new InvalidOperationException("Le motif du type source ne contient aucun barreau à dupliquer.");
            while (pattern.GetBalusterCount() < d.Pattern.Count) pattern.DuplicateBaluster(pattern.GetBalusterCount() - 1);
            while (pattern.GetBalusterCount() > d.Pattern.Count) pattern.RemoveBaluster(pattern.GetBalusterCount() - 1);
            for (int i = 0; i < d.Pattern.Count; i++)
            {
                var info = pattern.GetBaluster(i);
                Apply(info, d.Pattern[i], symbols);
                info.DistanceFromPreviousOrSpace = Feet(d.Pattern[i].Spacing);
            }
            pattern.DistributionJustification = d.Justification == "beginning" ? PatternJustification.Beginning : d.Justification == "center" ? PatternJustification.Center
                : d.Justification == "end" ? PatternJustification.End : PatternJustification.SpreadPatternToFit;
            pattern.BreakPattern = d.BreakAtEnds ? BreakPatternCondition.EachSegmentEnd : BreakPatternCondition.Never;
        }

        private static void ConfigurePosts(PostPattern posts, Design d, Dictionary<string, FamilySymbol> symbols, List<string> warnings)
        {
            foreach (var position in new[] { "start", "corner", "end" })
            {
                var info = position == "start" ? posts.StartPost : position == "corner" ? posts.CornerPost : posts.EndPost;
                var spec = d.Posts.FirstOrDefault(p => p.Position == position);
                if (spec != null) { Apply(info, spec, symbols); continue; }
                // No post requested: "None" when Revit accepts it, else the first pattern element,
                // so that no family of the duplicated source type remains.
                try { info.BalusterFamilyId = ElementId.InvalidElementId; continue; }
                catch (Exception) { }
                try { Apply(info, d.Pattern[0], symbols); }
                catch (Exception ex) { warnings.Add("Poteau " + position + " conservé depuis le type source : " + ex.Message); }
            }
            posts.CornerPostCondition = d.Posts.Any(p => p.Position == "corner") ? BreakCornerCondition.EachSegmentEnd : BreakCornerCondition.Never;
        }

        private static void Apply(BalusterInfo info, PlacedSpec spec, Dictionary<string, FamilySymbol> symbols)
        {
            info.BalusterFamilyId = symbols[spec.Component].Id;
            info.BaseReferenceName = Reference(info, spec.Base);
            info.BaseOffset = Feet(spec.BaseOffset);
            info.TopReferenceName = Reference(info, spec.Top);
            info.TopOffset = Feet(spec.TopOffset);
            info.Offset = Feet(spec.Offset);
        }
        private static string Reference(BalusterInfo info, string name) =>
            name == "host" ? BalusterInfo.GetReferenceNameForHost() : name == "top_rail" ? BalusterInfo.GetReferenceNameForTopRail() : name;

        private static ElementId Preview(UIApplication app, Document doc, RailingType type, Design d)
        {
            var view = app.ActiveUIDocument?.ActiveView;
            var level = view?.GenLevel ?? new FilteredElementCollector(doc).OfClass(typeof(Level)).Cast<Level>().OrderBy(l => Math.Abs(l.ProjectElevation)).FirstOrDefault()
                ?? throw new InvalidOperationException("Aucun niveau pour poser l'aperçu.");
            var start = new XYZ(Feet(d.PreviewOrigin[0]), Feet(d.PreviewOrigin[1]), level.ProjectElevation);
            var loop = new CurveLoop();
            loop.Append(Line.CreateBound(start, start + new XYZ(Feet(d.PreviewLength), 0, 0)));
            if (!Railing.IsValidPathForRailing(loop)) throw new InvalidOperationException("Tracé d'aperçu refusé par Revit.");
            var railing = Railing.Create(doc, loop, type.Id, level.Id) ?? throw new InvalidOperationException("Revit n'a pas posé le garde-corps d'aperçu.");
            return railing.Id;
        }

        private static ElementId ProjectMaterial(Document doc, MaterialSpec spec)
        {
            string name = "BIMaestro " + spec.Name;
            var material = new FilteredElementCollector(doc).OfClass(typeof(Material)).Cast<Material>().FirstOrDefault(m => m.Name.Equals(name, StringComparison.OrdinalIgnoreCase))
                ?? (Material)doc.GetElement(Material.Create(doc, name));
            material.Color = new Color(spec.Rgb[0], spec.Rgb[1], spec.Rgb[2]);
            material.Transparency = spec.Transparency;
            return material.Id;
        }

        private static string Unique(Document project, string name)
        {
            var existing = new HashSet<string>(new FilteredElementCollector(project).OfClass(typeof(Family)).Select(f => f.Name), StringComparer.OrdinalIgnoreCase);
            string candidate = name; int n = 2;
            while (existing.Contains(candidate)) candidate = name + " " + n++;
            return candidate;
        }

        // ---------- Baluster / post / panel families ----------
        private static Tuple<FamilySymbol, object> BuildComponent(UIApplication app, Document project, Design d, ComponentSpec spec, string familyName, string folder, List<string> warnings)
        {
            string[] names = spec.Kind == "post" ? new[] { "Barreau métrique-Poteau", "Metric Baluster-Post", "Baluster-Post" }
                : spec.Kind == "panel" ? new[] { "Barreau métrique-Panneau", "Metric Baluster-Panel", "Baluster-Panel" }
                : new[] { "Barreau métrique", "Metric Baluster", "Baluster" };
            Document family = null;
            try
            {
                family = app.Application.NewFamilyDocument(FindTemplate(app, names));
                bool heightFollows;
                using (var t = Begin(family, "BIMaestro — " + spec.Name, warnings))
                {
                    var manager = family.FamilyManager;
                    if (manager.CurrentType == null) manager.NewType(spec.Name);
                    var heightSpan = FindSpan(family, 2);
                    // Panels: follow the template's own width planes when it has them.
                    // Otherwise the width runs along X, the railing path direction in baluster templates.
                    var horizontal = spec.Kind == "panel" ? (FindSpan(family, 0) ?? FindSpan(family, 1)) : null;
                    int along = horizontal?.Axis ?? 0;
                    if (horizontal?.Label != null && !horizontal.Label.IsReporting && !horizontal.Label.IsReadOnly && !horizontal.Label.IsDeterminedByFormula && horizontal.Label.StorageType == StorageType.Double)
                    {
                        manager.Set(horizontal.Label, Feet(spec.Width)); family.Regenerate(); horizontal = FindSpan(family, along);
                    }
                    double bottom = heightSpan?.Low ?? 0, top = heightSpan?.High ?? Feet(Math.Max(300, d.TopRail.Height));
                    if (heightSpan == null) warnings.Add("« " + spec.Name + " » : plans de hauteur du gabarit introuvables, hauteur fixe de " + Math.Round(top * 304.8) + " mm.");
                    var half = new double[3]; half[along] = Feet(spec.Width) / 2; half[1 - along] = Feet(spec.Depth) / 2;
                    bool panelFits = horizontal != null && Math.Abs((horizontal.High - horizontal.Low) - Feet(spec.Width)) < 1e-6;
                    if (horizontal != null && !panelFits) warnings.Add("« " + spec.Name + " » : largeur du gabarit de panneau non pilotable, panneau de largeur fixe.");
                    double centerAlong = panelFits ? (horizontal.High + horizontal.Low) / 2 : 0;
                    var center = along == 0 ? new XYZ(centerAlong, 0, bottom) : new XYZ(0, centerAlong, bottom);
                    var loop = new CurveArray();
                    if (spec.Shape == "round")
                    {
                        double r = Feet(spec.Width) / 2;
                        loop.Append(Arc.Create(center, r, 0, Math.PI, XYZ.BasisX, XYZ.BasisY));
                        loop.Append(Arc.Create(center, r, Math.PI, 2 * Math.PI, XYZ.BasisX, XYZ.BasisY));
                    }
                    else
                    {
                        var p = new[] { new XYZ(-half[0], -half[1], 0), new XYZ(half[0], -half[1], 0), new XYZ(half[0], half[1], 0), new XYZ(-half[0], half[1], 0) }.Select(v => v + center).ToArray();
                        for (int i = 0; i < 4; i++) loop.Append(Line.CreateBound(p[i], p[(i + 1) % 4]));
                    }
                    var profile = new CurveArrArray(); profile.Append(loop);
                    var extrusion = family.FamilyCreate.NewExtrusion(true, profile, SketchPlane.Create(family, Plane.CreateByNormalAndOrigin(XYZ.BasisZ, center)), top - bottom);
                    var material = FamilyMaterial(family, d.Materials[spec.Material]);
                    manager.AssociateElementParameterToFamilyParameter(extrusion.get_Parameter(BuiltInParameter.MATERIAL_ID_PARAM), material);
                    extrusion.get_Parameter(BuiltInParameter.ALL_MODEL_INSTANCE_COMMENTS)?.Set(spec.Name);
                    family.Regenerate();
                    if (heightSpan != null) Align(family, extrusion, heightSpan, 2);
                    if (panelFits) Align(family, extrusion, horizontal, along);
                    Branding(manager);
                    if (t.Commit() != TransactionStatus.Committed) throw new InvalidOperationException("Revit a refusé la géométrie de « " + spec.Name + " » : " + string.Join(" ; ", warnings));
                }
                heightFollows = FlexHeight(family, spec, warnings);
                return Load(project, family, familyName, folder, new { family = familyName, kind = spec.Kind, shape = spec.Shape, width_mm = spec.Width, depth_mm = spec.Depth, height_follows_railing = heightFollows });
            }
            catch (Exception ex) when (!(ex is OperationCanceledException)) { throw new InvalidOperationException("Famille « " + spec.Name + " » : " + ex.Message, ex); }
            finally { if (family != null && family.IsValidObject) family.Close(false); }
        }

        // Flex test: change the template's height parameter and verify that the solid follows.
        private static bool FlexHeight(Document family, ComponentSpec spec, List<string> warnings)
        {
            var span = FindSpan(family, 2);
            var label = span?.Label;
            if (span == null) return false;
            // Reporting or read-only height: the faces are locked to its planes but it cannot be flexed here.
            if (label == null || label.IsReporting || label.IsReadOnly || label.IsDeterminedByFormula || label.StorageType != StorageType.Double) return true;
            using (var t = new Transaction(family, "BIMaestro — essai de hauteur"))
            {
                t.Start();
                try
                {
                    var manager = family.FamilyManager;
                    double before = Height(family);
                    double value = manager.CurrentType.AsDouble(label) ?? (span.High - span.Low);
                    manager.Set(label, value + Feet(250));
                    family.Regenerate();
                    double after = Height(family);
                    bool ok = Math.Abs(after - before - Feet(250)) < Feet(1);
                    if (!ok) warnings.Add("« " + spec.Name + " » : la hauteur ne suit pas le paramètre « " + label.Definition.Name + " » lors de l'essai.");
                    return ok;
                }
                catch (Exception ex) { warnings.Add("« " + spec.Name + " » : essai de hauteur impossible (" + ex.Message + ")."); return false; }
                finally { t.RollBack(); }
            }
        }
        private static double Height(Document family)
        {
            var bounds = new CodexFamilyBuilder.Bounds();
            foreach (var form in new FilteredElementCollector(family).OfClass(typeof(Extrusion)).Cast<Extrusion>().Where(e => e.IsSolid))
            { var box = form.get_BoundingBox(null); if (box != null) bounds.Include(box); }
            return bounds.Max.Z - bounds.Min.Z;
        }

        private sealed class Span { internal int Axis; internal Reference LowRef, HighRef; internal double Low, High; internal FamilyParameter Label; }

        // Finds the pair of planes (reference planes or levels) bounding the template along an
        // axis, preferring a labelled dimension: that is what the railing drives.
        private static Span FindSpan(Document family, int axis)
        {
            var basis = axis == 0 ? XYZ.BasisX : axis == 1 ? XYZ.BasisY : XYZ.BasisZ;
            Tuple<Reference, double> Resolve(Reference reference)
            {
                var element = family.GetElement(reference.ElementId);
                if (element is ReferencePlane plane && Math.Abs(Math.Abs(plane.Normal.DotProduct(basis)) - 1) < 1e-6) return Tuple.Create(plane.GetReference(), plane.BubbleEnd.DotProduct(basis));
                if (axis == 2 && element is Level level) return Tuple.Create(level.GetPlaneReference(), level.Elevation);
                return null;
            }
            var candidates = new List<Span>();
            foreach (var dimension in new FilteredElementCollector(family).OfClass(typeof(Dimension)).Cast<Dimension>())
            {
                FamilyParameter label = null;
                try { label = dimension.FamilyLabel; } catch (Exception) { }
                if (label == null || label.Definition.GetDataType() != SpecTypeId.Length || dimension.References.Size != 2) continue;
                var a = Resolve(dimension.References.get_Item(0)); var b = Resolve(dimension.References.get_Item(1));
                if (a == null || b == null || Math.Abs(a.Item2 - b.Item2) < 1e-6) continue;
                var low = a.Item2 < b.Item2 ? a : b; var high = a.Item2 < b.Item2 ? b : a;
                candidates.Add(new Span { Axis = axis, LowRef = low.Item1, Low = low.Item2, HighRef = high.Item1, High = high.Item2, Label = label });
            }
            var best = candidates.OrderByDescending(c => c.High - c.Low).FirstOrDefault();
            if (best != null || axis != 2) return best;
            // No labelled height: use the reference level and the highest named horizontal plane.
            var levelRef = new FilteredElementCollector(family).OfClass(typeof(Level)).Cast<Level>().OrderBy(l => Math.Abs(l.Elevation)).FirstOrDefault();
            var topPlane = new FilteredElementCollector(family).OfClass(typeof(ReferencePlane)).Cast<ReferencePlane>()
                .Where(p => Math.Abs(Math.Abs(p.Normal.Z) - 1) < 1e-6 && !string.IsNullOrEmpty(p.Name) && p.BubbleEnd.Z > Feet(100)).OrderByDescending(p => p.BubbleEnd.Z).FirstOrDefault();
            if (levelRef == null || topPlane == null) return null;
            return new Span { Axis = 2, LowRef = levelRef.GetPlaneReference(), Low = levelRef.Elevation, HighRef = topPlane.GetReference(), High = topPlane.BubbleEnd.Z };
        }

        private static void Align(Document family, Extrusion extrusion, Span span, int axis)
        {
            var basis = axis == 0 ? XYZ.BasisX : axis == 1 ? XYZ.BasisY : XYZ.BasisZ;
            var view = new FilteredElementCollector(family).OfClass(typeof(View)).Cast<View>().FirstOrDefault(v => !v.IsTemplate &&
                (axis == 2 ? v.ViewType == ViewType.Elevation && Math.Abs(v.ViewDirection.Z) < 1e-6 : (v.ViewType == ViewType.FloorPlan || v.ViewType == ViewType.CeilingPlan || v.ViewType == ViewType.Elevation && Math.Abs(v.ViewDirection.DotProduct(basis)) < 1e-6)))
                ?? throw new InvalidOperationException("Aucune vue du gabarit pour verrouiller les faces.");
            using (var geometry = extrusion.get_Geometry(new Options { ComputeReferences = true, IncludeNonVisibleObjects = true }))
            {
                var faces = geometry.OfType<Solid>().SelectMany(s => s.Faces.Cast<Face>()).OfType<PlanarFace>().Where(f => Math.Abs(Math.Abs(f.FaceNormal.DotProduct(basis)) - 1) < 1e-6).ToList();
                foreach (var pair in new[] { Tuple.Create(span.LowRef, span.Low), Tuple.Create(span.HighRef, span.High) })
                {
                    var face = faces.FirstOrDefault(f => Math.Abs(f.Origin.DotProduct(basis) - pair.Item2) < 1e-6 && f.Reference != null)
                        ?? throw new InvalidOperationException("Face à verrouiller introuvable à " + Math.Round(pair.Item2 * 304.8, 1) + " mm.");
                    family.FamilyCreate.NewAlignment(view, pair.Item1, face.Reference);
                }
            }
        }

        private static FamilyParameter FamilyMaterial(Document family, MaterialSpec spec)
        {
            string name = "BIMaestro " + spec.Name;
            var material = new FilteredElementCollector(family).OfClass(typeof(Material)).Cast<Material>().FirstOrDefault(m => m.Name.Equals(name, StringComparison.OrdinalIgnoreCase))
                ?? (Material)family.GetElement(Material.Create(family, name));
            material.Color = new Color(spec.Rgb[0], spec.Rgb[1], spec.Rgb[2]);
            material.Transparency = spec.Transparency;
            var manager = family.FamilyManager;
            var parameter = manager.get_Parameter("Matériau BIMaestro") ?? manager.AddParameter("Matériau BIMaestro", GroupTypeId.Materials, SpecTypeId.Reference.Material, false);
            manager.Set(parameter, material.Id);
            return parameter;
        }

        // ---------- Rail profiles ----------
        private static Tuple<FamilySymbol, object> BuildProfile(UIApplication app, Document project, ProfileSpec spec, bool topRail, string familyName, string folder)
        {
            Document family = null;
            var warnings = new List<string>();
            try
            {
                family = app.Application.NewFamilyDocument(FindTemplate(app, new[] { "Profil métrique-Traverse", "Metric Profile-Rail", "Profile-Rail" }));
                using (var t = Begin(family, "BIMaestro — profil", warnings))
                {
                    if (family.FamilyManager.CurrentType == null) family.FamilyManager.NewType("Standard");
                    var view = new FilteredElementCollector(family).OfClass(typeof(ViewPlan)).Cast<ViewPlan>().FirstOrDefault(v => !v.IsTemplate)
                        ?? throw new InvalidOperationException("Vue de profil introuvable dans le gabarit.");
                    double w = Feet(spec.Width) / 2, h = Feet(spec.Depth);
                    // Top rail: the railing height is the top of the rail, so the section hangs below the origin.
                    // Intermediate rails: the rail height is its axis.
                    double yTop = topRail ? 0 : h / 2, yBottom = yTop - h;
                    var curves = new List<Curve>();
                    if (spec.Shape == "round")
                    {
                        var c = new XYZ(0, (yTop + yBottom) / 2, 0);
                        curves.Add(Arc.Create(c, w, 0, Math.PI, XYZ.BasisX, XYZ.BasisY));
                        curves.Add(Arc.Create(c, w, Math.PI, 2 * Math.PI, XYZ.BasisX, XYZ.BasisY));
                    }
                    else
                    {
                        var p = new[] { new XYZ(-w, yBottom, 0), new XYZ(w, yBottom, 0), new XYZ(w, yTop, 0), new XYZ(-w, yTop, 0) };
                        for (int i = 0; i < 4; i++) curves.Add(Line.CreateBound(p[i], p[(i + 1) % 4]));
                    }
                    foreach (var curve in curves) family.FamilyCreate.NewDetailCurve(view, curve);
                    Branding(family.FamilyManager);
                    if (t.Commit() != TransactionStatus.Committed) throw new InvalidOperationException("Profil refusé : " + string.Join(" ; ", warnings));
                }
                return Load(project, family, familyName, folder, new { family = familyName, kind = topRail ? "top_rail_profile" : "rail_profile", shape = spec.Shape, width_mm = spec.Width, depth_mm = spec.Depth });
            }
            catch (Exception ex) when (!(ex is OperationCanceledException)) { throw new InvalidOperationException("Profil « " + familyName + " » : " + ex.Message, ex); }
            finally { if (family != null && family.IsValidObject) family.Close(false); }
        }

        // ---------- Shared ----------
        // Profile and baluster templates do not all carry Manufacturer/URL.
        private static void Branding(FamilyManager manager)
        {
            if (manager.get_Parameter(BuiltInParameter.ALL_MODEL_MANUFACTURER) != null && manager.get_Parameter(BuiltInParameter.ALL_MODEL_URL) != null)
                CodexFamilyBuilder.ApplyBranding(manager);
        }
        private static Tuple<FamilySymbol, object> Load(Document project, Document family, string familyName, string folder, object report)
        {
            if (folder != null)
            {
                Directory.CreateDirectory(folder);
                family.SaveAs(Path.Combine(folder, familyName + ".rfa"), new SaveAsOptions { OverwriteExistingFile = false, MaximumBackups = 1 });
            }
            var loaded = family.LoadFamily(project) ?? throw new InvalidOperationException("Revit n'a pas chargé la famille dans le projet.");
            using (var t = new Transaction(project, "BIMaestro — nom de famille"))
            {
                t.Start();
                if (!loaded.Name.Equals(familyName, StringComparison.Ordinal)) loaded.Name = familyName;
                if (t.Commit() != TransactionStatus.Committed) throw new InvalidOperationException("Renommage de la famille refusé.");
            }
            var symbol = loaded.GetFamilySymbolIds().Select(project.GetElement).OfType<FamilySymbol>().FirstOrDefault()
                ?? throw new InvalidOperationException("Famille chargée sans type.");
            return Tuple.Create(symbol, report);
        }

        private static string FindTemplate(UIApplication app, string[] names)
        {
            string common = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.CommonApplicationData), "Autodesk", "RVT " + app.Application.VersionNumber, "Family Templates");
            var roots = new List<string>();
            string configured = app.Application.FamilyTemplatePath;
            if (!string.IsNullOrEmpty(configured)) roots.Add(configured);
            roots.Add(common);
            foreach (string root in roots.Where(Directory.Exists).Distinct(StringComparer.OrdinalIgnoreCase))
            {
                string found = Directory.EnumerateFiles(root, "*.rft", SearchOption.AllDirectories)
                    .Where(p => names.Contains(Path.GetFileNameWithoutExtension(p), StringComparer.OrdinalIgnoreCase))
                    .OrderBy(p => Array.FindIndex(names, n => n.Equals(Path.GetFileNameWithoutExtension(p), StringComparison.OrdinalIgnoreCase))).FirstOrDefault();
                if (found != null) return found;
            }
            throw new InvalidOperationException("Gabarit introuvable (" + string.Join(" / ", names) + "). Installez les gabarits de famille de Revit " + app.Application.VersionNumber + ".");
        }

        private static Transaction Begin(Document doc, string name, List<string> warnings)
        {
            var t = new Transaction(doc, name); t.Start();
            t.SetFailureHandlingOptions(t.GetFailureHandlingOptions().SetFailuresPreprocessor(new CodexFamilyBuilder.Failures(warnings)).SetClearAfterRollback(true));
            return t;
        }
        private static double Feet(double mm) => mm / 304.8;
        private static JObject Obj(JObject properties) => new JObject { ["type"] = "object", ["properties"] = properties, ["required"] = new JArray(properties.Properties().Select(p => p.Name)), ["additionalProperties"] = false };
        private static JObject Arr(JObject items, int min, int max) => new JObject { ["type"] = "array", ["items"] = items, ["minItems"] = min, ["maxItems"] = max };
        private static JObject Num(double min, double max, string description = null) { var o = new JObject { ["type"] = "number", ["minimum"] = min, ["maximum"] = max }; if (description != null) o["description"] = description; return o; }
        private static JObject Text(int max, string description = null) { var o = new JObject { ["type"] = "string", ["minLength"] = 1, ["maxLength"] = max }; if (description != null) o["description"] = description; return o; }
        private static JObject Enum(params string[] values) => new JObject { ["type"] = "string", ["enum"] = new JArray(values) };
    }
}
