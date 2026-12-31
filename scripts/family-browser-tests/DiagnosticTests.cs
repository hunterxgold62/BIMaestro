using System;
using System.IO;
using System.Linq;
using System.Threading;
using static Famille.FamilyLibraryDiagnostics;

internal static class DiagnosticTests
{
    internal static void Run(string root, Action<bool, string> check)
    {
        string folder = Directory.CreateDirectory(Path.Combine(root, "Diagnostic")).FullName;
        string PathFor(string name) => Path.Combine(folder, name + ".rfa");
        var first = new Item { File = PathFor("A/Évier"), Category = "Mobilier", Version = "2024", Hash = "A", HasImage = false };
        var second = new Item { File = PathFor("B/évier"), Category = "Plomberie", Version = "2025", Hash = "B" };
        var renamed = new Item { File = PathFor("Evier"), Hash = "B", HasImage = true };
        var identical = new Item { File = PathFor("C/Evier"), Hash = "B" };
        var malformed = new Item { File = PathFor("Mauvais"), CatalogCount = -1 };
        var mixed = new Item { File = PathFor("Variantes"), CatalogCount = 1 };
        var valid = new Item { File = PathFor("Valide"), CatalogCount = 1 };
        var notes = new Item { File = PathFor("Note") };
        var backup = new Item { File = PathFor("Évier.0001"), Hash = "B", Version = "2027", HasImage = false };
        string header = ";Longueur##LENGTH##MILLIMETERS\n";
        File.WriteAllText(Path.ChangeExtension(malformed.File, ".txt"), header + "Sans valeur\n");
        File.WriteAllText(Path.ChangeExtension(mixed.File, ".txt"), header + "DN10;1\nDN10;2\n;3\n");
        File.WriteAllText(Path.ChangeExtension(valid.File, ".txt"), header + "DN20;2\nDN20;2\n");
        File.WriteAllText(Path.ChangeExtension(notes.File, ".txt"), "Notice");
        var items = new[] { first, second, renamed, identical, malformed, mixed, valid, notes, backup, first };
        var findings = Analyze(items, 2024, CancellationToken.None);
        check(findings.Count(x => x.Issue == Issue.Homonym) == 2, "Homonymes distincts des noms sans accent et copies identiques");
        check(findings.Where(x => x.Issue == Issue.Homonym).All(x => x.OtherFile != x.Family.File && x.Count == 2),
            "Chemin de comparaison des variantes");
        check(findings.Count(x => x.Issue == Issue.Duplicate && x.Count == 3) == 3, "Copies renommées");
        check(findings.Single(x => x.Issue == Issue.MissingImage).Family == first, "Aucune alerte avant vérification de l'image");
        check(findings.Single(x => x.Issue == Issue.Incompatible).Family == second, "Version plus récente");
        check(findings.Count(x => x.Issue == Issue.InvalidCatalog) == 2 &&
            findings.Any(x => x.Family == mixed && x.InvalidRows == 1 && x.AmbiguousType == "DN10"), "Catalogue incomplet ou ambigu");
        check(!findings.Any(x => x.Family == backup || x.Family == valid || x.Family == notes), "Sauvegardes et simples notes");
        check(!Analyze(new[] { second }, 0, CancellationToken.None).Any(), "Version courante inconnue");
        try { Analyze(items, 2024, new CancellationToken(true)); throw new Exception("Diagnostic non annulé"); }
        catch (OperationCanceledException) { check(true, "Annulation"); }

        check(CheckConflict(2, 0, first.File, null, null, null, true) == Conflict.Batch, "Homonymes dans un lot");
        check(CheckConflict(1, 2, first.File, null, null, null, true) == Conflict.Project, "Homonymes du projet");
        check(CheckConflict(1, 1, first.File, second.File, null, null, false) == Conflict.OtherSource, "Autre fabricant déjà chargé");
        check(CheckConflict(1, 1, first.File, first.File.ToUpperInvariant(), null, null, true) == Conflict.None, "Même source confirmée");
        check(CheckConflict(1, 1, first.File, null, first.Category, second.Category, false) == Conflict.Category, "Catégories distinctes");
        check(CheckConflict(1, 1, first.File, null, null, null, true) == Conflict.SameName, "Origine inconnue");
        check(CheckConflict(1, 0, first.File, null, null, null, true) == Conflict.None, "Premier chargement sans alerte");
        check(CheckConflict(1, 1, first.File, null, null, null, false) == Conflict.None, "Famille ordinaire sans alerte");
    }
}
