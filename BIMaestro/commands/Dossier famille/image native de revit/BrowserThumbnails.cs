using System;
using System.Collections.Generic;
using System.IO;
using System.Threading.Tasks;
using System.Windows.Media.Imaging;

namespace Famille
{
    // One instance per window. Items currently on screen keep their own frozen image.
    internal sealed class BrowserThumbnails
    {
        private readonly Dictionary<string, BitmapSource> _images = new(StringComparer.OrdinalIgnoreCase);
        private readonly Queue<string> _keys = new();
        private const int Capacity = 80;

        internal void Clear()
        {
            lock (_images)
            {
                _images.Clear();
                _keys.Clear();
            }
        }

        internal async Task<(BitmapSource Image, bool FromCatalog)> LoadAsync(
            string family, string familiesRoot, string imagesRoot, string cacheFolder,
            int size, bool useRevit, bool useShell, bool catalogOnly)
        {
            foreach (string file in ImageResolver.Candidates(familiesRoot, imagesRoot, family))
            {
                var image = LoadFile(file, size);
                if (image != null) return (image, true);
            }
            if (catalogOnly || (!useShell && !useRevit)) return (null, false);

            if (ThumbnailCache.TryGet(cacheFolder, family, size, out var cached))
            {
                var image = LoadFile(cached, size);
                if (image != null) return (image, false);
            }

            BitmapSource fallback = null;
            if (useRevit)
                fallback = await FamilyThumbnailProvider.RequestFromFamilyFileAsync(family, size).ConfigureAwait(false);
            if (fallback == null && useShell)
            {
                // Le lecteur local est borné et ne passe ni par Revit ni par un serveur COM.
                var bytes = BIMaestro.Home.HomeEmbeddedPreview.TryReadPng(family);
                if (bytes != null)
                {
                    using var stream = new MemoryStream(bytes, false);
                    fallback = Decode(stream, size);
                }
                if (fallback == null) ShellThumbnailProvider.TryGetThumbnail(family, size, out fallback);
            }
            if (fallback != null)
            {
                try { ThumbnailCache.Save(cacheFolder, family, size, fallback); }
                catch { /* Un cache indisponible ne doit pas masquer une image lisible. */ }
            }
            return (fallback, false);
        }

        private BitmapSource LoadFile(string file, int size)
        {
            try
            {
                var info = new FileInfo(file);
                var key = $"{info.FullName}|{info.LastWriteTimeUtc.Ticks}|{info.Length}|{size}";
                lock (_images)
                    if (_images.TryGetValue(key, out var cached)) return cached;

                using var stream = new FileStream(file, FileMode.Open, FileAccess.Read,
                    FileShare.ReadWrite | FileShare.Delete);
                var image = Decode(stream, size);
                if (image == null) return null;
                lock (_images)
                {
                    if (!_images.ContainsKey(key))
                    {
                        if (_keys.Count >= Capacity) _images.Remove(_keys.Dequeue());
                        _keys.Enqueue(key);
                        _images.Add(key, image);
                    }
                }
                return image;
            }
            catch (Exception ex) when (ex is IOException || ex is UnauthorizedAccessException || ex is ArgumentException)
            {
                return null;
            }
        }

        private static BitmapSource Decode(Stream stream, int size)
        {
            try
            {
                // Mesurer avant de réduire. Éviter tout agrandissement artificiel, en
                // particulier pour les petites images et les familles en format portrait.
                var frame = BitmapDecoder.Create(stream, BitmapCreateOptions.DelayCreation,
                    BitmapCacheOption.None).Frames[0];
                int width = frame.PixelWidth, height = frame.PixelHeight;
                stream.Position = 0;
                var image = new BitmapImage();
                image.BeginInit();
                image.CacheOption = BitmapCacheOption.OnLoad;
                image.StreamSource = stream;
                if (Math.Max(width, height) > size)
                {
                    if (width >= height) image.DecodePixelWidth = size;
                    else image.DecodePixelHeight = size;
                }
                image.EndInit();
                image.Freeze();
                return image;
            }
            catch { return null; } // PNG incomplet ou JPG endommagé : essayer le suivant.
        }
    }
}
