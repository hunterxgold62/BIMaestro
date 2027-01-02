#nullable enable
using System;
using System.IO;
using System.Linq;
using System.Reflection;
using System.Collections.Generic;
using Autodesk.Revit.UI;
using Autodesk.Revit.DB;
using Autodesk.Revit.DB.ExtensibleStorage;
using Newtonsoft.Json.Linq;
using BIMaestro.VideoGames;
using File = System.IO.File;
using Path = System.IO.Path;

namespace BIMaestro.SiteLocal;

// Optional local external command for the same test without Dynamo.
[Autodesk.Revit.Attributes.Transaction(Autodesk.Revit.Attributes.TransactionMode.Manual)]
public sealed class CampusCommand : IExternalCommand
{
    public Result Execute(ExternalCommandData commandData, ref string message, ElementSet elements)
    {
        try
        {
            var ui = commandData.Application;
            string path = EssaiCampus.Run(ui);
            ui.OpenAndActivateDocument(path);
            return Result.Succeeded;
        }
        catch (Exception ex)
        {
            message = ex.GetBaseException().Message;
            return Result.Failed;
        }
    }
}

// Called by the local Dynamo graph. Only the background copy is ever edited.
public static class EssaiCampus
{
    const double Foot = .3048;
    static readonly Guid Tag = new("bc758fa8-cd8d-4c0d-a0e3-1a6540eaedc1");
    static void Check(bool valid, string message)
    {
        if (!valid) throw new InvalidOperationException(message);
    }

    static DirectShape[] CheckImport(Document d, JObject data, Action<string> log)
    {
        var source = (JArray)data["buildings"]!;
        var key = Guid.Parse((string)data["publicationId"]!).ToString("D") + "|";
        var shapes = new FilteredElementCollector(d).OfClass(typeof(DirectShape)).Cast<DirectShape>()
            .Where(s => s.ApplicationId == "BIMaestro.WebSite" && s.ApplicationDataId?.StartsWith(key, StringComparison.Ordinal) == true)
            .ToDictionary(s => s.ApplicationDataId);
        var evidence = Schema.Lookup(Tag) ?? throw new InvalidOperationException("Aucune provenance de relief enregistrée.");
        var valid = new List<DirectShape>();
        int expected = 0, accepted = 0;
        foreach (var b in source)
        {
            string id = key + (string)b["id"]!;
            var shape = shapes[id];
            if (b["facadeSolids"] is not JArray rows) continue;
            expected += rows.Count;
            var entity = shape.GetEntity(evidence);
            if (!entity.IsValid()) { log("Sans relief · " + id); continue; }
            var stored = JArray.Parse(entity.Get<string>(evidence.GetField("AcceptedSolidsJson")));
            var indices = stored.Select(i => (int)i["index"]!).ToArray();
            Check(indices.Distinct().Count() == indices.Length && indices.All(i => i >= 0 && i < rows.Count), "Indices de relief invalides.");
            using var geom = shape.get_Geometry(new Options { DetailLevel = ViewDetailLevel.Fine });
            int count = geom.OfType<Solid>().Count(s => s.Faces.Size > 0 && s.Volume > 0);
            Check(count >= stored.Count, "Solides Revit manquants · " + id);
            accepted += stored.Count;
            if (stored.Count > 0) valid.Add(shape);
            if (stored.Count != rows.Count) log($"Reliefs incomplets · {id} · {stored.Count}/{rows.Count}");
        }
        log($"{source.Count} bâtiments retrouvés · {accepted}/{expected} extrusions acceptées sur {valid.Count} bâtiments");
        Check(accepted > 0 && accepted == expected, "L’import de contrôle est incomplet. Voir le journal.");
        return valid.ToArray();
    }

    // Orient the box with the observed wall, using the same projected frame
    // and the same project origin as revitSolids in the viewer.
    static void CreateViews(Document d, JObject data, DirectShape[] shapes, bool photos)
    {
        var building = data["buildings"]!.First(b => b["facadeEvidence"]?["elements"]?.Any(f => (string?)f["kind"] == "fronton") == true);
        var proof = building["facadeEvidence"]!;
        var crest = proof["elements"]!.First(f => (string?)f["kind"] == "fronton");
        var w = crest["hostWall"] ?? proof["wall"]!;
        var coords = data["sharedCoordinates"]!;
        double c = (double)coords["xAxis"]![0]!, s = (double)coords["xAxis"]![1]!;
        XYZ ToLocal(double e, double n) => new XYZ(c*e+s*n, c*n-s*e, 0);
        XYZ right = ToLocal((double)w["ux"]!, (double)w["uy"]!).Normalize();
        XYZ inward = XYZ.BasisZ.CrossProduct(right);
        double x = (double)w["east"]! / Foot - (double)coords["origin"]![0]!;
        double y = (double)w["north"]! / Foot - (double)coords["origin"]![1]!;
        var centre = ToLocal(x,y) + right * ((double)crest["cx"]! / Foot) + XYZ.BasisZ *
            ((double)building["loops"]![0]![0]![2]! + (double)crest["cy"]! / Foot);
        var transform = Transform.Identity;
        transform.Origin = centre;
        transform.BasisX = right;
        transform.BasisY = inward;
        transform.BasisZ = XYZ.BasisZ;
        var type = new FilteredElementCollector(d).OfClass(typeof(ViewFamilyType)).Cast<ViewFamilyType>()
            .First(t => t.ViewFamily == ViewFamily.ThreeDimensional);
        var host = shapes.Single(h => h.ApplicationDataId.EndsWith("|" + (string)building["id"]!, StringComparison.Ordinal));
        View3D View(string name, XYZ min, XYZ max, XYZ direction, bool isolate)
        {
            var v = View3D.CreateIsometric(d,type.Id);
            v.ViewTemplateId = ElementId.InvalidElementId;
            v.Name = "Site · " + name;
            v.DetailLevel = ViewDetailLevel.Fine;
            v.DisplayStyle = DisplayStyle.FlatColors;
            v.AreAnnotationCategoriesHidden = true;
            var f = direction.Normalize();
            var up = f.CrossProduct(XYZ.BasisZ).Normalize().CrossProduct(f);
            // The zoom on the ground floor is offset from the crest, both horizontally and vertically.
            var target = photos ? transform.OfPoint((min + max) / (2 * Foot)) : centre;
            v.SetOrientation(new ViewOrientation3D(target - f * 500, up, f));
            v.SaveOrientation();
            v.SetSectionBox(new BoundingBoxXYZ { Transform=transform, Min=min/Foot, Max=max/Foot });
            v.IsSectionBoxActive = true;
            foreach (var cat in new[] { BuiltInCategory.OST_SectionBox, BuiltInCategory.OST_Levels, BuiltInCategory.OST_Grids,
                BuiltInCategory.OST_ProjectBasePoint, BuiltInCategory.OST_SharedBasePoint, BuiltInCategory.OST_IOS_GeoSite })
            {
                var id = new ElementId(cat);
                if (v.CanCategoryBeHidden(id)) v.SetCategoryHidden(id,true);
            }
            if (isolate)
            {
                var hidden = new FilteredElementCollector(d).OfClass(typeof(DirectShape)).Cast<DirectShape>()
                    .Where(e => e.Id != host.Id && e.CanBeHidden(v)).Select(e => e.Id).ToList();
                if (photos)
                {
                    hidden.AddRange(new FilteredElementCollector(d).OfClass(typeof(Toposolid))
                        .Where(e => e.CanBeHidden(v)).Select(e => e.Id));
                    var oldTerrain = new ElementId(BuiltInCategory.OST_Topography);
                    if (v.CanCategoryBeHidden(oldTerrain)) v.SetCategoryHidden(oldTerrain, true);
                }
                if (hidden.Count > 0) v.HideElements(hidden);
            }
            return v;
        }
        double width = (double)crest["width"]!;
        using var tx = new Transaction(d,"Vues de contrôle des reliefs du campus");
        tx.Start();
        View3D close;
        if (photos)
        {
            // Bounds in metres about the crest, with positive Y into the building.
            // Trim only the inspection views. The building keeps its buried base.
            double grade = (double?)proof["pavement"] ?? 2.0;
            double ground = Math.Clamp(grade,0,4) - (double)crest["cy"]!;
            close = View("01 Portail",new XYZ(-14,-3,ground),new XYZ(14,5.6,4.8),inward-right*.22-XYZ.BasisZ*.07,true);
            View("02 Façade",new XYZ(-27.9,-4,ground-.2),new XYZ(28,6,4.8),inward,true);
            View("04 Arcades",new XYZ(-17.18,-2.5,ground-.2),new XYZ(-3.7,1.3,-9.15),inward+right*.27-XYZ.BasisZ*.035,true);
            View("05 Balcon",new XYZ(-4.3,-2,-11),new XYZ(4.3,1.2,-4.65),inward-right*.43-XYZ.BasisZ*.22,true);
        }
        else
        {
            close = View("01 Fronton",new XYZ(-width*.8,-2,-4),new XYZ(width*.8,3,3),inward-right*.4-XYZ.BasisZ*.15,true);
            View("02 Façade",new XYZ(-48,-4,-24),new XYZ(48,9,10),inward-right*.24-XYZ.BasisZ*.11,true);
        }
        View("03 Campus",new XYZ(-105,-58,-38),new XYZ(105,220,32),inward-right*.28-XYZ.BasisZ*1.35,false);
        var start = StartingViewSettings.GetStartingViewSettings(d);
        if (start != null && start.IsAcceptableStartingView(close.Id)) start.ViewId = close.Id;
        Check(tx.Commit() == TransactionStatus.Committed,"Échec de création des vues.");
    }

    // Persist the model and validate it first. An unavailable graphics device
    // should affect only the images, never the saved Revit document.
    static void ExportPhotos(Document d, string output, Action<string> log)
    {
        foreach (var name in new[] { "01 Portail", "02 Façade", "04 Arcades", "05 Balcon" })
        {
            try
            {
                var view = new FilteredElementCollector(d).OfClass(typeof(View3D)).Cast<View3D>()
                    .Single(v => v.Name == "Site · " + name);
                string prefix = "Vue-" + name.Substring(0, 2);
                using var opt = new ImageExportOptions
                {
                    ExportRange = ExportRange.SetOfViews,
                    FilePath = Path.Combine(output, prefix),
                    PixelSize = 2400,
                    ZoomType = ZoomFitType.FitToPage,
                    FitDirection = FitDirectionType.Horizontal,
                    HLRandWFViewsFileType = ImageFileType.PNG,
                    ShadowViewsFileType = ImageFileType.PNG,
                    ImageResolution = ImageResolution.DPI_150
                };
                opt.SetViewsAndSheets(new List<ElementId> { view.Id });
                d.ExportImage(opt);
                var png = Directory.EnumerateFiles(output,prefix+"*.png")
                    .FirstOrDefault(file => new FileInfo(file).Length > 0);
                log(png == null ? "PNG absent · " + name : "PNG · " + Path.GetFileName(png));
            }
            catch (Exception ex)
            {
                log("Export PNG indisponible · " + name + " · " + ex.GetBaseException().Message);
            }
        }
    }

    public static string Run(UIApplication ui) => RunCase(ui, false);
    public static string RunPhotos(UIApplication ui) => RunCase(ui, true);
    public static string RunReliefs(UIApplication ui) => RunCase(ui, true, true);

    static string RunCase(UIApplication ui, bool photos, bool reliefs = false)
    {
        var version = ui.Application.VersionNumber;
        string bin = Path.GetDirectoryName(Assembly.GetExecutingAssembly().Location)!;
        Check(Path.GetFileName(bin)==version, "La version de Revit ne correspond pas au lecteur.");
        string folder = Path.GetFullPath(Path.Combine(bin,"..",".."));
        string json = Path.Combine(folder,reliefs ? "Halle-reliefs.bimaestro-site.json" : photos ? "Halle-photos.bimaestro-site.json" : "Halle-automatique.bimaestro-site.json");
        string original = Path.Combine(folder,"Revit","Halle-source.rvt");
        string output = Path.Combine(folder,"Revit","Essais",DateTime.Now.ToString("yyyyMMdd-HHmmss-fff")+"-"+version);
        Check(!Directory.Exists(output),"Dossier d’essai déjà présent.");
        Directory.CreateDirectory(output);
        string path = Path.Combine(output,reliefs ? "Campus-Reliefs.rvt" : photos ? "Campus-Photos.rvt" : "Arts-et-Metiers.rvt");
        string trial = Path.Combine(output,"Halle-copie.rvt");
        void Log(string message) => File.AppendAllText(Path.Combine(output,"Controle.txt"),DateTime.Now.ToString("HH:mm:ss")+" "+message+Environment.NewLine);
        var active = ui.ActiveUIDocument?.Document;
        Document? doc = null;
        try
        {
            Log("Essai local Revit "+version+" · "+Path.GetFileName(json));
            var data = JObject.Parse(File.ReadAllText(json));
            data.Remove("orthophoto"); // No material file or texture cache in the user's profile.
            File.Copy(original,trial,false);
            doc = ui.Application.OpenDocumentFile(trial);
            Check(doc != active && !doc.IsWorkshared && !doc.IsReadOnly &&
                string.Equals(doc.PathName,trial,StringComparison.OrdinalIgnoreCase), "Copie isolée requise.");
            Check(doc.ProjectInformation.UniqueId == (string?)data["sourceDocumentId"], "Le projet et l’échange ne correspondent pas.");
            var floors = new FilteredElementCollector(doc).OfClass(typeof(Floor)).ToElementIds().ToHashSet();
            void Import()
            {
                bool done = false;
                GameSiteImport.ImportSite(doc,data,window => window.Basic && !window.Remember,(_,message) => { Log(message); done=true; });
                Check(done,"Import non effectué.");
            }
            Import();
            var firstIds = CheckImport(doc,data,Log).Select(e => e.Id).ToHashSet();
            Import();
            var second = CheckImport(doc,data,Log);
            Check(firstIds.SetEquals(second.Select(e => e.Id)), "Doublon ou remplacement au réimport.");
            Check(floors.SetEquals(new FilteredElementCollector(doc).OfClass(typeof(Floor)).ToElementIds()), "Dalles du projet modifiées.");
            CreateViews(doc,data,second,photos);
            using (var options = new SaveAsOptions { OverwriteExistingFile=false }) doc.SaveAs(path,options);
            Check(doc.Close(false),"Impossible de fermer la maquette de test.");
            doc = null;
            doc = ui.Application.OpenDocumentFile(path);
            CheckImport(doc,data,Log);
            var views = new FilteredElementCollector(doc).OfClass(typeof(View3D)).Cast<View3D>().Select(v => v.Name).ToHashSet();
            var expected = photos ? new[] { "01 Portail", "02 Façade", "03 Campus", "04 Arcades", "05 Balcon" }
                : new[] { "01 Fronton", "02 Façade", "03 Campus" };
            Check(expected.All(n => views.Contains("Site · " + n)), "Vues de contrôle absentes.");
            if (photos) ExportPhotos(doc, output, Log);
            Log("OK · réimport et relecture · "+path);
            return path;
        }
        catch(Exception ex) { Log(ex.ToString()); throw; }
        finally
        {
            // Revit may activate the saved copy while Dynamo is exporting
            // its views. A document displayed in the UI must remain open.
            if(doc != null && doc != active && doc.IsValidObject)
            {
                var displayed = ui.ActiveUIDocument?.Document;
                if(displayed == doc || string.Equals(displayed?.PathName,doc.PathName,StringComparison.OrdinalIgnoreCase))
                    Log("Copie active conservée dans Revit.");
                else
                {
                    try { Check(doc.Close(false),"Impossible de fermer la copie après contrôle."); }
                    catch(Exception ex) { Log("Fermeture de la copie · "+ex); throw; }
                }
            }
        }
    }
}
