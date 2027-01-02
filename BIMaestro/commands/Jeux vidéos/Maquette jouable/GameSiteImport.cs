#if REVIT2025_OR_GREATER || REVIT2024
using Autodesk.Revit.DB;
using BitmapProps=Autodesk.Revit.DB.Visual.UnifiedBitmap;
using Autodesk.Revit.DB.ExtensibleStorage;
using Autodesk.Revit.UI;
using Newtonsoft.Json.Linq;
using System;
using W = System.Windows;
using C = System.Windows.Controls;
using M = System.Windows.Media;
using System.Collections.Generic;
using System.Linq;
using System.Security.Cryptography;
using System.Text;

namespace BIMaestro.VideoGames
{
    internal static partial class GameSiteImport
    {
        private const string NeighbourMaterial = "BIMaestro · Bâtiments voisins";
        // Per-user default for projects that do not yet have a context material.
        private static string ColourFile => System.IO.Path.Combine(
            Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),"BIMaestro","Preferences","site-buildings.rgb");

        private static bool PreferenceError(Exception ex) => ex is System.IO.IOException ||
            ex is UnauthorizedAccessException || ex is System.Security.SecurityException;

        private static string ReadBuildingColour()
        {
            try
            {
                string value=System.IO.File.ReadAllText(ColourFile).Trim();
                if(value.Length==6 && value.All(Uri.IsHexDigit))return value.ToUpperInvariant();
            }
            catch(Exception ex) when(PreferenceError(ex)) { }
            return SiteImportWindow.DefaultColour;
        }

        private static void RememberBuildingColour(string value,Action<string,string> report)
        {
            try
            {
                System.IO.Directory.CreateDirectory(System.IO.Path.GetDirectoryName(ColourFile)!);
                System.IO.File.WriteAllText(ColourFile,value);
            }
            catch(Exception ex) when(PreferenceError(ex))
            {
                report("BIMaestro · Couleur","Le site a été importé. Impossible de mémoriser la couleur sur ce poste.");
            }
        }

        private static Color BuildingColour(string rgb) => new Color(
            Convert.ToByte(rgb.Substring(0,2),16),Convert.ToByte(rgb.Substring(2,2),16),Convert.ToByte(rgb.Substring(4,2),16));

        // Join only connected, coplanar triangles. The viewer repeats its vertices
        // per triangle. Shared edges cancel inside a patch, but remain along a
        // ridge, an eave, a courtyard or an actual break in the facade.
        private static bool TryPlanarEnvelope(DirectShape shape, JArray vertices, XYZ anchor, double height, double tol,
            Func<char,ElementId> material, string? finishes)
        {
            try
            {
                var ids=new Dictionary<(double,double,double),int>();
                var points=new List<XYZ>();
                var indices=new int[vertices.Count];
                var edges=new Dictionary<(int,int),int>();
                int Next(int i)=>i%3==2 ? i-2 : i+1;
                for(int i=0;i<indices.Length;i++)
                {
                    var p=Point(vertices[i]);
                    if(Math.Abs(p.X-anchor.X)>500 || Math.Abs(p.Y-anchor.Y)>500 ||
                        p.Z<anchor.Z-.01 || p.Z>anchor.Z+height*2+70)return false;
                    var key=(p.X,p.Y,p.Z);
                    if(!ids.TryGetValue(key,out var id))
                    {
                        id=points.Count;points.Add(p);ids.Add(key,id);
                    }
                    indices[i]=id;
                }
                var normals=new XYZ[indices.Length/3];
                var area=new double[normals.Length];
                for(int i=0;i<indices.Length;i++)
                {
                    int a=indices[i],b=indices[Next(i)];
                    if(a==b || edges.ContainsKey((a,b)))return false;
                    edges.Add((a,b),i/3);
                    if(i%3!=0)continue;
                    var u=points[b]-points[a];
                    var v=points[indices[i+2]]-points[a];
                    var normal=u.CrossProduct(v);
                    area[i/3]=normal.GetLength();
                    if(area[i/3]<tol*Math.Max(u.GetLength(),v.GetLength()))return false;
                    normals[i/3]=normal.Normalize();
                }
                var faces=new List<(XYZ n,XYZ origin,List<IList<XYZ>> loops,char finish)>();
                var owner=Enumerable.Repeat(-1,normals.Length).ToArray();
                // Start with the largest triangle to avoid estimating a plane
                // from a sliver. Compare with that fixed plane throughout.
                foreach(int root in Enumerable.Range(0,normals.Length).OrderByDescending(i=>area[i]))
                {
                    if(owner[root]>=0)continue;
                    var n=normals[root];var origin=points[indices[root*3]];
                    var patch=new List<int>{root};owner[root]=root;
                    for(int j=0;j<patch.Count;j++)
                    {
                        for(int k=3*patch[j];k<3*patch[j]+3;k++)
                        {
                            if(!edges.TryGetValue((indices[Next(k)],indices[k]),out int adj))return false;
                            if(owner[adj]>=0 || n.DotProduct(normals[adj])<0.9999)continue;
                            if(finishes!=null && finishes[adj]!=finishes[root])continue;
                            bool planar=true;
                            for(int l=3*adj;l<3*adj+3;l++)
                                if(Math.Abs(n.DotProduct(points[indices[l]]-origin))>0.0004)planar=false;
                            if(!planar)continue;
                            owner[adj]=root;patch.Add(adj);
                        }
                    }
                    var boundary=new Dictionary<int,int>();
                    foreach(int f in patch)
                        for(int k=3*f;k<3*f+3;k++)
                        {
                            int a=indices[k],b=indices[Next(k)];
                            if(owner[edges[(b,a)]]==root)continue;
                            if(boundary.ContainsKey(a))return false;
                            boundary.Add(a,b);
                        }
                    var loops=new List<IList<XYZ>>();
                    while(boundary.Count>0)
                    {
                        var loop=new List<XYZ>();
                        int first=boundary.Keys.First(),a=first;
                        double signed=0;
                        do
                        {
                            if(!boundary.TryGetValue(a,out int b))return false;
                            loop.Add(points[a]);boundary.Remove(a);
                            signed+=n.DotProduct((points[a]-origin).CrossProduct(points[b]-origin));
                            a=b;
                        }while(a!=first);
                        if(loop.Count<3 || Math.Abs(signed)<tol*tol)return false;
                        if(signed>0)loops.Insert(0,loop);else loops.Add(loop);
                    }
                    if(loops.Count==0)return false;
                    // A ridge can split the top of a vertical wall into several
                    // segments. Rounding the ridge XY and using a single segment
                    // to define the plane amplifies the error where two walls
                    // meet at a shallow angle. Anchor it to both end corners.
                    if(Math.Abs(n.Z)<1e-10 && loops[0].Count>4)
                    {
                        var along=XYZ.BasisZ.CrossProduct(n);
                        var ordered=loops[0].OrderBy(p=>along.DotProduct(p-origin)).ToList();
                        var start=ordered[0];
                        var axis=ordered[ordered.Count-1]-start;
                        var wall=axis.CrossProduct(XYZ.BasisZ).Normalize();
                        if(wall.DotProduct(n)>0.9999 &&
                            loops.All(ring=>ring.All(p=>Math.Abs(wall.DotProduct(p-start))<=0.0004)))
                        {
                            n=wall;
                            origin=start;
                        }
                    }
                    faces.Add((n,origin,loops,finishes?[root] ?? '0'));
                }

                // Revit may reject a long shared edge at the final BRep check even
                // though its plane boundaries are valid. Reuse those boundaries
                // with the independent solid builder before trying raw triangles.
                try
                {
                    using var builder=new BRepBuilder(BRepType.Solid);
                    var shared=new Dictionary<(int,int),BRepBuilderGeometryId>();
                    foreach(var (n,origin,loops,finish) in faces)
                    {
                        var plane=Plane.CreateByNormalAndOrigin(n,origin);
                        var face=builder.AddFace(BRepBuilderSurfaceGeometry.Create(plane,null),false);
                        builder.SetFaceMaterialId(face,material(finish));
                        foreach(var loop in loops)
                        {
                            var loopId=builder.AddLoop(face);
                            for(int k=0;k<loop.Count;k++)
                            {
                                int a=ids[(loop[k].X,loop[k].Y,loop[k].Z)];
                                var q=loop[(k+1)%loop.Count];
                                int b=ids[(q.X,q.Y,q.Z)];
                                if(!shared.TryGetValue((b,a),out var edge))
                                {
                                    edge=builder.AddEdge(BRepBuilderEdgeGeometry.Create(points[a],points[b]));
                                    shared.Add((a,b),edge);
                                    builder.AddCoEdge(loopId,edge,false);
                                }
                                else builder.AddCoEdge(loopId,edge,true);
                            }
                            builder.FinishLoop(loopId);
                        }
                        builder.FinishFace(face);
                    }
                    if(builder.Finish()==BRepBuilderOutcome.Success && builder.IsResultAvailable())
                    {
                        var solid=builder.GetResult();
                        if(solid!=null && solid.Volume>0)
                        {
                            shape.SetShape(new GeometryObject[]{solid});
                            return true;
                        }
                    }
                }
                catch(Exception ex) when (ex is Autodesk.Revit.Exceptions.ApplicationException ||
                    ex is ArgumentException || ex is InvalidOperationException)
                {
                    // Retry below with exactly the same outer rings and courtyards.
                }
                using(var merged=new TessellatedShapeBuilder())
                {
                    merged.OpenConnectedFaceSet(true);
                    foreach(var patch in faces)
                    {
                        var face=new TessellatedFace(patch.loops,material(patch.finish));
                        if(!merged.DoesFaceHaveEnoughLoopsAndVertices(face))return false;
                        merged.AddFace(face);
                    }
                    merged.CloseConnectedFaceSet();
                    merged.Target=TessellatedShapeBuilderTarget.Solid;
                    merged.Fallback=TessellatedShapeBuilderFallback.Abort;
                    merged.Build();
                    var result=merged.GetBuildResult();
                    var geometry=result.GetGeometricalObjects();
                    if(result.HasInvalidData || geometry.Count!=1 || !(geometry[0] is Solid solid) || solid.Volume<=0)return false;
                    shape.SetShape(geometry);
                    return true;
                }
            }
            catch(Exception ex) when (ex is Autodesk.Revit.Exceptions.ArgumentException ||
                ex is Autodesk.Revit.Exceptions.InvalidOperationException ||
                ex is Autodesk.Revit.Exceptions.ApplicationException ||
                ex is ArgumentException || ex is InvalidOperationException)
            {
                // Preserve the measured shape using the validated triangular path.
                return false;
            }
        }

        // Up to 8,000 triangles for recessed openings. Coordinates are internal feet.
        // Keep the entire envelope and all its courtyards in one DirectShape.
        private static bool ApplyEnvelope(DirectShape shape, JToken? token, XYZ anchor, double height, double tol,
            Func<char,ElementId> material, JToken? finishToken)
        {
            if (!(token is JArray vertices) || vertices.Count < 12 || vertices.Count > 24000 || vertices.Count % 3 != 0) return false;
            // One ASCII code per input triangle. Ignore an invalid field as a whole,
            // before resolving any optional material in the Revit document.
            string? finishes=finishToken?.Type==JTokenType.String ? (string?)finishToken : null;
            if(finishes!=null && (finishes.Length!=vertices.Count/3 || finishes.Any(c=>c<'0'||c>'2')))
                finishes=null;
            if(TryPlanarEnvelope(shape,vertices,anchor,height,tol,material,finishes))return true;
            try
            {
                using(var builder = new TessellatedShapeBuilder())
                {
                    builder.OpenConnectedFaceSet(true);
                    int valid = 0;
                    for(int i=0;i<vertices.Count;i+=3)
                    {
                        var tri = new[]{Point(vertices[i]),Point(vertices[i+1]),Point(vertices[i+2])};
                        if(tri.Any(v=>Math.Abs(v.X-anchor.X)>500 || Math.Abs(v.Y-anchor.Y)>500 ||
                            v.Z<anchor.Z-.01 || v.Z>anchor.Z+height*2+70)) return false;
                        var u=tri[1]-tri[0];
                        var v=tri[2]-tri[0];
                        if(u.CrossProduct(v).GetLength()<tol*Math.Max(u.GetLength(),v.GetLength()))continue;
                        var face=new TessellatedFace(tri,material(finishes?[i/3] ?? '0'));
                        if(!builder.DoesFaceHaveEnoughLoopsAndVertices(face))return false;
                        builder.AddFace(face);
                        valid++;
                    }
                    if(valid<4)return false;
                    builder.CloseConnectedFaceSet();
                    builder.Target=TessellatedShapeBuilderTarget.AnyGeometry;
                    builder.Fallback=TessellatedShapeBuilderFallback.Mesh;
                    builder.Build();
                    var result=builder.GetBuildResult();
                    var geometry=result.GetGeometricalObjects();
                    if(geometry.Count==0 || result.HasInvalidData)return false;
                    shape.SetShape(geometry);
                    return true;
                }
            }
            catch(Exception ex) when (ex is Autodesk.Revit.Exceptions.ArgumentException ||
                ex is Autodesk.Revit.Exceptions.InvalidOperationException || ex is ArgumentException || ex is InvalidOperationException)
            {
                return false;
            }
        }
        // Per import, in internal feet. A rejected relief must not invalidate the
        // original building or create a separate, unmanaged Revit element.
        private sealed class FacadeImport
        {
            private static readonly Guid TagId=new Guid("bc758fa8-cd8d-4c0d-a0e3-1a6540eaedc1");
            private const int PerBuilding=4000, Features=300;
            internal const int Total=12000;
            private readonly Dictionary<string,ElementId> materials=new Dictionary<string,ElementId>();
            private readonly Document doc;
            private readonly double tol;
            private Schema? schema=Schema.Lookup(TagId);
            private int budget=Total, added, invalid, limited, fallback, missingEvidence, replaced;
            private int openings, inferred;
            internal FacadeImport(Document document,double tolerance){doc=document;tol=tolerance;}

            internal static bool Reserve(JArray rows,ref int remaining)
            {
                if(rows.Count>PerBuilding||rows.Count>remaining)return false;
                remaining-=rows.Count;
                return true;
            }
            internal static bool Rejected(Exception e) => e is Autodesk.Revit.Exceptions.ApplicationException ||
                e is Autodesk.Revit.Exceptions.ArgumentException || e is Autodesk.Revit.Exceptions.InvalidOperationException ||
                e is ArgumentException || e is InvalidOperationException || e is OverflowException ||
                e is FormatException || e is InvalidCastException;

            private ElementId MaterialFor(string kind)
            {
                if(materials.TryGetValue(kind,out var id))return id;
                var (name,tint)=kind switch {
                    "stone"=>("Pierre",new Color(216,205,187)),
                    "trim"=>("Modénature",new Color(239,229,210)),
                    "sill"=>("Appui",new Color(232,221,200)),
                    "balcony"=>("Balcon",new Color(207,191,170)),
                    "rail"=>("Garde-corps",new Color(69,81,84)),
                    "frame"=>("Menuiserie",new Color(224,219,204)),
                    "glass"=>("Vitrage",new Color(101,125,136)),
                    "door"=>("Porte",new Color(70,98,93)),
                    "sign"=>("Enseigne",new Color(187,185,171)),
                    "metal"=>("Métal",new Color(140,146,142)),
                    _=>throw new InvalidOperationException("Matériau de façade inconnu.")
                };
                return materials[kind]=SiteMaterial(doc,"BIMaestro · Façade · "+name,tint);
            }

            private Solid? Extrude(JObject row,string kind,XYZ low,XYZ high)
            {
                var pts=ArrayOf(row["loop"],3,32).Select(Point).ToArray();
                var delta=Point(row["delta"]);
                double length=delta.GetLength();
                if(length<=tol||length>80/.3048+.001)return null;
                var axis=delta.Normalize();
                // Both the loop and the displacement were rounded to 1e-5 ft.
                // For thin glass the loop may determine a more accurate normal.
                const double drift=.0004;
                var origin=pts[0];
                double Offset(XYZ p)=>(p-origin).DotProduct(axis);
                if(pts.Any(p=>Math.Abs(Offset(p))>drift)){
                    var u=pts.OrderByDescending(p=>p.DistanceTo(origin)).First()-origin;
                    var n=pts.Select(p=>u.CrossProduct(p-origin)).OrderByDescending(v=>v.GetLength()).First().Normalize();
                    if(n.DotProduct(axis)<0)n=-n;
                    if(n.DotProduct(axis)<.999999 || (delta-n*length).GetLength()>drift)return null;
                    axis=n;
                    if(pts.Any(p=>Math.Abs(Offset(p))>drift))return null;
                }
                bool Inside(XYZ p)=>p.X>=low.X&&p.Y>=low.Y&&p.Z>=low.Z&&
                    p.X<=high.X&&p.Y<=high.Y&&p.Z<=high.Z&&XYZ.IsWithinLengthLimits(p);
                for(int i=0;i<pts.Length;i++){
                    pts[i]-=axis*Offset(pts[i]);
                    if(!Inside(pts[i])||!Inside(pts[i]+axis*length))return null;
                    for(int j=0;j<i;j++)if(pts[j].DistanceTo(pts[i])<=tol)return null;
                }
                // The native extrusion kernel also rejects intersecting or
                // self-overlapping loops. Check its volume against the profile.
                var loop=new CurveLoop();
                double area=0;
                for(int i=0;i<pts.Length;i++){
                    var a=pts[i];var b=pts[(i+1)%pts.Length];
                    loop.Append(Line.CreateBound(a,b));
                    area+=axis.DotProduct((a-origin).CrossProduct(b-origin))*.5;
                }
                if(Math.Abs(area)<tol*tol)return null;
                var solid=GeometryCreationUtilities.CreateExtrusionGeometry(new[]{loop},axis,length,
                    new SolidOptions(MaterialFor(kind),ElementId.InvalidElementId));
                double expected=Math.Abs(area)*length;
                return solid.Volume>0 && Math.Abs(solid.Volume-expected)<=Math.Max(1e-8,expected*1e-5) ? solid : null;
            }

            private void Save(DirectShape shape,string evidence,JArray accepted)
            {
                if(schema==null){
                    var builder=new SchemaBuilder(TagId);
                    builder.SetSchemaName("BIMaestroSiteFacadesV1");
                    builder.AddSimpleField("EvidenceJson",typeof(string));
                    builder.AddSimpleField("AcceptedSolidsJson",typeof(string));
                    schema=builder.Finish();
                }
                var entity=new Entity(schema);
                entity.Set(schema.GetField("EvidenceJson"),evidence);
                entity.Set(schema.GetField("AcceptedSolidsJson"),accepted.ToString(Newtonsoft.Json.Formatting.None));
                shape.SetEntity(entity);
            }

            internal bool Apply(DirectShape shape,JToken building,JArray loops,double floor,double height,bool envelope)
            {
                // SetShape already restored the building. A standard reimport
                // must also retire provenance from any preceding enrichment.
                if(schema!=null&&shape.GetEntity(schema).IsValid())shape.DeleteEntity(schema);
                var token=building["facadeSolids"];
                var proof=building["facadeEvidence"];
                if(token==null&&proof==null)return false;
                var rows=token as JArray??new JArray();
                if(token!=null&&!(token is JArray))invalid++;
                if(!Reserve(rows,ref budget)){limited+=rows.Count;return false;}
                if(!envelope && building["envelope"] is JToken source && source.Type!=JTokenType.Null){fallback+=rows.Count;return false;}

                string evidence="null";
                int count=Features;
                if(proof!=null){
                    if(!(proof is JObject obj)||!(obj["elements"] is JArray elements)||elements.Count>Features||
                        elements.Any(e=>!(e is JObject))||
                        (evidence=obj.ToString(Newtonsoft.Json.Formatting.None)).Length>192*1024){
                        missingEvidence++;invalid+=rows.Count;return false;
                    }
                    count=elements.Count;
                }
                var geometry=new List<GeometryObject>();
                var accepted=new JArray();
                bool joinery=false;
                if(rows.Count>0){
                    var footprint=ArrayOf(loops[0],3,20000).Select(Point).ToList();
                    double roof=floor+height;
                    if(envelope&&building["envelope"] is JArray faces)
                        roof=Math.Max(roof,faces.Select(Point).Max(p=>p.Z));
                    // A maximum 2.5 m projection plus the peripheral trim.
                    var low=new XYZ(footprint.Min(p=>p.X)-10,footprint.Min(p=>p.Y)-10,floor-.5);
                    var high=new XYZ(footprint.Max(p=>p.X)+10,footprint.Max(p=>p.Y)+10,roof+2);
                    for(int i=0;i<rows.Count;i++){
                        try{
                            if(!(rows[i] is JObject row)||row["kind"]?.Type!=JTokenType.String||
                                row["feature"]?.Type!=JTokenType.Integer){invalid++;continue;}
                            double f=Number(row["feature"]);
                            if(f<0||f>=count){invalid++;continue;}
                            var kind=(string?)row["kind"]??"";
                            var solid=Extrude(row,kind,low,high);
                            if(solid==null){invalid++;continue;}
                            geometry.Add(solid);
                            accepted.Add(new JObject{["index"]=i,["feature"]=(int)f,["kind"]=kind});
                            joinery|=kind=="glass"||kind=="frame";
                        }
                        catch(Exception ex) when(Rejected(ex)){invalid++;}
                    }
                }
                if(geometry.Count==0&&proof==null)return false;
                // Keep geometry and its source indices atomic. A failed
                // AppendShape cannot leave a partial double set of panels.
                using(var tx=new SubTransaction(doc)){
                    try{
                        if(tx.Start()!=TransactionStatus.Started)throw new InvalidOperationException();
                        if(geometry.Count>0)shape.AppendShape(geometry);
                        Save(shape,evidence,accepted);
                        if(tx.Commit()!=TransactionStatus.Committed)throw new InvalidOperationException();
                    }catch(Exception e) when(Rejected(e)){
                        if(tx.GetStatus()==TransactionStatus.Started)tx.RollBack();
                        invalid+=geometry.Count;missingEvidence++;return false;
                    }
                }
                added+=geometry.Count;
                // A window can comprise many pieces. Count its feature once,
                // after the transaction succeeds, independently of flat panels.
                if(proof?["elements"] is JArray features)
                {
                    var seen=new HashSet<int>();
                    foreach(var piece in accepted)
                    {
                        string? part=(string?)piece["kind"];
                        if(part!="glass" && part!="door")continue;
                        int index=(int)piece["feature"]!;
                        if(!seen.Add(index))continue;
                        var element=features[index];
                        string? label=element["kind"]?.ToString();
                        if(label!="fenêtre" && label!="porte" && label!="vitrine")continue;
                        openings++;
                        if(element["status"]?.ToString()=="estimated")inferred++;
                    }
                }
                if(joinery&&building["windows"] is JArray panels)replaced+=panels.Count;
                return joinery;
            }

            internal string Report => added+invalid+limited+fallback+missingEvidence+replaced==0 ? "" :
                $"\nFaçades · {added:N0} solides indicatifs ajoutés."+
                (openings==0?"":$" {openings:N0} baies 3D dont {inferred:N0} estimées.")+
                (replaced==0?"":$" {replaced:N0} panneaux remplacés par des menuiseries 3D.")+
                (invalid==0?"":$" {invalid:N0} entrées invalides ou refusées.")+
                (limited==0?"":$" {limited:N0} solides hors budget.")+
                (fallback==0?"":$" {fallback:N0} ignorés après rejet de l’enveloppe.")+
                (missingEvidence==0?"":$" {missingEvidence:N0} relevés non enregistrés.");
        }

        // Illustrative facade panels only, never native openings or schedulable windows.
        private static bool AddFacadePanels(DirectShape shape, JArray panels, XYZ anchor, double height, ElementId glass, ElementId frame, bool centerMullion)
        {
            try
            {
                using(var builder = new TessellatedShapeBuilder())
                {
                    foreach(var token in panels)
                    {
                        var w=ArrayOf(token,6,6);
                        var center=new XYZ(Number(w[0]),Number(w[1]),Number(w[2]));
                        var horizontal=new XYZ(Number(w[3]),Number(w[4]),0);
                        double h=Number(w[5]);
                        if(!XYZ.IsWithinLengthLimits(center) || Math.Abs(center.X-anchor.X)>3000 ||
                           Math.Abs(center.Y-anchor.Y)>3000 || center.Z<anchor.Z || center.Z>anchor.Z+height*2+70 ||
                           horizontal.GetLength()<.2 || horizontal.GetLength()>6 || h<.2 || h>6)return false;
                        var vertical=XYZ.BasisZ*h;
                        var xs=centerMullion ? new[]{-1.0,-.875,-.0625,.0625,.875,1.0} : new[]{-1.0,-.875,.875,1.0};
                        var ys=new[]{-1.0,-.875,.875,1.0};
                        builder.OpenConnectedFaceSet(false);
                        for(int row=0;row<3;row++)
                        for(int col=0;col<xs.Length-1;col++)
                        {
                            var p=center+horizontal*xs[col]+vertical*ys[row];
                            var u=horizontal*(xs[col+1]-xs[col]);
                            var v=vertical*(ys[row+1]-ys[row]);
                            var material=row==1 && (col==1 || col==3)?glass:frame;
                            builder.AddFace(new TessellatedFace(new[]{p,p+u,p+u+v,p+v},material));
                        }
                        builder.CloseConnectedFaceSet();
                    }
                    builder.Target=TessellatedShapeBuilderTarget.Mesh;
                    builder.Fallback=TessellatedShapeBuilderFallback.Salvage;
                    builder.Build();
                    var result=builder.GetBuildResult();
                    var geometry=result.GetGeometricalObjects();
                    if(geometry.Count==0 || result.HasInvalidData)return false;
                    shape.AppendShape(geometry);
                    return true;
                }
            }
            catch(Exception ex) when (ex is Autodesk.Revit.Exceptions.ArgumentException ||
                ex is Autodesk.Revit.Exceptions.InvalidOperationException || ex is ArgumentException || ex is InvalidOperationException)
            {
                return false;
            }
        }
        // The export already maps geographic grid axes into Revit internal XY.
        // Invert the angle for downward raster Y. View rotation affects both layers.
        private static System.Windows.Media.Imaging.BitmapSource ProjectPhoto(
            System.Windows.Media.Imaging.BitmapSource frame, double degrees, double side, double period, double u, double v)
        {
            int n = Math.Min(2048, (int)Math.Ceiling(frame.PixelWidth * period / side));
            double imageSize = n * side / period;
            var visual = new System.Windows.Media.DrawingVisual();
            using(var dc = visual.RenderOpen()){
                dc.DrawRectangle(new System.Windows.Media.SolidColorBrush(
                    System.Windows.Media.Color.FromRgb(195,229,126)), null, new System.Windows.Rect(0,0,n,n));
                // Wrap the footprint across the texture seams without changing its world scale.
                for(int i=-1;i<=1;i++)
                for(int j=-1;j<=1;j++){
                    var cx=(u+i)*n;
                    var cy=(v+j)*n;
                    if(cx < -n*.5 || cy < -n*.5 || cx > n*1.5 || cy > n*1.5)continue;
                    dc.PushTransform(new System.Windows.Media.RotateTransform(-degrees,cx,cy));
                    dc.DrawImage(frame,new System.Windows.Rect(cx-imageSize/2,cy-imageSize/2,imageSize,imageSize));
                    dc.Pop();
                }
            }
            var tile = new System.Windows.Media.Imaging.RenderTargetBitmap(n,n,96,96,System.Windows.Media.PixelFormats.Pbgra32);
            tile.Render(visual);
            return tile;
        }

        // Revit may report an invalid subdivision only at Commit. Roll back
        // this batch, never the existing project terrain, and retry selectively.
        private sealed class SubdivisionCheck : IFailuresPreprocessor
        {
            public readonly HashSet<ElementId> Failed=new HashSet<ElementId>();
            public bool Invalid;
            public FailureProcessingResult PreprocessFailures(FailuresAccessor accessor)
            {
                foreach(var failure in accessor.GetFailureMessages()){
                    if(failure.GetSeverity()==FailureSeverity.Warning)continue;
                    if(!failure.GetFailureDefinitionId().Equals(BuiltInFailures.SubRegionFailures.CreateSubRegionFailed))
                        return FailureProcessingResult.Continue;
                    Invalid=true;
                    foreach(var id in failure.GetFailingElementIds())Failed.Add(id);
                }
                return Invalid ? FailureProcessingResult.ProceedWithRollBack : FailureProcessingResult.Continue;
            }
        }

        private sealed class SiteZone
        {
            public bool Retry;
            public JToken? Rings;
            public ElementId Material=ElementId.InvalidElementId;
            public string Name="";
            public string Title="";
        }

        private static void AddZones(Document doc,Toposolid terrain,List<SiteZone> zones,
            double elevation,double tolerance,Schema schema,string key,string hash,List<string> skipped,List<string> retried)
        {
            if(zones.Count==0)return;
            var check=new SubdivisionCheck();
            var ids=new Dictionary<ElementId,SiteZone>();
            using(var tx=new Transaction(doc,"BIMaestro — Sous-divisions du terrain")){
                tx.Start();
                tx.SetFailureHandlingOptions(tx.GetFailureHandlingOptions().SetFailuresPreprocessor(check)
                    .SetClearAfterRollback(true).SetForcedModalHandling(true));
                foreach(var zone in zones){
                    var sub=terrain.CreateSubDivision(doc,Profile(zone.Rings,elevation,tolerance));
                    ids.Add(sub.Id,zone);
                    // A singleton is the second attempt for a rejected region.
                    AlignSubdivision(sub,10);
                    var material=sub.get_Parameter(BuiltInParameter.TOPOSOLID_SUBDIVIDE_MATERIAL);
                    if(material!=null&&!material.IsReadOnly)material.Set(zone.Material);
                    Stamp(sub,schema,key,hash);
                    Label(sub,zone.Name);
                }
                var status=tx.Commit();
                if(status==TransactionStatus.Committed){
                    if(zones.Count==1&&zones[0].Retry)retried.Add(zones[0].Title);
                    return;
                }
                if(status!=TransactionStatus.RolledBack||!check.Invalid)
                    throw new InvalidOperationException("Revit a refusé la transaction des sous-divisions.");
            }
            if(zones.Count==1){
                var zone=zones[0];
                if(zone.Retry){skipped.Add(zone.Title);return;}
                zone.Retry=true;
                AddZones(doc,terrain,zones,elevation,tolerance,schema,key,hash,skipped,retried);
                return;
            }
            var failed=new HashSet<SiteZone>(ids.Where(kv=>check.Failed.Contains(kv.Key)).Select(kv=>kv.Value));
            if(failed.Count==0){
                int half=zones.Count/2;
                AddZones(doc,terrain,zones.GetRange(0,half),elevation,tolerance,schema,key,hash,skipped,retried);
                AddZones(doc,terrain,zones.GetRange(half,zones.Count-half),elevation,tolerance,schema,key,hash,skipped,retried);
                return;
            }
            AddZones(doc,terrain,zones.Where(z=>!failed.Contains(z)).ToList(),elevation,tolerance,schema,key,hash,skipped,retried);
            foreach(var zone in zones.Where(failed.Contains)){
                zone.Retry=true;
                AddZones(doc,terrain,new List<SiteZone>{zone},elevation,tolerance,schema,key,hash,skipped,retried);
            }
        }

        private static void AlignSubdivision(Toposolid sub,double mm)
        {
#if REVIT2024
            var height=sub.get_Parameter(BuiltInParameter.TOPOSOLID_SUBDIVIDE_HEIGNT);
#else
            var height=sub.get_Parameter(BuiltInParameter.TOPOSOLID_SUBDIVIDE_HEIGHT);
#endif
            if(height!=null && !height.IsReadOnly)
                height.Set(UnitUtils.ConvertToInternalUnits(mm,UnitTypeId.Millimeters));
        }

        // Keep the photo on a separate type so existing project terrain is untouched.
        private static ElementId PhotoTerrain(Document doc, JObject photo, string digest, XYZ? midpoint=null)
        {
            var width=Number(photo["width"]);
            var corner=Point(photo["corner"]);
            var angle=Number(photo["rotation"]);
            if(width<100||width>3500||Math.Abs(angle)>360)throw new InvalidOperationException("Calage photo invalide.");
            var radians=angle*Math.PI/180;
            var period=width*(Math.Abs(Math.Cos(radians))+Math.Abs(Math.Sin(radians)));
            // Include the footprint centre, not just its rotation, in both UV phases.
            var x=(corner.X+width*.5*(Math.Cos(radians)-Math.Sin(radians)))/period;
            var y=(corner.Y+width*.5*(Math.Cos(radians)+Math.Sin(radians)))/period;
            if(midpoint!=null){x+=.5-midpoint.X/period;y+=.5-midpoint.Y/period;}
            double u=x-Math.Floor(x),v=Math.Ceiling(y)-y;
            var name="BIMaestro · Ortho IGN "+digest.Substring(0,16);
            var dir=System.IO.Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),"BIMaestro","Orthophotos");
            System.IO.Directory.CreateDirectory(dir);
            var file=System.IO.Path.Combine(dir,digest+".jpg");
            if(!System.IO.File.Exists(file)){
                var bytes=Convert.FromBase64String((string?)photo["jpeg"]??"");
                if(bytes.Length>4500000 || bytes.Length<100 || bytes[0]!=255 || bytes[1]!=216)throw new InvalidOperationException("Photo IGN invalide.");
                using(var input=new System.IO.MemoryStream(bytes)){
                    var decoder=new System.Windows.Media.Imaging.JpegBitmapDecoder(input,System.Windows.Media.Imaging.BitmapCreateOptions.DelayCreation,System.Windows.Media.Imaging.BitmapCacheOption.None);
                    var frame=decoder.Frames[0];
                    if(frame.PixelWidth!=frame.PixelHeight || frame.PixelWidth>2048 || frame.PixelWidth<256)throw new InvalidOperationException("Dimensions de photo invalides.");
                    var encoder=new System.Windows.Media.Imaging.JpegBitmapEncoder{QualityLevel=93};
                    encoder.Frames.Add(System.Windows.Media.Imaging.BitmapFrame.Create(ProjectPhoto(frame,angle,width,period,u,v)));
                    using(var output=new System.IO.MemoryStream()){
                        encoder.Save(output);
                        System.IO.File.WriteAllBytes(file,output.ToArray());
                    }
                }
            }
            var previous=new FilteredElementCollector(doc).OfClass(typeof(Material)).Cast<Material>().FirstOrDefault(t=>t.Name==name);
            if(previous!=null)return previous.Id;
            var generic=doc.Application.GetAssets(Autodesk.Revit.DB.Visual.AssetType.Appearance)
                .FirstOrDefault(asset=>asset.FindByName(Autodesk.Revit.DB.Visual.Generic.GenericDiffuse)!=null);
            if(generic==null)throw new InvalidOperationException("Bibliothèque de matériaux génériques Autodesk introuvable.");
            var appearance=AppearanceAssetElement.Create(doc,name,generic);
            using(var scope=new Autodesk.Revit.DB.Visual.AppearanceAssetEditScope(doc)){
                var editable=scope.Start(appearance.Id);
                var diffuse=editable.FindByName(Autodesk.Revit.DB.Visual.Generic.GenericDiffuse);
                if(diffuse.NumberOfConnectedProperties>0)diffuse.RemoveConnectedAsset();
                ((Autodesk.Revit.DB.Visual.AssetPropertyDoubleArray4d)diffuse).SetValueAsColor(new Color(195,229,126));
                diffuse.AddConnectedAsset("UnifiedBitmap");
                var bitmap=diffuse.GetSingleConnectedAsset();
                ((Autodesk.Revit.DB.Visual.AssetPropertyString)bitmap.FindByName(BitmapProps.UnifiedbitmapBitmap)).Value=file;
                void Distance(string property,double feet){
                    var d=(Autodesk.Revit.DB.Visual.AssetPropertyDistance)bitmap.FindByName(property);
                    d.Value=UnitUtils.ConvertFromInternalUnits(feet,d.GetUnitTypeId());
                }
                if(bitmap.FindByName(BitmapProps.TextureOffsetLock) is Autodesk.Revit.DB.Visual.AssetPropertyBoolean link)link.Value=false;
                foreach(var axis in new[]{BitmapProps.TextureURepeat,BitmapProps.TextureVRepeat})
                    if(bitmap.FindByName(axis) is Autodesk.Revit.DB.Visual.AssetPropertyBoolean repeat)repeat.Value=true;
                Distance(BitmapProps.TextureRealWorldScaleX,period);
                Distance(BitmapProps.TextureRealWorldScaleY,period);
                Distance(BitmapProps.TextureRealWorldOffsetX,0);
                Distance(BitmapProps.TextureRealWorldOffsetY,0);
                ((Autodesk.Revit.DB.Visual.AssetPropertyDouble)bitmap.FindByName(BitmapProps.TextureWAngle)).Value=0;
                if(editable.FindByName(Autodesk.Revit.DB.Visual.Generic.GenericDiffuseImageFade) is Autodesk.Revit.DB.Visual.AssetPropertyDouble fade)fade.Value=1;
                scope.Commit(true);
            }
            var matId=Material.Create(doc,name);
            ((Material)doc.GetElement(matId)).AppearanceAssetId=appearance.Id;
            ((Material)doc.GetElement(matId)).Color=new Color(195,229,126);
            return matId;
        }
        private const string App = "BIMaestro.WebSite";
        private static readonly Guid Tag = new Guid("42b390b5-48a5-43af-819b-97a40cab9913");
        private const string SoilName = "Ortho IGN sol";
        private const string SoilOwner = "BIMaestro.Soil|";

        internal static bool LegacySoilName(string name) =>
            System.Text.RegularExpressions.Regex.IsMatch(name,
                @"^BIMaestro · Ortho IGN Sol (?:195-229-126|[0-9A-F]{16}) · [0-9]+ mm$");

        internal static string AvailableSoilName(IEnumerable<string> otherNames)
        {
            var names = new HashSet<string>(otherNames, StringComparer.OrdinalIgnoreCase);
            if (!names.Contains(SoilName)) return SoilName;
            for (int i = 2; ; ++i)
            {
                string candidate = SoilName + " (" + i + ")";
                if (!names.Contains(candidate)) return candidate;
            }
        }

        // A type can be shared by unrelated terrain. Only adopt a legacy type
        // through its tagged host, and never write to a type used outside this import.
        private static ToposolidType? PrivateSoilType(Document doc, Schema schema, string key,
            Toposolid? main, HashSet<ElementId> owned, List<ToposolidType> types)
        {
            var usedElsewhere = new FilteredElementCollector(doc).OfClass(typeof(Toposolid))
                .Cast<Toposolid>().Where(t => !owned.Contains(t.Id)).Select(t => t.GetTypeId()).ToHashSet();
            var current = main?.GetTypeId();
            return types.Where(t => !usedElsewhere.Contains(t.Id) &&
                (Read(t, schema, "Key") == SoilOwner + key + "|" + t.UniqueId ||
                 (t.Id == current && LegacySoilName(t.Name))))
                .OrderByDescending(t => t.Id == current).FirstOrDefault();
        }

        private static Schema GetSchema()
        {
            var found = Schema.Lookup(Tag);
            if (found != null) return found;
            var b = new SchemaBuilder(Tag);
            b.SetSchemaName("BIMaestroSiteV1");
            b.AddSimpleField("Key", typeof(string));
            b.AddSimpleField("Hash", typeof(string));
            return b.Finish();
        }
        private static string Read(Element e, Schema s, string field)
        {
            var entity = e.GetEntity(s);
            return entity.IsValid() ? entity.Get<string>(s.GetField(field)) : "";
        }
        private static void Stamp(Element e, Schema s, string key, string hash)
        {
            var entity = new Entity(s);
            entity.Set(s.GetField("Key"), key);
            entity.Set(s.GetField("Hash"), hash);
            e.SetEntity(entity);
        }
        private static JArray ArrayOf(JToken? value, int min, int max)
        {
            if (!(value is JArray items) || items.Count < min || items.Count > max)
                throw new InvalidOperationException("Nombre d’éléments du contexte invalide.");
            return items;
        }
        private static double Number(JToken? token)
        {
            if (token == null || (token.Type != JTokenType.Float && token.Type != JTokenType.Integer) ||
                (double.IsNaN((double)token)||double.IsInfinity((double)token))) throw new InvalidOperationException("Valeur de site invalide.");
            return (double)token;
        }
        private static XYZ Point(JToken? value)
        {
            var p = ArrayOf(value, 3, 3);
            var v = new XYZ(Number(p[0]), Number(p[1]), Number(p[2]));
            if (!XYZ.IsWithinLengthLimits(v)) throw new InvalidOperationException("Coordonnées hors des limites internes de Revit.");
            return v;
        }
        private static List<CurveLoop> Profile(JToken? value, double z, double tolerance)
        {
            var loops = new List<CurveLoop>();
            foreach (var ring in ArrayOf(value, 1, 500))
            {
                var pts = new List<XYZ>();
                foreach (var p in ArrayOf(ring, 3, 20000).Select(Point))
                {
                    XYZ v = new XYZ(p.X,p.Y,z);
                    if (pts.Count == 0 || pts.Last().DistanceTo(v) > tolerance) pts.Add(v);
                }
                while (pts.Count > 1 && pts.Last().DistanceTo(pts[0]) <= tolerance) pts.RemoveAt(pts.Count-1);
                if (pts.Count < 3) throw new InvalidOperationException("Contour de site trop petit.");
                // Close sub-millimetre axis drift from coordinate conversion.
                for(int i=0;i<pts.Count;i++){
                    int j=(i+1)%pts.Count;
                    var a=pts[i];var b=pts[j];
                    if(a.DistanceTo(b)<.1)continue;
                    if(Math.Abs(a.X-b.X)<.0017)pts[j]=new XYZ(a.X,b.Y,b.Z);
                    else if(Math.Abs(a.Y-b.Y)<.0017)pts[j]=new XYZ(b.X,a.Y,b.Z);
                }
                var loop = new CurveLoop();
                for(int i=0;i<pts.Count;i++) loop.Append(Line.CreateBound(pts[i],pts[(i+1)%pts.Count]));
                loops.Add(loop);
            }
            return loops;
        }
        // Navisworks exports world coordinates in feet. Convert to the active
        // Revit site's internal frame before validating geometry or hashing.
        private static void FromNavisworks(Document doc,JObject data)
        {
            var shared=data["sharedCoordinates"];
            var origin=ArrayOf(shared?["origin"],3,3);
            var axis=ArrayOf(shared?["xAxis"],3,3);
            if(origin.Any(t=>Number(t)!=0)||Number(axis[0])!=1||Number(axis[1])!=0||Number(axis[2])!=0)
                throw new InvalidOperationException("Repère monde Navisworks attendu.");
            var loc=doc.ActiveProjectLocation;
            var id=(loc.GetSiteLocation().GeoCoordinateSystemId??"").ToUpperInvariant();
            string grid=(string?)data["crs"]??"";
            bool ok=grid=="L93"&&(id.Contains("2154")||id.Contains("LAMBERT93")||id.Contains("LAMBERT-93")||id.Contains("RGF93.LL-LAMB93")||id.Contains("LAMB93"));
            for(int i=42;i<=50;i++)
                if(grid=="CC"+i&&(id.Contains("CC"+i)||id.Contains("39"+i)))ok=true;
            if(!ok)throw new InvalidOperationException("Le projet Revit doit utiliser la projection du site Navisworks ("+grid+"). Repère Revit : "+id);
            var p=loc.GetProjectPosition(XYZ.Zero);
            var q=loc.GetProjectPosition(XYZ.BasisX);
            double c=q.EastWest-p.EastWest,s=q.NorthSouth-p.NorthSouth;
            if(Math.Abs(c*c+s*s-1)>1e-5)throw new InvalidOperationException("Rotation de site invalide.");
            void ConvertPoint(JToken? token,bool panel=false)
            {
                var a=ArrayOf(token,panel?6:3,panel?6:3);
                double x=Number(a[0])-p.EastWest,y=Number(a[1])-p.NorthSouth;
                a[0]=c*x+s*y;a[1]=c*y-s*x;a[2]=Number(a[2])-p.Elevation;
                if(panel){
                    double u=Number(a[3]),v=Number(a[4]);
                    a[3]=c*u+s*v;a[4]=c*v-s*u;
                }
                if(!XYZ.IsWithinLengthLimits(new XYZ(Number(a[0]),Number(a[1]),Number(a[2]))))
                    throw new InvalidOperationException("Site hors des limites internes de Revit. Vérifie les coordonnées partagées.");
            }
            void Loops(JToken? loops){
                foreach(var ring in ArrayOf(loops,1,500))
                    foreach(var vertex in ArrayOf(ring,3,20000))ConvertPoint(vertex);
            }
            foreach(var v in ArrayOf(data["terrain"]?["points"],3,12000))ConvertPoint(v);
            Loops(data["terrain"]?["loops"]);
            foreach(var key in new[]{"roads","water"})
                foreach(var area in ArrayOf(data[key]??new JArray(),0,500))Loops(area);
            foreach(var zone in ArrayOf(data["landscaping"]??new JArray(),0,300))Loops(zone["loops"]);
            foreach(var zone in ArrayOf(data["landCover"]??new JArray(),0,300))Loops(zone["loops"]);
            foreach(var tree in ArrayOf(data["trees"]??new JArray(),0,3000))ConvertPoint(tree["base"]);
            foreach(var work in ArrayOf(data["works"]??new JArray(),0,MaxWorks))
                foreach(var beam in ArrayOf(work["beams"],1,MaxWorkSolids)){ConvertPoint(beam[0]);ConvertPoint(beam[1]);}
            int facadeBudget=FacadeImport.Total;
            foreach(var b in ArrayOf(data["buildings"],0,1000)){
                Loops(b["loops"]);
                if(b["windows"] is JArray panels)foreach(var panel in panels)ConvertPoint(panel,true);
                if(b["envelope"] is JArray vertices)foreach(var vertex in vertices)ConvertPoint(vertex);
                if(b["facadeSolids"] is JArray rows && FacadeImport.Reserve(rows,ref facadeBudget)){
                    foreach(var row in rows.OfType<JObject>()){
                        try{
                            foreach(var vertex in ArrayOf(row["loop"],3,32))ConvertPoint(vertex);
                            // The extrusion is a vector, never translate it.
                            var delta=ArrayOf(row["delta"],3,3);
                            double dx=Number(delta[0]),dy=Number(delta[1]);
                            delta[0]=c*dx+s*dy;delta[1]=c*dy-s*dx;
                        }catch(Exception ex) when(FacadeImport.Rejected(ex)){
                            // A partial coordinate conversion cannot be imported.
                            row.Remove("loop");
                        }
                    }
                }
            }
            if(data["orthophoto"] is JObject photo){
                ConvertPoint(photo["corner"]);
                photo["rotation"]=Number(photo["rotation"])-Math.Atan2(s,c)*180/Math.PI;
            }
        }

        // Legacy exports carry no confidence. Never infer it from a source label.
        private static string? BoundaryConfidence(JToken work) =>
            work["confidence"]?.Type==JTokenType.String ? (string?)work["confidence"] : null;

        private static (string title, Color colour) BoundaryStyle(string? confidence) => confidence switch {
            "strong"=>("Haie ou clôture estimée · confiance forte",new Color(0,143,129)),
            "moderate"=>("Haie ou clôture estimée · confiance modérée",new Color(241,166,26)),
            _=>("Limite possible · clôture ou haie",new Color(189,165,119))
        };

        // One shared budget for all civil works, including access ramps and kerbs.
        private const int MaxWorks=1000, MaxWorkSolids=2400;

        // A beam uses two centreline endpoints in internal feet, its width and depth.
        // Generate real planar solids so the viewer triangles never become Revit edges.
        private static void SyncWorks(Document doc,JArray works,string key,Dictionary<string,DirectShape> existing,HashSet<string> built,double tol,
            bool includeBoundaries,bool strongOnly)
        {
            int total=0,index=0;
            foreach(var work in works)
            {
                var kind=(string?)work["kind"];
                // Keep the source index stable when filtering the same package on reimport.
                var id=key+"|civil|"+kind+"|"+index++;
                if(kind=="boundary" && (!includeBoundaries || (strongOnly && BoundaryConfidence(work)!="strong")))continue;
                var (title,colour)=kind switch {
                    "deck"=>("Tablier",new Color(173,149,128)),
                    "frame"=>("Structure indicative",new Color(115,88,74)),
                    "pier"=>("Appui indicatif",new Color(181,171,157)),
                    "rail"=>("Garde-corps indicatif",new Color(70,59,55)),
                    "bank"=>("Mur de quai ou soutènement estimé",new Color(187,174,151)),
                    "sidewalk"=>("Trottoir estimé",new Color(217,207,192)),
                    "curb"=>("Bordure estimée",new Color(238,230,216)),
                    "ramp"=>("Rampe estimée",new Color(113,126,135)),
                    "rampWall"=>("Mur de rampe estimé",new Color(201,189,168)),
                    "boundary"=>BoundaryStyle(BoundaryConfidence(work)),
                    _=>throw new InvalidOperationException("Type d’ouvrage inconnu.")
                };
                if(!built.Add(id))throw new InvalidOperationException("Identifiant d’ouvrage en double.");
                var mat=SiteMaterial(doc,"BIMaestro · "+title,colour);
                var geometry=new List<GeometryObject>();
                foreach(var beam in ArrayOf(work["beams"],1,MaxWorkSolids))
                {
                    if(++total>MaxWorkSolids)throw new InvalidOperationException($"Plus de {MaxWorkSolids:N0} composants d’ouvrage. Réduis le rayon d’export.");
                    var row=ArrayOf(beam,4,4);
                    var p=Point(row[0]);var q=Point(row[1]);var w=Number(row[2]);var h=Number(row[3]);
                    var span=q-p;var length=span.GetLength();
                    if(length<tol*2||length>500||w<tol*2||h<tol*2||w>150||h>350)
                        throw new InvalidOperationException("Section d’ouvrage hors limites.");
                    var axis=span.Normalize();
                    var side=XYZ.BasisZ.CrossProduct(axis);
                    if(side.GetLength()<1e-8)side=XYZ.BasisX;
                    var u=side.Normalize()*(w*.5);
                    var v=axis.CrossProduct(side).Normalize()*(h*.5);
                    var pts=new[]{p-u-v,p+u-v,p+u+v,p-u+v};
                    var loop=new CurveLoop();
                    for(int i=0;i<4;i++)loop.Append(Line.CreateBound(pts[i],pts[(i+1)%4]));
                    geometry.Add(GeometryCreationUtilities.CreateExtrusionGeometry(new[]{loop},axis,length,new SolidOptions(mat,ElementId.InvalidElementId)));
                }
                if(!existing.TryGetValue(id,out var shape)){
                    shape=DirectShape.CreateElement(doc,new ElementId(BuiltInCategory.OST_GenericModel));
                    shape.ApplicationId=App;shape.ApplicationDataId=id;
                }
                shape.Name="BIMaestro · "+title;
                shape.SetShape(geometry);
                Label(shape,"IGN · "+title+" · "+(string?)work["source"]);
            }
        }

        private static void CheckReference(Document doc, JObject data)
        {
            if ((int?)data["schemaVersion"] != 1 || (string?)data["units"] != "revit-internal-feet"  )throw new InvalidOperationException("Format de site incompatible.");
            var source=(string?)data["sourceDocumentId"];
            if(source!=null && source.StartsWith("navisworks:",StringComparison.Ordinal)){
                FromNavisworks(doc,data);
                return;
            }
            if(source != doc.ProjectInformation.UniqueId)
                throw new InvalidOperationException("Ouvre la maquette d’origine de ce contexte BIMaestro.");
            var shared = data["sharedCoordinates"];
            var origin = ArrayOf(shared?["origin"],3,3);
            var axis = ArrayOf(shared?["xAxis"],3,3);
            var loc = doc.ActiveProjectLocation;
            var p = loc.GetProjectPosition(XYZ.Zero);
            var q = loc.GetProjectPosition(XYZ.BasisX);
            if (Math.Abs(Number(origin[0])-p.EastWest)>.01 || Math.Abs(Number(origin[1])-p.NorthSouth)>.01 ||
                Math.Abs(Number(origin[2])-p.Elevation)>.01 || Math.Abs(Number(axis[0])-q.EastWest+p.EastWest)>1e-6 ||
                Math.Abs(Number(axis[1])-q.NorthSouth+p.NorthSouth)>1e-6)
                throw new InvalidOperationException("Le repère partagé a changé. Republie depuis le site Revit correspondant.");
        }
        private static void Label(Element e,string text)
        {
            var comment=e.get_Parameter(BuiltInParameter.ALL_MODEL_INSTANCE_COMMENTS);
            if(comment!=null&&!comment.IsReadOnly)comment.Set(text);
        }
        private static void RemoveManaged(Document doc, Element e, HashSet<ElementId> owned)
        {
            // Deleting a host may also remove manually created annotations or dependants.
            var externals=e.GetDependentElements(null).Where(id=>!owned.Contains(id))
                .Select(id=>doc.GetElement(id)).Where(d=>d!=null && !(d is Sketch) && !(d is SketchPlane) &&
                !(d is ModelCurve) && (d.Category!=null || d is Toposolid)).Select(d=>d.Id).ToHashSet();
            var deleted=doc.Delete(e.Id);
            if(deleted.Any(id=>externals.Contains(id)))
                throw new InvalidOperationException("Un élément dépendant non géré serait supprimé. Import annulé.");
        }


        // Profile sketches are planar. Preserve the 3D elevation independently
        // at every sketch vertex, including all interior openings.
        private static List<XYZ> WithRims(List<XYZ> grid,List<XYZ> rim,double tolerance)
        {
            var result=new List<XYZ>();
            var bins=new Dictionary<(int,int),List<XYZ>>();
            double step=Math.Max(.01,tolerance*2);
            foreach(var p in rim.Concat(grid)){
                var x=(int)Math.Floor(p.X/step);var y=(int)Math.Floor(p.Y/step);
                bool present=false;
                for(int i=x-1;i<=x+1&&!present;i++)
                    for(int j=y-1;j<=y+1&&!present;j++)
                        if(bins.TryGetValue((i,j),out var nearby))
                            present=nearby.Any(q=>Math.Pow(q.X-p.X,2)+Math.Pow(q.Y-p.Y,2)<step*step);
                if(present)continue;
                if(!bins.TryGetValue((x,y),out var bucket))bins[(x,y)]=bucket=new List<XYZ>();
                bucket.Add(p);result.Add(p);
            }
            return result;
        }
        // Inputs are internal feet. Allow for both the creation plane and
        // the highest vertex before the shape editor fits the perimeter.
        internal static int TerrainDepthMm(double bottom, double top, double plane)
        {
            double drop = Math.Max(top, plane) - bottom;
            return checked((int)Math.Ceiling(drop * 304.8 + 1000.0));
        }

        // Validate the actual shape after Revit's own triangulation. An incorrect
        // vertical datum must roll back the transaction instead of shifting the site.
        private static void CheckAdaptiveSurface(Toposolid terrain,List<XYZ> points)
        {
            var vertices=terrain.GetSlabShapeEditor().SlabShapeVertices.Cast<SlabShapeVertex>()
                .Select(v=>v.Position).ToLookup(p=>((int)Math.Floor(p.X*100),(int)Math.Floor(p.Y*100)));
            int matches=0,errors=0;
            foreach(var p in points){
                int x=(int)Math.Floor(p.X*100), y=(int)Math.Floor(p.Y*100);
                bool hit=false;
                for(int i=x-1;i<=x+1&&!hit;i++)for(int j=y-1;j<=y+1&&!hit;j++)
                    foreach(var q in vertices[(i,j)]){
                        if(Math.Abs(q.X-p.X)>.005||Math.Abs(q.Y-p.Y)>.005)continue;
                        hit=true;matches++;
                        if(Math.Abs(q.Z-p.Z)*.3048>.03)errors++;
                        break;
                    }
            }
            if(matches<Math.Min(3,points.Count)||errors>Math.Max(2,matches/100))
                throw new InvalidOperationException("Revit ne restitue pas les altitudes du maillage adaptatif. Le site précédent est conservé.");
        }

        private static void FitRims(Document doc,Toposolid terrain,List<XYZ> rim,Level level)
        {
            var editor=terrain.GetSlabShapeEditor();
            if(editor==null)throw new InvalidOperationException("Éditeur de terrain inaccessible.");
            if(!editor.IsEnabled){ editor.Enable();doc.Regenerate(); }
            double datum=level.ProjectElevation+(terrain.get_Parameter(BuiltInParameter.TOPOSOLID_HEIGHTABOVELEVEL_PARAM)?.AsDouble()??0);
            for(int pass=0;pass<2;pass++)
            {
                var vertices=editor.SlabShapeVertices.Cast<SlabShapeVertex>().Select(v=>(v,p:v.Position)).ToList();
                bool adjusted=false;
                foreach(var target in rim){
                    var found=vertices.FirstOrDefault(e=>Math.Abs(e.p.X-target.X)<.005&&Math.Abs(e.p.Y-target.Y)<.005);
                    if(found.v==null||Math.Abs(found.p.Z-target.Z)<.02)continue;
                    if(pass==1)throw new InvalidOperationException("Revit ne conserve pas les altitudes du bord. Le terrain précédent reste en place.");
                    editor.ModifySubElement(found.v,target.Z-datum);
                    adjusted=true;
                }
                if(!adjusted)return;
                doc.Regenerate();
            }
        }

        private static ElementId SiteMaterial(Document doc,string name,Color color)
        {
            var material=new FilteredElementCollector(doc).OfClass(typeof(Material)).Cast<Material>().FirstOrDefault(m=>m.Name==name);
            if(material!=null)return material.Id;
            var id=Material.Create(doc,name);
            ((Material)doc.GetElement(id)).Color=color;
            return id;
        }
        private static Solid TreePart(XYZ origin,double radius,double height,ElementId material,bool foliage)
        {
            var frame=new Frame(origin,XYZ.BasisX,XYZ.BasisY,XYZ.BasisZ);
            var vertices=foliage?new[]{XYZ.Zero,new XYZ(.74*radius,0,height*.14),new XYZ(radius,0,height*.42),
                new XYZ(.85*radius,0,height*.72),new XYZ(.4*radius,0,height*.94),XYZ.BasisZ*height}:
                new[]{XYZ.Zero,XYZ.BasisX*radius,new XYZ(radius*.65,0,height),XYZ.BasisZ*height};
            var loop=new CurveLoop();
            for(int i=0;i<vertices.Length;i++)
                loop.Append(Line.CreateBound(origin+vertices[i],origin+vertices[(i+1)%vertices.Length]));
            return GeometryCreationUtilities.CreateRevolvedGeometry(frame,new List<CurveLoop>{loop},0,Math.PI*2,new SolidOptions(material,ElementId.InvalidElementId));
        }
        private static List<ElementId> SyncTrees(Document doc,JArray trees,string key,Dictionary<string,DirectShape> existing,HashSet<string> built,XYZ? centre)
        {
            var ids=new List<ElementId>();
            if(trees.Count==0)return ids;
            var wood=SiteMaterial(doc,"BIMaestro · Tronc",new Color(112,81,56));
            var leaves=SiteMaterial(doc,"BIMaestro · Feuillage",new Color(103,143,84));
            var category=new ElementId(BuiltInCategory.OST_Planting);
            if(!DirectShape.IsValidCategoryId(category,doc))category=new ElementId(BuiltInCategory.OST_GenericModel);
            foreach(var tree in trees)
            {
                var xy=Point(tree["base"]);
                var h=Number(tree["height"]);var w=Number(tree["radius"]);
                if(h<1||h>210||w<.1||w>60)throw new InvalidOperationException("Dimensions d’arbre invalides.");
                var uid=(string?)tree["id"];
                if(string.IsNullOrWhiteSpace(uid)||uid.Length>180||uid.Contains("|"))throw new InvalidOperationException("Identifiant d’arbre invalide.");
                var id=key+"|tree|"+uid;
                if(!built.Add(id))throw new InvalidOperationException("Arbre dupliqué.");
                if(!existing.TryGetValue(id,out var shape)){
                    shape=DirectShape.CreateElement(doc,category);
                    shape.ApplicationId=App;shape.ApplicationDataId=id;
                }
                shape.Name=(string?)tree["kind"]=="isolated" ? "BIMaestro · Arbre isolé" :
                    (string?)tree["kind"]=="woodland" ? "BIMaestro · Arbre de boisement" : "BIMaestro · Arbre indicatif";
                ids.Add(shape.Id);
                int sides=(string?)tree["kind"]=="woodland"?TreeSides(xy,w,centre):0;
                if(sides!=0)shape.SetShape(DistantTree(xy,h,w,sides,wood,leaves));
                else shape.SetShape(new GeometryObject[]{TreePart(xy,Math.Max(.16,Math.Min(.85,h*.015)),h*.42,wood,false),
                    TreePart(xy+XYZ.BasisZ*(h*.23),w,h*.77,leaves,true)});
            }
            return ids;
        }

        // Schema 1 reserves surface 5 for parking. Classes 6–8 come from landCover.
        // A dry basin floor (9) or bank (10) is a ground surface, never open water.
        private static int SurfaceCode(JToken zone)
        {
            if(zone["parkingId"] is JToken parking && parking.Type!=JTokenType.Null)return 5;
            double code=Number(zone["surface"]);
            if(code!=Math.Truncate(code)||code<1||code>10)throw new InvalidOperationException("Type de surface invalide.");
            return (int)code;
        }

        private static JArray LandscapeZones(JObject data)
        {
            var zones=(JArray)ArrayOf(data["landscaping"]??new JArray(),0,300).DeepClone();
            foreach(var zone in ArrayOf(data["landCover"]??new JArray(),0,300))
            {
                if(!(zone is JObject entry) || !(entry["loops"] is JArray rings))
                    throw new InvalidOperationException("Contour de couverture du sol manquant.");
                int code=(string?)entry["cover"] switch
                {
                    "bare"=>6,
                    "agriculture"=>7,
                    "scrub"=>8,
                    _=>throw new InvalidOperationException("Couverture du sol inconnue.")
                };
                zones.Add(new JObject { ["surface"]=code, ["loops"]=rings.DeepClone() });
            }
            return zones;
        }

        // Calibration is carried in the same site file. Never transform the
        // geometry twice: its vertices are already in internal Revit feet.
        private sealed class WebRegistration
        {
            private readonly double[] origin, axis;
            private readonly int count;
            // Check the original observations independently of the final user offset.
            // Each held-out point is predicted by a rigid fit on the other points.
            private static string CrossCheck(List<double[]> local,List<double[]> map)
            {
                if(local.Count==2)return "Deux visées · sans contrôle croisé";
                double worst=0;
                for(int skip=0;skip<local.Count;skip++){
                    double x=0,y=0,e=0,n=0;
                    for(int i=0;i<local.Count;i++)if(i!=skip){
                        x+=local[i][0];y+=local[i][1];e+=map[i][0];n+=map[i][1];
                    }
                    int k=local.Count-1;x/=k;y/=k;e/=k;n/=k;
                    double dot=0,cross=0;
                    for(int i=0;i<local.Count;i++)if(i!=skip){
                        double a=local[i][0]-x,b=local[i][1]-y,u=map[i][0]-e,v=map[i][1]-n;
                        dot+=a*u+b*v;cross+=a*v-b*u;
                    }
                    double length=Math.Sqrt(dot*dot+cross*cross);
                    if(length<1e-8)return "Contrôle croisé impossible · vérifie les visées";
                    double dx=local[skip][0]-x,dy=local[skip][1]-y;
                    double de=e+(dot*dx-cross*dy)/length-map[skip][0];
                    double dn=n+(cross*dx+dot*dy)/length-map[skip][1];
                    worst=Math.Max(worst,Math.Sqrt(de*de+dn*dn));
                }
                return $"Contrôle croisé des visées avant ajustement · {worst:F2} m max."+(worst>.5?" Vérifie les visées.":"");
            }
            private readonly string check;
            private readonly double rms;
            private readonly bool applied;
            private static void Require(bool ok,string reason="Calage IGN invalide. Prépare de nouveau le site depuis le viewer.")
            {
                if(!ok)throw new InvalidOperationException(reason);
            }
            private static double[] Vector(JToken? value,int n=3) => ArrayOf(value,n,n).Select(Number).ToArray();
            private static bool Same(double[] a,double[] b,double epsilon) => a.Zip(b,(x,y)=>Math.Abs(x-y)<=epsilon).All(v=>v);
            private static bool Matches(ProjectLocation loc,double[] o,double[] a)
            {
                var p=loc.GetProjectPosition(XYZ.Zero);
                var q=loc.GetProjectPosition(XYZ.BasisX);
                return Same(o,new[]{p.EastWest,p.NorthSouth,p.Elevation},.0001)
                    && Same(a,new[]{q.EastWest-p.EastWest,q.NorthSouth-p.NorthSouth,0.0},1e-6);
            }
            internal WebRegistration(Document doc,JObject r,JObject? site=null)
            {
                Require((string?)r["kind"]=="bimaestro-registration" && (int?)r["version"]==1 &&
                    (string?)r["units"]=="revit-internal-feet");
                Require((string?)r["sourceDocumentId"]==doc.ProjectInformation.UniqueId,
                    "Ce calage vient d’une autre maquette. Ouvre le projet d’origine ou sa copie.");
                var target=r["proposed"];
                Require((string?)target?["crs"]=="EPSG:2154");
                origin=Vector(target?["origin"]); axis=Vector(target?["xAxis"]);
                var anchor=Vector(r["sourceOrigin"]);
                if(site!=null){
                    Require((string?)site["crs"]=="L93" && (string?)site["sharedCoordinates"]?["crs"]=="EPSG:2154" &&
                        Same(origin,Vector(site["sharedCoordinates"]?["origin"]),1e-6) &&
                        Same(axis,Vector(site["sharedCoordinates"]?["xAxis"]),1e-9),
                        "Le repère du terrain ne correspond pas au calage IGN.");
                }
                Require(Math.Abs(axis[0]*axis[0]+axis[1]*axis[1]-1)<1e-7 && Math.Abs(axis[2])<1e-8);
                double east=.3048*(origin[0]+axis[0]*anchor[0]-axis[1]*anchor[1]);
                double north=.3048*(origin[1]+axis[1]*anchor[0]+axis[0]*anchor[1]);
                double alt=.3048*(origin[2]+anchor[2]);
                Require(east>0&&east<1350000&&north>5980000&&north<7300000&&alt>=-500&&alt<=6000&&Math.Abs(alt-Number(r["alt"]))<1e-5);
                var pairs=ArrayOf(r["pairs"],2,200);
                count=pairs.Count;
                var locals=new List<double[]>();var maps=new List<double[]>();
                static double Square(double v)=>v*v;
                static bool Duplicate(List<double[]> points,double[] q)=>points.Any(p=>Square(p[0]-q[0])+Square(p[1]-q[1])<.0001);
                double error=0;
                foreach(var pair in pairs){
                    var local=Vector(pair["local"],2);var map=Vector(pair["map"],2);
                    Require(!Duplicate(locals,local)&&!Duplicate(maps,map),"Il faut au moins deux visées distinctes, sans doublon.");
                    locals.Add(local);maps.Add(map);
                    error+=Square(east+axis[0]*local[0]-axis[1]*local[1]-map[0])+Square(north+axis[1]*local[0]+axis[0]*local[1]-map[1]);
                }
                rms=Math.Sqrt(error/count);
                check=CrossCheck(locals,maps);
                Require(Math.Abs(rms-Number(r["rms"]))<.00001,"Les visées ne correspondent pas au calage.");
                var current=doc.ActiveProjectLocation;
                applied=Matches(current,origin,axis);
                if(applied)return;
                Require(r["previous"]!=null);
                var prior=r["previous"];
                bool initial=prior!.Type==JTokenType.Null
                    ? Matches(current,new double[3],new[]{1.0,0.0,0.0})
                    : Matches(current,Vector(prior["origin"]),Vector(prior["xAxis"]));
                Require(initial,"Le site actif ne correspond ni au repère de publication ni au calage demandé. Réactive le site d’origine ou republie depuis Revit.");
            }
            internal string ShortSummary => (applied?"Calage IGN actif":"Nouveau calage IGN") +
                $"  ·  {count} visées  ·  écart RMS {rms:F2} m\n{check}";
            internal string Summary => (applied?"Calage IGN déjà actif.":"Calage IGN avant import sur un nouveau site. Site initial conservé.")+
                $" Lambert-93 · {count} visées · écart RMS {rms:F2} m · rotation {Math.Atan2(axis[1],axis[0])*180/Math.PI:F3}° · Z origine interne {origin[2]*.3048:F2} m.\n";
            internal void Apply(Document doc)
            {
                if(applied)return;
                using var tx=new Transaction(doc,"BIMaestro — Calage IGN du site");
                Require(tx.Start()==TransactionStatus.Started);
                var loc=doc.ActiveProjectLocation.Duplicate("Étude IGN "+DateTime.Now.ToString("yyyy-MM-dd HH-mm-ss-fff"));
                doc.ActiveProjectLocation=loc;
                void Set(double a){
                    using var pos=new ProjectPosition(origin[0],origin[1],origin[2],a);
                    loc.SetProjectPosition(XYZ.Zero,pos);doc.Regenerate();
                }
                double angle=Math.Atan2(axis[1],axis[0]);
                Set(angle);
                if(!Matches(loc,origin,axis))Set(-angle);
                Require(Matches(doc.ActiveProjectLocation,origin,axis),"Le contrôle du repère IGN a échoué.");
                Require(tx.Commit()==TransactionStatus.Committed,"Revit a refusé le calage IGN.");
            }
        }

        internal static void ImportLegacyRegistration(Document doc,JObject data)
        {
            var reg=new WebRegistration(doc,data);
            if(TaskDialog.Show("BIMaestro · Ancien fichier de calage",reg.Summary+
                "\nCe fichier ne contient aucun terrain ni bâtiment. Pour importer le quartier complet, utilise Terrain puis Préparer le site et le calage pour Revit dans le viewer.\n\nAppliquer uniquement ce calage ?",
                TaskDialogCommonButtons.Yes|TaskDialogCommonButtons.Cancel,TaskDialogResult.Cancel)==TaskDialogResult.Yes)reg.Apply(doc);
        }

        public static void Run(Document doc,JObject data) =>
            ImportSite(doc,data,window=>{
                new W.Interop.WindowInteropHelper(window){Owner=new UIApplication(doc.Application).MainWindowHandle};
                return window.ShowDialog()==true;
            },(title,body)=>TaskDialog.Show(title,body));

        internal static void ImportSite(Document doc,JObject data,Func<SiteImportWindow,bool> choose,Action<string,string> report)
        {
            WebRegistration? registration=null;
            if(data["registration"]!=null){
                if(!(data["registration"] is JObject calibration) || (int?)data["schemaVersion"]!=1 ||
                    (string?)data["kind"]!="bimaestro-site" || (string?)data["units"]!="revit-internal-feet" ||
                    (string?)data["sourceDocumentId"]!=doc.ProjectInformation.UniqueId)
                    throw new InvalidOperationException("Vérifie le fichier du site et ouvre la maquette d’origine ou sa copie.");
                registration=new WebRegistration(doc,calibration,data);
            }else CheckReference(doc,data);
            if(!Guid.TryParse((string?)data["publicationId"],out var publication)) throw new InvalidOperationException("Publication inconnue.");
            string key=publication.ToString("D");
            var schema=GetSchema();
            var terrain=data["terrain"];
            var sampling=terrain?["sampling"] as JObject;
            bool adaptive=(string?)sampling?["method"]=="adaptive-v1";
            var points=ArrayOf(terrain?["points"],3,12000).Select(Point).ToList();
            double tol=doc.Application.ShortCurveTolerance*1.1;
            var rim=ArrayOf(terrain?["loops"],1,500).SelectMany(loop=>ArrayOf(loop,3,20000).Select(Point)).ToList();
            if(rim.Count>12000)throw new InvalidOperationException("Contour trop détaillé. Réduis le rayon.");
            points=WithRims(points,rim,tol);
            var trees=data["trees"]==null?new JArray():ArrayOf(data["trees"],0,3000);
            var water=data["water"]==null?new JArray():ArrayOf(data["water"],0,500);
            var landscaping=LandscapeZones(data);
            var surfaces=landscaping.Select(SurfaceCode).ToArray();
            var roads=ArrayOf(data["roads"],0,500);
            var buildings=ArrayOf(data["buildings"],0,1000);
            var works=ArrayOf(data["works"]??new JArray(),0,MaxWorks);
            double z=points.Min(p=>p.Z);
            var level=new FilteredElementCollector(doc).OfClass(typeof(Level)).Cast<Level>().OrderBy(l=>Math.Abs(l.ProjectElevation-z)).FirstOrDefault();
            var soilTypes=new FilteredElementCollector(doc).OfClass(typeof(ToposolidType)).Cast<ToposolidType>().ToList();
            var type=soilTypes.FirstOrDefault(t=>!t.Name.StartsWith("BIMaestro · Ortho IGN ") &&
                !Read(t,schema,"Key").StartsWith(SoilOwner,StringComparison.Ordinal)) ?? soilTypes.FirstOrDefault();
            if(level==null||type==null)throw new InvalidOperationException("Un niveau et un type de solide topographique sont nécessaires.");
            int depthMm=TerrainDepthMm(z,points.Max(v=>v.Z),level.ProjectElevation);
            double depth=UnitUtils.ConvertToInternalUnits(depthMm,UnitTypeId.Millimeters);
            var profiles=Profile(terrain?["loops"],level.ProjectElevation,tol);
            var old=new FilteredElementCollector(doc).OfClass(typeof(Toposolid)).Cast<Toposolid>().Where(t=>Read(t,schema,"Key")==key).ToList();
            var main=old.Where(t=>t.HostTopoId==ElementId.InvalidElementId).SingleOrDefault();
            var existing=new FilteredElementCollector(doc).OfClass(typeof(DirectShape)).Cast<DirectShape>()
                .Where(s=>s.ApplicationId==App && s.ApplicationDataId?.StartsWith(key+"|",StringComparison.Ordinal)==true)
                .ToDictionary(s=>s.ApplicationDataId);
            var owned=old.Cast<Element>().Concat(existing.Values).Select(e=>e.Id).ToHashSet();
            var grove=CheckGrove(doc,key,existing.Values);
            if(old.Any(e=>e.GroupId!=ElementId.InvalidElementId||e.Pinned)||existing.Values.Any(e=>e.Pinned&&e.GroupId==ElementId.InvalidElementId))
                throw new InvalidOperationException("Certains éléments du contexte sont verrouillés ou groupés. Import annulé.");
            if(main==null&&old.Count>0)throw new InvalidOperationException("Le contexte existant est incomplet.");
            if(main!=null&&main.GetSubDivisionIds().Any(id=>!owned.Contains(id)))
                throw new InvalidOperationException("Le terrain contient une subdivision manuelle. Actualisation bloquée pour la protéger.");
            var photo=data["orthophoto"] as JObject;
            string photoId="",photoStatus="calage existant conservé";
            if(photo!=null)using(var sha=SHA256.Create())photoId=BitConverter.ToString(sha.ComputeHash(Encoding.UTF8.GetBytes("grid-xy-v10|"+doc.Application.VersionNumber+"|"+photo.ToString(Newtonsoft.Json.Formatting.None)))).Replace("-","");
            string hash;
            using(var sha=SHA256.Create()) hash=BitConverter.ToString(sha.ComputeHash(Encoding.UTF8.GetBytes(photoId+(landscaping.Count==0?"":"garden-parking-v3|"+landscaping.ToString(Newtonsoft.Json.Formatting.None)+"|")+"rim-green-v6|"+terrain!.ToString(Newtonsoft.Json.Formatting.None)+roads.ToString(Newtonsoft.Json.Formatting.None)+(water.Count==0?"":"|water-v1|"+water.ToString(Newtonsoft.Json.Formatting.None))))).Replace("-","");

            var facades=new FacadeImport(doc,tol);
            int detailed=0, fallback=0, importedWindows=0;
            int windowCount=buildings.Sum(b=>b["windows"]==null?0:ArrayOf(b["windows"],0,30000).Count);
            if(windowCount>30000)throw new InvalidOperationException("Trop de fenêtres indicatives.");
            var overlap=GameSiteOverlap.Check(doc,profiles,owned).Trim();
            var warnings=new List<string>();
            if(overlap.Length>0)warnings.Add(overlap);
            if(owned.Count>0)warnings.Add($"Les éléments absents du fichier seront retirés du contexte géré ({owned.Count} éléments). "+
                "Les retouches manuelles seront remplacées. Changer de mode peut rétablir les arbres supprimés.");
            int retainingCount=buildings.Count(b=>(string?)b["lidarKind"]=="retaining");
            int roofParts=buildings.Count(b=>(string?)b["lidarKind"] is "vault" or "equipment" or "wing");
            string buildingSummary=$"{buildings.Count-roofParts-retainingCount:N0} bâtiments";
            int decks=works.Count(w=>(string?)w["kind"]=="deck");
            int approx=works.Count(w=>(string?)w["kind"]=="deck" && ((string?)w["source"])?.StartsWith("BD TOPO")==true);
            int banks=works.Count(w=>(string?)w["kind"]=="bank");
            int walks=works.Count(w=>(string?)w["kind"]=="sidewalk");
            int kerbs=works.Count(w=>(string?)w["kind"]=="curb");
            int ramps=works.Count(w=>(string?)w["kind"]=="ramp");
            int rampWalls=works.Count(w=>(string?)w["kind"]=="rampWall");
            var boundaries=works.Where(w=>(string?)w["kind"]=="boundary").ToList();
            int limits=boundaries.Count;
            int strong=boundaries.Count(w=>BoundaryConfidence(w)=="strong");
            int moderate=boundaries.Count(w=>BoundaryConfidence(w)=="moderate");
            if(decks>0)buildingSummary+=(decks==1?" · 1 tablier, structure indicative":$" · {decks} tabliers, structures indicatives");
            if(approx>0)buildingSummary+=$" · largeur estimée pour {approx}";
            if(banks>0)buildingSummary+=$" · {banks} murs estimés";
            if(walks>0)buildingSummary+=walks==1 ? " · 1 trottoir" : $" · {walks} trottoirs";
            if(kerbs>0)buildingSummary+=kerbs==1 ? " · 1 bordure" : $" · {kerbs} bordures";
            if(ramps>0)buildingSummary+=ramps==1 ? " · 1 rampe" : $" · {ramps} rampes";
            if(rampWalls>0)buildingSummary+=rampWalls==1 ? " · 1 mur de rampe" : $" · {rampWalls} murs de rampe";
            if(roofParts>0)buildingSummary+=$" · {roofParts} volumes de toiture LiDAR";
            if(retainingCount>0)buildingSummary+=$" · {retainingCount} soutènements estimés";
            string LimitSummary(int count) => count==0 ? "" : count==1 ? " · 1 limite estimée" : $" · {count} limites estimées";
            var summary=$"{buildingSummary}{LimitSummary(limits)}  ·  {trees.Count:N0} arbres  ·  {points.Count:N0} points de terrain";
            string location=registration?.ShortSummary??
                (((string?)data["sourceDocumentId"])?.StartsWith("navisworks:")==true
                    ? "Navisworks · "+data["crs"]+" · coordonnées partagées du projet actif"
                    : "Coordonnées partagées du projet actif");
            if(adaptive){
                var nodes=Number(sampling?["measuredNodes"]);
                var returns=Number(sampling?["groundReturns"]);
                if(nodes<0 || nodes>1000000 || returns<0 || returns>100000000 || nodes>0 && returns<3)
                    throw new InvalidOperationException("Données de sol incohérentes.");
                location+="\nMaillage adaptatif · "+(nodes>0?$"{returns:N0} mesures sol LiDAR analysées + relief IGN":"relief IGN");
            }
            var details=(registration?.Summary??"")+$"Révision {data["revision"]} · {data["source"]}\n"+
                $"{landscaping.Count} aménagements · {roads.Count} zones de voirie · {water.Count} zones d’eau · {windowCount} fenêtres indicatives\n"+
                (photo==null?"":"Photo IGN visible en mode Réaliste. Texture enregistrée sur ce poste.\n")+
                "Les aménagements sont indicatifs et les volumes voisins simplifiés. Vérifie le calage sur un point connu."+
                (water.Count==0?"":" Les zones d’eau suivent le relief et ne matérialisent pas un niveau hydraulique.");
            if(buildings.Any(b=>b["facadeSolids"]!=null))details+="\nReliefs de façade indicatifs. Les éléments validés sont intégrés aux bâtiments voisins.";
            bool woodland=trees.Any(tree=>(string?)tree["kind"]=="woodland");
            if(walks+kerbs+ramps+rampWalls>0)details+="\nLes dimensions et les pentes des accès et bordures sont estimées.";
            if(surfaces.Contains(9)||surfaces.Contains(10))details+="\nLes fonds de bassins intermittents, talus et fossés suivent le relief. Ils ne représentent pas un niveau d’eau.";
            details+="\nEn mode basique, réimporte les revêtements après une modification du relief.";
            if(woodland)details+="\nEn mode basique, les arbres des boisements sont simplifiés à partir de 90 m du centre, selon leur taille. Le détail reste fixe dans toutes les vues.";
            string? initial=null;
            if(buildings.Count>0)
            {
                var current=new FilteredElementCollector(doc).OfClass(typeof(Material)).Cast<Material>()
                    .FirstOrDefault(m=>m.Name==NeighbourMaterial)?.Color;
                initial=current!=null && current.IsValid ? $"{current.Red:X2}{current.Green:X2}{current.Blue:X2}" : ReadBuildingColour();
            }
            var options=new SiteImportWindow(owned.Count>0,summary,location,string.Join("\n\n",warnings),
                details,initial,woodland,trees.Count,limits,strong,moderate);
            if(!choose(options))return;
            if(options.IncludeBoundaries)buildingSummary+=LimitSummary(options.StrongBoundariesOnly ? strong : limits);
            bool light=options.Basic;
            var centreTrees=light && woodland ? ForestCentre(data,rim) : null;
            string treesHash;
            using(var sha=SHA256.Create())treesHash=BitConverter.ToString(sha.ComputeHash(Encoding.UTF8.GetBytes(
                (centreTrees==null?"full|":FormattableString.Invariant($"distance-v1|{centreTrees.X:R}|{centreTrees.Y:R}|"))+
                trees.ToString(Newtonsoft.Json.Formatting.None))));
            bool retain=grove!=null && Read(grove,schema,"Hash")==treesHash &&
                existing.Values.Where(e=>e.ApplicationDataId.StartsWith(key+"|tree|",StringComparison.Ordinal)).All(e=>e.GroupId==grove.Id);
            if(light)hash="light-v1|"+hash;
            var groundIds=existing.Keys.Where(id=>id.StartsWith(key+"|ground|",StringComparison.Ordinal)).ToList();
            int surfaceGroups=surfaces.Distinct().Count()+(roads.Count>0?1:0)+(water.Count>0?1:0);
            bool replace=main==null||Read(main,schema,"Hash")!=hash||
                (light ? old.Count!=1 || groundIds.Count!=surfaceGroups : old.Count!=roads.Count+water.Count+landscaping.Count+1);
            var built=new HashSet<string>();
            var zones=new List<SiteZone>();
            var skipped=new List<string>();
            var retried=new List<string>();
            using(var group=new TransactionGroup(doc,"BIMaestro — Synchroniser le site web")){
            if(group.Start()!=TransactionStatus.Started)throw new InvalidOperationException("Synchronisation indisponible.");
            if(registration!=null){registration.Apply(doc);CheckReference(doc,data);}
            using(var tx=new Transaction(doc,"BIMaestro — Synchroniser le site web"))
            {
                tx.Start();
                try
                {
                    var soilType=PrivateSoilType(doc,schema,key,main,owned,soilTypes);
                    var soilName=AvailableSoilName(soilTypes.Where(t=>t.Id!=soilType?.Id).Select(t=>t.Name));
                    if(soilType!=null && (replace || soilType.Id==main?.GetTypeId())){
                        if(soilType.Name!=soilName)soilType.Name=soilName;
                        if(!replace && Read(soilType,schema,"Key")!=SoilOwner+key+"|"+soilType.UniqueId)
                            Stamp(soilType,schema,SoilOwner+key+"|"+soilType.UniqueId,hash);
                    }
                    if(replace)
                    {
                        var paint=ElementId.InvalidElementId;
                        if(photo!=null){
                            try{paint=PhotoTerrain(doc,photo,photoId);}
                            catch(Exception error){throw new InvalidOperationException("Photo IGN refusée. Réessaie sans la photo. "+error.Message,error);}
                        }
                        var baseId=SiteMaterial(doc,"BIMaestro · Ortho IGN Sol 195-229-126",new Color(195,229,126));
                        if(photo==null)paint=baseId;
                        if(main!=null)RemoveManaged(doc,main,owned);
                        var greenType=soilType??(ToposolidType)type.Duplicate(soilName);
                        Stamp(greenType,schema,SoilOwner+key+"|"+greenType.UniqueId,hash);
                        {
                            // Preserve the ToposolidType's native EndCap, shell and layer settings.
                            var structure=greenType.GetCompoundStructure();
                            if(structure==null||structure.LayerCount==0)
                                throw new InvalidOperationException("Type de terrain sans couche de sol.");
                            int soil=structure.VariableLayerIndex;
                            if(soil<0){
                                soil=Enumerable.Range(0,structure.LayerCount)
                                    .Where(i=>structure.GetLayerWidth(i)>0 && structure.CanLayerBeVariable(i))
                                    .OrderByDescending(i=>structure.GetLayerWidth(i)).DefaultIfEmpty(-1).First();
                                if(soil<0)throw new InvalidOperationException("Le type de terrain ne possède aucune couche pouvant varier en épaisseur.");
                                structure.VariableLayerIndex=soil;
                            }
                            if(structure.GetLayerWidth(soil)<depth)structure.SetLayerWidth(soil,depth);
                            for(int i=0;i<structure.LayerCount;i++)
                                structure.SetMaterialId(i,paint);
                            greenType.SetCompoundStructure(structure);
                        }
                        var layers=greenType.GetCompoundStructure();
                        if(layers==null||layers.VariableLayerIndex<0||layers.GetLayerWidth(layers.VariableLayerIndex)<depth-1e-6)
                            throw new InvalidOperationException("Type de terrain BIMaestro modifié ou trop mince. Épaisseur requise : "+depthMm+" mm.");
                        type=greenType;
                        main=Toposolid.Create(doc,profiles,points,type.Id,level.Id);
                        doc.Regenerate();
                        // Revit versions may interpret the points relative to the selected level.
                        var top=main.get_Parameter(BuiltInParameter.TOPOSOLID_ELEVATION_AT_TOP);
                        var offset=main.get_Parameter(BuiltInParameter.TOPOSOLID_HEIGHTABOVELEVEL_PARAM);
                        if(top!=null&&offset!=null&&!offset.IsReadOnly&&Math.Abs(level.ProjectElevation)>0.1 &&
                            Math.Abs(top.AsDouble()-points.Max(p=>p.Z)-level.ProjectElevation)<.02)
                            offset.Set(offset.AsDouble()-level.ProjectElevation);
                        doc.Regenerate();
                        FitRims(doc,main,rim,level);
                        if(adaptive)CheckAdaptiveSurface(main,points);
                        Stamp(main,schema,key,hash);
                        Label(main,"BIMaestro · Terrain "+data["source"]);
                        doc.Regenerate();
                        if(landscaping.Count>0)
                        {
                            var names=new[]{"Pelouse","Arbres","Allée","Sol minéral","Parking IGN","Sol nu","Parcelle agricole","Broussailles",
                                "Bassin intermittent · fond","Talus et fossés"};
                            var colors=new[]{new Color(137,165,94),new Color(65,113,78),new Color(206,179,144),new Color(161,159,153),new Color(72,78,86),new Color(182,143,104),new Color(213,186,102),new Color(130,148,77),
                                new Color(138,155,107),new Color(118,137,88)};
                            var materials=new Dictionary<int,ElementId>();
                            for(int i=0;i<landscaping.Count;i++)
                            {
                                var zone=landscaping[i];
                                int k=surfaces[i]-1;
                                var name="BIMaestro · "+names[k];
                                if(!materials.TryGetValue(k,out var matId)){
                                    matId=SiteMaterial(doc,name,colors[k]);
                                    materials.Add(k,matId);
                                }
                                zones.Add(new SiteZone{Rings=zone["loops"],Material=matId,Name=k==4 ? name+" · "+(string?)zone["parkingId"] : name,Title="N° "+(zones.Count+1)+" · "+(k==4 ? name+" · "+(string?)zone["parkingId"] : name)});
                            }
                        }
                        if(water.Count>0)
                        {
                            var blue=SiteMaterial(doc,"BIMaestro · Eau",new Color(80,125,125));
                            foreach(var area in water)
                            {
                                zones.Add(new SiteZone{Rings=area,Material=blue,Name="BIMaestro · Eau et littoral",Title="N° "+(zones.Count+1)+" · "+("BIMaestro · Eau et littoral")});
                            }
                        }
                        if(roads.Count>0)
                        {
                            const string name="BIMaestro · Enrobé";
                            var mat=new FilteredElementCollector(doc).OfClass(typeof(Material)).Cast<Material>().FirstOrDefault(m=>m.Name==name);
                            if(mat==null){
                                mat=(Material)doc.GetElement(Material.Create(doc,name));
                                mat.Color=new Color(92,99,102);
                            }
                            foreach(var road in roads)
                            {
                                zones.Add(new SiteZone{Rings=road,Material=mat.Id,Name="BIMaestro · Chaussée IGN",Title="N° "+(zones.Count+1)+" · "+("BIMaestro · Chaussée IGN")});
                            }
                        }
                        if(photo!=null){
                            doc.Regenerate();
                            int painted=0,upper=0;
                            foreach(var solid in main.get_Geometry(new Options{ComputeReferences=true}).OfType<Solid>())
                            foreach(Face face in solid.Faces){
                                var bounds=face.GetBoundingBox();
                                if(face.ComputeNormal((bounds.Min+bounds.Max)*0.5).Z>1e-6){upper++;continue;}
                                doc.Paint(main.Id,face,baseId);
                                if(!doc.GetPaintedMaterial(main.Id,face).Equals(baseId))
                                    throw new InvalidOperationException("Habillage vert du terrain non appliqué.");
                                painted++;
                            }
                            if(painted==0||upper==0)throw new InvalidOperationException("Faces du terrain non identifiées.");
                        }
                    }
                    SyncWorks(doc,works,key,existing,built,tol,options.IncludeBoundaries,options.StrongBoundariesOnly);
                    var tint=initial==null ? null : BuildingColour(options.Tint);
                    var contextMaterial=tint==null ? ElementId.InvalidElementId : SiteMaterial(doc,NeighbourMaterial,tint);
                    if(tint!=null && initial!=options.Tint)
                    {
                        var mat=(Material)doc.GetElement(contextMaterial);
                        mat.UseRenderAppearanceForShading=false;
                        mat.Color=tint;
                    }
                    ElementId? limestone=null,roofTile=null;
                    ElementId EnvelopeMaterial(char code)
                    {
                        if(code=='1')return limestone??=SiteMaterial(doc,"BIMaestro · Façade · Calcaire",new Color(224,211,187));
                        if(code=='2')return roofTile??=SiteMaterial(doc,"BIMaestro · Toiture · Tuile",new Color(161,96,72));
                        return contextMaterial;
                    }
                    var glass=windowCount>0?SiteMaterial(doc,"BIMaestro · Vitrage indicatif",new Color(68,89,102)):ElementId.InvalidElementId;
                    var frame=windowCount>0?SiteMaterial(doc,"BIMaestro · Cadre indicatif",new Color(130,132,129)):ElementId.InvalidElementId;
                    foreach(var b in buildings)
                    {
                        var id=(string?)b["id"];
                        if(string.IsNullOrWhiteSpace(id)||id.Length>180||!built.Add(key+"|"+id))throw new InvalidOperationException("Identifiant de bâtiment invalide ou dupliqué.");
                        var height=Number(b["height"]);
                        if(height<=tol||height>2100)throw new InvalidOperationException("Hauteur de bâtiment invalide.");
                        var loops=ArrayOf(b["loops"],1,500);
                        var floor=Point(loops[0]![0]).Z;
                        var profilesBuilding=Profile(loops,floor,tol);
                        if(!existing.TryGetValue(key+"|"+id,out var shape))
                        {
                            shape=DirectShape.CreateElement(doc,new ElementId(BuiltInCategory.OST_GenericModel));
                            shape.ApplicationId=App;
                            shape.ApplicationDataId=key+"|"+id;
                        }
                        var kind=(string?)b["lidarKind"];
                        var description=kind switch{
                            "retaining"=>"Soutènement estimé",
                            "equipment"=>"Édicule de toiture",
                            "wing"=>"Volume en surélévation",
                            "vault"=>"Toiture voûtée",
                            _=>"Bâtiment voisin"
                        };
                        shape.Name="BIMaestro · "+description;
                        bool envelope=ApplyEnvelope(shape,b["envelope"],Point(loops[0]![0]),height,tol,EnvelopeMaterial,b["envelopeFinishes"]);
                        if(envelope)detailed++;
                        else
                        {
                            if(b["envelope"] is JArray)fallback++;
                            var solid=GeometryCreationUtilities.CreateExtrusionGeometry(profilesBuilding,XYZ.BasisZ,height,
                                new SolidOptions(contextMaterial,ElementId.InvalidElementId));
                            shape.SetShape(new GeometryObject[]{solid});
                        }
                        bool joinery=facades.Apply(shape,b,loops,floor,height,envelope);
                        if(!joinery && b["windows"] is JArray panels && panels.Count>0 &&
                            AddFacadePanels(shape,panels,Point(loops[0]![0]),height,glass,frame,(bool?)b["centerMullion"] ?? true))
                            importedWindows+=panels.Count;
                        Label(shape,kind==null?"BD TOPO IGN · "+id:"LiDAR HD IGN · "+description+" · "+id);
                    }
                    if(light){
                        if(replace)Drape(doc,main!,zones,level.ProjectElevation,tol,key,existing,built);
                        else built.UnionWith(groundIds);
                    }
                    if(retain){
                        built.UnionWith(existing.Keys.Where(id=>id.StartsWith(key+"|tree|",StringComparison.Ordinal)));
                    }else{
                        if(grove!=null){
                            // Revit exposes group members as pinned. Verify real locks after ungrouping.
                            UnpackGrove(doc,grove);
                            if(existing.Values.Any(e=>e.Pinned))
                                throw new InvalidOperationException("Un arbre est verrouillé. Import annulé.");
                        }
                        var ids=SyncTrees(doc,trees,key,existing,built,centreTrees);
                        PackGrove(doc,key,ids,treesHash);
                    }
                    foreach(var pair in existing)if(!built.Contains(pair.Key))RemoveManaged(doc,pair.Value,owned);
                    if(tx.Commit()!=TransactionStatus.Committed)throw new InvalidOperationException("Revit a refusé la géométrie du contexte.");
                }
                catch
                {
                    if(tx.GetStatus()==TransactionStatus.Started)tx.RollBack();
                    throw;
                }
            }
            if(replace && photo!=null && main!=null){
                double w=Number(photo["width"]),radians=Number(photo["rotation"])*Math.PI/180;
                var origin=Point(photo["corner"]);
                var centre=origin+new XYZ(Math.Cos(radians)-Math.Sin(radians),Math.Cos(radians)+Math.Sin(radians),0)*(w*.5);
                var bound=main.get_BoundingBox(null);
                // The local UV tile starts at the XY minimum, including after a cut.
                double halfPeriod=.5*w*(Math.Abs(Math.Cos(radians))+Math.Abs(Math.Sin(radians)));
                var midpoint=bound.Min+new XYZ(halfPeriod,halfPeriod,0);
                double world=0,local=0;
                try{
                    string tile=System.IO.Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),"BIMaestro","Orthophotos",photoId+".jpg");
                    (world,local)=GameSitePhotoCheck.Measure(doc,main,tile,centre,w,radians,midpoint);
                    photoStatus="correspondance incertaine, vérifie les limites et la rotation";
                }catch(Exception e) when (!(e is OutOfMemoryException)){
                    photoStatus="Contrôle automatique indisponible. "+e.Message;
                }
                if(local>.23&&local>world+.10){
                    string alt;
                    using(var sha=SHA256.Create())alt=BitConverter.ToString(sha.ComputeHash(Encoding.UTF8.GetBytes(photoId+"|local|"+hash))).Replace("-","");
                    using(var tx=new Transaction(doc,"BIMaestro — Ajuster la photo au terrain")){
                        tx.Start();
                        var paint=PhotoTerrain(doc,photo,alt,midpoint);
                        // This type belongs exclusively to this publication. Keep the
                        // corrected material on it instead of creating another type.
                        var layers=type.GetCompoundStructure();
                        for(int i=0;i<layers.LayerCount;i++)layers.SetMaterialId(i,paint);
                        type.SetCompoundStructure(layers);
                        doc.Regenerate();
                        if(tx.Commit()!=TransactionStatus.Committed)throw new InvalidOperationException("Correction photo refusée.");
                    }
                    photoId=alt;
                    photoStatus="photo recalée sur l’emprise du terrain";
                }else if(world>.23 && world>local+.10)photoStatus="photo calée sur l’origine interne";
            }
            if(replace && !light)AddZones(doc,main!,zones,level.ProjectElevation,tol,schema,key,hash,skipped,retried);
            if(skipped.Count>0 && TaskDialog.Show("BIMaestro · Import du site",
                "Sous-divisions refusées par Revit : "+skipped.Count+"\n"+string.Join("\n",skipped.Take(12))+
                "\n\nConserver le reste du site sans ces zones ? Non annule toute la synchronisation.",
                TaskDialogCommonButtons.Yes|TaskDialogCommonButtons.No,TaskDialogResult.No)!=TaskDialogResult.Yes){
                group.RollBack();return;
            }
            if(group.Assimilate()!=TransactionStatus.Committed)throw new InvalidOperationException("Synchronisation annulée.");
            }
            if(options.Remember)RememberBuildingColour(options.Tint,report);
            int treeCount=built.Count(id=>id.StartsWith(key+"|tree|",StringComparison.Ordinal));
            if(light){
                report("BIMaestro · Quartier",$"Contexte basique synchronisé. Terrain Revit, {landscaping.Count+roads.Count+water.Count} zones réunies en {surfaceGroups} revêtements, {treeCount} arbres et {buildingSummary}."+
                    (windowCount==0?"":$"\n{importedWindows} / {windowCount} panneaux de fenêtres. Utilise « Gérer le quartier » pour les sélectionner.")+facades.Report+(photo==null?"":"\nPhoto IGN · "+photoStatus));
                return;
            }
            report("BIMaestro · Site",$"Contexte détaillé synchronisé. Un solide topographique, {landscaping.Count+roads.Count+water.Count-skipped.Count} sous-divisions ({skipped.Count} ignorées, {retried.Count} reprises, hauteur 10 mm) et {buildingSummary} et {treeCount} arbres.\n{detailed} toitures ajustées importées · {fallback} remplacées par un volume simple."+
                (windowCount==0?"":$"\n{importedWindows} / {windowCount} panneaux de fenêtres importés.")+facades.Report+(photo==null?"":"\nPhoto IGN · "+photoStatus+" · vérifie le calage en vue Réaliste."));
        }
    }

    // The dialog collects choices only. No material, site or preference is
    // modified until the user confirms and the import succeeds.
    internal sealed class SiteImportWindow : W.Window, System.Windows.Forms.IWin32Window
    {
        internal const string DefaultColour = "EAEAEA";
        internal bool Basic => detailed.IsChecked!=true;
        internal string Tint { get; private set; }
        internal bool Remember => hasBuildings && remember.IsChecked==true;
        readonly bool hasBuildings;
        readonly C.CheckBox detailed=new C.CheckBox { Name="DetailedContext", IsChecked=false };
        readonly C.CheckBox boundaries=new C.CheckBox { Name="IncludeBoundaries", IsChecked=true };
        readonly C.CheckBox strongBoundaries=new C.CheckBox { Name="StrongBoundariesOnly", IsChecked=false };
        internal bool IncludeBoundaries => boundaries.IsChecked==true;
        internal bool StrongBoundariesOnly => strongBoundaries.IsChecked==true;
        readonly C.CheckBox remember=new C.CheckBox();
        readonly C.Border swatch=new C.Border {Width=30,Height=17,CornerRadius=new W.CornerRadius(3),
            BorderBrush=Ink("#45000000"),BorderThickness=new W.Thickness(1)};
        readonly C.TextBlock code=Text("",13,true);
        IntPtr System.Windows.Forms.IWin32Window.Handle => new W.Interop.WindowInteropHelper(this).Handle;
        static M.SolidColorBrush Ink(string hex)=>new M.SolidColorBrush((M.Color)M.ColorConverter.ConvertFromString(hex));
        static C.TextBlock Text(string value,double size=13,bool bold=false,string color="#193335") =>
            new C.TextBlock { Text=value,FontSize=size,FontWeight=bold?W.FontWeights.SemiBold:W.FontWeights.Normal,
                Foreground=Ink(color),TextWrapping=W.TextWrapping.Wrap,VerticalAlignment=W.VerticalAlignment.Center };
        static C.Button Button(string title,bool primary=false)
        {
            var b=new C.Button {Content=title,MinHeight=32,Padding=new W.Thickness(13,5,13,5),
                FontWeight=W.FontWeights.SemiBold,Cursor=System.Windows.Input.Cursors.Hand,
                Foreground=Ink(primary?"#FFFFFF":"#193335"),Background=Ink(primary?"#09685E":"#FFFFFF"),
                BorderBrush=Ink(primary?"#09685E":"#C6D4D3"),BorderThickness=new W.Thickness(1)};
            // Keep the text readable when the host theme replaces a button on hover.
            b.IsDefault=primary;
            if(primary){
                b.MouseEnter+=(s,e)=>b.Foreground=Ink("#193335");
                b.MouseLeave+=(s,e)=>b.Foreground=Ink("#FFFFFF");
            }
            return b;
        }

        void SetTint(string rgb)
        {
            Tint=rgb;
            swatch.Background=Ink("#"+rgb);
            code.Text="#"+rgb;
        }

        void PickColor()
        {
            var c=((M.SolidColorBrush)swatch.Background).Color;
            using var picker=new System.Windows.Forms.ColorDialog{
                FullOpen=true,Color=System.Drawing.Color.FromArgb(c.R,c.G,c.B)};
            if(picker.ShowDialog(this)!=System.Windows.Forms.DialogResult.OK)return;
            var p=picker.Color;
            SetTint($"{p.R:X2}{p.G:X2}{p.B:X2}");
        }

        internal SiteImportWindow(bool update,string summary,string location,string warning,string details,
            string? tint,bool woodland,int treeCount,int boundaryCount=0,int strongCount=0,int moderateCount=0)
        {
            hasBuildings=tint!=null;
            Title="BIMaestro  ·  Contexte géographique";
            Width=520; MinWidth=420; SizeToContent=W.SizeToContent.Height;
            MaxHeight=Math.Min(850,W.SystemParameters.WorkArea.Height*.92);
            WindowStartupLocation=W.WindowStartupLocation.CenterOwner;
            ShowInTaskbar=false;
            FontFamily=new M.FontFamily("Segoe UI"); FontSize=13;
            Foreground=Ink("#193335"); Background=Ink("#FFFFFF");
            UseLayoutRounding=true;
            var root=new C.DockPanel { Background=Background };
            Content=root;
            var footer=new C.StackPanel {Orientation=C.Orientation.Horizontal,HorizontalAlignment=W.HorizontalAlignment.Right};
            var cancel=Button("Annuler"); cancel.IsCancel=true; footer.Children.Add(cancel);
            var ok=Button(update?"Actualiser le site":"Importer le site",true);
            ok.Margin=new W.Thickness(10,0,0,0);ok.Click+=(s,e)=>DialogResult=true;
            footer.Children.Add(ok);
            var bar=new C.Border {Child=footer,Padding=new W.Thickness(22,14,22,14),
                Background=Ink("#F6F9F8"),BorderBrush=Ink("#DEE7E5"),BorderThickness=new W.Thickness(0,1,0,0)};
            C.DockPanel.SetDock(bar,C.Dock.Bottom);root.Children.Add(bar);

            var body=new C.StackPanel {Margin=new W.Thickness(22,18,22,16)};
            root.Children.Add(new C.ScrollViewer {Content=body,VerticalScrollBarVisibility=C.ScrollBarVisibility.Auto,
                HorizontalScrollBarVisibility=C.ScrollBarVisibility.Disabled});
            body.Children.Add(Text(update?"Actualiser le site":"Importer le site",22,true));
            var stats=Text(summary,14,true,"#09685E");stats.Margin=new W.Thickness(0,6,0,0);body.Children.Add(stats);
            if(location.Length>0){
                var geo=Text(location,13,false,"#435E60");geo.Margin=new W.Thickness(0,6,0,0);body.Children.Add(geo);
            }
            if(warning.Length>0)body.Children.Add(new C.Border {Background=Ink("#FFF4DC"),CornerRadius=new W.CornerRadius(5),
                Margin=new W.Thickness(0,12,0,0),Padding=new W.Thickness(12,9,12,9),Child=Text(warning,13,false,"#75470A")});

            var modeTitle=Text("",15,true);
            var modeNote=Text("");
            modeNote.Margin=new W.Thickness(0,3,0,0);
            var status=new C.StackPanel();
            status.Children.Add(modeTitle);
            status.Children.Add(modeNote);
            var banner=new C.Border {Child=status,Padding=new W.Thickness(13,10,13,10),
                CornerRadius=new W.CornerRadius(6),Margin=new W.Thickness(0,13,0,0)};
            body.Children.Add(banner);

            var header=new C.StackPanel {Orientation=C.Orientation.Horizontal};
            header.Children.Add(Text("Options",14,true));
            var options=new C.StackPanel {Margin=new W.Thickness(23,10,0,2)};
            detailed.Content=Text("Activer le contexte détaillé",13,true);
            detailed.VerticalContentAlignment=W.VerticalAlignment.Center;
            detailed.Cursor=System.Windows.Input.Cursors.Hand;
            options.Children.Add(detailed);
            var purpose=Text("Pour modifier chaque zone de sol dans Revit avec les sous-divisions natives."+
                (treeCount>0?" Tous les arbres restent détaillés.":""),13,false,"#435E60");
            purpose.Margin=new W.Thickness(20,3,0,0);
            options.Children.Add(purpose);

            const string cost="La maquette sera plus lourde. L’import peut prendre plus de temps et la navigation 3D peut ralentir.";
            var caution=Text(cost,13,true,"#87460D");
            caution.Margin=new W.Thickness(20,5,0,0);
            options.Children.Add(caution);
            if(boundaryCount>0){
                boundaries.Content=Text("Importer les haies et clôtures estimées",13,true);
                boundaries.Margin=new W.Thickness(0,14,0,0);
                boundaries.VerticalContentAlignment=W.VerticalAlignment.Center;
                boundaries.Cursor=System.Windows.Input.Cursors.Hand;
                options.Children.Add(boundaries);
                if(strongCount+moderateCount>0){
                    var levels=new List<string>();
                    if(strongCount>0)levels.Add($"Bleu-vert · confiance forte ({strongCount})");
                    if(moderateCount>0)levels.Add($"Ambre · confiance modérée ({moderateCount})");
                    int unknown=boundaryCount-strongCount-moderateCount;
                    if(unknown>0)levels.Add($"Beige · sans niveau ({unknown})");
                    var legend=Text(string.Join("\n",levels),13,false,"#435E60");
                    legend.Margin=new W.Thickness(20,3,0,0);
                    options.Children.Add(legend);
                    if(strongCount>0 && strongCount<boundaryCount){
                        strongBoundaries.Content=Text("Garder uniquement les tracés de confiance forte");
                        strongBoundaries.Margin=new W.Thickness(20,6,0,0);
                        strongBoundaries.VerticalContentAlignment=W.VerticalAlignment.Center;
                        strongBoundaries.Cursor=System.Windows.Input.Cursors.Hand;
                        boundaries.Checked+=(s,e)=>strongBoundaries.IsEnabled=true;
                        boundaries.Unchecked+=(s,e)=>strongBoundaries.IsEnabled=false;
                        options.Children.Add(strongBoundaries);
                    }
                }
                var hint=Text("Tracés indicatifs. L’actualisation retire les tracés exclus de l’import.",13,false,"#435E60");
                hint.Margin=new W.Thickness(20,3,0,0);
                options.Children.Add(hint);
            }
            W.Automation.AutomationProperties.SetHelpText(detailed,purpose.Text+" "+cost);

            // Keep the active mode and its performance impact visible even
            // when the user collapses Options before confirming the import.
            void ShowMode()
            {
                modeTitle.Text=Basic?"Contexte basique":"Contexte détaillé activé";
                modeTitle.Foreground=Ink(Basic?"#09685E":"#75470A");
                modeNote.Foreground=Ink(Basic?"#334F50":"#75470A");
                modeNote.Text=Basic
                    ? "Pour une navigation 3D plus fluide, les sols sont regroupés par matériau"+
                        (woodland?" et les arbres des boisements éloignés sont simplifiés.":".")
                    : cost;
                banner.Background=Ink(Basic?"#EDF8F5":"#FFF4DC");
                caution.Visibility=Basic?W.Visibility.Visible:W.Visibility.Collapsed;
            }
            detailed.Checked+=(s,e)=>ShowMode();
            detailed.Unchecked+=(s,e)=>ShowMode();
            ShowMode();

            if(hasBuildings)
            {
                options.Children.Add(new C.Border {Height=1,Background=Ink("#DEE7E5"),Margin=new W.Thickness(0,13,0,12)});
                SetTint(tint!);
                swatch.Margin=new W.Thickness(16,0,7,0);header.Children.Add(swatch);header.Children.Add(code);
                var row=new C.DockPanel();
                var actions=new C.StackPanel {Orientation=C.Orientation.Horizontal};
                var pick=Button("Modifier…");pick.Click+=(s,e)=>PickColor();actions.Children.Add(pick);
                var reset=Button("Gris clair");reset.Margin=new W.Thickness(7,0,0,0);reset.Click+=(s,e)=>SetTint(DefaultColour);
                reset.ToolTip="Rétablir le gris clair BIMaestro (#EAEAEA)";actions.Children.Add(reset);
                C.DockPanel.SetDock(actions,C.Dock.Right);row.Children.Add(actions);
                row.Children.Add(Text("Couleur des bâtiments voisins",13,true));options.Children.Add(row);
                remember.Margin=new W.Thickness(0,10,0,2);remember.Foreground=Foreground;
                remember.Content=Text("Utiliser cette couleur par défaut pour les prochains projets");options.Children.Add(remember);
            }
            body.Children.Add(new C.Expander {Header=header,Content=options,HorizontalContentAlignment=W.HorizontalAlignment.Stretch,
                Margin=new W.Thickness(0,14,0,0)});
            body.Children.Add(new C.Expander{Header=Text("Informations du site",13,false,"#435E60"),
                Content=new C.Border{Padding=new W.Thickness(23,6,0,0),Child=Text(details,12,false,"#435E60")},
                HorizontalContentAlignment=W.HorizontalAlignment.Stretch,Margin=new W.Thickness(0,9,0,0)});
        }
    }
}
#endif
