using BIMaestro.Localization;
using System;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Linq;
using System.Text;
using System.Threading;
using System.Threading.Tasks;

namespace Famille
{
    public sealed class FamilyIndexService : IDisposable
    {
        public sealed class Entry
        {
            public string Name { get; set; }
            public string Path { get; set; }
            public string Category { get; set; }
            public string Description { get; set; }
            public List<string> Keywords { get; set; } = new List<string>();
            public string NormalizedName { get; set; }
            public string NormalizedFolder { get; set; }
            public string NormalizedCategory { get; set; }
            public string NormalizedRevitSavedVersion { get; set; }
            public string NormalizedDescription { get; set; }
            public string NormalizedKeywords { get; set; }
            public string SearchText { get; set; }
            public string NormalizedTypes { get; set; } = string.Empty;
            public int CatalogTypeCount { get; set; }
            public string[] SearchTokens { get; set; } = Array.Empty<string>();
            public string RevitSavedVersion { get; set; }
            public long? FileSizeBytes { get; set; }
            public DateTime? CreatedUtc { get; set; }
            public DateTime? LastModifiedUtc { get; set; }
            public bool HasDocumentation { get; set; }
            public bool HasCatalogImage { get; set; }
            internal bool ImageChecked { get; set; }
            internal bool PreviewPublished { get; set; }
            internal string FileCategory { get; set; }
        }

        private readonly string _familiesRoot;
        private readonly string _imagesRoot;

        private readonly object _lock = new();
        private List<Entry> _items = new();
        private readonly Dictionary<string, Entry> _byPath = new(StringComparer.OrdinalIgnoreCase);
        private readonly CancellationTokenSource _cts = new();
        private volatile FamilyFolderIndex _folders;

        internal string FamiliesRoot => _familiesRoot;
        internal FamilyFolderIndex Folders => _folders;
        internal CancellationToken Cancellation => _cts.Token;
        internal bool AllFoldersRead { get; private set; }
        public bool IsReady => _folders != null;
        public string StatusText { get; private set; } = "Index non démarré.";
        public event Action IndexUpdated;

        public FamilyIndexService(string familiesRoot, string imagesRoot)
        {
            _familiesRoot = familiesRoot ?? "";
            _imagesRoot = imagesRoot ?? "";
        }

        public Task StartAsync()
        {
            return Task.Run(() => BuildIndex(_cts.Token));
        }

        private void BuildIndex(CancellationToken ct)
        {
            try
            {
                _folders = null;
                UpdateStatus(UiLanguage.Get("FamilyIndexService.SearchingForFamilies"));

                var list = new List<Entry>(capacity: 8192);
                var folders = new FamilyFolderIndex(_familiesRoot);
                var published = System.Diagnostics.Stopwatch.StartNew();
                AllFoldersRead = true;
                foreach (var file in FamilyLibraryFiles.Scan(_familiesRoot, SearchOption.AllDirectories,
                    ct, _ => AllFoldersRead = false, includeSidecars: true))
                {
                    if (ct.IsCancellationRequested) return;
                    folders.Add(file.Path);
                    var item = CreateFastEntry(file.Path, file.HasCatalog, file.HasSearch);
                    lock (_lock) _byPath[file.Path] = item;
                    list.Add(item);

                    // Éviter de recopier la liste entière tous les 25 fichiers.
                    if (list.Count == 1 || published.ElapsedMilliseconds >= 350)
                    {
                        lock (_lock) _items = list.ToList();
                        UpdateStatus(UiLanguage.Format("FamilyIndexService.FamiliesFound0", (object)list.Count));
                        published.Restart();
                    }
                }

                if (ct.IsCancellationRequested) return;
                lock (_lock) _items = list;
                _folders = folders;
                UpdateStatus(UiLanguage.Format("FamilyIndexService.SearchReady0Families", (object)_items.Count));

                EnrichIndexMetadata(list, ct);
            }
            catch (Exception ex)
            {
                UpdateStatus(UiLanguage.Get("FamilyIndexService.IndexError") + ex.Message);
            }
        }

        private Entry CreateFastEntry(string familyPath, bool hasCatalog, bool hasSearch)
        {
            string name = Path.GetFileNameWithoutExtension(familyPath);
            string low = name.ToLowerInvariant();
            string cat = "Général";
            if (low.Contains("porte")) cat = "Porte";
            else if (low.Contains("fenetre") || low.Contains("fenêtre")) cat = "Fenêtre";

            var entry = new Entry
            {
                Name = name,
                Path = familyPath,
                Category = cat,
                NormalizedName = StripDiacritics(name).ToLowerInvariant(),
                NormalizedFolder = StripDiacritics(GetRelativeFolder(familyPath)).ToLowerInvariant()
            };
            if (hasCatalog)
            {
                // Les références du catalogue doivent être trouvables avant la lecture
                // des métadonnées (souvent beaucoup plus lente sur un partage).
                try
                {
                    var names = FamilyTypeCatalog.ReadNames(familyPath);
                    entry.CatalogTypeCount = names.Count;
                    if (names.Count > 0) entry.NormalizedTypes = NormalizeForSearch(string.Join("\n", names));
                }
                catch (Exception ex) when (ex is IOException || ex is InvalidDataException ||
                                           ex is UnauthorizedAccessException || ex is ArgumentException ||
                                           ex is NotSupportedException)
                {
                    // Une erreur de catalogue ne doit jamais interrompre l’indexation des RFA.
                    entry.CatalogTypeCount = -1;
                }
            }
            entry.NormalizedCategory = NormalizeForSearch(entry.Category);
            ApplySearchMetadata(entry, hasSearch ? FamilySearchMetadataService.Load(familyPath) : null);
            return entry;
        }

        private void EnrichIndexMetadata(List<Entry> list, CancellationToken ct)
        {
            int revision = _imageRevision;
            var images = new ImageResolver.IndexSnapshot(ct);
            foreach (var entry in list)
            {
                if (ct.IsCancellationRequested) return;
                if (entry == null || string.IsNullOrWhiteSpace(entry.Path))
                    continue;

                try
                {
                    var meta = FamilyMetadataProvider.RequestFastMetadataAsync(entry.Path).GetAwaiter().GetResult();
                    if (!string.IsNullOrWhiteSpace(meta?.Category))
                        entry.Category = entry.FileCategory = meta.Category.Trim();

                    if (!string.IsNullOrWhiteSpace(meta?.RevitSavedVersion))
                        entry.RevitSavedVersion = meta.RevitSavedVersion.Trim();

                    entry.NormalizedCategory = NormalizeForSearch(entry.Category);
                    entry.NormalizedRevitSavedVersion = NormalizeForSearch(entry.RevitSavedVersion);

                    if (meta?.FileSizeBytes != null)
                        entry.FileSizeBytes = meta.FileSizeBytes;

                    var info = SafeGetFileInfo(entry.Path);
                    entry.FileSizeBytes = entry.FileSizeBytes ?? info?.Length;
                    entry.CreatedUtc = info?.CreationTimeUtc;
                    entry.LastModifiedUtc = info?.LastWriteTimeUtc;

                    entry.HasDocumentation = HasDocumentationFile(entry.Path);
                    if (revision != _imageRevision)
                    {
                        revision = _imageRevision;
                        images = new ImageResolver.IndexSnapshot(ct);
                    }
                    SetIndexedImage(entry, images.HasImage(_familiesRoot, _imagesRoot, entry.Path));
                    RebuildSearchText(entry);
                }
                catch
                {
                }
            }

            lock (_lock) _items = list.ToList();
            UpdateStatus(UiLanguage.Format("FamilyIndexService.IndexComplete0Families", (object)list.Count));
        }

        private int _imageRevision;

        // A renderer publishes one PNG at a time. Updating an entry does not
        // invalidate the search results or reset the scroll position.
        internal void MarkPreviewPublished(string familyPath)
        {
            if (string.IsNullOrEmpty(familyPath)) return;
            lock (_lock)
            {
                if (!_byPath.TryGetValue(familyPath, out var entry)) return;
                entry.HasCatalogImage = true;
                entry.ImageChecked = true;
                entry.PreviewPublished = true;
            }
        }

        private void SetIndexedImage(Entry entry, bool hasImage)
        {
            lock (_lock)
            {
                entry.HasCatalogImage = entry.PreviewPublished || hasImage;
                entry.ImageChecked = true;
            }
        }

        internal void RefreshImages()
        {
            Interlocked.Increment(ref _imageRevision);
            var token = _cts.Token;
            _ = Task.Run(() =>
            {
                var images = new ImageResolver.IndexSnapshot(token);
                foreach (var entry in GetAll())
                {
                    token.ThrowIfCancellationRequested();
                    SetIndexedImage(entry, images.HasImage(_familiesRoot, _imagesRoot, entry.Path));
                }
                if (!token.IsCancellationRequested) IndexUpdated?.Invoke();
            }, token);
        }

        public bool RefreshSearchMetadata(string familyPath, bool notify = true)
        {
            if (string.IsNullOrWhiteSpace(familyPath))
                return false;

            Entry entry;
            lock (_lock)
                entry = _items.FirstOrDefault(e => string.Equals(e.Path, familyPath, StringComparison.OrdinalIgnoreCase));

            if (entry == null)
                return false;

            ApplySearchMetadata(entry, FamilySearchMetadataService.Load(familyPath));
            if (notify)
                IndexUpdated?.Invoke();
            return true;
        }

        public void NotifySearchMetadataUpdated() => IndexUpdated?.Invoke();

        private static void ApplySearchMetadata(Entry entry, FamilySearchMetadata metadata)
        {
            if (entry == null)
                return;

            metadata = FamilySearchMetadataService.Normalize(metadata);
            entry.Description = metadata.Description;
            entry.Keywords = metadata.Keywords.ToList();
            entry.NormalizedDescription = NormalizeForSearch(metadata.Description);
            entry.NormalizedKeywords = NormalizeForSearch(string.Join(" ", metadata.Keywords));
            RebuildSearchText(entry);
        }

        private static void RebuildSearchText(Entry entry)
        {
            entry.SearchText = string.Join(" ", new[]
            {
                entry.NormalizedName,
                entry.NormalizedFolder,
                entry.NormalizedCategory,
                entry.NormalizedRevitSavedVersion,
                entry.NormalizedDescription,
                entry.NormalizedKeywords
            }.Where(s => !string.IsNullOrWhiteSpace(s)));
            entry.SearchTokens = Tokenize(entry.SearchText);
        }

        private static string[] Tokenize(string text)
        {
            if (string.IsNullOrWhiteSpace(text))
                return Array.Empty<string>();

            return text.Split(text.Where(c => !char.IsLetterOrDigit(c)).Distinct().ToArray(),
                    StringSplitOptions.RemoveEmptyEntries)
                .Where(t => t.Length >= 2)
                .Distinct(StringComparer.Ordinal)
                .ToArray();
        }

        public IEnumerable<Entry> Search(string term, int max = 8000)
        {
            if (string.IsNullOrWhiteSpace(term)) return Array.Empty<Entry>();
            term = StripDiacritics(term).ToLowerInvariant();

            List<Entry> snapshot;
            lock (_lock) snapshot = _items;

            var q = snapshot.Where(e => e.NormalizedName.Contains(term) || e.NormalizedTypes.Contains(term));
            if (max > 0) q = q.Take(max);
            return q.ToList();
        }

        public IEnumerable<Entry> GetAll(int max = 0)
        {
            List<Entry> snapshot;
            lock (_lock) snapshot = _items;

            var q = snapshot.AsEnumerable();
            if (max > 0) q = q.Take(max);
            return q.ToList();
        }

        private void UpdateStatus(string s)
        {
            StatusText = s;
            IndexUpdated?.Invoke();
        }

        private FileInfo SafeGetFileInfo(string path)
        {
            try
            {
                var info = new FileInfo(path);
                return info.Exists ? info : null;
            }
            catch
            {
                return null;
            }
        }

        private string GetRelativeFolder(string familyPath)
        {
            try
            {
                var root = _familiesRoot.EndsWith(Path.DirectorySeparatorChar.ToString())
                    ? _familiesRoot
                    : _familiesRoot + Path.DirectorySeparatorChar;
                var rootUri = new Uri(root);
                var pathUri = new Uri(familyPath);
                var relative = Uri.UnescapeDataString(rootUri.MakeRelativeUri(pathUri).ToString())
                    .Replace('/', Path.DirectorySeparatorChar);
                return Path.GetDirectoryName(relative) ?? string.Empty;
            }
            catch
            {
                return Path.GetDirectoryName(familyPath) ?? string.Empty;
            }
        }

        private static bool HasDocumentationFile(string familyPath)
            => !string.IsNullOrWhiteSpace(familyPath) && File.Exists(familyPath + ".docs.json");

        private static string StripDiacritics(string text)
        {
            if (string.IsNullOrEmpty(text)) return text;
            var normalized = text.Normalize(NormalizationForm.FormD);
            var sb = new System.Text.StringBuilder(normalized.Length);
            foreach (var c in normalized)
            {
                var uc = CharUnicodeInfo.GetUnicodeCategory(c);
                if (uc != UnicodeCategory.NonSpacingMark) sb.Append(c);
            }
            return sb.ToString().Normalize(NormalizationForm.FormC);
        }

        private static string NormalizeForSearch(string text)
            => StripDiacritics(text ?? string.Empty).ToLowerInvariant();

        public void Dispose()
        {
            try { _cts.Cancel(); } catch { }
        }
    }
}
