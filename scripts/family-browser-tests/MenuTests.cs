using Famille;
using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Reflection;
using System.Threading;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Controls.Primitives;
using System.Windows.Threading;

// Rendu hors écran avec la DLL compilée. Pas de fenêtre Revit ni d'appel à son API.
internal static class MenuTests
{
    private const BindingFlags Instance = BindingFlags.Instance | BindingFlags.NonPublic;

    [STAThread]
    private static int Main(string[] args)
    {
        try
        {
            AppDomain.CurrentDomain.AssemblyResolve += (sender, e) =>
            {
                string name = new AssemblyName(e.Name).Name;
                if (name != "RevitAPI" && name != "RevitAPIUI") return null;
                return Assembly.LoadFrom(Path.Combine(args[0], name + ".dll"));
            };
            TestMenus();
            Console.WriteLine("OK - menus WPF des familles");
            return 0;
        }
        catch (Exception ex) { Console.Error.WriteLine(ex); return 1; }
    }

    private static void Check(bool ok, string error)
    {
        if (!ok) throw new InvalidOperationException(error);
    }

    private static void Layout(FrameworkElement element)
    {
        for (int pass = 0; pass < 2; pass++)
        {
            element.InvalidateMeasure();
            element.Measure(new Size(650, 900));
            element.Arrange(new Rect(element.DesiredSize));
            element.UpdateLayout();
        }
        Check(element.ActualWidth > 190 && element.ActualHeight > 48, "Menu vide");
    }

    private static void TestMenus()
    {
        var app = new Application();
        SynchronizationContext.SetSynchronizationContext(new DispatcherSynchronizationContext(app.Dispatcher));
        string root = AppDomain.CurrentDomain.BaseDirectory.Replace('\\', '/');
        string dir = Directory.CreateDirectory(root + "prefs").FullName;
        typeof(BIMaestro.Storage.UserDataStorage).GetField("ActiveRoot", BindingFlags.Static | BindingFlags.NonPublic)
            .SetValue(null, new Lazy<string>(() => dir));
        Check(BIMaestro.Storage.UserDataStorage.Root == dir, "Préférences non isolées");
        string pref = BIMaestro.Storage.PreferenceStorage.Folder("Navigateur de Familles");
        Directory.CreateDirectory(root + "RFA");
        Directory.CreateDirectory(root + "Images");
        File.WriteAllText(Path.Combine(pref, "CheminsFamille.json"),
            "{\"FamiliesFolder\":\"" + root + "RFA\",\"ImagesFolder\":\"" + root + "Images\"}");
        var browser = new FamilyBrowserWindow(false);
        void Call(string method, params object[] args) => browser.GetType().GetMethod(method, Instance).Invoke(browser, args);
        void Set(string name, object value) => browser.GetType().GetField(name, Instance).SetValue(browser, value);
        var menu = new ContextMenu();
        MenuItem[] Populate(FamilyItem item)
        {
            Call("PopulateCardMenu", menu, item);
            var rows = menu.Items.OfType<MenuItem>().ToArray();
            Check(rows.All(m => m.DataContext == item && m.Icon != null), "Cible de commande incorrecte");
            Check(!(menu.Items[0] is Separator) && !(menu.Items[menu.Items.Count - 1] is Separator), "Séparateur isolé");
            Layout(menu);
            return rows;
        }

        var card = new FamilyItem { Name = "Compteur DN15", Path = root + "RFA/meter.rfa", HasCatalogImage = true };
        var valve = new FamilyItem { Name = "Vanne", Path = root + "RFA/valve.rfa" };
        var folder = new FamilyItem { Name = "Menuiseries", IsFolder = true };
        foreach (var key in new[] { "FamilyItemTemplate", "FamilyItemDetailedTemplate", "CollectionItemTemplate" })
        {
            var border = (Border)((DataTemplate)browser.FindResource(key)).LoadContent();
            border.DataContext = folder;
            Call("FamilyItem_ContextMenuOpening", border, null);
            Check(border.ContextMenu.Items.Count == 1, key + " dossier");
        }
        File.WriteAllText(card.Path, "RFA");
        string png = root + "Images/meter.png";
        File.WriteAllText(png, "auto");
        var refresh = typeof(FamilyBrowserWindow).Assembly.GetType("Famille.PreviewRefresh", true);
        refresh.GetMethod("Record", BindingFlags.Static | BindingFlags.NonPublic, null,
            new[] { typeof(string), typeof(string) }, null).Invoke(null, new object[] { card.Path, png });

        var single = Populate(card);
        var hd = single.Single(x => x.HasItems);
        var popup = (Popup)hd.Template.FindName("PART_Popup", hd);
        for (int i = 0; i < 100 && hd.Items.Count < 9; i++)
        {
            Thread.Sleep(20);
            app.Dispatcher.Invoke(DispatcherPriority.Background, new Action(() => { }));
        }
        Layout((FrameworkElement)popup.Child);
        Check(hd.Items.OfType<MenuItem>().Count(m => m.IsChecked) == 1, "Angle actuel non identifié");
        Check(hd.Items.OfType<MenuItem>().Count() == 9, "Actions de l’aperçu HD");
        Check(Populate(folder).Length == 1 && menu.ActualHeight < 110, "Menu de dossier");
        Check(Populate(new AiFamilyItem { Name = "Table", Path = root + "RFA/table.rfa" }).Length == 5, "Menu IA");
        card.IsSelected = valve.IsSelected = true;
        Set("displayedFamilies", new List<FamilyItem> { card, valve });
        Set("_isMultiSelectionEnabled", true);
        var multi = Populate(card);
        Check(multi.Length == 4 && !multi.Any(x => x.HasItems) && menu.Tag.ToString().Contains("2"), "Sélection multiple");
        Set("_isMultiSelectionEnabled", false);
        var toggle = browser.FindName("DarkModeSwitch");
        toggle.GetType().GetProperty("IsOn").SetValue(toggle, true);
        Call("UpdateTheme");
        Check(Populate(card).Length == single.Length, "Réinitialisation après sélection");
        File.AppendAllText(png, "retouche");
        var manual = Populate(card).Single(x => x.HasItems);
        Thread.Sleep(150);
        app.Dispatcher.Invoke(DispatcherPriority.Background, new Action(() => { }));
        Check(manual.Items.Count == 3, "Une photo retouchée ne propose pas de rotations");
        Set("_autoPreviewEnabled", false);
        Check(Populate(valve).Single(x => x.HasItems).Items.Count == 2, "Menu sans image de catalogue");
        ((TabItem)browser.FindName("FavoritesTabItem")).IsSelected = true;
        Check(Populate(card).Length == single.Length - 1, "Doublon dans la collection");
    }
}
