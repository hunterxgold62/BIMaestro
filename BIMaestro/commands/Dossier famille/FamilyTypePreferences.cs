using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using Newtonsoft.Json;

namespace Famille
{
    // Fichier indépendant des collections de familles et de l'ancien Favorites.txt.
    // Deux types de la même famille peuvent occuper deux secteurs de la rosace.
    internal sealed class FamilyTypePreferences
    {
        internal sealed class Entry
        {
            public string Path { get; set; }
            public string TypeName { get; set; }
            public string Project { get; set; }
        }

        public List<Entry> Favorites { get; set; } = new List<Entry>();
        public List<Entry> Recent { get; set; } = new List<Entry>();
        private string _file;
        private static readonly StringComparer Match = StringComparer.OrdinalIgnoreCase;

        internal static FamilyTypePreferences Open(string file = null)
        {
            try
            {
                file ??= Path.Combine(BIMaestro.Storage.PreferenceStorage.Folder("Navigateur de Familles"), "FamilyTypes.json");
                var prefs = File.Exists(file)
                    ? JsonConvert.DeserializeObject<FamilyTypePreferences>(File.ReadAllText(file))
                    : new FamilyTypePreferences();
                if (prefs?.Favorites == null || prefs.Recent == null) return new FamilyTypePreferences();
                prefs.Favorites.RemoveAll(e => !Valid(e));
                prefs.Recent.RemoveAll(e => !Valid(e) || string.IsNullOrWhiteSpace(e.Project));
                prefs._file = file;
                return prefs;
            }
            catch (Exception ex)
            {
                // Si le fichier est illisible, ne jamais l'écraser avec des données vides.
                System.Diagnostics.Debug.WriteLine(ex);
                return new FamilyTypePreferences();
            }
        }

        private static bool Valid(Entry entry) => entry != null && FamilyLibraryFiles.IsCandidate(entry.Path)
            && !string.IsNullOrWhiteSpace(entry.TypeName);

        internal string LastType(string project, string path) =>
            Recent.FirstOrDefault(e => Match.Equals(e.Project, project) && Match.Equals(e.Path, path))?.TypeName;

        internal bool Remember(string project, string path, string type)
        {
            var entry = new Entry { Project = project, Path = path, TypeName = type };
            if (string.IsNullOrWhiteSpace(project) || !Valid(entry)) return false;
            if (Match.Equals(LastType(project, path), type)) return true;
            Recent.RemoveAll(e => Match.Equals(e.Project, project) && Match.Equals(e.Path, path));
            Recent.Insert(0, entry);
            if (Recent.Count > 500) Recent.RemoveRange(500, Recent.Count - 500);
            return Save();
        }

        internal bool IsFavorite(string path, string type) =>
            Favorites.Any(e => Match.Equals(e.Path, path) && Match.Equals(e.TypeName, type));

        internal bool SetFavorite(string path, string type, bool favorite)
        {
            var entry = new Entry { Path = path, TypeName = type };
            if (!Valid(entry)) return false;
            if (IsFavorite(path, type) == favorite) return true;
            var original = Favorites.ToList();
            if (favorite) Favorites.Add(entry);
            else Favorites.RemoveAll(e => Match.Equals(e.Path, path) && Match.Equals(e.TypeName, type));
            if (Save()) return true;
            Favorites = original;
            return false;
        }

        private bool Save()
        {
            if (_file == null) return false;
            string temp = _file + "." + Guid.NewGuid().ToString("N") + ".tmp";
            try
            {
                Directory.CreateDirectory(Path.GetDirectoryName(_file));
                File.WriteAllText(temp, JsonConvert.SerializeObject(this));
                if (File.Exists(_file)) File.Replace(temp, _file, null);
                else File.Move(temp, _file);
                return true;
            }
            catch (Exception ex)
            {
                System.Diagnostics.Debug.WriteLine(ex);
                try { File.Delete(temp); } catch { }
                return false;
            }
        }
    }
}
