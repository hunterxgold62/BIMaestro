using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Windows;
using System.Windows.Media;
using System.Windows.Media.Imaging;

namespace BIMaestro.Codex
{
    // Catalogue thumbnail of a family created by BIMaestro: the real Revit 3D preview exported
    // next to the RFA, with its white background made transparent and the object centred on a
    // square. Saved as <name>.png beside the RFA, where the family browser looks for it.
    // WPF imaging only: callable from Revit's thread or any background thread.
    internal static class CodexFamilyThumbnail
    {
        private const int Size = 512;
        private const byte WhiteThreshold = 238; // Background and its anti-aliased fringe.

        internal static string PathFor(string rfaPath) => Path.ChangeExtension(rfaPath, ".png");

        // Creates the thumbnail when missing. Returns its path, or null when no preview exists.
        internal static string Ensure(string rfaPath)
        {
            try
            {
                if (string.IsNullOrEmpty(rfaPath)) return null;
                string target = PathFor(rfaPath);
                if (File.Exists(target)) return target;
                string preview = FindPreview(Path.GetDirectoryName(rfaPath));
                if (preview == null) return null;
                Create(preview, target);
                return target;
            }
            catch (Exception ex) when (ex is IOException || ex is UnauthorizedAccessException || ex is NotSupportedException ||
                                       ex is ArgumentException || ex is InvalidOperationException || ex is System.Runtime.InteropServices.COMException)
            {
                return null;
            }
        }

        // The 3D "BIMaestro - Aperçu" view; the top and bottom views only as a last resort.
        private static string FindPreview(string folder)
        {
            if (folder == null || !Directory.Exists(folder)) return null;
            var files = Directory.EnumerateFiles(folder, "apercu*.png").ToList();
            return files.FirstOrDefault(f => Path.GetFileName(f).IndexOf("Aperçu", StringComparison.OrdinalIgnoreCase) >= 0)
                ?? files.FirstOrDefault(f => Path.GetFileName(f).IndexOf("Dessus", StringComparison.OrdinalIgnoreCase) < 0 &&
                                             Path.GetFileName(f).IndexOf("Dessous", StringComparison.OrdinalIgnoreCase) < 0)
                ?? files.FirstOrDefault();
        }

        internal static void Create(string previewPath, string targetPath)
        {
            BitmapSource source;
            using (var stream = File.OpenRead(previewPath))
            {
                var decoder = BitmapDecoder.Create(stream, BitmapCreateOptions.PreservePixelFormat, BitmapCacheOption.OnLoad);
                source = new FormatConvertedBitmap(decoder.Frames[0], PixelFormats.Bgra32, null, 0);
            }
            int width = source.PixelWidth, height = source.PixelHeight, stride = width * 4;
            var pixels = new byte[stride * height];
            source.CopyPixels(pixels, stride, 0);

            // Flood fill from the borders: only the background connected to the edges becomes
            // transparent, never a white face of the object surrounded by its outline.
            var background = new bool[width * height];
            var queue = new Queue<int>();
            void Seed(int x, int y)
            {
                int index = y * width + x;
                if (!background[index] && IsWhite(pixels, index * 4)) { background[index] = true; queue.Enqueue(index); }
            }
            for (int x = 0; x < width; x++) { Seed(x, 0); Seed(x, height - 1); }
            for (int y = 0; y < height; y++) { Seed(0, y); Seed(width - 1, y); }
            while (queue.Count > 0)
            {
                int index = queue.Dequeue(), x = index % width, y = index / width;
                if (x > 0) Seed(x - 1, y);
                if (x < width - 1) Seed(x + 1, y);
                if (y > 0) Seed(x, y - 1);
                if (y < height - 1) Seed(x, y + 1);
            }

            int minX = width, minY = height, maxX = -1, maxY = -1;
            for (int y = 0; y < height; y++)
                for (int x = 0; x < width; x++)
                {
                    int index = y * width + x;
                    if (background[index]) { pixels[index * 4 + 3] = 0; continue; }
                    if (x < minX) minX = x; if (x > maxX) maxX = x;
                    if (y < minY) minY = y; if (y > maxY) maxY = y;
                }
            if (maxX < 0) throw new InvalidOperationException("Aperçu vide : aucun objet visible.");

            var cleaned = BitmapSource.Create(width, height, 96, 96, PixelFormats.Bgra32, null, pixels, stride);
            var crop = new CroppedBitmap(cleaned, new Int32Rect(minX, minY, maxX - minX + 1, maxY - minY + 1));
            // No Visual here (it needs an STA thread): scale, then centre by copying pixels.
            double content = Size * 0.92;
            double scale = Math.Min(content / crop.PixelWidth, content / crop.PixelHeight);
            BitmapSource scaled = new TransformedBitmap(crop, new ScaleTransform(scale, scale));
            if (scaled.Format != PixelFormats.Bgra32) scaled = new FormatConvertedBitmap(scaled, PixelFormats.Bgra32, null, 0);
            int w = Math.Min(Size, scaled.PixelWidth), h = Math.Min(Size, scaled.PixelHeight);
            var part = new byte[w * 4 * h];
            scaled.CopyPixels(new Int32Rect(0, 0, w, h), part, w * 4, 0);
            var square = new byte[Size * 4 * Size];
            int left = (Size - w) / 2, top = (Size - h) / 2;
            for (int y = 0; y < h; y++) Buffer.BlockCopy(part, y * w * 4, square, ((top + y) * Size + left) * 4, w * 4);
            var result = BitmapSource.Create(Size, Size, 96, 96, PixelFormats.Bgra32, null, square, Size * 4);

            var encoder = new PngBitmapEncoder();
            encoder.Frames.Add(BitmapFrame.Create(result));
            string temporary = targetPath + ".tmp";
            using (var output = File.Create(temporary)) encoder.Save(output);
            if (File.Exists(targetPath)) File.Delete(targetPath);
            File.Move(temporary, targetPath);
        }

        private static bool IsWhite(byte[] pixels, int offset) =>
            pixels[offset] >= WhiteThreshold && pixels[offset + 1] >= WhiteThreshold && pixels[offset + 2] >= WhiteThreshold;
    }
}
