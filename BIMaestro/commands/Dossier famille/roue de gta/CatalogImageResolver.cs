using System;
using System.IO;

namespace Famille
{
    public static class CatalogImageResolver
    {
        private static string _familiesRoot;
        private static string _imagesRoot;

        public static void Initialize(string familiesRoot, string imagesRoot)
        {
            _familiesRoot = familiesRoot ?? string.Empty;
            _imagesRoot = string.IsNullOrWhiteSpace(imagesRoot) ? _familiesRoot : imagesRoot;
        }

        public static string Resolve(string familiesRoot, string imagesRoot, string familyPath)
        {
            if (string.IsNullOrWhiteSpace(familyPath) || !File.Exists(familyPath))
                return null;

            if ((string.IsNullOrWhiteSpace(familiesRoot) && string.IsNullOrWhiteSpace(_familiesRoot)) ||
                (string.IsNullOrWhiteSpace(imagesRoot) && string.IsNullOrWhiteSpace(_imagesRoot)))
                EnsureRoots();

            return ImageResolver.Resolve(
                string.IsNullOrWhiteSpace(familiesRoot) ? _familiesRoot : familiesRoot,
                string.IsNullOrWhiteSpace(imagesRoot) ? _imagesRoot : imagesRoot,
                familyPath);
        }

        private static void EnsureRoots()
        {
            try
            {
                var file = Path.Combine(global::BIMaestro.Storage.PreferenceStorage.Folder("Navigateur de Familles"), "CheminsFamille.json");

                if (!File.Exists(file)) return;

                var json = File.ReadAllText(file);
                var cfg = Newtonsoft.Json.JsonConvert.DeserializeObject<FolderSettings>(json);
                if (cfg == null) return;

                _familiesRoot = cfg.FamiliesFolder ?? _familiesRoot ?? string.Empty;
                _imagesRoot = string.IsNullOrWhiteSpace(cfg.ImagesFolder) ? _familiesRoot : cfg.ImagesFolder;
            }
            catch { /* silencieux */ }
        }

        private class FolderSettings
        {
            public string FamiliesFolder { get; set; }
            public string ImagesFolder { get; set; }
        }
    }
}
