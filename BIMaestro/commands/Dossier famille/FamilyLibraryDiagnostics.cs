using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Threading;

namespace Famille
{
    // Aucun appel à Revit ni modification de la bibliothèque. Les contrôles
    // détaillés des TXT sont réservés au diagnostic demandé par l'utilisateur.
    internal static class FamilyLibraryDiagnostics
    {
        internal enum Issue { Homonym, Duplicate, InvalidCatalog, Incompatible, MissingImage }
        internal enum Conflict { None, Batch, Project, OtherSource, Category, SameName }

        internal sealed class Item
        {
            internal string File;
            internal string Name => Path.GetFileNameWithoutExtension(File);
            internal string Category;
            internal string Version;
            internal string Hash;
            internal int CatalogCount;
            internal bool? HasImage;
        }

        internal sealed class Finding
        {
            internal Item Family;
            internal Issue Issue;
            internal int Count;
            internal string OtherFile;
            internal int InvalidRows;
            internal string AmbiguousType;
        }

        // Les accents sont significatifs dans les noms Revit. Ne pas utiliser ici
        // le libellé normalisé pour la recherche approximative.
        internal static Conflict CheckConflict(int selectedPaths, int projectMatches,
            string selectedPath, string lastSource, string fileCategory, string projectCategory,
            bool alternativeExists)
        {
            if (selectedPaths > 1) return Conflict.Batch;
            if (projectMatches > 1) return Conflict.Project;
            if (projectMatches == 0) return Conflict.None;
            if (!string.IsNullOrEmpty(lastSource))
                return string.Equals(selectedPath, lastSource, StringComparison.OrdinalIgnoreCase)
                    ? Conflict.None : Conflict.OtherSource;
            if (!string.IsNullOrWhiteSpace(fileCategory) && !string.IsNullOrWhiteSpace(projectCategory) &&
                !string.Equals(fileCategory.Trim(), projectCategory.Trim(), StringComparison.OrdinalIgnoreCase))
                return Conflict.Category;
            return alternativeExists ? Conflict.SameName : Conflict.None;
        }

        internal static List<Finding> Analyze(IEnumerable<Item> items, int currentVersion, CancellationToken token)
        {
            var files = new List<Item>();
            var paths = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
            foreach (var item in items)
            {
                token.ThrowIfCancellationRequested();
                if (FamilyLibraryFiles.IsCandidate(item?.File) && paths.Add(item.File))
                    files.Add(item);
            }

            var results = new List<Finding>();
            foreach (var group in files.GroupBy(f => f.Name, StringComparer.OrdinalIgnoreCase))
            {
                token.ThrowIfCancellationRequested();
                // Une copie du même RFA peut avoir un catalogue propre au fabricant.
                if (group.Count() < 2) continue;
                if (group.All(f => f.CatalogCount == 0 && !string.IsNullOrEmpty(f.Hash)) &&
                    group.Select(f => f.Hash).Distinct(StringComparer.Ordinal).Count() == 1) continue;
                AddGroup(group, Issue.Homonym, results);
            }

            foreach (var group in files.Where(f => !string.IsNullOrEmpty(f.Hash)).GroupBy(f => f.Hash))
            {
                token.ThrowIfCancellationRequested();
                if (group.Count() > 1) AddGroup(group, Issue.Duplicate, results);
            }

            foreach (var family in files)
            {
                token.ThrowIfCancellationRequested();
                if (currentVersion > 0 && int.TryParse(family.Version, out int saved) && saved > currentVersion)
                    results.Add(new Finding { Family = family, Issue = Issue.Incompatible });
                if (family.HasImage == false)
                    results.Add(new Finding { Family = family, Issue = Issue.MissingImage });
                if (family.CatalogCount != 0)
                    CheckCatalog(family, results);
            }
            return results;
        }

        private static void AddGroup(IEnumerable<Item> group, Issue issue, List<Finding> results)
        {
            var files = group.OrderBy(f => f.File, StringComparer.OrdinalIgnoreCase).ToArray();
            foreach (var file in files)
                results.Add(new Finding
                {
                    Family = file, Issue = issue, Count = files.Length,
                    OtherFile = ReferenceEquals(file, files[0]) ? files[1].File : files[0].File
                });
        }

        private static void CheckCatalog(Item family, List<Finding> results)
        {
            var finding = new Finding { Family = family, Issue = Issue.InvalidCatalog };
            try
            {
                var catalog = FamilyTypeCatalog.Read(family.File);
                finding.InvalidRows = catalog.InvalidRows;
                finding.AmbiguousType = catalog.Types.FirstOrDefault(row => catalog.IsAmbiguous(row[0]))?[0];
                if (catalog.Types.Count > 0 && finding.InvalidRows == 0 && finding.AmbiguousType == null) return;
            }
            catch (Exception ex) when (ex is IOException || ex is InvalidDataException ||
                                       ex is UnauthorizedAccessException || ex is ArgumentException ||
                                       ex is NotSupportedException || ex is System.Security.SecurityException)
            {
                // Une seule famille illisible ne bloque pas la suite de l'analyse.
            }
            results.Add(finding);
        }
    }
}
