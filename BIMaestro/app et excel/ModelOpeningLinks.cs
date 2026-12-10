using Autodesk.Revit.DB;
using Newtonsoft.Json;
using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Security.Cryptography;
using System.Text;
using System.Threading.Tasks;

namespace BIMaestro.ModelLoading
{
    // Suivi des fichiers liés (RVT, IFC, CAO) pendant l'ouverture d'une maquette.
    // Les événements arrivent sur le fil de Revit ; la fenêtre lit des copies sur son propre fil.
    internal static class ModelOpeningLinks
    {
        internal enum LinkState { Pending, Loading, Loaded, Failed, NotFound, Unloaded, ClosedWorkset }

        internal sealed class LinkEntry
        {
            public string Name, Path, Kind, Workset;
            public LinkState State;
            public double? Seconds, PreviousSeconds;
            [JsonIgnore] public DateTime Started;
            public LinkEntry Copy() => (LinkEntry)MemberwiseClone();
        }

        private sealed class SavedReport
        {
            public DateTime When;
            public List<LinkEntry> Links = new List<LinkEntry>();
        }

        private static readonly object Gate = new object();
        private static readonly Dictionary<string, LinkEntry> Entries = new Dictionary<string, LinkEntry>(StringComparer.OrdinalIgnoreCase);
        private static bool _active;
        private static string _reportKey;
        private static string _root;

        /// <summary>Raised after every change, on the thread that made it.</summary>
        internal static event Action Changed;

        internal static void Initialize(string cacheRoot) => _root = Path.Combine(cacheRoot, "Liens");

        internal static List<LinkEntry> Current()
        {
            lock (Gate) return Entries.Values.Select(e => e.Copy()).ToList();
        }

        // Appelé dans DocumentOpening (fil de Revit). Le fichier n'est lu que sur un disque local.
        internal static void Begin(string modelPath, string reportKey, bool readFile)
        {
            lock (Gate)
            {
                Entries.Clear();
                _active = true;
                _reportKey = reportKey;
                foreach (var saved in ReadReport(reportKey)?.Links ?? new List<LinkEntry>())
                {
                    if (string.IsNullOrWhiteSpace(saved.Path)) continue;
                    Entries[KeyOf(saved.Path)] = new LinkEntry { Name = saved.Name, Path = saved.Path, Kind = saved.Kind,
                        Workset = saved.Workset, PreviousSeconds = saved.Seconds ?? saved.PreviousSeconds, State = LinkState.Pending };
                }
            }
            if (readFile) ReadReferencesFromFile(modelPath);
            Raise();
        }

        private static void ReadReferencesFromFile(string modelPath)
        {
            try
            {
                var data = TransmissionData.ReadTransmissionData(ModelPathUtils.ConvertUserVisiblePathToModelPath(modelPath));
                if (data == null) return;
                var found = new List<LinkEntry>();
                foreach (var id in data.GetAllExternalFileReferenceIds())
                {
                    var reference = data.GetLastSavedReferenceData(id);
                    if (reference == null) continue;
                    var type = reference.ExternalFileReferenceType;
                    if (type != ExternalFileReferenceType.RevitLink && type != ExternalFileReferenceType.CADLink) continue;
                    string path = VisiblePath(reference);
                    if (string.IsNullOrWhiteSpace(path)) continue;
                    var status = reference.GetLinkedFileStatus();
                    found.Add(new LinkEntry { Path = path, State = status == LinkedFileStatus.Unloaded || status == LinkedFileStatus.LocallyUnloaded
                        ? LinkState.Unloaded : LinkState.Pending });
                }
                lock (Gate)
                {
                    if (!_active) return;
                    // The file is the reference: links removed since the last opening are dropped.
                    var current = new Dictionary<string, LinkEntry>(StringComparer.OrdinalIgnoreCase);
                    foreach (var link in found)
                    {
                        string key = KeyOf(link.Path);
                        Entries.TryGetValue(key, out var previous);
                        current[key] = new LinkEntry { Name = NameOf(link.Path), Path = link.Path, Kind = KindOf(link.Path),
                            Workset = previous?.Workset, PreviousSeconds = previous?.PreviousSeconds, State = link.State };
                    }
                    Entries.Clear();
                    foreach (var pair in current) Entries[pair.Key] = pair.Value;
                }
            }
            catch { }
        }

        internal static void LinkOpening(string path)
        {
            if (string.IsNullOrWhiteSpace(path)) return;
            lock (Gate)
            {
                if (!_active) return;
                var entry = Ensure(path);
                entry.State = LinkState.Loading;
                entry.Started = DateTime.UtcNow;
                entry.Seconds = null;
            }
            Raise();
        }

        internal static void LinkOpened(string path, bool succeeded)
        {
            if (string.IsNullOrWhiteSpace(path)) return;
            lock (Gate)
            {
                if (!_active) return;
                var entry = Ensure(path);
                if (entry.Started != default) entry.Seconds = (DateTime.UtcNow - entry.Started).TotalSeconds;
                entry.State = succeeded ? LinkState.Loaded : LinkState.Failed;
            }
            Raise();
        }

        // Appelé dans DocumentOpened : sous-projets et états réels, puis enregistrement du rapport.
        internal static void Complete(Document doc, string reportKey)
        {
            List<LinkEntry> report;
            lock (Gate)
            {
                if (!_active) return;
                _active = false;
            }
            try { if (doc != null) ApplyDocument(doc); } catch { }
            lock (Gate)
            {
                foreach (var entry in Entries.Values.Where(e => e.State == LinkState.Loading))
                    entry.State = LinkState.Failed;
                report = Entries.Values.Select(e => e.Copy()).ToList();
            }
            Raise();
            string key = reportKey ?? _reportKey;
            if (string.IsNullOrWhiteSpace(key) || report.Count == 0) return;
            Task.Run(() => WriteReport(key, new SavedReport { When = DateTime.Now, Links = report }));
        }

        private static void ApplyDocument(Document doc)
        {
            var table = doc.IsWorkshared ? doc.GetWorksetTable() : null;
            string WorksetOf(Element element)
            {
                try { return table?.GetWorkset(element.WorksetId)?.Name; } catch { return null; }
            }

            // Workset of each link instance. Instances in closed worksets are not in memory.
            var worksets = new Dictionary<ElementId, SortedSet<string>>();
            void AddWorkset(ElementId typeId, Element instance)
            {
                string name = WorksetOf(instance);
                if (string.IsNullOrWhiteSpace(name)) return;
                if (!worksets.TryGetValue(typeId, out var set)) worksets[typeId] = set = new SortedSet<string>(StringComparer.OrdinalIgnoreCase);
                set.Add(name);
            }
            foreach (RevitLinkInstance instance in new FilteredElementCollector(doc).OfClass(typeof(RevitLinkInstance)))
                AddWorkset(instance.GetTypeId(), instance);
            foreach (ImportInstance instance in new FilteredElementCollector(doc).OfClass(typeof(ImportInstance)))
                if (instance.IsLinked) AddWorkset(instance.GetTypeId(), instance);

            var seen = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
            void Apply(Element type, ExternalFileReference reference, bool nested)
            {
                if (reference == null) return;
                string path = VisiblePath(reference);
                if (string.IsNullOrWhiteSpace(path)) return;
                var status = reference.GetLinkedFileStatus();
                if (status == LinkedFileStatus.Imported) return;
                lock (Gate)
                {
                    var entry = Ensure(path);
                    seen.Add(KeyOf(path));
                    if (worksets.TryGetValue(type.Id, out var names)) entry.Workset = string.Join(", ", names);
                    else if (nested) entry.Workset = "Lien imbriqué";
                    switch (status)
                    {
                        case LinkedFileStatus.Loaded:
                            if (entry.State != LinkState.Failed) entry.State = LinkState.Loaded;
                            break;
                        case LinkedFileStatus.NotFound: entry.State = LinkState.NotFound; break;
                        case LinkedFileStatus.InClosedWorkset: entry.State = LinkState.ClosedWorkset; break;
                        case LinkedFileStatus.Unloaded:
                        case LinkedFileStatus.LocallyUnloaded: entry.State = LinkState.Unloaded; break;
                        case LinkedFileStatus.Invalid: entry.State = LinkState.Failed; break;
                    }
                }
            }
            foreach (RevitLinkType type in new FilteredElementCollector(doc).OfClass(typeof(RevitLinkType)))
            {
                ExternalFileReference reference = null;
                try { reference = type.GetExternalFileReference(); } catch { }
                bool nested = false;
                try { nested = type.IsNestedLink; } catch { }
                Apply(type, reference, nested);
            }
            foreach (CADLinkType type in new FilteredElementCollector(doc).OfClass(typeof(CADLinkType)))
            {
                ExternalFileReference reference = null;
                try { if (ExternalFileUtils.IsExternalFileReference(doc, type.Id)) reference = ExternalFileUtils.GetExternalFileReference(doc, type.Id); } catch { }
                Apply(type, reference, false);
            }
            lock (Gate)
            {
                // Entries from an older report that the model no longer references.
                foreach (string key in Entries.Where(p => p.Value.State == LinkState.Pending && !seen.Contains(p.Key)).Select(p => p.Key).ToList())
                    Entries.Remove(key);
            }
        }

        private static LinkEntry Ensure(string path)
        {
            string key = KeyOf(path);
            if (!Entries.TryGetValue(key, out var entry))
                Entries[key] = entry = new LinkEntry { Name = NameOf(path), Path = path, Kind = KindOf(path), State = LinkState.Pending };
            else if (string.IsNullOrWhiteSpace(entry.Path) || !System.IO.Path.IsPathRooted(entry.Path)) entry.Path = path;
            return entry;
        }

        private static void Raise()
        {
            try { Changed?.Invoke(); } catch { }
        }

        private static string VisiblePath(ExternalFileReference reference)
        {
            try { return ModelPathUtils.ConvertModelPathToUserVisiblePath(reference.GetAbsolutePath()); }
            catch
            {
                try { return ModelPathUtils.ConvertModelPathToUserVisiblePath(reference.GetPath()); } catch { return null; }
            }
        }

        // An IFC link is opened through its "<name>.ifc.RVT" companion file.
        private static string NameOf(string path)
        {
            string name = SafeFileName(path);
            return name.EndsWith(".ifc.rvt", StringComparison.OrdinalIgnoreCase) ? name.Substring(0, name.Length - 4) : name;
        }
        private static string KeyOf(string path) => NameOf(path).ToUpperInvariant();
        private static string KindOf(string path)
        {
            string ext = System.IO.Path.GetExtension(NameOf(path)).TrimStart('.').ToUpperInvariant();
            return string.IsNullOrWhiteSpace(ext) ? "Lien" : ext;
        }
        private static string SafeFileName(string path)
        {
            try { return System.IO.Path.GetFileName((path ?? "").Trim().TrimEnd('\\', '/')); }
            catch { int i = (path ?? "").LastIndexOfAny(new[] { '\\', '/' }); return i >= 0 ? path.Substring(i + 1) : path ?? ""; }
        }

        private static string ReportPath(string key)
        {
            using var sha = SHA256.Create();
            string id = BitConverter.ToString(sha.ComputeHash(Encoding.UTF8.GetBytes(ModelOpeningHistory.Normalize(key).ToUpperInvariant()))).Replace("-", "");
            return Path.Combine(_root ?? Path.GetTempPath(), id + ".json");
        }
        private static SavedReport ReadReport(string key)
        {
            try
            {
                if (string.IsNullOrWhiteSpace(key) || _root == null) return null;
                string path = ReportPath(key);
                return File.Exists(path) ? JsonConvert.DeserializeObject<SavedReport>(File.ReadAllText(path)) : null;
            }
            catch { return null; }
        }
        private static void WriteReport(string key, SavedReport report)
        {
            try
            {
                if (_root == null) return;
                Directory.CreateDirectory(_root);
                string target = ReportPath(key), temp = target + "." + Guid.NewGuid().ToString("N") + ".tmp";
                File.WriteAllText(temp, JsonConvert.SerializeObject(report));
                if (File.Exists(target)) File.Replace(temp, target, null); else File.Move(temp, target);
            }
            catch { }
        }
    }
}
