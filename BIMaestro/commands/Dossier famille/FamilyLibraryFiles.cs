using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Runtime.InteropServices;
using System.Text.RegularExpressions;
using System.Threading;

namespace Famille
{
    internal static class FamilyLibraryFiles
    {
        private static readonly Regex RevitBackup = new Regex(@"\.[0-9]{4}\.rfa\z",
            RegexOptions.IgnoreCase | RegexOptions.CultureInvariant);

        // Même règle pour le disque et les anciens favoris, y compris si le RFA
        // principal a disparu. Le suffixe numérique doit être entier et terminal.
        internal static bool IsCandidate(string path)
        {
            if (string.IsNullOrEmpty(path) || !path.EndsWith(".rfa", StringComparison.OrdinalIgnoreCase))
                return false;

            string name;
            try { name = Path.GetFileName(path); }
            catch (ArgumentException) { return false; }
            return name.Length > 4 &&
                   !name.StartsWith("~$", StringComparison.Ordinal) &&
                   !name.StartsWith("._", StringComparison.Ordinal) &&
                   !RevitBackup.IsMatch(name);
        }

        internal static IEnumerable<string> Enumerate(string folder,
            SearchOption option = SearchOption.AllDirectories,
            CancellationToken cancellationToken = default, Action<Exception> onError = null) =>
            Scan(folder, option, cancellationToken, onError, includeSidecars: false).Select(f => f.Path);

        // Le TXT peut apparaître avant ou après le RFA. Pour l'index, mémoriser
        // seulement le dossier en cours et éviter deux accès réseau par famille.
        internal static IEnumerable<(string Path, bool HasCatalog, bool HasSearch)> Scan(
            string folder, SearchOption option, CancellationToken cancellationToken,
            Action<Exception> onError, bool includeSidecars)
        {
            if (string.IsNullOrWhiteSpace(folder) || cancellationToken.IsCancellationRequested)
                yield break;

            // Une branche inaccessible ne doit pas faire perdre tout le catalogue.
            // Le parcours en largeur donne priorité aux images du dossier lui-même.
            var families = includeSidecars ? new List<string>() : null;
            var sidecars = includeSidecars ? new HashSet<string>(StringComparer.OrdinalIgnoreCase) : null;
            var pending = new Queue<DirectoryInfo>();
            pending.Enqueue(new DirectoryInfo(folder));
            while (pending.Count != 0 && !cancellationToken.IsCancellationRequested)
            {
                var current = pending.Dequeue();
                var recursive = option == SearchOption.AllDirectories;
                foreach (var item in ReadEntries(
                    () => current.EnumerateFileSystemInfos(recursive || includeSidecars ? "*" : "*.rfa"), onError))
                {
                    if (cancellationToken.IsCancellationRequested)
                        yield break;
                    if (item is DirectoryInfo sub)
                    {
                        if (recursive && CanVisit(sub))
                            pending.Enqueue(sub);
                    }
                    else if (IsCandidate(item.Name))
                    {
                        if (includeSidecars) families.Add(item.FullName);
                        else yield return (item.FullName, false, false);
                    }
                    else if (includeSidecars && (item.Name.EndsWith(".txt", StringComparison.OrdinalIgnoreCase) ||
                                                 item.Name.EndsWith(".rfa.search.json", StringComparison.OrdinalIgnoreCase)))
                    {
                        sidecars.Add(item.FullName);
                    }
                }

                if (!includeSidecars) continue;
                foreach (var path in families)
                {
                    if (cancellationToken.IsCancellationRequested) yield break;
                    yield return (path, sidecars.Contains(Path.ChangeExtension(path, ".txt")),
                        sidecars.Contains(path + ".search.json"));
                }
                families.Clear();
                sidecars.Clear();
            }
        }

        internal static IEnumerable<DirectoryInfo> Directories(string folder) =>
            ReadEntries(() => new DirectoryInfo(folder).EnumerateDirectories(), null).Where(CanVisit);

        // L'exception peut être levée pendant MoveNext, même après plusieurs résultats.
        private static IEnumerable<T> ReadEntries<T>(Func<IEnumerable<T>> getEntries, Action<Exception> onError)
        {
            IEnumerator<T> iterator = null;
            try
            {
                while (true)
                {
                    try
                    {
                        iterator ??= getEntries().GetEnumerator();
                        if (!iterator.MoveNext()) yield break;
                    }
                    catch (Exception ex) when (ex is IOException || ex is UnauthorizedAccessException ||
                                               ex is System.Security.SecurityException)
                    {
                        onError?.Invoke(ex);
                        yield break;
                    }
                    yield return iterator.Current;
                }
            }
            finally { iterator?.Dispose(); }
        }

        private static bool CanVisit(DirectoryInfo folder)
        {
            if ((folder.Attributes & FileAttributes.ReparsePoint) == 0) return true;
            // Une jonction ou un lien peut boucler vers la racine. Les dossiers
            // synchronisés (OneDrive) sont aussi des points d'analyse, à conserver.
#if NET8_0_OR_GREATER
            try { return folder.LinkTarget == null; }
            catch (IOException) { return false; }
            catch (UnauthorizedAccessException) { return false; }
#else
            IntPtr handle = FindFirstFileW(folder.FullName, out var data);
            if (handle == new IntPtr(-1)) return false;
            FindClose(handle);
            const uint nameSurrogate = 0x20000000;
            return (data.ReparseTag & nameSurrogate) == 0;
#endif
        }

#if !NET8_0_OR_GREATER
        // .NET Framework 4.8 ne propose pas DirectoryInfo.LinkTarget.
        [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
        private struct FindData
        {
            public uint Attributes;
            public System.Runtime.InteropServices.ComTypes.FILETIME Created, Accessed, Modified;
            public uint SizeHigh, SizeLow, ReparseTag, Reserved;
            [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 260)] public string Name;
            [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 14)] public string ShortName;
        }

        [DllImport("kernel32.dll", CharSet = CharSet.Unicode, ExactSpelling = true)]
        private static extern IntPtr FindFirstFileW(string path, out FindData data);
        [DllImport("kernel32.dll")]
        private static extern bool FindClose(IntPtr handle);
#endif
    }

    // Construit une seule fois pendant l'indexation, puis partagé en lecture seule.
    internal sealed class FamilyFolderIndex
    {
        private sealed class Summary
        {
            public int Count;
            public readonly List<string> Samples = new List<string>(4);
        }

        private readonly Dictionary<string, Summary> _folders =
            new Dictionary<string, Summary>(StringComparer.OrdinalIgnoreCase);
        private readonly string _root;

        internal FamilyFolderIndex(string root) => _root = Normalize(Path.GetFullPath(root));

        internal void Add(string familyPath)
        {
            for (var dir = Path.GetDirectoryName(familyPath); !string.IsNullOrEmpty(dir); dir = Path.GetDirectoryName(dir))
            {
                var key = Normalize(dir);
                if (!_folders.TryGetValue(key, out var summary))
                    _folders[key] = summary = new Summary();
                summary.Count++;
                if (summary.Samples.Count < 4)
                    summary.Samples.Add(familyPath);
                if (string.Equals(key, _root, StringComparison.OrdinalIgnoreCase)) break;
            }
        }

        internal int Count(string folder) =>
            _folders.TryGetValue(Normalize(folder), out var summary) ? summary.Count : 0;

        internal IReadOnlyList<string> PreviewPaths(string folder) =>
            _folders.TryGetValue(Normalize(folder), out var summary) ? summary.Samples : Array.Empty<string>();

        private static string Normalize(string folder) =>
            folder.TrimEnd(Path.DirectorySeparatorChar, Path.AltDirectorySeparatorChar);
    }
}
