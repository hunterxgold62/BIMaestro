#nullable enable
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Linq;
using Autodesk.Revit.DB;
using Newtonsoft.Json.Linq;

namespace BIMaestro.Atelier
{
    /// <summary>
    /// Converts the cropped, coloured geometry of one Atelier scene. The caller owns
    /// the transaction and must roll it back if any layer cannot be placed.
    /// </summary>
    internal static class AtelierGeometry
    {
        private const int TriangleBatch = 6000;
        private const int BoxBatch = 384;
        private const string App = "BIMaestro.Atelier";

        internal static List<ElementId> Build(Document doc, JObject data,
            Func<string, ElementId> material, Func<double, double, double, XYZ> toRevit,
            Action<string> log)
        {
            if (!(data["layers"] is JArray layers)) throw new InvalidDataException("Calques absents.");
            long boxes = 0;
            foreach (var layer in layers) boxes += (layer["boxes"] as JArray)?.Count / 12 ?? 0;
            return Build(doc, data, material, toRevit, log, boxes <= 4000);
        }

        // A caller may explicitly request rectangular solids for a high-detail export.
        internal static List<ElementId> Build(Document doc, JObject data,
            Func<string, ElementId> material, Func<double, double, double, XYZ> toRevit,
            Action<string> log, bool solidDetails)
        {
            if (!doc.IsModifiable) throw new InvalidOperationException("Transaction Revit requise.");
            if (!(data["layers"] is JArray layers) || layers.Count == 0 || layers.Count > 4096)
                throw new InvalidDataException("Liste de calques invalide.");
            var created = new List<ElementId>();
            var watch = Stopwatch.StartNew();
            var origin = toRevit(0, 0, 0);
            long nTriangles = 0, nBoxes = 0;
            int dropped = 0, retries = 0, merged = 0;
            for (int l = 0; l < layers.Count; l++)
            {
                if (!(layers[l] is JObject layer)) throw new InvalidDataException("Calque illisible.");
                var name = (string?)layer["name"] ?? "Contexte";
                if (name.Length > 90) name = name.Substring(0, 90);
                var color = (string?)layer["color"];
                if (color == null || color.Length != 7 || color[0] != '#' || !color.Skip(1).All(Uri.IsHexDigit))
                    throw new InvalidDataException("Couleur invalide pour " + name + ".");
                var xyz = Numbers(layer, "xyz", 9);
                var boxes = Numbers(layer, "boxes", 12);
                nTriangles += xyz.Count / 9;
                nBoxes += boxes.Count / 12;
                if (nTriangles > 2000000 || nBoxes > 100000)
                    throw new InvalidDataException("Le contexte dépasse la capacité de l’atelier. Réduis le socle.");
                if (xyz.Count == 0 && boxes.Count == 0) continue;
                var mat = material(color);
                if (mat == null || mat == ElementId.InvalidElementId)
                    throw new InvalidDataException("Matériau indisponible pour " + name + ".");
                int previous = created.Count, oldDropped = dropped, oldRetries = retries;
                var category = new ElementId(BuiltInCategory.OST_GenericModel);
                var label = "BIMaestro · Atelier · " + name;
                bool planar = name.StartsWith("Bâtiment", StringComparison.OrdinalIgnoreCase) ||
                              name.StartsWith("Façade", StringComparison.OrdinalIgnoreCase);

                DirectShape NewShape()
                {
                    var shape = DirectShape.CreateElement(doc, category);
                    shape.ApplicationId = App;
                    shape.ApplicationDataId = "atelier|" + l + "|" + (created.Count - previous) + "|" + color.ToUpperInvariant();
                    shape.Name = label;
                    created.Add(shape.Id);
                    return shape;
                }

                for (int start = 0; start < xyz.Count; start += 9 * TriangleBatch)
                {
                    int end = Math.Min(xyz.Count, start + 9 * TriangleBatch);
                    var vertices = new List<XYZ>();
                    var ids = new Dictionary<(double, double, double), int>();
                    var triangles = new List<Triangle>((end - start) / 9);
                    int Vertex(int i)
                    {
                        var key = (Number(xyz[i]), Number(xyz[i + 1]), Number(xyz[i + 2]));
                        if (ids.TryGetValue(key, out int index)) return index;
                        var point = toRevit(key.Item1, key.Item2, key.Item3);
                        CheckPoint(point);
                        index = vertices.Count;
                        ids.Add(key, index);
                        vertices.Add(point);
                        return index;
                    }
                    for (int i = start; i < end; i += 9)
                    {
                        var face = new Triangle(Vertex(i), Vertex(i + 3), Vertex(i + 6));
                        if (!face.Valid(vertices)) { dropped++; continue; }
                        triangles.Add(face);
                    }
                    if (triangles.Count == 0) continue;
                    var shape = NewShape();
                    if (planar)
                    {
                        try
                        {
                            int count = 0;
                            using var builder = new TessellatedShapeBuilder();
                            builder.OpenConnectedFaceSet(true);
                            AddPanels(builder, vertices, triangles, mat, ref count);
                            builder.CloseConnectedFaceSet();
                            Store(shape, builder, true, triangles.Count);
                            merged += count;
                            continue;
                        }
                        catch (Exception ex) when (GeometryError(ex))
                        {
                            // A clipped edge or a touching neighbour can prevent creation
                            // of a shell. Retry those exact triangles, not a flat replacement.
                            retries++;
                        }
                    }
                    void WriteTriangle(TessellatedShapeBuilder builder, int i)
                    {
                        var t = triangles[i];
                        builder.AddFace(new TessellatedFace(
                            new[] { vertices[t.A], vertices[t.B], vertices[t.C] }, mat));
                    }
                    try
                    {
                        StoreMesh(shape, triangles.Count, WriteTriangle, false, ref retries);
                    }
                    catch (Exception ex) when (GeometryError(ex))
                    {
                        // Only after Revit refused the original batch and independent
                        // face sets, remove sub-tolerance slivers at clipped road edges.
                        int tiny = triangles.RemoveAll(t => !t.Valid(vertices, doc.Application.ShortCurveTolerance));
                        if (tiny == 0 || triangles.Count == 0)
                            throw new InvalidDataException($"{label} · lot {start / 9} · {ex.Message}", ex);
                        dropped += tiny;
                        log($"{label} · {tiny} lamelles sous la tolérance de Revit écartées après refus du lot.");
                        StoreMesh(shape, triangles.Count, WriteTriangle, false, ref retries);
                    }
                }

                using (var library = new Rectangles(mat))
                {
                    for (int start = 0; start < boxes.Count; start += BoxBatch * 12)
                    {
                        int end = Math.Min(boxes.Count, start + BoxBatch * 12);
                        var parts = new List<Box>((end - start) / 12);
                        for (int i = start; i < end; i += 12)
                        {
                            XYZ Read(int j) => toRevit(Number(boxes[j]), Number(boxes[j + 1]), Number(boxes[j + 2]));
                            var box = new Box(Read(i), Read(i + 3) - origin, Read(i + 6) - origin, Read(i + 9) - origin);
                            parts.Add(box);
                        }
                        var shape = NewShape();
                        if (solidDetails)
                        {
                            try
                            {
                                library.Place(shape, parts);
                                continue;
                            }
                            catch (Exception ex) when (GeometryError(ex))
                            {
                                retries++;
                            }
                        }
                        StoreMesh(shape, parts.Count, (builder, i) => parts[i].Add(builder, mat),
                            true, ref retries);
                    }
                }
                log($"{name} {color} · {xyz.Count / 9} triangles, {boxes.Count / 12} boîtes, " +
                    $"{created.Count - previous} objets, {dropped - oldDropped} faces dégénérées, " +
                    $"{retries - oldRetries} reprises · {watch.Elapsed.TotalSeconds:F1} s");
                if (created.Count == previous)
                    throw new InvalidDataException("Le calque " + name + " ne contient aucune face exploitable.");
            }
            if (created.Count == 0) throw new InvalidDataException("La scène est vide.");
            log($"Atelier · {created.Count} objets, {nTriangles} triangles, {nBoxes} boîtes, " +
                $"{merged} paires coplanaires réunies, {dropped} faces dégénérées, {retries} reprises.");
            return created;
        }

        private static JArray Numbers(JObject layer, string key, int stride)
        {
            if (layer[key] == null) return new JArray();
            if (!(layer[key] is JArray values) || values.Count % stride != 0)
                throw new InvalidDataException("Coordonnées incomplètes pour " + key + ".");
            return values;
        }

        private static double Number(JToken? value)
        {
            if (value == null || (value.Type != JTokenType.Float && value.Type != JTokenType.Integer))
                throw new InvalidDataException("Nombre attendu.");
            var n = (double)value;
            if (!double.IsFinite(n) || Math.Abs(n) > 100000)
                throw new InvalidDataException("Coordonnées locales hors limites.");
            return n;
        }

        private static void CheckPoint(XYZ p)
        {
            if (!XYZ.IsWithinLengthLimits(p)) throw new InvalidDataException("Point hors des limites de Revit.");
        }

        private static bool GeometryError(Exception e) =>
            e is Autodesk.Revit.Exceptions.ArgumentException ||
            e is Autodesk.Revit.Exceptions.InvalidOperationException ||
            e is ArgumentException || e is InvalidOperationException;

        private static void Store(DirectShape shape, TessellatedShapeBuilder builder,
            bool sheets, int triangles)
        {
            builder.Target = sheets ? TessellatedShapeBuilderTarget.AnyGeometry : TessellatedShapeBuilderTarget.Mesh;
            builder.Fallback = sheets ? TessellatedShapeBuilderFallback.Mesh : TessellatedShapeBuilderFallback.Salvage;
            builder.Build();
            var result = builder.GetBuildResult();
            if ((sheets && result.HasInvalidData) || result.Outcome == TessellatedShapeBuilderOutcome.Nothing)
                throw new InvalidOperationException("Le lot contient une géométrie non valide.");
            var geometry = result.GetGeometricalObjects();
            try
            {
                if (geometry.Count == 0 || (geometry.All(g => g is Mesh) &&
                    geometry.OfType<Mesh>().Sum(g => g.NumTriangles) != triangles))
                    throw new InvalidOperationException("Le maillage Revit a perdu des faces.");
                shape.SetShape(geometry);
            }
            finally
            {
                foreach (var item in geometry) item.Dispose();
            }
        }

        // A face set with duplicated or meeting edges may be non-manifold.
        // On failure split the batch down to independent components. Never
        // silently keep an incomplete salvage result or an empty DirectShape.
        private static void StoreMesh(DirectShape shape, int length,
            Action<TessellatedShapeBuilder, int> add, bool boxes, ref int retries)
        {
            for (int stride = boxes ? 1 : length; ; stride = stride > 128 ? 128 : 1)
            {
                try
                {
                    using var builder = new TessellatedShapeBuilder();
                    for (int start = 0; start < length; start += stride)
                    {
                        builder.OpenConnectedFaceSet(false);
                        for (int i = start; i < Math.Min(length, start + stride); i++) add(builder, i);
                        builder.CloseConnectedFaceSet();
                    }
                    Store(shape, builder, false, length * (boxes ? 12 : 1));
                    return;
                }
                catch (Exception ex) when (stride > 1 && GeometryError(ex))
                {
                    retries++;
                }
            }
        }

        private readonly struct Triangle
        {
            public readonly int A, B, C;
            public Triangle(int a, int b, int c) { A = a; B = b; C = c; }
            public int At(int index) => index % 3 == 0 ? A : index % 3 == 1 ? B : C;
            public bool Valid(List<XYZ> points, double tolerance = 0.00001)
            {
                if (A == B || B == C || A == C) return false;
                var a = points[A];
                var b = points[B];
                var c = points[C];
                // Tessellated geometry has a finer tolerance than model curves.
                // Keep narrow road stripes and clipped edges which are not solids.
                var longest = Math.Max(a.DistanceTo(b), Math.Max(a.DistanceTo(c), b.DistanceTo(c)));
                return (b - a).CrossProduct(c - a).GetLength() > tolerance * longest;
            }
        }

        // Join only pairs sharing a reversed edge, a plane and a convex outline.
        private static void AddPanels(TessellatedShapeBuilder builder, List<XYZ> p,
            List<Triangle> triangles, ElementId mat, ref int merged)
        {
            var edges = new Dictionary<(int, int), (int face, int corner)>();
            for (int i = 0; i < triangles.Count; i++)
            {
                var t = triangles[i];
                for (int j = 0; j < 3; j++)
                {
                    var edge = (t.At(j), t.At(j + 1));
                    if (!edges.TryAdd(edge, (i, t.At(j + 2)))) edges[edge] = (-1, -1);
                }
            }
            var consumed = new bool[triangles.Count];
            for (int i = 0; i < triangles.Count; i++)
            {
                if (consumed[i]) continue;
                var t = triangles[i];
                for (int j = 0; j < 3; j++)
                {
                    int u = t.At(j), v = t.At(j + 1);
                    if (edges[(u,v)].face != i || !edges.TryGetValue((v,u), out var adj) ||
                        adj.face <= i || consumed[adj.face]) continue;
                    var a = p[u]; var b = p[adj.corner]; var c = p[v]; var d = p[t.At(j+2)];
                    var n = (c - a).CrossProduct(d - a).Normalize();
                    if (Math.Abs(n.DotProduct(b - a)) > 1e-6 ||
                        (b-a).CrossProduct(c-b).DotProduct(n) <= 1e-9 ||
                        (c-b).CrossProduct(d-c).DotProduct(n) <= 1e-9 ||
                        (a-d).CrossProduct(b-a).DotProduct(n) <= 1e-9) continue;
                    builder.AddFace(new TessellatedFace(new[] { a, b, c, d }, mat));
                    consumed[adj.face] = consumed[i] = true;
                    merged++;
                    break;
                }
                if (!consumed[i]) builder.AddFace(new TessellatedFace(new[] { p[t.A], p[t.B], p[t.C] }, mat));
            }
        }

        private readonly struct Box
        {
            internal readonly XYZ Center, U, V, W;
            internal Box(XYZ center, XYZ u, XYZ v, XYZ w)
            {
                if (Math.Min(u.GetLength(), Math.Min(v.GetLength(), w.GetLength())) < 1e-5 ||
                    Math.Abs(u.Normalize().DotProduct(v.Normalize().CrossProduct(w.Normalize()))) < 0.999)
                    throw new InvalidDataException("Axes de panneau invalides.");
                Center = center; U = u; V = v; W = w;
                CheckPoint(center);
            }

            internal void Add(TessellatedShapeBuilder builder, ElementId mat)
            {
                var a = Center - (U + V + W) * 0.5;
                var b = a + U;
                var c = b + V;
                var d = a + V;
                var e = a + W;
                var f = b + W;
                var g = c + W;
                var h = d + W;
                void Face(XYZ x, XYZ y, XYZ z, XYZ q) =>
                    builder.AddFace(new TessellatedFace(new[] { x, y, z, q }, mat));
                Face(a, d, c, b); Face(e, f, g, h);
                Face(a, b, f, e); Face(b, c, g, f);
                Face(c, d, h, g); Face(d, a, e, h);
            }
        }

        // Reuse a rectangular solid per distinct set of dimensions and colour.
        // No family types or definitions are permanently added to the document.
        private sealed class Rectangles : IDisposable
        {
            private readonly Dictionary<(double, double, double), Solid> templates = new();
            private readonly ElementId material;
            internal Rectangles(ElementId id) { material = id; }

            internal void Place(DirectShape shape, List<Box> boxes)
            {
                var objects = new List<GeometryObject>(boxes.Count);
                try
                {
                    foreach (var b in boxes)
                    {
                        var key = (Math.Round(b.U.GetLength(), 6), Math.Round(b.V.GetLength(), 6),
                            Math.Round(b.W.GetLength(), 6));
                        if (!templates.TryGetValue(key, out var solid))
                        {
                            var (w, h, d) = key;
                            var corner = new XYZ(-w * .5, -h * .5, -d * .5);
                            using var loop = CurveLoop.Create(new Curve[] {
                                    Line.CreateBound(corner, corner + XYZ.BasisX * w),
                                    Line.CreateBound(corner + XYZ.BasisX * w, corner + XYZ.BasisX * w + XYZ.BasisY * h),
                                    Line.CreateBound(corner + XYZ.BasisX * w + XYZ.BasisY * h, corner + XYZ.BasisY * h),
                                    Line.CreateBound(corner + XYZ.BasisY * h, corner),
                                });
                            using var opts = new SolidOptions(material, ElementId.InvalidElementId);
                            solid = GeometryCreationUtilities.CreateExtrusionGeometry(new[] { loop }, XYZ.BasisZ, d, opts);
                            templates.Add(key, solid);
                        }
                        using var tf = Transform.Identity;
                        tf.Origin = b.Center;
                        tf.BasisX = b.U.Normalize();
                        tf.BasisZ = b.U.CrossProduct(b.V).Normalize();
                        tf.BasisY = tf.BasisZ.CrossProduct(tf.BasisX);
                        objects.Add(SolidUtils.CreateTransformed(solid, tf));
                    }
                    shape.SetShape(objects);
                }
                finally
                {
                    foreach (var item in objects) item.Dispose();
                }
            }

            public void Dispose()
            {
                foreach (var s in templates.Values) s.Dispose();
            }
        }
    }
}
