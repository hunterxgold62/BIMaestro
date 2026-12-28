using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.IO.Compression;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using Autodesk.Navisworks.Api;
using BIMaestro.VideoGames;
using Newtonsoft.Json;
using Point = System.Windows.Media.Media3D.Point3D;
using Item = BIMaestro.VideoGames.MepPublicationDiff.Item;

namespace BIMaestro.Navisworks.Services
{
    // One source model per side. Local Revit IDs are only unique inside their source model.
    internal sealed class ComparisonSnapshot
    {
        private const string Format = "BIMaestro.Navisworks/1";
        public string Schema { get; set; }
        public string Title { get; set; }
        public Item[] Items { get; set; }

        private sealed class ObjectBounds
        {
            internal Item Data;
            internal double X = double.MaxValue, Y = double.MaxValue, Z = double.MaxValue;
            internal double A = double.MinValue, B = double.MinValue, C = double.MinValue;
            internal void Add(BoundingBox3D bounds)
            {
                var min = bounds.Min;
                var max = bounds.Max;
                X = Math.Min(X, min.X); Y = Math.Min(Y, min.Y); Z = Math.Min(Z, min.Z);
                A = Math.Max(A, max.X); B = Math.Max(B, max.Y); C = Math.Max(C, max.Z);
            }
            internal Item Finish(double scale)
            {
                Data.Center = new[] { (X+A)*scale/2, (Z+C)*scale/2, -(Y+B)*scale/2 };
                Data.Size = new[] { (A-X)*scale, (C-Z)*scale, (B-Y)*scale };
                return Data;
            }
        }

        internal static async Task<ComparisonSnapshot> Capture(Document doc, Model model, string title,
            Action<string> status, CancellationToken token)
        {
            var pub = model.PublishProperties;
            if (pub != null && (!pub.AllowResave ||
                Equals(typeof(PublishProperties).GetProperty("PreventObjectPropertyExport")?.GetValue(pub), true)))
                throw new InvalidOperationException("Ce NWD protégé interdit la réutilisation de la maquette ou de ses propriétés.");
            double scale = UnitConversion.ScaleFactor(doc.Units, Units.Feet);
            var all = new List<ObjectBounds>();
            var stack = new Stack<(ModelItem node, ObjectBounds owner, string level)>();
            stack.Push((model.RootItem, null, ""));
            var clock = Stopwatch.StartNew();
            while (stack.Count != 0)
            {
                token.ThrowIfCancellationRequested();
                if (clock.ElapsedMilliseconds > 90)
                {
                    status($"Lecture de {title}  ·  {all.Count:N0} objets visibles…");
                    await Task.Delay(1, token);
                    clock.Restart();
                }
                var (node, owner, level) = stack.Pop();
                if (node.IsHidden) continue;
                bool geometry = node.HasGeometry;
                if (node.ClassName == "LcRevitLayer") level = node.DisplayName;
                // Revit family instances carry the occurrence ID. A composite below them
                // often identifies the symbol shared by hundreds of occurrences.
                bool occurrence = node.ClassName == "LcRevitInstance" || node.ClassName == "LcRevitGroup";
                bool symbol = node.ClassName == "LcRevitComposite" && owner != null && !string.IsNullOrEmpty(owner.Data.StableKey);
                if (!symbol && (occurrence || node.IsComposite || node.IsInsert || (owner == null && (geometry ||
                    (node.ClassName ?? "").IndexOf("Ifc", StringComparison.OrdinalIgnoreCase) >= 0))))
                {
                    var meta = NavisworksBimMetadata.Read(node, comparison: true);
                    if (meta.IsStorey) { level = meta.Name; owner = null; }
                    else if (owner == null || (meta.HasObjectIdentity &&
                        !(node.ClassName == "LcRevitInstance" && meta.Category == "Instance" && owner.Data.Category != "")))
                    {
                        string id = meta.SourceId.Trim();
                        if (id == "-1" || id == "0" || id == Guid.Empty.ToString()) id = "";
                        var guid = node.InstanceGuid;
                        string key = id.Length != 0 ? (meta.Identity.Length > 0 ? "global|" : "id|") + id
                            : guid == Guid.Empty ? "" : "guid|" + guid;
                        owner = new ObjectBounds { Data = new Item {
                            StableKey = key, ElementId = id.Length > 0 ? id : guid == Guid.Empty ? "—" : guid.ToString(),
                            Name = meta.Name, Category = meta.Category, TypeName = meta.Type,
                            LevelName = string.IsNullOrEmpty(level) ? meta.Level : level
                        }};
                    }
                }
                foreach (var child in node.Children) stack.Push((child, owner, level));
                if (!geometry || owner == null || node.Geometry.ActiveTransparency >= 1) continue;
                var bounds = node.BoundingBox();
                if (bounds.IsEmpty) continue;
                if (owner.X == double.MaxValue) all.Add(owner);
                owner.Add(bounds);
            }
            if (all.Count == 0) throw new InvalidOperationException("Aucune géométrie visible dans " + title + ".");
            return new ComparisonSnapshot { Schema = Format, Title = title,
                Items = all.Select(o => o.Finish(scale)).ToArray() };
        }

        internal void Save(string file, CancellationToken token)
        {
            string temp = file + "." + Guid.NewGuid().ToString("N") + ".tmp";
            try
            {
                using (var zip = new ZipArchive(File.Open(temp, FileMode.CreateNew, FileAccess.Write), ZipArchiveMode.Create))
                using (var stream = new StreamWriter(zip.CreateEntry("snapshot.json", CompressionLevel.Fastest).Open()))
                    new JsonSerializer().Serialize(stream, this);
                token.ThrowIfCancellationRequested();
                if (File.Exists(file)) File.Replace(temp, file, null);
                else File.Move(temp, file);
            }
            finally { if (File.Exists(temp)) File.Delete(temp); }
        }

        internal static ComparisonSnapshot Load(string file)
        {
            using var zip = new ZipArchive(File.OpenRead(file), ZipArchiveMode.Read);
            var entry = zip.GetEntry("snapshot.json");
            if (entry == null || entry.Length > 256L * 1024 * 1024) throw new InvalidDataException("Référence absente ou trop volumineuse.");
            using var reader = new JsonTextReader(new StreamReader(entry.Open())) { MaxDepth = 10, DateParseHandling = DateParseHandling.None };
            var result = new JsonSerializer().Deserialize<ComparisonSnapshot>(reader);
            if (result?.Schema != Format || string.IsNullOrWhiteSpace(result.Title) || result.Items == null ||
                result.Items.Length == 0 || result.Items.Any(i => i == null || MepComparisonGeometry.Bounds(i).IsEmpty))
                throw new InvalidDataException("Référence BIMaestro invalide ou incompatible.");
            return result;
        }

        // Only straight, axis-aligned pipe envelopes with a circular section.
        // Never infer an elbow, slope or direction from the diagonal of a box.
        private static bool PipeShape(Item item)
        {
            string category = (item.Category ?? "").ToLowerInvariant();
            if (category != "pipes" && category != "canalisations" &&
                category != "ifcpipesegment" && category != "tuyaux") return false;
            var size = item.Size;
            int axis = Array.IndexOf(size, size.Max()), a = (axis+1)%3, b = (axis+2)%3;
            if (size[a] <= 0 || size[axis] < size[a]*2 || Math.Abs(size[a]-size[b]) > size[a]*.015) return false;
            var points = new Point[8,2];
            var p = (double[])item.Center.Clone();
            for (int k = 0; k < 8; k++)
            {
                p[a] = item.Center[a] + size[a]*.5*Math.Cos(k*Math.PI/4);
                p[b] = item.Center[b] + size[b]*.5*Math.Sin(k*Math.PI/4);
                for (int side = 0; side < 2; side++)
                {
                    p[axis] = item.Center[axis] + (side-.5)*size[axis];
                    points[k,side] = new Point(p[0],p[1],p[2]);
                }
            }
            var triangles = new List<Point>(84);
            void Tri(Point x, Point y, Point z) { triangles.Add(x); triangles.Add(y); triangles.Add(z); }
            for (int k = 0; k < 8; k++)
            {
                int next = (k+1)%8;
                Tri(points[k,0], points[next,0], points[k,1]);
                Tri(points[next,0], points[next,1], points[k,1]);
                if (k == 0 || k == 7) continue;
                Tri(points[0,0], points[next,0], points[k,0]);
                Tri(points[0,1], points[k,1], points[next,1]);
            }
            item.Shape = triangles.ToArray();
            return true;
        }

        internal static MepPublicationDiff.Report Compare(ComparisonSnapshot before, ComparisonSnapshot after, CancellationToken token)
        {
            // Centre both versions on the same point before sending coordinates to Direct3D.
            var origin = after.Items[0].Center;
            Item[] Local(ComparisonSnapshot snapshot)
            {
                int pipeBudget = 1800;
                return snapshot.Items.Select(i => {
                    token.ThrowIfCancellationRequested();
                    var item = new Item { VisibleWall = i.Category == "Murs", Category = i.Category, TypeName = i.TypeName, Name = i.Name, ElementId = i.ElementId,
                        StableKey = i.StableKey, Size = i.Size, LevelName = i.LevelName,
                        Center = new[] { i.Center[0]-origin[0], i.Center[1]-origin[1], i.Center[2]-origin[2] } };
                    if (pipeBudget > 0 && PipeShape(item)) pipeBudget--;
                    return item;
                }).ToArray();
            }
            return MepPublicationDiff.AnalyzeLocal(Local(before), Local(after), before.Title, token);
        }
    }
}
