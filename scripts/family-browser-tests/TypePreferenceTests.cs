using System;
using System.IO;
using System.Reflection;
using Famille;

internal static class TypePreferenceTests
{
    internal static void Run(string root, Action<bool, string> check)
    {
        Type store = typeof(FamilyIndexService).Assembly.GetType("Famille.FamilyTypePreferences", true);
        string file = Path.Combine(root, "prefs", "FamilyTypes.json");
        string path = Path.Combine(root, "Hydraulique", "Vanne.rfa");
        string other = Path.Combine(root, "Gaz", "Vanne.rfa");
        object Open() => store.GetMethod("Open", BindingFlags.Static | BindingFlags.NonPublic)
            .Invoke(null, new object[] { file });
        object prefs = Open();
        object Call(string method, params object[] args) =>
            store.GetMethod(method, BindingFlags.Instance | BindingFlags.NonPublic).Invoke(prefs, args);
        bool Favorite(string family, string type) => (bool)Call("IsFavorite", family, type);
        bool Set(string type, bool value) => (bool)Call("SetFavorite", path, type, value);
        string Last(string project, string family) => (string)Call("LastType", project, family);

        check(!File.Exists(file) && !Favorite(path, "DN80"), "Lecture sans création de préférences");
        check(Set("DN80", true) && Set("DN100", true) && Set("dn80", true), "Deux favoris par famille");
        check((bool)Call("Remember", "A", path, "DN80") && (bool)Call("Remember", "B", path, "DN100"),
            "Mémorisation de types distincts");
        prefs = Open();
        check(Favorite(path.ToUpperInvariant(), "dn80") && Favorite(path, "DN100") && !Favorite(other, "DN80"),
            "Favoris persistants sans confusion entre familles homonymes");
        check(Last("A", path) == "DN80" && Last("B", path) == "DN100" && Last("A", other) == null,
            "Isolation de projet et de famille");
        check(Set("dn80", false) && !Favorite(path, "DN80") && Favorite(path, "DN100") && Last("A", path) == "DN80",
            "Retirer le seul type demandé sans perdre le dernier choix");
        check((bool)Call("Remember", "A", path, "DN32") && Last("A", path) == "DN32" && Last("B", path) == "DN100",
            "Remplacement du dernier choix du bon projet");
        check(!(bool)Call("Remember", "", path, "DN80") &&
              !(bool)Call("SetFavorite", Path.Combine(root, "Vanne.0001.rfa"), "DN80", true),
            "Pas de projet anonyme ni de sauvegarde");
        File.WriteAllText(file, "{broken");
        prefs = Open();
        check(!Set("DN200", true) && !Favorite(path, "DN200") && File.ReadAllText(file) == "{broken",
            "Un fichier illisible ne doit pas être écrasé");
    }
}
