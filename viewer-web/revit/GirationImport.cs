#nullable enable
using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using Autodesk.Revit.DB;
using Autodesk.Revit.DB.ExtensibleStorage;
using Newtonsoft.Json.Linq;

namespace BIMaestro.Atelier
{
    internal static class GirationImport
    {
        const string App = "BIMaestro.Giration";
        const string Prefix = "BIMaestro · Giration · ";
        const string ViewName = "BIMaestro - Giration";
        const double Feet = 1.0 / .3048;
        static readonly Guid ViewTag = new Guid("9fafe06e-e2e1-4f69-be91-4bbc95d7d466");

        static double Number(JToken? value)
        {
            if (value == null || (value.Type != JTokenType.Float && value.Type != JTokenType.Integer) ||
                !double.IsFinite((double)value))
                throw new InvalidDataException("Nombre absent ou invalide dans la giration.");
            return (double)value;
        }

        static Color RGB(string hex)
        {
            if (hex.Length != 7 || hex[0] != '#' || !hex.Skip(1).All(Uri.IsHexDigit))
                throw new InvalidDataException("Couleur de giration invalide.");
            return new Color(Convert.ToByte(hex.Substring(1, 2), 16),
                Convert.ToByte(hex.Substring(3, 2), 16), Convert.ToByte(hex.Substring(5, 2), 16));
        }

        // The local axes are east, up and south in metres. Only the Revit
        // origin and the two horizontal coefficients are expressed in feet.
        sealed class Placement
        {
            readonly XYZ anchor;
            readonly double a, b;
            public readonly XYZ Across, Along;
            public readonly BoundingBoxXYZ Bounds;
            public readonly XYZ Center;

            public XYZ Map(double x, double y, double z) =>
                new XYZ(anchor.X + a*x - b*z, anchor.Y - b*x - a*z, anchor.Z + y*Feet);

            XYZ Read(JArray points, int i)
            {
                double x = Number(points[i]), y = Number(points[i+1]), z = Number(points[i+2]);
                if (Math.Max(Math.Abs(x), Math.Max(Math.Abs(y), Math.Abs(z))) > 100000)
                    throw new InvalidDataException("Coordonnée de giration hors limites.");
                var p = Map(x, y, z);
                if (!XYZ.IsWithinLengthLimits(p))
                    throw new InvalidDataException("Trajet en dehors des limites géométriques de Revit.");
                return p;
            }

            public Placement(Document d, JObject data)
            {
                if (d.IsFamilyDocument || d.IsReadOnly)
                    throw new InvalidOperationException("Ouvre une copie modifiable du projet Revit.");
                if ((string?)data["kind"] != "bimaestro-giration" ||
                    data["schemaVersion"]?.Type != JTokenType.Integer || (int?)data["schemaVersion"] != 1 ||
                    (string?)data["units"] != "metres-east-up-south" ||
                    data["layers"] is not JArray layers || layers.Count < 1 || layers.Count > 256 ||
                    data["axis"] is not JArray axis || axis.Count < 6 || axis.Count % 3 != 0 || axis.Count > 300000)
                    throw new InvalidDataException("Choisis un export de giration Revit de l’Atelier du site.");
                if (data["revit"] is not JObject reference ||
                    (string?)reference["sourceDocumentId"] != d.ProjectInformation.UniqueId)
                    throw new InvalidDataException("Cette giration appartient à un autre projet. Ouvre la maquette d’origine ou sa copie.");
                if (reference["origin"] is not JArray o || o.Count != 3)
                    throw new InvalidDataException("Origine interne de la giration manquante.");
                anchor = new XYZ(Number(o[0]), Number(o[1]), Number(o[2]));
                a = Number(reference["a"]);
                b = Number(reference["b"]);
                if (!XYZ.IsWithinLengthLimits(anchor) || Math.Abs(Math.Sqrt(a*a + b*b)/Feet - 1) > .02)
                    throw new InvalidDataException("Échelle ou repère de la giration incompatible.");
                var length = Number(data["distance"]);
                var station = Number(data["station"]);
                if (!(length > 0) || station < 0 || station > length + 1e-5 ||
                    data["title"]?.Type != JTokenType.String || data["vehicle"]?.Type != JTokenType.String ||
                    string.IsNullOrWhiteSpace((string?)data["vehicle"]) || ((string)data["vehicle"]!).Length > 120)
                    throw new InvalidDataException("Véhicule, position ou longueur de parcours incorrects.");

                // Orient the section box along the dominant direction of the
                // actual centreline, including routes that double back.
                double cx = 0, cy = 0, xx = 0, xy = 0, yy = 0;
                for (int i = 0; i < axis.Count; i += 3)
                {
                    var p = Read(axis, i);
                    double dx = p.X - cx, dy = p.Y - cy;
                    cx += dx / (i / 3 + 1);
                    cy += dy / (i / 3 + 1);
                    xx += dx * (p.X - cx);
                    yy += dy * (p.Y - cy);
                    xy += dx * (p.Y - cy);
                }
                if (xx + yy < 1e-8) throw new InvalidDataException("Le tracé ne contient aucun déplacement.");
                double angle = .5 * Math.Atan2(2*xy, xx - yy);
                Along = new XYZ(Math.Cos(angle), Math.Sin(angle), 0);
                Across = XYZ.BasisZ.CrossProduct(Along);
                var tr = Transform.Identity;
                tr.Origin = anchor;
                tr.BasisX = Along;
                tr.BasisY = Across;
                tr.BasisZ = XYZ.BasisZ;
                var inverse = tr.Inverse;
                double x0 = double.MaxValue, y0 = x0, z0 = x0;
                double x1 = double.MinValue, y1 = x1, z1 = x1;
                long total = 0;
                foreach (var item in layers)
                {
                    if (item is not JObject layer || layer["name"]?.Type != JTokenType.String ||
                        string.IsNullOrWhiteSpace((string?)layer["name"]) || ((string)layer["name"]!).Length > 90 ||
                        layer["positions"] is not JArray points || points.Count == 0 || points.Count % 9 != 0)
                        throw new InvalidDataException("Calque de giration incomplet.");
                    if ((total += points.Count / 9) > 1000000)
                        throw new InvalidDataException("Épure trop volumineuse. Réduis le trajet.");
                    RGB((string?)layer["color"] ?? "");
                    for (int i = 0; i < points.Count; i += 3)
                    {
                        var q = inverse.OfPoint(Read(points, i));
                        x0 = Math.Min(x0, q.X); y0 = Math.Min(y0, q.Y); z0 = Math.Min(z0, q.Z);
                        x1 = Math.Max(x1, q.X); y1 = Math.Max(y1, q.Y); z1 = Math.Max(z1, q.Z);
                    }
                }
                double pad = Math.Max(1.5 * Feet, .055 * Math.Max(x1-x0, y1-y0));
                Bounds = new BoundingBoxXYZ {
                    Transform = tr,
                    Min = new XYZ(x0-pad, y0-pad, z0-2*Feet),
                    Max = new XYZ(x1+pad, y1+pad, z1+2*Feet)
                };
                Center = tr.OfPoint((Bounds.Min + Bounds.Max) * .5);
            }
        }

        internal static void Validate(Document d, JObject data) => _ = new Placement(d, data);

        static View3D DedicatedView(Document d, Placement p)
        {
            var schema = Schema.Lookup(ViewTag);
            if (schema == null)
            {
                var b = new SchemaBuilder(ViewTag);
                b.SetSchemaName("BIMaestroGirationView");
                b.AddSimpleField("Owner", typeof(string));
                schema = b.Finish();
            }
            var owner = schema.GetField("Owner");
            var views = new FilteredElementCollector(d).OfClass(typeof(View)).Cast<View>().ToList();
            var view = views.OfType<View3D>().FirstOrDefault(v => {
                if (v.IsTemplate || v.IsPerspective) return false;
                var e = v.GetEntity(schema);
                return e.IsValid() && e.Get<string>(owner) == v.UniqueId;
            });
            if (view == null)
            {
                var type = new FilteredElementCollector(d).OfClass(typeof(ViewFamilyType)).Cast<ViewFamilyType>()
                    .First(t => t.ViewFamily == ViewFamily.ThreeDimensional);
                view = View3D.CreateIsometric(d, type.Id);
                string name = ViewName;
                for (int n = 2; views.Any(v => string.Equals(v.Name, name, StringComparison.OrdinalIgnoreCase)); n++)
                    name = ViewName + " " + n;
                view.Name = name;
                var tag = new Entity(schema);
                tag.Set(owner, view.UniqueId);
                view.SetEntity(tag);
            }
            if (view.IsLocked)
                throw new InvalidOperationException("Déverrouille l’orientation de la vue « " + view.Name + " » avant le réimport.");
            view.ViewTemplateId = ElementId.InvalidElementId;
            view.DetailLevel = ViewDetailLevel.Fine;
            view.DisplayStyle = DisplayStyle.Shading;
            view.AreAnnotationCategoriesHidden = true;
            view.SunlightIntensity = 27;
            view.ShadowIntensity = 10;
            var tone = new Color(242, 244, 240);
            using var background = ViewDisplayBackground.CreateGradient(tone, tone, tone);
            view.SetBackground(background);
            using var display = view.GetViewDisplayModel();
            display.SmoothEdges = true;
            view.SetViewDisplayModel(display);
            var eye = (XYZ.BasisZ - p.Across*.55 + p.Along*.15).Normalize();
            var up = (XYZ.BasisZ - eye*eye.Z).Normalize();
            view.SetOrientation(new ViewOrientation3D(p.Center + eye*5000, up, -eye));
            view.SaveOrientation();
            view.SetSectionBox(p.Bounds);
            view.IsSectionBoxActive = true;
            foreach (var cat in new[] { BuiltInCategory.OST_SectionBox, BuiltInCategory.OST_Levels,
                BuiltInCategory.OST_Grids, BuiltInCategory.OST_ProjectBasePoint, BuiltInCategory.OST_SharedBasePoint,
                BuiltInCategory.OST_IOS_GeoSite, BuiltInCategory.OST_Planting })
            {
                var id = new ElementId(cat);
                if (view.CanCategoryBeHidden(id)) view.SetCategoryHidden(id, true);
            }
            var generic = new ElementId(BuiltInCategory.OST_GenericModel);
            if (view.CanCategoryBeHidden(generic)) view.SetCategoryHidden(generic, false);
            // All visibility changes are local to this one view. Keep the terrain
            // and the buildings as context, while clearing overhead tree crowns.
            var hide = new List<ElementId>();
            // Respect the composite terrain already prepared in the tagged Atelier
            // view. Showing the original survey too produces stripes at grade.
            // Never take element IDs or visibility instructions from the export.
            var atelier = Schema.Lookup(new Guid("30bd3c99-0c55-43c7-81a2-997a296b6965"));
            var source = atelier == null ? null : views.OfType<View3D>().FirstOrDefault(v => {
                if (v.IsTemplate) return false;
                var tag = v.GetEntity(atelier);
                return tag.IsValid() && tag.Get<string>(atelier.GetField("Owner")) == v.UniqueId;
            });
            if (source != null)
            {
                // Certain legacy imports carry their own terrain and road layers.
                // Read the saved visibility of the original elements, including
                // pre-existing imports that have no entry in _terrainHidden.
                var context = new ElementMulticlassFilter(new List<Type> {
                    typeof(Toposolid), typeof(Floor), typeof(DirectShape), typeof(Group),
                    typeof(ImportInstance), typeof(PropertyLine), typeof(CurveElement)
                });
                foreach (var item in new FilteredElementCollector(d).WherePasses(context).WhereElementIsNotElementType())
                {
                    if (item is DirectShape sh && (sh.ApplicationId == App || sh.ApplicationId == "BIMaestro.Atelier"))
                        continue;
                    if (item is CurveElement && item is not ModelCurve) continue;
                    if (item.IsHidden(source) && !item.IsHidden(view) && item.CanBeHidden(view)) hide.Add(item.Id);
                }
            }
            foreach (var s in new FilteredElementCollector(d).OfClass(typeof(DirectShape)).Cast<DirectShape>())
            {
                if (s.ApplicationId != "BIMaestro.Atelier" ||
                    s.ApplicationDataId?.StartsWith("atelier|", StringComparison.Ordinal) != true) continue;
                if (s.Name.StartsWith("BIMaestro · Atelier · Arbres", StringComparison.OrdinalIgnoreCase))
                {
                    if (!s.IsHidden(view) && s.CanBeHidden(view)) hide.Add(s.Id);
                }
                else
                {
                    using var faded = source?.GetElementOverrides(s.Id) ?? new OverrideGraphicSettings();
                    faded.SetSurfaceTransparency(0).SetHalftone(true);
                    view.SetElementOverrides(s.Id, faded);
                }
            }
            if (hide.Count > 0) view.HideElements(hide);
            return view;
        }

        static string LayerName(string name) => name switch {
            "VEHICULE" => "Véhicule",
            "VOIRIE" => "Voirie",
            "MARGE" => "Marge",
            "ENVELOPPE" => "Emprise balayée",
            "AXE" => "Axe de giration",
            "ROUES" => "Traces de roues",
            "ALERTES" => "Alertes",
            _ => name
        };

        internal static View3D Apply(Document d, JObject data, Action<string> log)
        {
            var placement = new Placement(d, data);
            // Match both the product marker and the originating element itself.
            // Copied shapes retain the old data ID but have a new Revit UniqueId.
            var previous = new FilteredElementCollector(d).OfClass(typeof(DirectShape)).Cast<DirectShape>()
                .Where(s => s.ApplicationId == App &&
                    s.ApplicationDataId?.StartsWith("giration|" + s.UniqueId + "|", StringComparison.Ordinal) == true)
                .Select(s => s.Id).ToHashSet();
            var pattern = new FilteredElementCollector(d).OfClass(typeof(FillPatternElement)).Cast<FillPatternElement>()
                .First(f => f.GetFillPattern().IsSolidFill).Id;
            var paints = new FilteredElementCollector(d).OfClass(typeof(Material)).Cast<Material>()
                .Where(m => m.Name.StartsWith(Prefix, StringComparison.OrdinalIgnoreCase))
                .ToDictionary(m => m.Name, StringComparer.OrdinalIgnoreCase);
            ElementId Paint(string hex)
            {
                var name = Prefix + hex.ToUpperInvariant();
                var c = RGB(hex);
                if (paints.TryGetValue(name, out var old))
                {
                    var prev = old.Color;
                    if (prev.Red == c.Red && prev.Green == c.Green && prev.Blue == c.Blue) return old.Id;
                    name += " " + Guid.NewGuid().ToString("N").Substring(0, 6);
                }
                var mat = (Material)d.GetElement(Material.Create(d, name));
                mat.UseRenderAppearanceForShading = false;
                mat.Color = c;
                mat.SurfaceForegroundPatternId = pattern;
                mat.SurfaceForegroundPatternColor = c;
                paints[name] = mat;
                return mat.Id;
            }

            // Whitelist the mesh fields. In particular never forward any
            // replacement IDs, presentation settings or model paths from JSON.
            var layers = new JArray();
            foreach (var layer in (JArray)data["layers"]!)
                layers.Add(new JObject {
                    ["name"] = LayerName((string)layer["name"]!),
                    ["color"] = (string)layer["color"]!,
                    ["xyz"] = layer["positions"]!
                });
            using var tx = new Transaction(d, "BIMaestro · Giration 3D");
            if (tx.Start() != TransactionStatus.Started)
                throw new InvalidOperationException("Impossible de démarrer l’import de la giration.");
            try
            {
                if (previous.Count > 0)
                {
                    var deleted = d.Delete(previous.ToList());
                    if (!previous.SetEquals(deleted))
                        throw new InvalidOperationException("Des éléments dépendent de la giration précédente. Import annulé pour les conserver.");
                }
                var view = DedicatedView(d, placement);
                // Reuse the checked tessellator, not the site import command.
                // Only IDs newly created in this transaction are relabelled.
                var ids = AtelierGeometry.Build(d, new JObject { ["layers"] = layers }, Paint, placement.Map, log);
                foreach (var id in ids)
                {
                    var shape = (DirectShape)d.GetElement(id);
                    var batch = shape.ApplicationDataId.Split('|');
                    var color = RGB(batch.Last());
                    shape.ApplicationId = App;
                    shape.ApplicationDataId = "giration|" + shape.UniqueId + "|" + string.Join("|", batch.Skip(1));
                    shape.Name = Prefix + (string)layers[int.Parse(batch[1])]["name"]!;
                    using var tint = new OverrideGraphicSettings()
                        .SetSurfaceForegroundPatternId(pattern).SetSurfaceForegroundPatternColor(color)
                        .SetSurfaceForegroundPatternVisible(true).SetSurfaceTransparency(0)
                        .SetProjectionLineColor(color).SetProjectionLineWeight(1);
                    view.SetElementOverrides(id, tint);
                }
                if (tx.Commit() != TransactionStatus.Committed)
                    throw new InvalidOperationException("Revit n’a pas validé la giration.");
                log($"Giration · {ids.Count} objets, {previous.Count} remplacés · {data["vehicle"]} à {Number(data["station"]):F1} m.");
                return view;
            }
            catch
            {
                if (tx.GetStatus() == TransactionStatus.Started) tx.RollBack();
                throw;
            }
        }
    }
}
