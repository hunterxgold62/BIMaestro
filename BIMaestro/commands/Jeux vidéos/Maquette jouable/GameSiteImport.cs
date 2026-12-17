#if REVIT2025_OR_GREATER || REVIT2024
using Autodesk.Revit.DB;
using BitmapProps=Autodesk.Revit.DB.Visual.UnifiedBitmap;
using Autodesk.Revit.DB.ExtensibleStorage;
using Autodesk.Revit.UI;
using Newtonsoft.Json.Linq;
using System;
using System.Collections.Generic;
using System.Linq;
using System.Security.Cryptography;
using System.Text;

namespace BIMaestro.VideoGames
{
    internal static class GameSiteImport
    {
        // Faces use internal Revit coordinates. Keep the whole envelope in one DirectShape.
        private static bool ApplyEnvelope(DirectShape shape, JToken? token, XYZ anchor, double height, double tol)
        {
            if (!(token is JArray vertices) || vertices.Count < 12 || vertices.Count > 3600 || vertices.Count % 3 != 0) return false;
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
                        var face=new TessellatedFace(tri,ElementId.InvalidElementId);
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
        // Illustrative facade panels only, never native openings or schedulable windows.
        private static bool AddFacadePanels(DirectShape shape, JArray panels, XYZ anchor, double height, ElementId glass, ElementId frame)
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
                        var xs=new[]{-1.0,-.875,-.0625,.0625,.875,1.0};
                        var ys=new[]{-1.0,-.875,.875,1.0};
                        builder.OpenConnectedFaceSet(false);
                        for(int row=0;row<3;row++)
                        for(int col=0;col<5;col++)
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
        // Keep the photo on a separate type so existing project terrain is untouched.
        private static ToposolidType PhotoTerrain(Document doc, ToposolidType original, JObject photo, string digest)
        {
            var width=Number(photo["width"]);
            var corner=Point(photo["corner"]);
            var angle=Number(photo["rotation"]);
            if(width<100||width>3500||Math.Abs(angle)>360)throw new InvalidOperationException("Calage photo invalide.");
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
                    encoder.Frames.Add(System.Windows.Media.Imaging.BitmapFrame.Create(frame));
                    using(var output=new System.IO.MemoryStream()){
                        encoder.Save(output);
                        System.IO.File.WriteAllBytes(file,output.ToArray());
                    }
                }
            }
            var previous=new FilteredElementCollector(doc).OfClass(typeof(ToposolidType)).Cast<ToposolidType>().FirstOrDefault(t=>t.Name==name);
            if(previous!=null)return previous;
            var generic=doc.Application.GetAssets(Autodesk.Revit.DB.Visual.AssetType.Appearance)
                .FirstOrDefault(asset=>asset.FindByName(Autodesk.Revit.DB.Visual.Generic.GenericDiffuse)!=null);
            if(generic==null)throw new InvalidOperationException("Bibliothèque de matériaux génériques Autodesk introuvable.");
            var appearance=AppearanceAssetElement.Create(doc,name,generic);
            using(var scope=new Autodesk.Revit.DB.Visual.AppearanceAssetEditScope(doc)){
                var editable=scope.Start(appearance.Id);
                var diffuse=editable.FindByName(Autodesk.Revit.DB.Visual.Generic.GenericDiffuse);
                if(diffuse.NumberOfConnectedProperties>0)diffuse.RemoveConnectedAsset();
                diffuse.AddConnectedAsset("UnifiedBitmap");
                var bitmap=diffuse.GetSingleConnectedAsset();
                ((Autodesk.Revit.DB.Visual.AssetPropertyString)bitmap.FindByName(BitmapProps.UnifiedbitmapBitmap)).Value=file;
                void Distance(string property,double feet){
                    var d=(Autodesk.Revit.DB.Visual.AssetPropertyDistance)bitmap.FindByName(property);
                    d.Value=UnitUtils.ConvertFromInternalUnits(feet,d.GetUnitTypeId());
                }
                if(bitmap.FindByName(BitmapProps.TextureOffsetLock) is Autodesk.Revit.DB.Visual.AssetPropertyBoolean link)link.Value=false;
                Distance(BitmapProps.TextureRealWorldScaleX,width);
                Distance(BitmapProps.TextureRealWorldScaleY,width);
                Distance(BitmapProps.TextureRealWorldOffsetX,corner.X%width);
                Distance(BitmapProps.TextureRealWorldOffsetY,corner.Y%width);
                ((Autodesk.Revit.DB.Visual.AssetPropertyDouble)bitmap.FindByName(BitmapProps.TextureWAngle)).Value=(angle+360)%360;
                if(editable.FindByName(Autodesk.Revit.DB.Visual.Generic.GenericDiffuseImageFade) is Autodesk.Revit.DB.Visual.AssetPropertyDouble fade)fade.Value=1;
                scope.Commit(true);
            }
            var matId=Material.Create(doc,name);
            ((Material)doc.GetElement(matId)).AppearanceAssetId=appearance.Id;
            var terrainType=(ToposolidType)original.Duplicate(name);
            var structure=terrainType.GetCompoundStructure();
            if(structure==null||structure.LayerCount==0)throw new InvalidOperationException("Structure du terrain absente.");
            structure.SetMaterialId(0,matId);
            terrainType.SetCompoundStructure(structure);
            return terrainType;
        }
        private const string App = "BIMaestro.WebSite";
        private static readonly Guid Tag = new Guid("42b390b5-48a5-43af-819b-97a40cab9913");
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
                var loop = new CurveLoop();
                for(int i=0;i<pts.Count;i++) loop.Append(Line.CreateBound(pts[i],pts[(i+1)%pts.Count]));
                loops.Add(loop);
            }
            return loops;
        }
        private static void CheckReference(Document doc, JObject data)
        {
            if ((int?)data["schemaVersion"] != 1 || (string?)data["units"] != "revit-internal-feet" ||
                (string?)data["sourceDocumentId"] != doc.ProjectInformation.UniqueId)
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
        private static void SyncTrees(Document doc,JArray trees,string key,Dictionary<string,DirectShape> existing,HashSet<string> built)
        {
            if(trees.Count==0)return;
            var wood=SiteMaterial(doc,"BIMaestro · Tronc",new Color(112,81,56));
            var leaves=SiteMaterial(doc,"BIMaestro · Feuillage",new Color(103,143,84));
            var category=new ElementId(BuiltInCategory.OST_Planting);
            if(!DirectShape.IsValidCategoryId(category,doc))category=new ElementId(BuiltInCategory.OST_GenericModel);
            foreach(var tree in trees)
            {
                var xy=Point(tree["base"]);
                var h=Number(tree["height"]);var w=Number(tree["radius"]);
                if(h<1||h>210||w<.1||w>60)throw new InvalidOperationException("Dimensions d’arbre invalides.");
                var id=key+"|tree|"+(string?)tree["id"];
                if(!built.Add(id))throw new InvalidOperationException("Arbre dupliqué.");
                if(!existing.TryGetValue(id,out var shape)){
                    shape=DirectShape.CreateElement(doc,category);
                    shape.ApplicationId=App;shape.ApplicationDataId=id;
                }
                shape.Name="BIMaestro · Arbre indicatif";
                shape.SetShape(new GeometryObject[]{TreePart(xy,Math.Max(.16,Math.Min(.85,h*.015)),h*.42,wood,false),
                    TreePart(xy+XYZ.BasisZ*(h*.23),w,h*.77,leaves,true)});
            }
        }

        public static void Run(Document doc,JObject data)
        {
            CheckReference(doc,data);
            if(!Guid.TryParse((string?)data["publicationId"],out var publication)) throw new InvalidOperationException("Publication inconnue.");
            string key=publication.ToString("D");
            var schema=GetSchema();
            var terrain=data["terrain"];
            var points=ArrayOf(terrain?["points"],3,12000).Select(Point).ToList();
            double tol=doc.Application.ShortCurveTolerance*1.1;
            var rim=ArrayOf(terrain?["loops"],1,500).SelectMany(loop=>ArrayOf(loop,3,20000).Select(Point)).ToList();
            if(rim.Count>12000)throw new InvalidOperationException("Contour trop détaillé. Réduis le rayon.");
            points=WithRims(points,rim,tol);
            var trees=data["trees"]==null?new JArray():ArrayOf(data["trees"],0,3000);
            var water=data["water"]==null?new JArray():ArrayOf(data["water"],0,500);
            var landscaping=data["landscaping"]==null?new JArray():ArrayOf(data["landscaping"],0,300);
            var roads=ArrayOf(data["roads"],0,500);
            var buildings=ArrayOf(data["buildings"],0,1000);
            double z=points.Min(p=>p.Z);
            var level=new FilteredElementCollector(doc).OfClass(typeof(Level)).Cast<Level>().OrderBy(l=>Math.Abs(l.ProjectElevation-z)).FirstOrDefault();
            var type=new FilteredElementCollector(doc).OfClass(typeof(ToposolidType)).Cast<ToposolidType>().FirstOrDefault(t=>!t.Name.StartsWith("BIMaestro · Ortho IGN "));
            if(level==null||type==null)throw new InvalidOperationException("Un niveau et un type de solide topographique sont nécessaires.");
            var profiles=Profile(terrain?["loops"],level.ProjectElevation,tol);
            var old=new FilteredElementCollector(doc).OfClass(typeof(Toposolid)).Cast<Toposolid>().Where(t=>Read(t,schema,"Key")==key).ToList();
            var main=old.Where(t=>t.HostTopoId==ElementId.InvalidElementId).SingleOrDefault();
            var existing=new FilteredElementCollector(doc).OfClass(typeof(DirectShape)).Cast<DirectShape>()
                .Where(s=>s.ApplicationId==App && s.ApplicationDataId?.StartsWith(key+"|",StringComparison.Ordinal)==true)
                .ToDictionary(s=>s.ApplicationDataId);
            var owned=old.Cast<Element>().Concat(existing.Values).Select(e=>e.Id).ToHashSet();
            if(old.Cast<Element>().Concat(existing.Values).Any(e=>e.Pinned||e.GroupId!=ElementId.InvalidElementId))
                throw new InvalidOperationException("Certains éléments du contexte sont verrouillés ou groupés. Import annulé.");
            if(main==null&&old.Count>0)throw new InvalidOperationException("Le contexte existant est incomplet.");
            if(main!=null&&main.GetSubDivisionIds().Any(id=>!owned.Contains(id)))
                throw new InvalidOperationException("Le terrain contient une subdivision manuelle. Actualisation bloquée pour la protéger.");
            var photo=data["orthophoto"] as JObject;
            string photoId="";
            if(photo!=null)using(var sha=SHA256.Create())photoId=BitConverter.ToString(sha.ComputeHash(Encoding.UTF8.GetBytes(photo.ToString(Newtonsoft.Json.Formatting.None)))).Replace("-","");
            string hash;
            using(var sha=SHA256.Create()) hash=BitConverter.ToString(sha.ComputeHash(Encoding.UTF8.GetBytes(photoId+(landscaping.Count==0?"":"garden-v2|"+landscaping.ToString(Newtonsoft.Json.Formatting.None)+"|")+"rim-v2|"+terrain!.ToString(Newtonsoft.Json.Formatting.None)+roads.ToString(Newtonsoft.Json.Formatting.None)+(water.Count==0?"":"|water-v1|"+water.ToString(Newtonsoft.Json.Formatting.None))))).Replace("-","");
            bool replace=main==null||Read(main,schema,"Hash")!=hash||old.Count!=roads.Count+water.Count+landscaping.Count+1;
            int detailed=0, fallback=0, importedWindows=0;
            int windowCount=buildings.Sum(b=>b["windows"]==null?0:ArrayOf(b["windows"],0,30000).Count);
            if(windowCount>30000)throw new InvalidOperationException("Trop de fenêtres indicatives.");
            var message=new TaskDialog("BIMaestro · Contexte géographique"){
                MainInstruction=owned.Count==0?"Importer le site dans ce projet ?":"Actualiser le contexte de cette publication ?",
                MainContent=$"Révision {data["revision"]} · {data["source"]}\n{points.Count} points · {landscaping.Count} aménagements · {roads.Count} zones de voirie · {water.Count} zones d’eau · {buildings.Count} bâtiments · {windowCount} fenêtres indicatives · {trees.Count} arbres\n"+
                (photo==null?"":"Photo IGN sur le terrain · vue Réaliste · texture enregistrée sur ce poste.\n")+
                (owned.Count==0?"":$"\n{owned.Count} éléments gérés. Les aménagements, zones d’eau, routes, bâtiments et arbres absents du fichier seront retirés. Les modifications manuelles des objets actualisés seront remplacées.\n")+
                (replace?"Le terrain et ses subdivisions seront générés ensemble.":"Le terrain et ses subdivisions sont inchangés.")+
                "\n\nLes aménagements sont indicatifs. Les volumes voisins sont simplifiés. Les zones d’eau suivent le relief et ne matérialisent pas un niveau hydraulique. Vérifie le calage sur un point connu.",
                CommonButtons=TaskDialogCommonButtons.Yes|TaskDialogCommonButtons.No,DefaultButton=TaskDialogResult.No};
            if(message.Show()!=TaskDialogResult.Yes)return;
            var built=new HashSet<string>();
            using(var tx=new Transaction(doc,"BIMaestro — Synchroniser le site web"))
            {
                tx.Start();
                try
                {
                    if(replace)
                    {
                        if(photo!=null){
                            try{type=PhotoTerrain(doc,type,photo,photoId);}
                            catch(Exception error){throw new InvalidOperationException("Photo IGN refusée. Réessaie sans la photo. "+error.Message,error);}
                        }
                        if(main!=null)RemoveManaged(doc,main,owned);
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
                        Stamp(main,schema,key,hash);
                        Label(main,"BIMaestro · Terrain "+data["source"]);
                        doc.Regenerate();
                        if(landscaping.Count>0)
                        {
                            var names=new[]{"Pelouse","Arbres","Allée","Sol minéral"};
                            var colors=new[]{new Color(137,165,94),new Color(65,113,78),new Color(206,179,144),new Color(161,159,153)};
                            var materials=new Dictionary<int,ElementId>();
                            foreach(var zone in landscaping)
                            {
                                int k=(int)Number(zone["surface"])-1;
                                if(k<0 || k>=names.Length)throw new InvalidOperationException("Type de surface inconnu.");
                                var name="BIMaestro · "+names[k];
                                if(!materials.TryGetValue(k,out var matId)){
                                    matId=SiteMaterial(doc,name,colors[k]);
                                    materials.Add(k,matId);
                                }
                                var sub=main.CreateSubDivision(doc,Profile(zone["loops"],level.ProjectElevation,tol));
                                var material=sub.get_Parameter(BuiltInParameter.TOPOSOLID_SUBDIVIDE_MATERIAL);
                                if(material!=null&&!material.IsReadOnly)material.Set(matId);
                                Stamp(sub,schema,key,hash);
                                Label(sub,name);
                            }
                        }
                        if(water.Count>0)
                        {
                            var blue=SiteMaterial(doc,"BIMaestro · Eau",new Color(48,125,153));
                            foreach(var area in water)
                            {
                                var sub=main.CreateSubDivision(doc,Profile(area,level.ProjectElevation,tol));
                                var material=sub.get_Parameter(BuiltInParameter.TOPOSOLID_SUBDIVIDE_MATERIAL);
                                if(material!=null&&!material.IsReadOnly)material.Set(blue);
                                Stamp(sub,schema,key,hash);
                                Label(sub,"BIMaestro · Eau et littoral");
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
                                var sub=main.CreateSubDivision(doc,Profile(road,level.ProjectElevation,tol));
                                var material=sub.get_Parameter(BuiltInParameter.TOPOSOLID_SUBDIVIDE_MATERIAL);
                                if(material!=null&&!material.IsReadOnly)material.Set(mat.Id);
                                Stamp(sub,schema,key,hash);
                                Label(sub,"BIMaestro · Chaussée IGN");
                            }
                        }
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
                        shape.Name="BIMaestro · Bâtiment voisin";
                        if(ApplyEnvelope(shape,b["envelope"],Point(loops[0]![0]),height,tol)) detailed++;
                        else
                        {
                            if(b["envelope"] is JArray)fallback++;
                            var solid=GeometryCreationUtilities.CreateExtrusionGeometry(profilesBuilding,XYZ.BasisZ,height);
                            shape.SetShape(new GeometryObject[]{solid});
                        }
                        if(b["windows"] is JArray panels && panels.Count>0 &&
                            AddFacadePanels(shape,panels,Point(loops[0]![0]),height,glass,frame))
                            importedWindows+=panels.Count;
                        Label(shape,"BD TOPO IGN · "+id);
                    }
                    SyncTrees(doc,trees,key,existing,built);
                    foreach(var pair in existing)if(!built.Contains(pair.Key))RemoveManaged(doc,pair.Value,owned);
                    if(tx.Commit()!=TransactionStatus.Committed)throw new InvalidOperationException("Revit a refusé la géométrie du contexte.");
                }
                catch
                {
                    if(tx.GetStatus()==TransactionStatus.Started)tx.RollBack();
                    throw;
                }
            }
            TaskDialog.Show("BIMaestro · Site",$"Contexte synchronisé. Un solide topographique, {landscaping.Count} aménagements · {roads.Count} zones de voirie · {water.Count} zones d’eau et {buildings.Count} volumes voisins et {trees.Count} arbres.\n{detailed} toitures ajustées importées · {fallback} remplacées par un volume simple.\n{importedWindows} / {windowCount} fenêtres indicatives importées."+(photo==null?"":"\nPhoto IGN · vérifie le calage en vue Réaliste."));
        }
    }
}
#endif
