using System;
using System.Collections.Generic;
using System.Linq;
using Autodesk.Revit.DB;
using Autodesk.Revit.UI;
using Visualisation;

class Program
{
    const string A="12345678-4100-4200-a000-000000000001",B="22345678-4100-4200-a000-000000000001";
    static ExternalCommandData data=new ExternalCommandData();
    static UIDocument ui=data.Application.ActiveUIDocument;
    static Document doc=ui.Document;
    static T Add<T>(long id,int cat,T e, bool visible=true) where T:Element
    {
        e.Id=new ElementId(id);e.Category=new Category{Id=new ElementId(cat)};e.Visible=visible;doc.All.Add(e);return e;
    }
    static DirectShape D(long id,int cat,string feature,string name,bool visible=true,string site=A,string app="BIMaestro.WebSite")
        =>Add(id,cat,new DirectShape{ApplicationDataId=site+"|"+feature,ApplicationId=app,Name="BIMaestro · "+name},visible);
    static void Check(bool ok,string msg){if(!ok)throw new Exception(msg);}
    static void Test(string title,long[] seeds,long[] expected,bool entire=false,Action<List<FamilyItem>> act=null,bool cancel=false, string summary=null)
    {
        ui.Selection.Ids=seeds.Select(n=>new ElementId(n)).ToList();
        FamilySelectionWindow.Entire=entire;FamilySelectionWindow.Act=act;FamilySelectionWindow.Cancel=cancel;
        var res=new HighlightElementsByCategoriesCommand().Execute(data);
        var actual=ui.Selection.Ids.Select(id=>id.V).OrderBy(n=>n).ToArray();
        Check(res==(cancel?Result.Cancelled:Result.Succeeded),title+" "+res);
        Check(actual.SequenceEqual(expected.OrderBy(n=>n)),title+" got "+string.Join(",",actual));
        if(summary!=null)Check(TaskDialog.Last.Contains(summary),title+" summary "+TaskDialog.Last);
        Console.WriteLine("OK "+title);
    }
    static void Main(string[] args)
    {
        Scenarios();
        foreach (var path in args) CheckSiteExport(path);
    }

    // Optional real site exports. Recreate only the IDs, categories and labels
    // assigned to imported objects, with no geometry or project data written back.
    static void CheckSiteExport(string path)
    {
        using var json = System.Text.Json.JsonDocument.Parse(System.IO.File.ReadAllBytes(path));
        var site = json.RootElement;
        if (site.GetProperty("kind").GetString() != "bimaestro-site") return;
        doc.All.Clear();
        var key = site.GetProperty("publicationId").GetGuid().ToString("D");
        var trees = new List<long>();
        var buildings = new List<long>();
        long id = 100;
        if (site.TryGetProperty("trees", out var items))
            foreach (var t in items.EnumerateArray())
            {
                string kind = t.TryGetProperty("kind", out var k) ? k.GetString() : "";
                string name = kind == "isolated" ? "Arbre isolé" :
                    kind == "woodland" ? "Arbre de boisement" : "Arbre indicatif";
                D(++id, 20, "tree|" + t.GetProperty("id").GetString(), name, site: key);
                trees.Add(id);
            }
        foreach (var b in site.GetProperty("buildings").EnumerateArray())
        {
            D(++id, 20, b.GetProperty("id").GetString(), "Bâtiment voisin", site: key);
            buildings.Add(id);
        }
        if (trees.Count > 0) Test($"JSON – {trees.Count} arbres", new[]{trees[0]}, trees.ToArray());
        if (buildings.Count > 0) Test($"JSON – {buildings.Count} bâtiments", new[]{buildings[0]}, buildings.ToArray());
    }

    static void Scenarios()
    {
        D(1,10,"tree|aa","Arbre isolé");
        D(2,10,"tree|bb","Arbre de boisement");
        D(3,10,"tree|cc","Arbre indicatif",false);
        D(4,20,"tree|dd","Arbre isolé");
        D(5,20,"BATIMENT123","Bâtiment voisin");
        D(6,20,"BATIMENT456","Bâtiment voisin",false);
        D(7,20,"wing-77","Volume en surélévation");
        D(8,20,"ground|Parking IGN","Parking IGN");
        D(9,20,"civil|curb|0","Bordure estimée");
        D(10,10,"tree|ee","Arbre isolé",true,B);
        D(11,20,"BATIMENT123","Bâtiment voisin",true,B);
        D(12,10,"tree|ff","Arbre isolé",true,A,"OtherImporter");
        D(13,10,"tree|gg","Arbre isolé",true,"invalid");
        D(14,20,"aa662441-b5ba-47a2-aaa0-451f73485755","Réservation web",true,A,"BIMaestro.WebReservations");
        Add(15,30,new Group{Key="grove-v1|"+A, Type=103});
        Add(16,30,new Group{Key="",Type=104});
        Add(17,10,new Element{Type=101});
        Add(18,20,new Element{Type=102});
        Add(19,20,new Element{Type=102},false);
        Add(20,40,new IndependentTag{Type=105});
        Add(21,41,new IndependentTag{Type=105});
        Add(22,42,new IndependentTag{Type=106});
        Add(23,43,new IndependentTag{Type=105},false);
        Add(101,10,new ElementType{FamilyName="Plantation",Name="Chêne"});
        Add(102,20,new ElementType{FamilyName="Mobilier",Name="Banc"});
        Add(103,30,new ElementType{FamilyName="Groupe",Name="Arbres"});
        Add(104,30,new ElementType{FamilyName="Groupe",Name="Tables"});
        Add(105,40,new ElementType{FamilyName="Etiquette",Name="Type A"});
        Add(106,42,new ElementType{FamilyName="Autre",Name="Type B"});
        var visibleTrees=new long[]{1,2,4};
        Test("arbre, vue et modèle générique de secours",new long[]{1},visibleTrees,act:rows=>{
            Check(rows.Count==1 && rows[0].Name.Contains("Arbres") && rows[0].Name.Contains("12345678"),"parent");
            Check(rows[0].SubFamilies.Count==2 && rows[0].SubFamilies.All(t=>t.IsSelected),"sous-types");
        },summary:"3 × Site BIMaestro · Arbres");
        Test("arbre, maquette",new long[]{4},new long[]{1,2,3,4},true);
        Test("clic sur le groupe",new long[]{15},visibleTrees);
        Test("groupe et membre, sans doublons",new long[]{15,1,2},new long[]{1,2,3,4},true,summary:"4 × Site BIMaestro · Arbres");
        Test("sous-type décoché",new long[]{1},new long[]{1,4},act:rows=>rows.Single().SubFamilies.Single(c=>c.Name=="Arbre de boisement").IsSelected=false);
        Test("bâtiments en vue sans sol, ouvrages ni réservations",new long[]{5},new long[]{5,7});
        Test("bâtiments toute la maquette",new long[]{7},new long[]{5,6,7},true);
        Test("isolation du second site",new long[]{10},new long[]{10});
        Test("deux sites, une famille décochée",new long[]{1,10},visibleTrees,act:rows=>rows.Single(r=>r.Name.Contains("22345678")).IsSelected=false);
        Test("sol seul",new long[]{8},new long[]{8});
        Test("ouvrages seuls",new long[]{9},new long[]{9});
        Test("arbres et bâtiments",new long[]{15,5},new long[]{1,2,4,5,7});
        Test("famille native seule",new long[]{18},new long[]{18,19},true);
        Test("sélection mixte",new long[]{15,18},new long[]{1,2,4,18});
        Test("étiquettes de catégories différentes",new long[]{20},new long[]{20,21});
        Test("étiquettes dans toute la maquette",new long[]{20},new long[]{20,21,23},true);
        Test("annulation",new long[]{15},new long[]{15},cancel:true);
        Test("aucune présélection",new long[0],new long[0],cancel:true);
        Test("objet sans type hors site",new long[]{12},new long[]{12});
        Test("groupe natif et arbres du site",new long[]{15,16},new long[]{1,2,4,16});
        Autodesk.Revit.DB.ExtensibleStorage.Schema.Available=false;
        Test("groupe natif sans schéma de site",new long[]{16},new long[]{15,16});
        Autodesk.Revit.DB.ExtensibleStorage.Schema.Available=true;
        Test("choix d’une sous-famille de bâtiments",new long[]{5},new long[]{7},true,rows=>rows.Single().SubFamilies.Single(c=>c.Name=="Bâtiment voisin").IsSelected=false);
        Test("plusieurs couches et sites, une seule famille cochée",new long[]{1,10,5,11},new long[]{11},true,rows=>{foreach(var r in rows)r.IsSelected=r.Name.Contains("22345678") && r.Name.Contains("Bâtiments");});
        var renamed=D(24,20,"tree|renamed","Ancien nom",false);
        renamed.Name="Chêne renommé";
        Test("nom personnalisé et portée maquette",new long[]{1},new long[]{1,2,3,4,24},true,rows=>Check(rows.Single().SubFamilies.Any(c=>c.Name=="Chêne renommé"),"nom personnalisé absent"));
        Add(25,20,new DirectShape{ApplicationId="BIMaestro.WebSite",ApplicationDataId=null});
        Add(26,20,new DirectShape{ApplicationId="BIMaestro.WebSite",ApplicationDataId=A+"|"});
        Test("données absentes ou vides",new long[]{5},new long[]{5,7});

        DirectShape Scene(int id, string app, string key, string name, bool visible = true) =>
            Add(id,20,new DirectShape{ApplicationId="BIMaestro."+app,ApplicationDataId=key,Name="BIMaestro · "+app+" · "+name},visible);
        Scene(30,"Atelier","atelier|0|0|#FFFFFF","Bâtiment voisin");
        Scene(31,"Atelier","atelier|0|1|#FFFFFF","Bâtiment voisin");
        Scene(32,"Atelier","atelier|0|2|#FFFFFF","Bâtiment voisin",false);
        Scene(33,"Atelier","atelier|ink|60|#FFFFFF","Traits");
        Scene(34,"Atelier","atelier|ink|120|#FFFFFF","Traits");
        Scene(35,"Atelier","atelier|1|0|#505050","Voirie");
        Scene(36,"Atelier","atelier|2|0|#505050","Façade : Ouest");
        Scene(37,"Giration","giration|unique37|0|0|#505050","Voirie");
        Scene(38,"Giration","giration|unique38|0|1|#505050","Voirie");
        Scene(39,"Giration","giration|unique39|1|0|#000000","Véhicule");
        Scene(40,"Giration","giration|unique40|1|1|#000000","Véhicule",false);
        string[] labels = { "Marge","Emprise balayée","Axe de giration","Traces de roues","Alertes","Nouveau calque" };
        for(int i=0;i<labels.Length;i++) Scene(41+i,"Giration","giration|id"+i+"|"+(2+i)+"|0|#343737",labels[i]);
        D(47,20,"079bf6e3-d87a-41bd-b457-256290422126","Réservation web",true,A,"BIMaestro.WebReservations");
        D(48,20,"d30c65ba-f9ea-4fc6-8442-fefc95d83246","Réservation web",false,A,"BIMaestro.WebReservations");
        D(49,20,"2c7336f8-fb26-49cd-b0c0-6358b6975147","Réservation web",true,B,"BIMaestro.WebReservations");
        Add(50,20,new DirectShape{Name="Voirie",ApplicationId="IFC"});
        Add(51,20,new DirectShape{Name="Voirie",ApplicationId="IFC"});
        Add(52,20,new DirectShape{Name="Voirie",ApplicationId="Forma"});
        Add(53,20,new DirectShape{Name="Axe",ApplicationId="IFC"});
        Add(54,10,new DirectShape{Name="Voirie",ApplicationId="IFC"});
        Add(55,20,new DirectShape{});
        Add(56,20,new DirectShape{Name="Voirie",ApplicationId="IFC",Type=102});
        Test("Atelier, lots visibles",new long[]{30},new long[]{30,31},act:rows=>Check(rows.Count==4 && rows.Count(r=>r.IsSelected)==1,"calques proposés"));
        Test("Atelier, lots maquette",new long[]{31},new long[]{30,31,32},true);
        Test("Atelier, traits",new long[]{33},new long[]{33,34});
        Test("Atelier, nom avec deux-points",new long[]{36},new long[]{36});
        Test("Atelier, tous les calques",new long[]{36},new long[]{30,31,32,33,34,35,36},true,rows=>rows.ForEach(r=>r.IsSelected=true));
        Test("Atelier et giration distincts",new long[]{35},new long[]{35});
        Test("Giration, lots de voirie",new long[]{37},new long[]{37,38});
        Test("Giration, véhicule",new long[]{39},new long[]{39,40},true);
        for(int i=0;i<labels.Length;i++) Test("Giration "+labels[i],new long[]{41+i},new long[]{41+i});
        Test("Giration et Atelier",new long[]{33,37},new long[]{33,34,37,38});
        Test("Réservations dans la vue",new long[]{14},new long[]{14,47});
        Test("Réservations dans le projet",new long[]{14},new long[]{14,47,48},true);
        Test("Réservations, publication distincte",new long[]{49},new long[]{49},true);
        Test("Modèles sans type par origine, catégorie et nom",new long[]{50},new long[]{50,51});
        Test("Modèle anonyme",new long[]{55},new long[]{55});
        Test("Modèle typé, famille conservée",new long[]{56},new long[]{18,56});
        Test("Sélection composite",new long[]{15,5,14,30,39,50,18},new long[]{1,2,4,5,7,14,47,30,31,39,50,51,18,56});
        Test("Mélange, couche de giration décochée",new long[]{30,39},new long[]{30,31},act:rows=>rows.Find(r=>r.Name.Contains("Véhicule")).IsSelected=false);
        D(4294967297L,10,"tree|ii","Arbre isolé");
        Test("identifiants 64 bits",new long[]{1},new long[]{1,2,4,4294967297L});
        const string C="38408080-4100-4200-a000-000000000001";
        for(int i=0;i<3000;i++) D(10000+i,10,"tree|"+i,"Arbre de boisement",i<1500,C);
        for(int i=0;i<1000;i++) D(20000+i,20,"BATIMENT"+i,"Bâtiment voisin",i<200,C);
        Test("1500 arbres visibles",new long[]{10001},Enumerable.Range(10000,1500).Select(i=>(long)i).ToArray(),summary:"1500 × Site BIMaestro · Arbres");
        Test("3000 arbres",new long[]{10001},Enumerable.Range(10000,3000).Select(i=>(long)i).ToArray(),true,summary:"3000 × Site BIMaestro · Arbres");
        Test("1000 bâtiments",new long[]{20001},Enumerable.Range(20000,1000).Select(i=>(long)i).ToArray(),true,summary:"1000 × Site BIMaestro · Bâtiments");
    }
}
