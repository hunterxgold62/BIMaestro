using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Threading;

namespace Famille
{
    /// <summary>Règles communes au navigateur, à la recherche et au menu radial.</summary>
    public static class ImageResolver
    {
        private static readonly string[] Extensions = { ".png", ".jpg", ".jpeg" };

        public static string Resolve(string familiesRoot, string imagesRoot, string familyPath)
            => Candidates(familiesRoot, imagesRoot, familyPath).FirstOrDefault();

        // Le prochain fichier n'est testé que si le précédent manque ou ne peut pas être décodé.
        public static IEnumerable<string> Candidates(string familiesRoot, string imagesRoot, string familyPath)
            => Paths(familiesRoot, imagesRoot, familyPath).Where(File.Exists);

        private static IEnumerable<string> Paths(string familiesRoot, string imagesRoot, string familyPath)
        {
            string family = FullPath(familyPath);
            if (family == null) yield break;

            string root = FullPath(familiesRoot);
            string images = FullPath(imagesRoot) ?? root;
            string mirror = null;
            string flat = null;
            if (root != null)
            {
                root = root.TrimEnd(Path.DirectorySeparatorChar) + Path.DirectorySeparatorChar;
                // Une collection peut référencer une autre bibliothèque. Dans ce cas, seule
                // l'image voisine est fiable, jamais celle d'un homonyme de la racine active.
                if (family.StartsWith(root, StringComparison.OrdinalIgnoreCase))
                {
                    mirror = Path.Combine(images, family.Substring(root.Length));
                    flat = Path.Combine(images, Path.GetFileName(family));
                }
            }
            else if (images != null)
            {
                flat = Path.Combine(images, Path.GetFileName(family));
            }

            // La précision du chemin prime sur le format : le JPEG du bon sous-dossier
            // est préférable au PNG générique d'une bibliothèque à plat.
            foreach (string location in new[] { mirror, family, flat }.Distinct(StringComparer.OrdinalIgnoreCase))
            {
                if (location == null) continue;
                foreach (string ext in Extensions)
                    yield return Path.ChangeExtension(location, ext);
            }
        }

        private static string FullPath(string path)
        {
            if (string.IsNullOrWhiteSpace(path)) return null;
            try { return Path.GetFullPath(path); }
            catch (Exception ex) when (ex is ArgumentException || ex is NotSupportedException ||
                                       ex is IOException || ex is System.Security.SecurityException)
            {
                return null;
            }
        }

        // Durée de vie limitée à un passage d'indexation. Sur un partage réseau, une lecture
        // par dossier évite jusqu'à neuf accès par famille. Les tuiles consultent le disque en direct.
        internal sealed class IndexSnapshot
        {
            private readonly Dictionary<string, HashSet<string>> _names = new(StringComparer.OrdinalIgnoreCase);
            private readonly CancellationToken _token;

            internal IndexSnapshot(CancellationToken token) => _token = token;

            internal bool HasImage(string familiesRoot, string imagesRoot, string familyPath)
                => Paths(familiesRoot, imagesRoot, familyPath).Any(Exists);

            private bool Exists(string path)
            {
                string folder = Path.GetDirectoryName(path);
                if (!_names.TryGetValue(folder, out var names))
                {
                    names = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
                    try
                    {
                        foreach (var file in Directory.EnumerateFiles(folder))
                        {
                            _token.ThrowIfCancellationRequested();
                            if (Extensions.Contains(Path.GetExtension(file), StringComparer.OrdinalIgnoreCase))
                                names.Add(Path.GetFileName(file));
                        }
                    }
                    catch (DirectoryNotFoundException) { }
                    catch (Exception ex) when (ex is IOException || ex is UnauthorizedAccessException ||
                                               ex is System.Security.SecurityException)
                    {
                        // Certains partages autorisent les lectures directes sans droit de lister.
                        names = null;
                    }
                    _names[folder] = names;
                }
                return names?.Contains(Path.GetFileName(path)) ?? File.Exists(path);
            }
        }
    }
}
