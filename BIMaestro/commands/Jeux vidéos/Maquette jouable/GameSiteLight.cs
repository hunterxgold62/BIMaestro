#if REVIT2025_OR_GREATER || REVIT2024
using System;
using System.Collections.Generic;
using System.Linq;
using Autodesk.Revit.DB;
using Newtonsoft.Json.Linq;
namespace BIMaestro.VideoGames
{
    internal static partial class GameSiteImport
    {
        // Keep one persistent, independently editable Revit element per tree.
        private const string GroveTag="grove-v1|";
        internal static Group? CheckGrove(Document doc, string key, IEnumerable<DirectShape> managed)
        {
            var members=managed.Where(e=>e.GroupId!=ElementId.InvalidElementId).ToList();
            if(members.Count==0)return null;
            var g=doc.GetElement(members[0].GroupId) as Group;
            if(g==null || g.Pinned || g.GroupId!=ElementId.InvalidElementId ||
               Read(g,GetSchema(),"Key")!=GroveTag+key || g.GroupType.Groups.Size!=1 ||
               members.Any(t=>t.GroupId!=g.Id || !t.ApplicationDataId.StartsWith(key+"|tree|",StringComparison.Ordinal)) ||
               !new HashSet<ElementId>(members.Select(x=>x.Id)).SetEquals(g.GetMemberIds()))
                throw new InvalidOperationException("Groupe copié, verrouillé ou modifié avec des éléments extérieurs. Dissocie-le avant de synchroniser.");
            return g;
        }
        internal static void UnpackGrove(Document doc,Group grove)
        {
            var type=grove.GroupType;
            var members=grove.GetMemberIds().ToHashSet();
            if(!members.SetEquals(grove.UngroupMembers()))throw new InvalidOperationException("Membres du groupe inattendus.");
            doc.Regenerate();
            if(type.IsValidObject && type.Groups.Size==0 && Read(type,GetSchema(),"Key").StartsWith(GroveTag,StringComparison.Ordinal)){
                var id=type.Id;
                using(var clean=new SubTransaction(doc)){
                    clean.Start();
                    if(doc.Delete(id).Any(x=>x!=id))clean.RollBack();
                    else clean.Commit();
                }
            }
        }
        internal static Group? PackGrove(Document doc,string key,List<ElementId> trees,string digest)
        {
            if(trees.Count<2)return null;
            doc.Regenerate();
            var g=doc.Create.NewGroup(trees);
            doc.Regenerate();
            if(!new HashSet<ElementId>(trees).SetEquals(g.GetMemberIds()))
                throw new InvalidOperationException("Le groupe Revit ne contient pas exactement les arbres attendus.");
            string name="BIMaestro · Arbres · "+key.Substring(0,8);
            var names=new HashSet<string>(new FilteredElementCollector(doc).OfClass(typeof(GroupType)).Cast<GroupType>().Select(t=>t.Name),StringComparer.OrdinalIgnoreCase);
            string label=name;int i=1;
            while(names.Contains(label))label=name+" ("+(++i)+")";
            g.GroupType.Name=label;
            Stamp(g.GroupType,GetSchema(),GroveTag+key,digest);
            Stamp(g,GetSchema(),GroveTag+key,digest);
            return g;
        }

        // Coordinates in feet. The near field is centred on the published area,
        // never the shared-coordinate origin. Isolated trees retain their full solids.
        internal static XYZ ForestCentre(JObject data,List<XYZ> rim)
        {
            if(data["orthophoto"] is JObject photo){
                double a=Number(photo["rotation"])*Math.PI/180;
                return Point(photo["corner"])+new XYZ(Math.Cos(a)-Math.Sin(a),Math.Cos(a)+Math.Sin(a),0)*(.5*Number(photo["width"]));
            }
            return new XYZ((rim.Min(p=>p.X)+rim.Max(p=>p.X))/2,(rim.Min(p=>p.Y)+rim.Max(p=>p.Y))/2,0);
        }
        internal static int TreeSides(XYZ p,double radius,XYZ? centre)
        {
            if(centre==null)return 0;
            double m=new XYZ(p.X-centre.X,p.Y-centre.Y,0).GetLength()*.3048;
            // Keep large crowns detailed for longer.
            double near=Math.Max(90, radius*.3048*28);
            return m<=near?0:m<=near*1.9?12:8;
        }
        private static IList<GeometryObject> DistantTree(XYZ p,double h,double w,int sides,ElementId trunk,ElementId leaf)
        {
            using var mesh=new TessellatedShapeBuilder();
            mesh.OpenConnectedFaceSet(false);
            void Body(XYZ o,double height,double radius,int count,ElementId material,(double r,double z)[] profile)
            {
                XYZ[] Ring(double r,double z)=>Enumerable.Range(0,count).Select(i=>{
                    double a=i*(2*Math.PI/count);
                    return o+new XYZ(r*radius*Math.Cos(a),r*radius*Math.Sin(a),z*height);
                }).ToArray();
                var lower=Ring(profile[0].r,profile[0].z);
                mesh.AddFace(new TessellatedFace(lower.Reverse().ToArray(),material));
                for(int s=1;s<profile.Length;s++){
                    var upper=Ring(profile[s].r,profile[s].z);
                    for(int j=0;j<count;j++){
                        int k=(j+1)%count;
                        mesh.AddFace(new TessellatedFace(new[]{lower[j],lower[k],upper[k],upper[j]},material));
                    }
                    lower=upper;
                }
                mesh.AddFace(new TessellatedFace(lower,material));
            }
            Body(p,h*.42,Math.Max(.16,Math.Min(.85,h*.015)),6,trunk,new[]{(1d,0d),(.65,1d)});
            mesh.CloseConnectedFaceSet();
            mesh.OpenConnectedFaceSet(false);
            Body(p+XYZ.BasisZ*(h*.23),h*.77,w,sides,leaf,new[]{(.30,0d),(.74,.14),(1d,.42),(.85,.72),(.40,.94),(.13,1d)});
            mesh.CloseConnectedFaceSet();
            mesh.Target=TessellatedShapeBuilderTarget.Mesh;
            mesh.Fallback=TessellatedShapeBuilderFallback.Salvage;
            mesh.Build();
            var geo=mesh.GetBuildResult().GetGeometricalObjects();
            if(geo.Count==0)throw new InvalidOperationException("Géométrie de végétation vide.");
            return geo;
        }

        private static DirectShape ManagedShape(Document doc,ElementId category,string id,
            Dictionary<string,DirectShape> existing,HashSet<string> built)
        {
            if(!built.Add(id))throw new InvalidOperationException("Élément du contexte dupliqué.");
            if(!existing.TryGetValue(id,out var shape)){
                shape=DirectShape.CreateElement(doc,category);
                shape.ApplicationId=App;shape.ApplicationDataId=id;
            }
            return shape;
        }

        // Clip the planar area to each actual triangle of the native top face.
        // Holes and cutouts are preserved by Revit's face triangulation.
        private sealed class Patch
        {
            public readonly XYZ A,B,C;
            public readonly double Left,Right,Low,High;
            public Patch(XYZ a,XYZ b,XYZ c){
                A=a; B=b; C=c;
                Left=Math.Min(a.X,Math.Min(b.X,c.X));Right=Math.Max(a.X,Math.Max(b.X,c.X));
                Low=Math.Min(a.Y,Math.Min(b.Y,c.Y));High=Math.Max(a.Y,Math.Max(b.Y,c.Y));
            }
            static double Side(XYZ a,XYZ b,XYZ p)=>(b.X-a.X)*(p.Y-a.Y)-(b.Y-a.Y)*(p.X-a.X);
            static List<XYZ> Trim(List<XYZ> src,XYZ a,XYZ b)
            {
                if(src.Count==0)return src;
                var dest=new List<XYZ>(6);
                var prev=src[src.Count-1];double d0=Side(a,b,prev);
                foreach(var p in src){
                    double d=Side(a,b,p);
                    if((d0<0)!=(d<0))dest.Add(prev+(p-prev)*(d0/(d0-d)));
                    if(d>=0)dest.Add(p);
                    prev=p;d0=d;
                }
                return dest;
            }
            public List<XYZ> Cut(Patch mask)
            {
                var outline=new List<XYZ>{A,B,C};
                return Trim(Trim(Trim(outline,mask.A,mask.B),mask.B,mask.C),mask.C,mask.A);
            }
            public static IEnumerable<Patch> Top(Solid solid)
            {
                foreach(Face face in solid.Faces){
                    var box=face.GetBoundingBox();
                    if(face.ComputeNormal((box.Min+box.Max)*.5).Z<=1e-6)continue;
                    using(var mesh=face.Triangulate()){
                        for(int i=0;i<mesh.NumTriangles;i++){
                            var t=mesh.get_Triangle(i);
                            var a=t.get_Vertex(0);var b=t.get_Vertex(1);var c=t.get_Vertex(2);
                            double area=Side(a,b,c);
                            if(Math.Abs(area)>1e-8)yield return area>0?new Patch(a,b,c):new Patch(a,c,b);
                        }
                    }
                }
            }
        }

        private static void Drape(Document doc,Toposolid terrain,List<SiteZone> zones,double level,double tol,
            string key,Dictionary<string,DirectShape> existing,HashSet<string> built)
        {
            const double step=60;
            IEnumerable<(int,int)> Tiles(Patch p){
                for(int x=(int)Math.Floor(p.Left/step);x<=Math.Floor(p.Right/step);x++)
                    for(int y=(int)Math.Floor(p.Low/step);y<=Math.Floor(p.High/step);y++)yield return (x,y);
            }
            var bins=new Dictionary<(int,int),List<Patch>>();
            foreach(var solid in terrain.get_Geometry(new Options()).OfType<Solid>())
                foreach(var tri in Patch.Top(solid))foreach(var cell in Tiles(tri)){
                    if(!bins.TryGetValue(cell,out var list))bins[cell]=list=new List<Patch>();
                    list.Add(tri);
                }
            if(bins.Count==0 && zones.Count>0)throw new InvalidOperationException("Surface supérieure du terrain introuvable.");
            var category=new ElementId(BuiltInCategory.OST_GenericModel);
            foreach(var group in zones.GroupBy(z=>z.Name.Split(new[]{" · "},StringSplitOptions.None)[1])){
                var model=ManagedShape(doc,category,key+"|ground|"+group.Key,existing,built);
                model.Name="BIMaestro · "+group.Key;
                Label(model,model.Name+" · "+group.Count()+" zones");
                var geometry=new List<GeometryObject>();
                foreach(var zone in group){
                    using(var solid=GeometryCreationUtilities.CreateExtrusionGeometry(Profile(zone.Rings,level,tol),XYZ.BasisZ,1))
                    using(var builder=new TessellatedShapeBuilder()){
                        int faces=0;
                        builder.OpenConnectedFaceSet(false);
                        var seen=new HashSet<Patch>();
                        foreach(var mask in Patch.Top(solid)){
                            seen.Clear();
                            foreach(var tile in Tiles(mask)){
                                if(!bins.TryGetValue(tile,out var local))continue;
                                foreach(var tri in local){
                                    if(tri.Left>mask.Right||tri.Right<mask.Left||tri.Low>mask.High||tri.High<mask.Low||!seen.Add(tri))continue;
                                    var cut=tri.Cut(mask);
                                    if(cut.Count<3)continue;
                                    for(int j=cut.Count-1;j>=0&&cut.Count>=3;j--)
                                        if(cut[j].DistanceTo(cut[(j+1)%cut.Count])<.0005)cut.RemoveAt(j);
                                    if(cut.Count<3)continue;
                                    var face=new TessellatedFace(cut.Select(p=>p+XYZ.BasisZ*(.01/.3048)).ToArray(),zone.Material);
                                    if(builder.DoesFaceHaveEnoughLoopsAndVertices(face)){builder.AddFace(face);faces++;}
                                }
                            }
                        }
                        if(faces==0)throw new InvalidOperationException("Zone sans support · "+zone.Title);
                        builder.CloseConnectedFaceSet();
                        builder.Target=TessellatedShapeBuilderTarget.Mesh;
                        builder.Fallback=TessellatedShapeBuilderFallback.Salvage;
                        builder.Build();
                        var objects=builder.GetBuildResult().GetGeometricalObjects();
                        if(objects.Count==0)throw new InvalidOperationException("Zone non triangulée · "+zone.Title);
                        geometry.AddRange(objects);
                    }
                }
                model.SetShape(geometry);
            }
        }
    }
}
#endif
