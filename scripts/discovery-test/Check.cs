using System;
using System.IO;
using System.Windows.Documents;
using System.Linq;
using System.Reflection;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Media;
using System.Windows.Media.Imaging;
using BIMaestro.Discovery;
using System.Globalization;
using System.Collections;

class Check
{
    const BindingFlags Flags = BindingFlags.Instance|BindingFlags.NonPublic|BindingFlags.Public|BindingFlags.Static;
    [STAThread] static int Main(string[] args)
    {
        try
        {
            CultureInfo.CurrentUICulture = CultureInfo.GetCultureInfo("fr-FR");
            var app = new Application();
            var a = typeof(Check).Assembly;
            var type = a.GetType("BIMaestro.Discovery.DiscoveryWindow", true);
            string requested = null; bool training = false;
            var view = (Window)Activator.CreateInstance(type, Flags, null, new object[]{new Func<string,bool,bool>((k,t) => {requested = k; training = t; return true;})}, null);
            object Call(string method,params object[] values) => type.GetMethod(method,Flags).Invoke(view,values);
            var main = (FrameworkElement)view.Content;
            view.Content = null;
            var wrap = new Border { Child = main, Background = Brushes.White, Resources = view.Resources };
            TextElement.SetFontSize(wrap,14); TextElement.SetFontFamily(wrap,view.FontFamily); TextElement.SetForeground(wrap,view.Foreground);
            void Shot(string name, int width = 938, int height = 665)
            {
                var size = new Size(width,height);
                wrap.Measure(size);
                wrap.Arrange(new Rect(size));
                wrap.UpdateLayout();
                var bmp = new RenderTargetBitmap(width,height,96,96,PixelFormats.Pbgra32);
                bmp.Render(wrap);
                var encoder = new PngBitmapEncoder();
                encoder.Frames.Add(BitmapFrame.Create(bmp));
                using var output = File.Create(name+".png");
                encoder.Save(output);
                Console.WriteLine(name);
            }
            Shot("Accueil");
            Call("Category",7,false);
            Shot("Couleurs-sans-projet");
            if (view.FindName("Detail") is not StackPanel details) throw new Exception("Detail");
            var open = details.Children.OfType<Button>().Single(b => b.Content.ToString() == "Ouvrir les couleurs");
            open.RaiseEvent(new RoutedEventArgs(Button.ClickEvent));
            if (requested != "Couleur de projet" || training) throw new Exception("Open colors without project");
            foreach (var t in Activity.All.Where(t => Activity.WithoutDocument(t.Id)))
            {
                Call("Present",t);
                if (!details.Children.OfType<Button>().Any(b => b.Content.ToString().StartsWith("Ouvrir")))
                    throw new Exception("No direct action: " + t.Id);
            }
            Call("Home",null,null);

            Call("Category",0,false);
            Shot("MEP");
            Call("SetContext",true,"Bride auto",false);
            Call("Category",0,false);
            Shot("Brides");
            Call("Tutorials",null,null);
            Shot("Exercices");
            Call("Options",null,null);
            Shot("Preferences");
            Call("Home",null,null);
            Shot("Compact",765,495);
            var act = a.GetType("BIMaestro.Discovery.Activity");
            int count = 0;
            foreach (var t in (IEnumerable)act.GetField("All",Flags).GetValue(null))
            {
                Call("Present",t);
                count++;
            }
            if (count != 67) throw new Exception("command count");
            foreach(string query in new[] {"tourner une vanne","retrouver un objet supprimé","exporter en DWG","bride","famille"})
            {
                var result = (IEnumerable)act.GetMethod("Search",Flags).Invoke(null,new object[]{query});
                var ids = result.Cast<object>().Select(t=>act.GetField("Id",Flags).GetValue(t)).ToArray();
                Console.WriteLine(query+" => "+string.Join(", ",ids));
                if(ids.Length == 0) throw new Exception(query);
            }
            var all = Activity.All.Select(t=>t.Id).ToHashSet();
            if (all.Count != 67 || !all.SetEquals(Activity.Sections.SelectMany(s=>s.Keys))) throw new Exception("section coverage");
            if (Activity.All.Count(t=>t.Exercise!=null)!=10) throw new Exception("exercises");
            // The four pulldowns do not expose a primary command.
            var columns = RibbonPlan.Panels.SelectMany(p => p.Columns).ToArray();
            var registered = RibbonPlan.Slots.SelectMany(b => b.Commands).ToArray();
            if (RibbonPlan.Panels.Length != 10 || RibbonPlan.Panels.Select(p => p.ColorKey).Distinct().Count()!=10 ||
                columns.Any(c => c.Length != 1 && c.Length != 3) ||
                columns.Count(c => c.Length == 1 && !c[0].IsMenu)!=20 ||
                columns.Where(c=>c.Length == 3).SelectMany(c=>c).Count(s=>!s.IsMenu)!=5 ||
                RibbonPlan.Slots.Count(b=>b.IsMenu)!=4 ||
                registered.Length!=68 || !registered.ToHashSet().SetEquals(all.Append("DiscoveryHome")))
                throw new Exception("Ribbon coverage or layout");
            foreach (var n in new[]{"ResérvationAuto","OpenSheetFromViewButton","ScanText","RealisticViewImage","Temps par projet","Couleur de projet"})
                if (!columns.Any(c=>c.Length==1 && c[0].Id==n && !c[0].IsMenu)) throw new Exception("Missing direct command " + n);
            foreach (var t in Activity.All.Where(t=>t.Exercise!=null))
            {
                var parent = RibbonPlan.Owner(t.Id);
                if (parent.Id!=(t.Id=="ViewTemplateTransfer"?"OpenSheetFromViewButton":t.Id) ||
                    Activity.ForExercise(t.Exercise)!=t) throw new Exception("Guide target " + t.Id);
                Call("Present",t);
                var actions = details.Children.OfType<Button>().Concat(details.Children.OfType<WrapPanel>()
                    .SelectMany(p=>p.Children.OfType<Button>())).ToArray();
                var lesson = actions.Single(b=>b.Content.ToString().Contains("exercice") ||
                    b.Content.ToString().Contains("maquette d’essai"));
                requested=null;
                lesson.RaiseEvent(new RoutedEventArgs(Button.ClickEvent));
                if (!training || requested!=t.Id) throw new Exception("Wrong exercise " + t.Id);
            }
            if (Activity.Sections.Length!=9 || Activity.Sections.Sum(s=>s.Keys.Length)!=67 ||
                !Activity.Sections[7].Keys.Contains("Couleur de projet")) throw new Exception("Activity taxonomy");
            foreach (var q in new[] {"peinture","organisateur","ouvrir la vue","calcul des canalisations","rendu plan IA"})
                if (!Activity.Search(q).Any()) throw new Exception("Search alias " + q);
            Console.WriteLine("OK 10 panels, 20 large + 5 compact actions, 4 pulldowns, 68 unique commands, 10 tutorial targets and clicks.");
            BIMaestro.Tutorials.TrainingSwitchTest.Run();
            for (int i=0; i<Activity.Sections.Length; i++)
            {
                Call("Category",i,false);
                Call("Category",i,true);
            }
            var st = DiscoveryState.Current;
            st.PendingExercise = "mep-booster"; st.LastStep = 3;
            Call("Home",null,null);
            Shot("Exercice-interrompu");
            if ((string)type.GetField("selected", Flags).GetValue(view) != "MepBooster") throw new Exception("interruption");
            st.PendingExercise = null;
            st.PreferredSection = 3;
            Call("Home",null,null);
            if ((string)type.GetField("selected", Flags).GetValue(view) != "FamilyBrowser") throw new Exception("preferences");
            Console.WriteLine("OK 67 activities, nine sections, ten exercises, context, interruption and preferences.");
            return 0;
        }
        catch (Exception ex) { Console.WriteLine(ex.ToString()); return 1; }
    }
}