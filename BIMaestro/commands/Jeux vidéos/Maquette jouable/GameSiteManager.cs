#if REVIT2025_OR_GREATER || REVIT2024
using System;
using System.Collections.Generic;
using System.Linq;
using Autodesk.Revit.DB;
using Autodesk.Revit.UI;
using Autodesk.Revit.Attributes;
using BIMaestro.Localization;
using W = System.Windows;
using C = System.Windows.Controls;
using M = System.Windows.Media;

namespace BIMaestro.VideoGames
{
    [Transaction(TransactionMode.Manual)]
    [Regeneration(RegenerationOption.Manual)]
    public sealed class ManageSiteCommand : Licensing.BaseTrackedCommand
    {
        protected override string ButtonId => "ManageSiteCommand";
        protected override Result OnExecute(ExternalCommandData commandData, ref string message, ElementSet elements)
        {
            var app = commandData.Application;
            if (app.ActiveUIDocument == null) return Result.Cancelled;
            try { return GameSiteImport.Manage(app); }
            catch (Exception ex) { TaskDialog.Show("BIMaestro · Quartier", ex.Message); return Result.Cancelled; }
        }
    }

    internal static partial class GameSiteImport
    {
        internal sealed class District
        {
            public string Title = "";
            public readonly Dictionary<string,List<Element>> Layers = new Dictionary<string,List<Element>>();
            public void Add(string name, Element el)
            {
                if (!Layers.TryGetValue(name,out var list)) Layers[name]=list=new List<Element>();
                list.Add(el);
            }
            public override string ToString() => Title;
        }

        // Une sélection en lecture seule ne doit pas créer de schéma dans le projet.
        internal static Guid? TreeGroupPublication(Group group)
        {
            var schema = Autodesk.Revit.DB.ExtensibleStorage.Schema.Lookup(Tag);
            if (schema == null) return null;
            string key = Read(group, schema, "Key");
            if (!key.StartsWith(GroveTag, StringComparison.Ordinal) ||
                !Guid.TryParse(key.Substring(GroveTag.Length), out var publication)) return null;
            return publication;
        }

        // Scope actions to publication IDs and native BIMaestro ownership, never to a category.
        internal static List<District> Districts(Document doc)
        {
            var schema=GetSchema();
            var map=new Dictionary<string,District>();
            void Add(string key,string layer,Element el)
            {
                if(!Guid.TryParse(key,out var guid))return;
                key=guid.ToString("D");
                if(!map.TryGetValue(key,out var district))
                    map[key]=district=new District{Title="Contexte "+(map.Count+1)+" · "+key.Substring(0,8)};
                district.Add(layer,el);
                if(layer=="Terrain")district.Title="Terrain "+el.Id+" · "+key.Substring(0,8);
            }
            foreach(var t in new FilteredElementCollector(doc).OfClass(typeof(Toposolid)).Cast<Toposolid>()){
                string key=Read(t,schema,"Key");if(key.Length==0)continue;
                var text=t.get_Parameter(BuiltInParameter.ALL_MODEL_INSTANCE_COMMENTS)?.AsString()??"";
                Add(key,t.HostTopoId==ElementId.InvalidElementId?"Terrain":text.Contains("Chaussée")?"Voirie":
                    text.Contains("Parking")?"Parkings":text.Contains("Eau et littoral")?"Eau":"Aménagements",t);
            }
            foreach(var shape in new FilteredElementCollector(doc).OfClass(typeof(DirectShape)).Cast<DirectShape>()){
                if(shape.ApplicationId!=App||string.IsNullOrEmpty(shape.ApplicationDataId))continue;
                var parts=shape.ApplicationDataId.Split('|');
                if(parts.Length<2)continue;
                if(parts[1]=="tree" && shape.GroupId!=ElementId.InvalidElementId &&
                   doc.GetElement(shape.GroupId) is Group grove && Read(grove,schema,"Key")==GroveTag+parts[0]){
                    Add(parts[0],"Arbres",shape);continue;
                }
                string layer = parts[1] switch
                {
                    "tree" => shape.Name.Contains("isolé") ? "Arbres isolés" : "Boisements",
                    "civil" => "Ouvrages",
                    "ground" when parts.Length > 2 => parts[2] switch
                    {
                        "Chaussée IGN" => "Voirie",
                        "Parking IGN" => "Parkings",
                        "Eau et littoral" => "Eau",
                        _ => "Aménagements"
                    },
                    _ => "Bâtiments"
                };
                Add(parts[0], layer, shape);
            }
            return map.Values.ToList();
        }

        internal static List<Element> GroupTargets(Document doc,List<Element> items)
        {
            var ids=new HashSet<ElementId>(items.Select(e=>e.Id));
            var groups=items.Select(e=>e.GroupId).Where(id=>id!=ElementId.InvalidElementId).Distinct();
            foreach(var id in groups){
                if(!(doc.GetElement(id) is Group g) || !Read(g,GetSchema(),"Key").StartsWith(GroveTag,StringComparison.Ordinal))continue;
                var members=g.GetMemberIds();
                if(!members.All(ids.Contains))continue;
                ids.ExceptWith(members);
                ids.Add(id);
            }
            return ids.Select(id=>doc.GetElement(id)).ToList();
        }

        internal static void ChangeVisibility(Document doc,View view,List<Element> items,string action)
        {
            if(view.IsTemplate || !view.CanUseTemporaryVisibilityModes())
                throw new InvalidOperationException("Ouvre une vue de modèle pour modifier la visibilité.");
            using(var tx=new Transaction(doc,"BIMaestro · "+action+" le contexte")){
                tx.Start();
                if(action=="Rétablir"){
                    if(view.IsTemporaryHideIsolateActive())view.DisableTemporaryViewMode(TemporaryViewMode.TemporaryHideIsolate);
                } else {
                    if(view.IsTemporaryHideIsolateActive())
                        throw new InvalidOperationException("Un masquage temporaire est déjà actif. Rétablis la vue avant de continuer.");
                    // A model group can be selected as one item. Visibility is controlled on its members.
                    var targets=items.ToList();
                    foreach(var g in items.OfType<Group>()){
                        if(Read(g,GetSchema(),"Key").StartsWith(GroveTag,StringComparison.Ordinal))
                            targets.AddRange(g.GetMemberIds().Select(id=>doc.GetElement(id)));
                    }
                    if(action=="Isoler")targets.AddRange(GroupTargets(doc,items));
                    var ids=targets.Where(el=>el.CanBeHidden(view) && (action=="Afficher"?el.IsHidden(view):!el.IsHidden(view)))
                        .Select(el=>el.Id).Distinct().ToList();
                    if(ids.Count==0)throw new InvalidOperationException("Aucun élément de cette sélection à modifier dans la vue.");
                    if(action=="Isoler")view.IsolateElementsTemporary(ids);
                    else if(action=="Travail")view.HideElementsTemporary(ids);
                    else if(action=="Masquer")view.HideElements(ids);
                    else if(action=="Afficher")view.UnhideElements(ids);
                    else throw new InvalidOperationException("Action inconnue.");
                }
                if(tx.Commit()!=TransactionStatus.Committed)throw new InvalidOperationException("Revit a refusé la modification de la vue.");
            }
        }

        internal static Result Manage(UIApplication app)
        {
            var ui=app.ActiveUIDocument;
            var doc=ui.Document;
            var list=Districts(doc);
            if (list.Count == 0)
            {
#if REVIT2025_OR_GREATER
                TaskDialog.Show("BIMaestro · Quartier", UiLanguage.T(
                    "Aucun quartier dans ce projet. Ouvre « Importer depuis BIMaestro » et choisis le JSON du terrain.",
                    "No surroundings in this project. Open “Import from BIMaestro” and select the terrain JSON."));
#else
                TaskDialog.Show("BIMaestro · Quartier","Aucun contexte BIMaestro dans ce projet. Utilise « Importer du WEB » pour en ajouter un.");
#endif
                return Result.Cancelled;
            }
            var win=new DistrictWindow(list,doc.ActiveView.Name,doc.ActiveView.IsTemporaryHideIsolateActive());
            new W.Interop.WindowInteropHelper(win){Owner=app.MainWindowHandle};
            if(win.ShowDialog()!=true)return Result.Cancelled;
            if(win.Command=="Sélectionner"){
                ui.Selection.SetElementIds(GroupTargets(doc,win.Items).Select(e=>e.Id).Distinct().ToList());
            }else ChangeVisibility(doc,doc.ActiveView,win.Items,win.Command);
            return Result.Succeeded;
        }
    }

    internal sealed class DistrictWindow : W.Window
    {
        public string Command="";
        public List<Element> Items=new List<Element>();
        static M.Brush Ink(string hex)=>new M.SolidColorBrush((M.Color)M.ColorConverter.ConvertFromString(hex));
        static C.TextBlock Text(string value,double size,string color,bool bold=false)=>new C.TextBlock{
            Text=value,FontSize=size,Foreground=Ink(color),FontWeight=bold?W.FontWeights.SemiBold:W.FontWeights.Normal,
            TextWrapping=W.TextWrapping.Wrap,VerticalAlignment=W.VerticalAlignment.Center};
        public DistrictWindow(List<GameSiteImport.District> districts,string viewName,bool temporary)
        {
            Title="BIMaestro  ·  Gérer le quartier";Width=430;SizeToContent=W.SizeToContent.Height;
            MaxHeight=Math.Min(800,W.SystemParameters.WorkArea.Height*.94);
            MinWidth=370;WindowStartupLocation=W.WindowStartupLocation.CenterOwner;
            FontFamily=new M.FontFamily("Segoe UI");FontSize=13;Background=Ink("#F4F7F6");
            var root=new C.StackPanel{Margin=new W.Thickness(20,16,20,18)};
            Content=new C.ScrollViewer{Content=root,VerticalScrollBarVisibility=C.ScrollBarVisibility.Auto};
            var banner=new C.StackPanel();
            banner.Children.Add(Text("Gérer le quartier",21,"#FFFFFF",true));
            var subtitle=Text("Vue active  ·  "+viewName,12,"#B9E6D6");subtitle.Margin=new W.Thickness(0,4,0,0);
            banner.Children.Add(subtitle);
            root.Children.Add(new C.Border{Background=Ink("#123E34"),Padding=new W.Thickness(16,12,16,14),
                CornerRadius=new W.CornerRadius(9),Child=banner,Margin=new W.Thickness(0,0,0,12)});
            var selector=new C.ComboBox{ItemsSource=districts,SelectedIndex=0,Padding=new W.Thickness(7),Margin=new W.Thickness(0,0,0,10)};
            if(districts.Count>1)root.Children.Add(selector);
            var all=new C.CheckBox{Content="Tout le contexte",IsChecked=true,FontWeight=W.FontWeights.SemiBold,Margin=new W.Thickness(10,4,0,8)};
            root.Children.Add(all);
            var rows=new C.StackPanel();
            root.Children.Add(new C.Border{Background=M.Brushes.White,CornerRadius=new W.CornerRadius(7),Child=rows,Padding=new W.Thickness(10,5,10,5)});
            var count=Text("",12,"#376657",true);count.Margin=new W.Thickness(0,9,0,6);root.Children.Add(count);
            var boxes=new Dictionary<C.CheckBox,List<Element>>();
            var actions=new List<C.Button>();
            void Update(){
                Items=boxes.Where(k=>k.Key.IsChecked==true).SelectMany(k=>k.Value).ToList();
                all.IsChecked=boxes.Keys.All(b=>b.IsChecked==true)?true:Items.Count==0?false:(bool?)null;
                count.Text=Items.Count.ToString("N0")+" éléments Revit cochés";
                foreach(var b in actions)b.IsEnabled=Items.Count>0;
            }
            void Fill(){
                boxes.Clear();rows.Children.Clear();
                var district=(GameSiteImport.District)selector.SelectedItem;
                foreach(var name in new[]{"Terrain","Aménagements","Voirie","Parkings","Eau","Ouvrages","Bâtiments","Arbres","Boisements","Arbres isolés"}){
                    if(!district.Layers.TryGetValue(name,out var group))continue;
                    var row=new C.DockPanel{Height=30};
                    var badge=Text((name=="Arbres"?"1 groupe · ":"")+group.Count.ToString("N0"),12,"#19745D",true);
                    C.DockPanel.SetDock(badge,C.Dock.Right);row.Children.Add(badge);
                    var box=new C.CheckBox{Content=name,IsChecked=true,VerticalAlignment=W.VerticalAlignment.Center};
                    box.Click+=(s,e)=>Update();boxes.Add(box,group);row.Children.Add(box);rows.Children.Add(row);
                }
                Update();
            }
            selector.SelectionChanged+=(s,e)=>Fill();
            all.Click+=(s,e)=>{foreach(var b in boxes.Keys)b.IsChecked=all.IsChecked==true;Update();};
            C.Button ActionButton(string caption,string command,bool primary=false,bool needsSelection=true){
                var button=new C.Button{Content=caption,Foreground=primary?M.Brushes.White:Ink("#123E34"),
                    Background=primary?Ink("#08765C"):M.Brushes.White,BorderBrush=Ink(primary?"#08765C":"#BED3CA"),
                    Height=34,Margin=new W.Thickness(2),FontWeight=W.FontWeights.SemiBold};
                if(needsSelection)actions.Add(button);
                button.Click+=(s,e)=>{Command=command;DialogResult=true;};
                return button;
            }
            root.Children.Add(ActionButton("Sélectionner dans Revit","Sélectionner",true));
            var buttons=new System.Windows.Controls.Primitives.UniformGrid{Columns=3};
            buttons.Children.Add(ActionButton("Masquer","Masquer"));
            buttons.Children.Add(ActionButton("Afficher","Afficher"));
            buttons.Children.Add(ActionButton("Isoler","Isoler"));
            root.Children.Add(buttons);
            root.Children.Add(temporary?ActionButton("Rétablir la vue temporaire","Rétablir",false,false):
                ActionButton("Travail  ·  masquer temporairement","Travail"));
            var hint=Text(temporary?"Rétablir termine le masquage ou l’isolation temporaire de cette vue.":"Un clic sélectionne le groupe d’arbres. Pour supprimer un arbre, ouvre Modifier le groupe, sélectionne l’arbre, utilise Suppr puis clique sur Terminer. Travail et Isoler sont temporaires.",12,"#456057");
            hint.Margin=new W.Thickness(2,8,2,0);root.Children.Add(hint);Fill();
        }
    }
}
#endif
