#nullable enable
using System;
using System.IO;
using System.Linq;
using System.Collections.Generic;
using Autodesk.Revit.UI;
using Autodesk.Revit.DB;
using Autodesk.Revit.DB.ExtensibleStorage;
using Autodesk.Revit.Attributes;
using Newtonsoft.Json.Linq;
using Microsoft.Win32;

namespace BIMaestro.Atelier
{
    [Transaction(TransactionMode.Manual)]
    public sealed class AtelierCommand : IExternalCommand
    {
        const string App = "BIMaestro.Atelier";
        const string Prefix = "BIMaestro · Atelier · ";
        const string ViewName = "BIMaestro - Atelier du site";
        const double Feet = 1.0 / .3048;

        public Result Execute(ExternalCommandData command,ref string message,ElementSet elements)
        {
            try {
                var ui=command.Application.ActiveUIDocument;
                if(ui==null || ui.Document.IsFamilyDocument || ui.Document.IsReadOnly)
                    throw new InvalidOperationException("Ouvre une copie modifiable du projet Revit.");
                var dialog=new OpenFileDialog{Title="BIMaestro · Présentation ou giration 3D",Filter="Atelier et giration 3D|*.bimaestro-atelier.json;*.bimaestro-giration.json|Giration 3D|*.bimaestro-giration.json|Présentation de l’atelier|*.bimaestro-atelier.json|JSON|*.json",Multiselect=false};
                if(dialog.ShowDialog()!=true)return Result.Cancelled;
                if(new FileInfo(dialog.FileName).Length>180*1024*1024)
                    throw new InvalidDataException("Le fichier dépasse 180 Mo. Réduis le socle dans l’atelier.");
                var data=JObject.Parse(File.ReadAllText(dialog.FileName));
                return ConfirmAndImport(ui,data);
            }catch(Exception e){message=e.Message;return Result.Failed;}
        }

        // The common BIMaestro importer has already selected and read the file.
        // Share validation, confirmation and view changes with the standalone command.
        internal static Result ConfirmAndImport(UIDocument ui,JObject data)
        {
            var d=ui.Document;
            bool drive=(string?)data["kind"]=="bimaestro-giration";
            if(drive) GirationImport.Validate(d,data); else Validate(d,data);
            var prompt=new TaskDialog("BIMaestro · Atelier du site"){
                MainInstruction=(drive?"Importer la giration 3D dans ":"Importer cette présentation dans ")+d.Title+" ?",
                CommonButtons=TaskDialogCommonButtons.Ok|TaskDialogCommonButtons.Cancel,
                DefaultButton=TaskDialogResult.Cancel
            };
            if(drive) prompt.MainContent=$"{data["vehicle"]} · {(double)data["station"]!:0.0} m sur {(double)data["distance"]!:0.0} m.\n\nLa vue BIMaestro - Giration s’ouvre sur le tracé. Seule la giration précédente sera remplacée. Le terrain et les objets de l’Atelier sont conservés. Les nouveaux volumes peuvent être visibles dans les autres vues.\n\nÉpure indicative. Vérifie le gabarit et les accès.";
            else prompt.MainContent="La vue 3D « "+ViewName+" » s’ouvre automatiquement avec le fond et le cadrage du site. L'import classique et la couleur habituelle des bâtiments restent inchangés.\n\nLes volumes de présentation sont ajoutés au projet et peuvent apparaître dans les autres vues. Utilise de préférence une copie.\n\nUn nouvel import réutilise la vue et remplace les volumes précédents de l’atelier. Les façades et le mobilier restent indicatifs.";
            if(prompt.Show()!=TaskDialogResult.Ok)return Result.Cancelled;
            var log=new List<string>();
            ApplyAndShow(ui,data,log.Add);
            var warnings=log.Where(x=>x.StartsWith("Attention")).ToList();
            if(warnings.Count!=0)TaskDialog.Show("Présentation",string.Join("\n",warnings.Take(4)));
            return Result.Succeeded;
        }
        internal static View3D ApplyAndShow(UIDocument ui,JObject data,Action<string> log)
        {
            // The view switch is only legal after Apply has committed its transaction.
            var view = (string?)data["kind"]=="bimaestro-giration" ? GirationImport.Apply(ui.Document,data,log) : Apply(ui.Document, data, log);
            try
            {
                if (ui.ActiveView.Id != view.Id) ui.ActiveView = view;
                if (ui.ActiveView.Id == view.Id)
                {
                    ui.RefreshActiveView();
                    // A reimport can change the extent while the tab is already open.
                    var window = ui.GetOpenUIViews().FirstOrDefault(w => w.ViewId == view.Id);
                    window?.ZoomToFit();
                    ui.RefreshActiveView();
                    return view;
                }
            }
            catch (Exception ex) when (ex is Autodesk.Revit.Exceptions.ApplicationException || ex is InvalidOperationException)
            {
                log("Activation directe de la vue Atelier · " + ex.Message);
            }
            // If Revit is still switching tabs, queue the request for the next UI cycle.
            // A display error should not report an already committed import as failed.
            try
            {
                if (ui.ActiveView.Id != view.Id) ui.RequestViewChange(view);
                else log("Attention · Présentation importée. Vérifie le cadrage de la vue « " + view.Name + " ».");
            }
            catch (Exception ex) when (ex is Autodesk.Revit.Exceptions.ApplicationException || ex is InvalidOperationException)
            {
                log("Attention · Présentation importée. Ouvre la vue 3D « " + view.Name + " » dans l’arborescence.");
            }
            return view;
        }

        static double Number(JToken? value)
        {
            if(value==null || (value.Type!=JTokenType.Float && value.Type!=JTokenType.Integer) ||
               !double.IsFinite((double)value))throw new InvalidDataException("Repère de l’atelier invalide.");
            return (double)value;
        }
        static XYZ P(JToken? t)
        {
            if(t is not JArray q || q.Count!=3)throw new InvalidDataException("Coordonnée à trois composantes attendue.");
            return new XYZ(Number(q[0]),Number(q[1]),Number(q[2]));
        }
        static Color RGB(string hex)
        {
            if(hex.Length!=7||hex[0]!='#'||!hex.Skip(1).All(Uri.IsHexDigit)) throw new InvalidDataException("Teinte illisible.");
            return new Color(Convert.ToByte(hex.Substring(1,2),16),Convert.ToByte(hex.Substring(3,2),16),Convert.ToByte(hex.Substring(5,2),16));
        }
        static void Validate(Document d,JObject data)
        {
            if((string?)data["kind"]!="bimaestro-atelier"||(int?)data["schemaVersion"]!=1||
               (string?)data["units"]!="metres-east-up-south"||data["layers"] is not JArray layers||layers.Count==0)
                throw new InvalidDataException("Choisis un fichier Présentation Revit 2025 exporté depuis l’Atelier du site.");
            if((string?)data["revit"]?["sourceDocumentId"]!=d.ProjectInformation.UniqueId)
                throw new InvalidDataException("Cette présentation appartient à un autre projet. Ouvre la maquette d’origine ou sa copie.");
            var anchor=P(data["revit"]?["origin"]);
            double a=Number(data["revit"]?["a"]), b=Number(data["revit"]?["b"]);
            if(!XYZ.IsWithinLengthLimits(anchor)||Math.Abs(Math.Sqrt(a*a+b*b)/Feet-1)>.02)
                throw new InvalidDataException("Échelle ou repère de la présentation incompatible.");
            var eye=P(data["eye"]);var up=P(data["up"]);
            if(Math.Abs(eye.GetLength()-1)>.001||Math.Abs(up.GetLength()-1)>.001||Math.Abs(eye.DotProduct(up))>.001)
                throw new InvalidDataException("La caméra est invalide.");
            RGB((string?)data["projectColor"]??"");
        }

        internal static View3D Apply(Document d,JObject data,Action<string> log)
        {
            Validate(d,data);
            var anchor=P(data["revit"]?["origin"]);
            double a=Number(data["revit"]?["a"]), b=Number(data["revit"]?["b"]);
            XYZ Map(double x,double y,double z)=>new XYZ(anchor.X+a*x-b*z,anchor.Y-b*x-a*z,anchor.Z+y*Feet);
            XYZ Vector(JToken? t){var v=P(t);return (Map(v.X,v.Y,v.Z)-anchor).Normalize();}
            var toEye=Vector(data["eye"]);
            var up=Vector(data["up"]);up=(up-up.DotProduct(toEye)*toEye).Normalize();
            var solids=new FilteredElementCollector(d).OfClass(typeof(FillPatternElement)).Cast<FillPatternElement>();
            var pattern=solids.First(f=>f.GetFillPattern().IsSolidFill).Id;
            var materials=new FilteredElementCollector(d).OfClass(typeof(Material)).Cast<Material>()
                .Where(m=>m.Name.StartsWith(Prefix,StringComparison.OrdinalIgnoreCase)).GroupBy(m=>m.Name,StringComparer.OrdinalIgnoreCase).ToDictionary(g=>g.Key,g=>g.First(),StringComparer.OrdinalIgnoreCase);
            ElementId Paint(string hex)
            {
                var color=RGB(hex);var name=Prefix+hex.ToUpperInvariant();
                if(materials.TryGetValue(name,out var found)){
                    var c=found.Color;
                    if(c.Red==color.Red && c.Green==color.Green && c.Blue==color.Blue)return found.Id;
                    name+=" "+Guid.NewGuid().ToString("N").Substring(0,6);
                }
                var item=(Material)d.GetElement(Material.Create(d,name));
                item.UseRenderAppearanceForShading=false;item.Color=color;
                item.SurfaceForegroundPatternId=pattern;item.SurfaceForegroundPatternColor=color;
                materials.Add(name,item);
                return item.Id;
            }
            OverrideGraphicSettings Tint(string hex){
                var c=RGB(hex);
                return new OverrideGraphicSettings().SetSurfaceForegroundPatternId(pattern)
                    .SetSurfaceForegroundPatternColor(c).SetSurfaceForegroundPatternVisible(true)
                    .SetSurfaceTransparency(0).SetProjectionLineColor(c);
            }
            var previous=new FilteredElementCollector(d).OfClass(typeof(DirectShape)).Cast<DirectShape>()
                .Where(s=>s.ApplicationId==App&&s.ApplicationDataId?.StartsWith("atelier|",StringComparison.Ordinal)==true)
                .Select(s=>s.Id).ToHashSet();
            using var tx=new Transaction(d,"BIMaestro · Présentation de l’atelier");
            tx.Start();
            try{
                if(previous.Count!=0){
                    var deleted=d.Delete(previous.ToList());
                    if(deleted.Any(id=>!previous.Contains(id)))throw new InvalidOperationException("Des éléments dépendent de la présentation précédente. Import interrompu pour les conserver.");
                }
                var ids=AtelierGeometry.Build(d,data,Paint,Map,log);
                if(data["strokes"] is JArray strokes && strokes.Count>0){
                    if(strokes.Count>360000 || strokes.Count%6!=0) throw new InvalidDataException("Traits de présentation invalides.");
                    var ink=(string?)data["ink"]??"#343737";
                    RGB(ink);
                    var segments=new List<GeometryObject>();
                    for(int i=0;i<strokes.Count;i+=6){
                        var p=Map(Number(strokes[i]),Number(strokes[i+1]),Number(strokes[i+2]));
                        var q=Map(Number(strokes[i+3]),Number(strokes[i+4]),Number(strokes[i+5]));
                        if(!XYZ.IsWithinLengthLimits(p)||!XYZ.IsWithinLengthLimits(q))throw new InvalidDataException("Tracé hors limites.");
                        if(p.DistanceTo(q)>d.Application.ShortCurveTolerance)segments.Add(Line.CreateBound(p,q));
                        if(segments.Count>0&&(segments.Count>=2000||i+6==strokes.Count)){
                            var strokesLayer=DirectShape.CreateElement(d,new ElementId(BuiltInCategory.OST_GenericModel));
                            strokesLayer.ApplicationId=App;
                            strokesLayer.ApplicationDataId="atelier|ink|"+i+"|"+ink.ToUpperInvariant();
                            strokesLayer.Name=Prefix+"Traits";
                            strokesLayer.SetShape(segments);ids.Add(strokesLayer.Id);
                            segments.Clear();
                        }
                    }
                    log("Traits "+strokes.Count/6);
                }
                log("Volumes "+ids.Count);
                var existing=new FilteredElementCollector(d).OfClass(typeof(View3D)).Cast<View3D>().Where(v=>!v.IsTemplate).ToList();
                var tagId=new Guid("30bd3c99-0c55-43c7-81a2-997a296b6965");
                var schema=Schema.Lookup(tagId);
                if(schema==null){
                    var builder=new SchemaBuilder(tagId);builder.SetSchemaName("BIMaestroAtelierView");
                    builder.AddSimpleField("Owner",typeof(string));builder.AddSimpleField("Presentation",typeof(string));schema=builder.Finish();
                }
                var ownerField=schema.GetField("Owner");
                var view=existing.FirstOrDefault(v=>{var e=v.GetEntity(schema);return e.IsValid()&&e.Get<string>(ownerField)==v.UniqueId;});
                if(view==null){
                    var type=new FilteredElementCollector(d).OfClass(typeof(ViewFamilyType)).Cast<ViewFamilyType>().First(t=>t.ViewFamily==ViewFamily.ThreeDimensional);
                    view=View3D.CreateIsometric(d,type.Id);
                    view.Name=existing.Any(v=>v.Name==ViewName)?ViewName+" "+view.Id.Value:ViewName;

                }
                var mark=new Entity(schema);
                mark.Set(ownerField,view.UniqueId);
                var before=view.GetEntity(schema);
                var field=schema.GetField("Presentation");
                var options=data["options"]?.DeepClone() as JObject ?? new JObject();
                var prior=before.IsValid()?JObject.Parse(before.Get<string>(field)??"{}"):new JObject();
                view.ViewTemplateId=ElementId.InvalidElementId;
                view.DetailLevel=ViewDetailLevel.Fine;
                view.DisplayStyle=DisplayStyle.Shading;
                var wood=(string?)data["options"]?["style"]=="wood" && (string?)data["options"]?["theme"]=="none";
                view.SunlightIntensity=wood ? 20 : 32;
                if(wood){
                    using var display=view.GetViewDisplayModel();
                    display.SmoothEdges=true;
                    view.SetViewDisplayModel(display);
                }
                view.ShadowIntensity=14;
                if(data["background"]?.Type==JTokenType.String){
                    var tone=RGB((string)data["background"]!);
                    using var background=ViewDisplayBackground.CreateGradient(tone,tone,tone);
                    view.SetBackground(background);
                }
                view.AreAnnotationCategoriesHidden=true;
                view.SetOrientation(new ViewOrientation3D(anchor+toEye*5000,up,-toEye));
                view.SaveOrientation();
                var project=Tint((string)data["projectColor"]!);
                foreach(Category c in d.Settings.Categories){
                    if(c.CategoryType!=CategoryType.Model||!view.IsCategoryOverridable(c.Id))continue;
                    view.SetCategoryOverrides(c.Id,project);
                }
                var oldSchema=Schema.Lookup(new Guid("42b390b5-48a5-43af-819b-97a40cab9913"));
                var hide=new List<ElementId>();
                // A composite survey includes the project's existing grades. Keep
                // the source solids intact, and suppress only the matching terrain
                // and legacy aerial overlays in this presentation.
                var replaced = new HashSet<long>();
                if(data["revit"]?["replacedGroundIds"] is JArray sources && sources.Count>0){
                    if(sources.Count>1024 || !data["layers"]!.Any(l=>(string?)l["name"]=="Terrain"))
                        throw new InvalidDataException("Raccord au terrain incomplet.");
                    foreach(var source in sources){
                        if(source.Type!=JTokenType.Integer || (long)source<=0)
                            throw new InvalidDataException("Référence de terrain incorrecte.");
                        var item=d.GetElement(new ElementId((long)source));
                        if(item is Toposolid || (item is Floor && item.Name.Equals("Ortho IGN sol",StringComparison.OrdinalIgnoreCase)))
                            replaced.Add(item.Id.Value);
                        else log("Attention · Surface d’origine absente ou remplacée, vérifie le raccord.");
                    }
                    if(data["revit"]?["replacedContextIds"] is JArray duplicates && duplicates.Count<=2048){
                        foreach(var raw in duplicates){
                            if(raw.Type!=JTokenType.Integer || (long)raw<=0)continue;
                            var context=d.GetElement(new ElementId((long)raw));
                            if(context is ImportInstance || context is PropertyLine ||
                                context is ModelCurve curve && curve.Category?.Id.Value==(long)BuiltInCategory.OST_Lines ||
                                context is DirectShape f && f.ApplicationId=="Forma" ||
                                context is FamilyInstance plant && plant.Category?.Id.Value==(long)BuiltInCategory.OST_Planting)
                                replaced.Add(context.Id.Value);
                        }
                    }
                }
                // Track only elements hidden by this view, never undo a manual hide.
                var managed=new HashSet<long>();
                var restore=new List<ElementId>();
                if(prior["_terrainHidden"] is JArray previousHidden){
                    foreach(string? uid in previousHidden.Values<string>()){
                        if(string.IsNullOrEmpty(uid))continue;
                        var item=d.GetElement(uid);
                        if(item==null || !item.IsHidden(view))continue;
                        if(replaced.Contains(item.Id.Value))managed.Add(item.Id.Value);
                        else restore.Add(item.Id);
                    }
                }
                if(restore.Count>0)view.UnhideElements(restore);
                foreach(var e in new FilteredElementCollector(d).WhereElementIsNotElementType()){
                    if(e is DirectShape sh && sh.ApplicationId==App)continue;
                    if((replaced.Contains(e.Id.Value) || e is DirectShape s && s.ApplicationId=="BIMaestro.WebSite" ||
                      oldSchema!=null&&(e is Toposolid || e is Group || e is DirectShape)&&e.GetEntity(oldSchema).IsValid())
                      && !e.IsHidden(view) && e.CanBeHidden(view)){
                        hide.Add(e.Id);
                        if(replaced.Contains(e.Id.Value))managed.Add(e.Id.Value);
                    }
                }
                if(hide.Count>0)view.HideElements(hide);
                options.Remove("_terrainHidden");
                if(managed.Count>0){
                    options["_terrainHidden"]=new JArray(managed.Select(id=>d.GetElement(new ElementId(id)).UniqueId));
                    log("Raccord au projet · "+managed.Count+" éléments de contexte masqués dans la vue Atelier.");
                }
                mark.Set(field,options.ToString(Newtonsoft.Json.Formatting.None));
                view.SetEntity(mark);
                var bounds=new BoundingBoxXYZ();
                XYZ lo=anchor,hi=anchor;
                d.Regenerate();
                foreach(var id in ids){
                    var shape=(DirectShape)d.GetElement(id);
                    var tint=Tint(shape.ApplicationDataId.Split('|').Last());
                    if(shape.ApplicationDataId.StartsWith("atelier|ink|",StringComparison.Ordinal))tint.SetProjectionLineWeight(1);
                    view.SetElementOverrides(id,tint);
                    var bb=shape.get_BoundingBox(null);if(bb==null)continue;
                    lo=new XYZ(Math.Min(lo.X,bb.Min.X),Math.Min(lo.Y,bb.Min.Y),Math.Min(lo.Z,bb.Min.Z));
                    hi=new XYZ(Math.Max(hi.X,bb.Max.X),Math.Max(hi.Y,bb.Max.Y),Math.Max(hi.Z,bb.Max.Z));
                }
                bounds.Min=lo-new XYZ(1,1,1);bounds.Max=hi+new XYZ(1,1,100);
                view.SetSectionBox(bounds);view.IsSectionBoxActive=true;
                foreach(var cat in new[]{BuiltInCategory.OST_SectionBox,BuiltInCategory.OST_Levels,BuiltInCategory.OST_Grids,BuiltInCategory.OST_ProjectBasePoint,BuiltInCategory.OST_SharedBasePoint,BuiltInCategory.OST_IOS_GeoSite}){
                    var id=new ElementId(cat);if(view.CanCategoryBeHidden(id))view.SetCategoryHidden(id,true);
                }
                if(tx.Commit()!=TransactionStatus.Committed)throw new InvalidOperationException("Revit n’a pas validé la présentation.");
                return view;
            } catch { if(tx.GetStatus()==TransactionStatus.Started)tx.RollBack();throw; }
        }
    }
}
