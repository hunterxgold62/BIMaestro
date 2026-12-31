using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Security.Cryptography;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using Newtonsoft.Json;

namespace Famille
{
    /// <summary>
    /// Décide si une famille est « NEW » ou « MAJ » d'après son contenu, et non
    /// d'après les dates Windows du fichier. Une bibliothèque recopiée en entier
    /// garde ainsi ses badges justes : seules les familles dont l'empreinte
    /// (SHA-256) change ou qui apparaissent réellement sont signalées.
    ///
    /// L'index est propre à chaque poste (%LOCALAPPDATA%) : aucun droit
    /// d'écriture n'est nécessaire sur la bibliothèque. Au premier passage,
    /// l'existant sert de référence et ne reçoit aucun badge.
    /// </summary>
    public static class FamilyFreshnessTracker
    {
        public static readonly TimeSpan NewAge = TimeSpan.FromDays(14);
        public static readonly TimeSpan UpdatedAge = TimeSpan.FromDays(14);

        private const int SaveEveryFiles = 200;

        private static readonly object Sync = new object();
        private static readonly Dictionary<string, RootIndex> Roots =
            new Dictionary<string, RootIndex>(StringComparer.OrdinalIgnoreCase);
        private static readonly Dictionary<string, Task<bool>> RunningScans =
            new Dictionary<string, Task<bool>>(StringComparer.OrdinalIgnoreCase);

        private sealed class RootIndex
        {
            public int Version { get; set; } = 1;
            public string RootPath { get; set; }
            /// <summary>Vrai une fois l'existant entièrement relevé.</summary>
            public bool BaselineComplete { get; set; }
            public Dictionary<string, Entry> Files { get; set; } =
                new Dictionary<string, Entry>(StringComparer.OrdinalIgnoreCase);
        }

        private sealed class Entry
        {
            public long Size { get; set; }
            public long WriteTicksUtc { get; set; }
            public string Hash { get; set; }
            /// <summary>Première apparition vue sur ce poste ; null = existant de référence.</summary>
            public DateTime? FirstSeenUtc { get; set; }
            /// <summary>Dernier changement réel du contenu vu sur ce poste.</summary>
            public DateTime? ChangedUtc { get; set; }
        }

        // Ne pas relire les RFA pour le diagnostic. Une empreinte issue d'une
        // autre version du fichier ou d'une autre racine ne suffit pas.
        internal static string KnownHash(string root, string path, long? size, DateTime? lastWrite)
        {
            if (root == null || path == null || !size.HasValue || !lastWrite.HasValue) return null;
            lock (Sync)
            {
                if (Roots.TryGetValue(root, out var index) && index.Files.TryGetValue(path, out var entry) &&
                    entry.Size == size.Value && entry.WriteTicksUtc == lastWrite.Value.Ticks)
                    return entry.Hash;
            }
            return null;
        }

        public static bool IsNew(string path)
        {
            var firstSeen = GetEntryDates(path).FirstSeenUtc;
            return IsWithin(firstSeen, NewAge);
        }

        public static bool IsUpdated(string path)
        {
            var dates = GetEntryDates(path);
            return !IsWithin(dates.FirstSeenUtc, NewAge) && IsWithin(dates.ChangedUtc, UpdatedAge);
        }

        /// <summary>Date utilisée pour trier les dossiers NEW (apparition) et MAJ (changement).</summary>
        public static DateTime? GetFirstSeenUtc(string path) => GetEntryDates(path).FirstSeenUtc;
        public static DateTime? GetChangedUtc(string path) => GetEntryDates(path).ChangedUtc;

        /// <summary>
        /// Indique, sans lire le contenu, les fichiers dont la taille ou la date a
        /// bougé depuis le dernier relevé et qu'il faut donc vérifier.
        /// </summary>
        public static bool NeedsScan(string rootPath, IReadOnlyCollection<string> paths)
        {
            if (string.IsNullOrWhiteSpace(rootPath) || paths == null)
                return false;

            lock (Sync)
            {
                var index = GetRoot(rootPath);
                if (!index.BaselineComplete || index.Files.Count != paths.Count)
                    return true;

                foreach (var path in paths)
                {
                    if (!index.Files.TryGetValue(path, out var entry))
                        return true;
                    if (!TryStamp(path, out var size, out var ticks))
                        continue;
                    if (entry.Size != size || entry.WriteTicksUtc != ticks)
                        return true;
                }

                return false;
            }
        }

        /// <summary>
        /// Relève en arrière-plan les empreintes des fichiers modifiés. Renvoie vrai
        /// si un badge NEW ou MAJ a pu changer. Un seul relevé par bibliothèque à la fois.
        /// </summary>
        public static Task<bool> ScanAsync(string rootPath, IReadOnlyList<string> paths)
            => ScanAsync(rootPath, paths, true, CancellationToken.None);

        internal static Task<bool> ScanAsync(string rootPath, IReadOnlyList<string> paths,
            bool allFoldersRead, CancellationToken token)
        {
            if (string.IsNullOrWhiteSpace(rootPath) || paths == null)
                return Task.FromResult(false);

            lock (Sync)
            {
                RunningScans.TryGetValue(rootPath, out var previous);
                var task = Task.Run(async () =>
                {
                    // F5 peut avoir remplacé l'index pendant la lecture. Attendre la
                    // fin du relevé précédent, puis utiliser les nouveaux chemins.
                    if (previous != null && !previous.IsCompleted)
                    {
                        try { await previous.ConfigureAwait(false); }
                        catch (OperationCanceledException) { }
                    }
                    token.ThrowIfCancellationRequested();
                    return Scan(rootPath, paths, allFoldersRead, token);
                });
                RunningScans[rootPath] = task;
                return task;
            }
        }

        private static bool Scan(string rootPath, IReadOnlyList<string> paths,
            bool allFoldersRead, CancellationToken token)
        {
            RootIndex index;
            bool baseline;
            Dictionary<string, Entry> previous;
            lock (Sync)
            {
                index = GetRoot(rootPath);
                baseline = !index.BaselineComplete;
                previous = new Dictionary<string, Entry>(index.Files, StringComparer.OrdinalIgnoreCase);
            }

            var present = new HashSet<string>(paths, StringComparer.OrdinalIgnoreCase);

            // Empreintes des fichiers disparus : une famille déplacée ou renommée
            // garde son historique au lieu de redevenir NEW.
            var vanishedByHash = previous
                .Where(kv => allFoldersRead && !present.Contains(kv.Key) && !string.IsNullOrEmpty(kv.Value.Hash))
                .GroupBy(kv => kv.Value.Hash, StringComparer.Ordinal)
                .ToDictionary(g => g.Key, g => g.First().Value, StringComparer.Ordinal);

            bool badgesChanged = false;
            int sinceSave = 0;
            var now = DateTime.UtcNow;

            foreach (var path in paths)
            {
                token.ThrowIfCancellationRequested();
                if (!TryStamp(path, out var size, out var ticks))
                    continue;

                previous.TryGetValue(path, out var known);
                if (known != null && known.Size == size && known.WriteTicksUtc == ticks && known.Hash != null)
                    continue;

                var hash = TryHash(path);
                if (hash == null)
                    continue;

                Entry updated;
                if (known != null && known.Hash != null)
                {
                    bool contentChanged = !string.Equals(known.Hash, hash, StringComparison.Ordinal);
                    updated = new Entry
                    {
                        Size = size,
                        WriteTicksUtc = ticks,
                        Hash = hash,
                        FirstSeenUtc = known.FirstSeenUtc,
                        ChangedUtc = contentChanged ? now : known.ChangedUtc
                    };
                    badgesChanged |= contentChanged;
                }
                else if (vanishedByHash.TryGetValue(hash, out var moved))
                {
                    updated = new Entry
                    {
                        Size = size,
                        WriteTicksUtc = ticks,
                        Hash = hash,
                        FirstSeenUtc = moved.FirstSeenUtc,
                        ChangedUtc = moved.ChangedUtc
                    };
                    badgesChanged |= IsWithin(moved.FirstSeenUtc, NewAge) || IsWithin(moved.ChangedUtc, UpdatedAge);
                }
                else
                {
                    updated = new Entry
                    {
                        Size = size,
                        WriteTicksUtc = ticks,
                        Hash = hash,
                        FirstSeenUtc = baseline ? (DateTime?)null : now,
                        ChangedUtc = null
                    };
                    badgesChanged |= !baseline;
                }

                lock (Sync)
                    index.Files[path] = updated;

                if (++sinceSave >= SaveEveryFiles)
                {
                    sinceSave = 0;
                    Save(index);
                }
            }

            token.ThrowIfCancellationRequested();
            bool removed = false;
            lock (Sync)
            {
                // Une branche inaccessible sur le partage n'est pas une suppression.
                foreach (var gone in index.Files.Keys.Where(p => allFoldersRead && !present.Contains(p)).ToList())
                {
                    var entry = index.Files[gone];
                    badgesChanged |= IsWithin(entry.FirstSeenUtc, NewAge) || IsWithin(entry.ChangedUtc, UpdatedAge);
                    index.Files.Remove(gone);
                    removed = true;
                }

                if (allFoldersRead || paths.Count != 0) index.BaselineComplete = true;
            }

            if (baseline || removed || sinceSave != 0) Save(index);
            return badgesChanged;
        }

        private static (DateTime? FirstSeenUtc, DateTime? ChangedUtc) GetEntryDates(string path)
        {
            if (string.IsNullOrWhiteSpace(path))
                return (null, null);

            lock (Sync)
            {
                foreach (var index in Roots.Values)
                {
                    if (index.Files.TryGetValue(path, out var entry))
                        return (entry.FirstSeenUtc, entry.ChangedUtc);
                }
            }

            return (null, null);
        }

        private static bool IsWithin(DateTime? utc, TimeSpan window)
        {
            if (!utc.HasValue)
                return false;

            var age = DateTime.UtcNow - utc.Value;
            return age >= TimeSpan.Zero && age <= window;
        }

        private static bool TryStamp(string path, out long size, out long ticks)
        {
            size = 0;
            ticks = 0;
            try
            {
                var info = new FileInfo(path);
                if (!info.Exists)
                    return false;

                size = info.Length;
                ticks = info.LastWriteTimeUtc.Ticks;
                return true;
            }
            catch
            {
                return false;
            }
        }

        private static string TryHash(string path)
        {
            try
            {
                using var stream = new FileStream(path, FileMode.Open, FileAccess.Read,
                    FileShare.ReadWrite | FileShare.Delete, 1 << 16, FileOptions.SequentialScan);
                using var sha = SHA256.Create();
                return Convert.ToBase64String(sha.ComputeHash(stream));
            }
            catch
            {
                // Fichier verrouillé ou inaccessible : il sera relu au prochain passage.
                return null;
            }
        }

        // ---- Stockage local (%LOCALAPPDATA%\BIMaestro\NavigateurFamilles\Fraicheur) ----

        private static RootIndex GetRoot(string rootPath)
        {
            if (Roots.TryGetValue(rootPath, out var index))
                return index;

            index = Load(rootPath) ?? new RootIndex { RootPath = rootPath };
            Roots[rootPath] = index;
            return index;
        }

        private static string IndexFilePath(string rootPath)
        {
            string key;
            using (var sha = SHA256.Create())
            {
                var bytes = sha.ComputeHash(Encoding.UTF8.GetBytes(rootPath.Trim().TrimEnd('\\', '/').ToLowerInvariant()));
                key = BitConverter.ToString(bytes, 0, 8).Replace("-", string.Empty);
            }

            var folder = Path.Combine(
                Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                "BIMaestro", "NavigateurFamilles", "Fraicheur");
            return Path.Combine(folder, key + ".json");
        }

        private static RootIndex Load(string rootPath)
        {
            try
            {
                var file = IndexFilePath(rootPath);
                if (!File.Exists(file))
                    return null;

                var loaded = JsonConvert.DeserializeObject<RootIndex>(File.ReadAllText(file));
                if (loaded == null)
                    return null;

                loaded.Files = new Dictionary<string, Entry>(
                    loaded.Files ?? new Dictionary<string, Entry>(), StringComparer.OrdinalIgnoreCase);
                // Les anciens index pouvaient contenir des sauvegardes. Une copie
                // identique ne doit pas transmettre ses dates à une vraie famille.
                foreach (var path in loaded.Files.Keys.Where(p => !FamilyLibraryFiles.IsCandidate(p)).ToList())
                    loaded.Files.Remove(path);
                return loaded;
            }
            catch
            {
                return null;
            }
        }

        private static void Save(RootIndex index)
        {
            try
            {
                string json;
                lock (Sync)
                    json = JsonConvert.SerializeObject(index);

                var file = IndexFilePath(index.RootPath);
                Directory.CreateDirectory(Path.GetDirectoryName(file));
                var temp = file + ".tmp";
                File.WriteAllText(temp, json);
                if (File.Exists(file))
                    File.Replace(temp, file, null);
                else
                    File.Move(temp, file);
            }
            catch
            {
                // L'index n'est qu'un cache : un échec d'écriture ne doit rien bloquer.
            }
        }
    }
}
