using System;
using System.IO;
using System.Security.Cryptography;
using System.Text;
using System.Windows.Media.Imaging;

namespace Famille
{
    public static class ThumbnailCache
    {
        public static string GetCachePath(string cacheFolder, string familyPath, int size)
        {
            Directory.CreateDirectory(cacheFolder);
            using var sha1 = SHA1.Create();
            var file = new FileInfo(familyPath);
            var key = $"v2|{file.FullName}|{size}|{file.LastWriteTimeUtc.Ticks}|{(file.Exists ? file.Length : 0)}";
            var hash = sha1.ComputeHash(Encoding.UTF8.GetBytes(key));
            var name = BitConverter.ToString(hash).Replace("-", "").ToLowerInvariant();
            return Path.Combine(cacheFolder, name + ".png");
        }

        public static bool TryGet(string cacheFolder, string familyPath, int size, out string pngPath)
        {
            pngPath = null;
            try
            {
                if (!File.Exists(familyPath)) return false;
                pngPath = GetCachePath(cacheFolder, familyPath, size);
                return File.Exists(pngPath);
            }
            catch (Exception ex) when (ex is IOException || ex is UnauthorizedAccessException || ex is ArgumentException)
            {
                return false;
            }
        }

        public static string Save(string cacheFolder, string familyPath, int size, BitmapSource bmp)
        {
            var path = GetCachePath(cacheFolder, familyPath, size);
            var enc = new PngBitmapEncoder();
            enc.Frames.Add(BitmapFrame.Create(bmp));
            var temp = path + "." + Guid.NewGuid().ToString("N") + ".tmp";
            try
            {
                using (var fs = File.Create(temp)) enc.Save(fs);
                if (File.Exists(path)) File.Replace(temp, path, null);
                else File.Move(temp, path);
            }
            finally
            {
                if (File.Exists(temp)) File.Delete(temp);
            }
            return path;
        }
    }
}
