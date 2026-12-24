#if REVIT2025_OR_GREATER || REVIT2024
using Autodesk.Revit.DB;
using System;
using System.Collections.Generic;
using System.Linq;

namespace BIMaestro.VideoGames
{
    internal static class GameSiteOverlap
    {
        // Diagnostic XY, in internal feet. No document elements or transactions are created.
        // Project both sets of contours to Z=0 and intersect unit-height temporary solids.
        // The volume in cubic feet is thus numerically the area in square feet.
        internal static Solid Footprint(IList<CurveLoop> loops)
        {
            if (loops.Count == 0) throw new InvalidOperationException("Profil vide.");
            var flat = new List<CurveLoop>();
            foreach (var ring in loops)
            {
                var plane = ring.GetPlane();
                if (Math.Abs(plane.Normal.Z) < .99999999)
                    throw new InvalidOperationException("Contour non horizontal.");
                var offset = Transform.CreateTranslation(new XYZ(0, 0, -plane.Origin.Z));
                flat.Add(CurveLoop.CreateViaTransform(ring, offset));
            }
            return GeometryCreationUtilities.CreateExtrusionGeometry(flat, XYZ.BasisZ, 1);
        }

        private static Solid Existing(Toposolid terrain)
        {
            var sketch = terrain.Document.GetElement(terrain.SketchId) as Sketch;
            if (sketch != null)
            {
                var loops = new List<CurveLoop>();
                foreach (CurveArray ring in sketch.Profile)
                    loops.Add(CurveLoop.Create(ring.Cast<Curve>().ToList()));
                if (loops.Count > 0) return Footprint(loops);
            }
            // Some point-based sites have no accessible sketch. Use the actual
            // projected solid including its inner boundaries, never its box as a polygon.
            var geometry = terrain.get_Geometry(new Options());
            if (geometry == null) throw new InvalidOperationException("Géométrie absente.");
            var solid = geometry.OfType<Solid>().Single(s => s.Faces.Size > 0);
            var plane = Plane.CreateByNormalAndOrigin(XYZ.BasisZ, XYZ.Zero);
            using (var shadow = ExtrusionAnalyzer.Create(solid, plane, XYZ.BasisZ))
                return Footprint(shadow.GetExtrusionBase().GetEdgesAsCurveLoops());
        }

        internal static double IntersectionM2(Solid first, Solid second)
        {
            using (var overlap = BooleanOperationsUtils.ExecuteBooleanOperation(
                first, second, BooleanOperationsType.Intersect))
                return Math.Abs(overlap.Volume) * .3048 * .3048;
        }

        internal static string Check(Document doc, IList<CurveLoop> incoming, ISet<ElementId> owned)
        {
            var hits = new List<string>();
            var unknown = new List<string>();
            var sites = new FilteredElementCollector(doc).OfClass(typeof(Toposolid))
                .Cast<Toposolid>().Where(t => t.HostTopoId == ElementId.InvalidElementId && !owned.Contains(t.Id))
                .ToList();
            if (sites.Count == 0) return "";
            try
            {
                using (var target = Footprint(incoming))
                {
                    var box = target.GetBoundingBox();
                    var corners = new List<XYZ>();
                    foreach (var x in new[] { box.Min.X, box.Max.X })
                    foreach (var y in new[] { box.Min.Y, box.Max.Y })
                    foreach (var z in new[] { box.Min.Z, box.Max.Z })
                        corners.Add(box.Transform.OfPoint(new XYZ(x, y, z)));
                    double xmin = corners.Min(p => p.X), xmax = corners.Max(p => p.X),
                        ymin = corners.Min(p => p.Y), ymax = corners.Max(p => p.Y);
                    foreach (var site in sites)
                    {
                        try
                        {
                            var bounds = site.get_BoundingBox(null);
                            // The solid box is in local coordinates; only use a world-aligned
                            // box for early rejection. Z is deliberately ignored.
                            if (bounds != null && bounds.Transform.IsIdentity &&
                                (bounds.Max.X <= xmin || bounds.Min.X >= xmax ||
                                 bounds.Max.Y <= ymin || bounds.Min.Y >= ymax)) continue;
                            using (var existing = Existing(site))
                            {
                                double area = IntersectionM2(target, existing);
                                if (area > .0001) hits.Add($"ID {site.Id} ({area:0.####} m²)");
                            }
                        }
                        catch (Exception ex) when (!(ex is OutOfMemoryException))
                        {
                            unknown.Add(site.Id.ToString());
                        }
                    }
                }
            }
            catch (Exception ex) when (!(ex is OutOfMemoryException))
            {
                return "\n\nContrôle des emprises impossible. Vérifie la découpe du terrain avant d’importer.";
            }
            if (hits.Count + unknown.Count == 0) return "";
            string ListItems(List<string> items) => string.Join(", ", items.Take(6)) +
                (items.Count > 6 ? $" et {items.Count - 6} autres" : "");
            return (hits.Count == 0 ? "" : "\n\nChevauchement en plan avec les terrains existants, toutes altitudes confondues. " + ListItems(hits)) +
                (unknown.Count == 0 ? "" : "\n\nEmprise à vérifier manuellement pour les terrains " + ListItems(unknown)) +
                "\nCes terrains seront conservés. Pour éviter la superposition, clique sur Annuler, publie les terrains concernés dans la vue 3D puis active le raccord au sol dans « Découpe du terrain » et réexporte.";
        }
    }
}
#endif
