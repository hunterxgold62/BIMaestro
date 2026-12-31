using System;
using System.IO;
using System.Windows.Media;
using System.Windows.Media.Imaging;

namespace Famille
{
    public class PreviewImageOptions
    {
        public int FinalSquarePixelSize { get; set; } = 512;
        public bool PostProcessToSquareNoScale { get; set; } = true;

        public bool TransparentBackground { get; set; } = false;

        public int BackgroundSampleSize { get; set; } = 24;
        public byte BackgroundTolerance { get; set; } = 8;
        public double CropMarginFactor { get; set; } = 0.04;

        public bool MakeBackgroundTransparent { get; set; } = true;
        public byte BackgroundTransparencyTolerance { get; set; } = 5;
        public bool PreserveSemiTransparentPixels { get; set; } = true;
    }

    internal static class PreviewImageProcessor
    {
        internal static void Process(string pngPath, PreviewImageOptions req) => ProcessChecked(pngPath, req);

        internal static string ProcessChecked(string pngPath, PreviewImageOptions req) =>
            ProcessCore(pngPath, req, false);

        internal static string ProcessDetailChecked(string pngPath, PreviewImageOptions req) =>
            ProcessCore(pngPath, req, true);

        internal static string ProcessPairChecked(string lightPath, string darkPath, PreviewImageOptions req) =>
            ProcessCore(lightPath, req, false, darkPath);

        private static string ProcessCore(string pngPath, PreviewImageOptions req, bool detail, string darkPath = null)
        {
            // Chaque passe est décodée une fois. Seul le résultat final est publié.
            var source = LoadPngAsBgra32(pngPath) ?? throw new FileNotFoundException(pngPath);
            int w = source.PixelWidth, h = source.PixelHeight;
            var pixels = new byte[checked(w * h * 4)];
            source.CopyPixels(pixels, w * 4, 0);

            // Un symbole rectangulaire exporté bord à bord peut avoir trois
            // coins noirs. Le noir est ici de l'encre, pas le fond à effacer.
            bool Ink(int i) => pixels[i + 3] >= 250 && pixels[i] < 64 &&
                pixels[i + 1] < 64 && pixels[i + 2] < 64;
            bool keepFrame = detail && ((Ink(0) ? 1 : 0) + (Ink(4 * (w - 1)) ? 1 : 0) +
                (Ink(4 * (h - 1) * w) ? 1 : 0) + (Ink(pixels.Length - 4) ? 1 : 0)) >= 3;
            bool recovered = false;
            if (req.MakeBackgroundTransparent && darkPath != null)
            {
                var dark = LoadPngAsBgra32(darkPath);
                if (dark?.PixelWidth == w && dark.PixelHeight == h)
                {
                    var second = new byte[pixels.Length];
                    dark.CopyPixels(second, w * 4, 0);
                    recovered = PreviewBackground.RecoverAlpha(pixels, second);
                }
            }
            if (req.MakeBackgroundTransparent && !keepFrame && !recovered)
                PreviewBackground.ClearOutside(pixels, w, h, req.BackgroundTransparencyTolerance,
                    req.PreserveSemiTransparentPixels);

            if (req.PostProcessToSquareNoScale)
            {
                var bg = EstimateBackgroundFromCorners(pixels, w, h, w * 4, Math.Max(2, req.BackgroundSampleSize));
                var frame = new PreviewFraming(w, h);
                CollectContent(pixels, w, h, keepFrame || recovered ? default : bg, req.BackgroundTolerance, frame);
                if (!frame.Fit(req.CropMarginFactor))
                    throw new InvalidDataException("Aucune géométrie visible. Image existante conservée.");

                bool transparent = req.TransparentBackground || req.MakeBackgroundTransparent;
                int side = frame.Side;
                if (transparent && req.FinalSquarePixelSize > 0 && side > req.FinalSquarePixelSize)
                {
                    // Une échelle verticale peut faire plusieurs milliers de pixels
                    // de haut. Ne pas allouer le grand carré transparent intermédiaire.
                    pixels = PreviewResampler.Downscale(pixels, side, req.FinalSquarePixelSize, frame, w);
                    w = h = req.FinalSquarePixelSize;
                }
                else
                {
                    var square = new byte[checked(side * side * 4)];
                    if (!transparent)
                        for (int i = 0; i < square.Length; i += 4)
                        {
                            square[i] = bg.B;
                            square[i + 1] = bg.G;
                            square[i + 2] = bg.R;
                            square[i + 3] = 255;
                        }
                    int offset = (frame.Y * side + frame.X) * 4;
                    for (int row = 0; row < frame.Height; row++)
                        Buffer.BlockCopy(pixels, ((frame.Top + row) * w + frame.Left) * 4, square,
                            offset + row * side * 4, frame.Width * 4);

                    pixels = square;
                    w = h = side;
                }
            }

            if (w == h && req.FinalSquarePixelSize > 0 && w > req.FinalSquarePixelSize)
            {
                pixels = PreviewResampler.Downscale(pixels, w, req.FinalSquarePixelSize);
                w = h = req.FinalSquarePixelSize;
            }
            SaveBitmapSourceAsPng(BitmapSource.Create(w, h, 96, 96, PixelFormats.Bgra32, null, pixels, w * 4), pngPath);
            return Inspect(pixels, w, h);
        }

        // Mesure sur le PNG final, hors fond transparent. Ne pas pénaliser une
        // géométrie fine (échelle, tuyau) sur la seule base de sa surface.
        internal static string Inspect(byte[] pixels, int width, int height)
        {
            int visible = 0, dark = 0, border = 0, low = 255, high = 0;
            int x0 = width, y0 = height, x1 = -1, y1 = -1;
            for (int y = 0; y < height; y++)
            for (int x = 0; x < width; x++)
            {
                int i = (y * width + x) * 4;
                if (pixels[i + 3] < 128) continue;
                visible++;
                int luma = (11 * pixels[i] + 59 * pixels[i + 1] + 30 * pixels[i + 2]) / 100;
                if (luma < 24) dark++;
                low = Math.Min(low, luma);
                high = Math.Max(high, luma);
                if (x == 0 || y == 0 || x == width - 1 || y == height - 1) border++;
                x0 = Math.Min(x0, x); x1 = Math.Max(x1, x);
                y0 = Math.Min(y0, y); y1 = Math.Max(y1, y);
            }
            if (visible < 16 || Math.Max(x1 - x0 + 1, y1 - y0 + 1) < Math.Max(width, height) / 5)
                return "empty";
            if (dark > visible * 0.75) return "dark";
            if (border > (width + height) / 8) return "cropped";
            if (high - low < 6 && low >= 246) return "white";
            return null;
        }

        private struct Rgba { public byte R, G, B, A; }

        private static Rgba EstimateBackgroundFromCorners(byte[] px, int w, int h, int stride, int sample)
        {
            long r = 0, g = 0, b = 0, a = 0;
            long count = 0;

            void Accum(int startX, int startY)
            {
                int endX = Math.Min(w, startX + sample);
                int endY = Math.Min(h, startY + sample);

                for (int y = startY; y < endY; y++)
                {
                    int row = y * stride;
                    for (int x = startX; x < endX; x++)
                    {
                        int i = row + x * 4;
                        b += px[i + 0];
                        g += px[i + 1];
                        r += px[i + 2];
                        a += px[i + 3];
                        count++;
                    }
                }
            }

            Accum(0, 0);
            Accum(Math.Max(0, w - sample), 0);
            Accum(0, Math.Max(0, h - sample));
            Accum(Math.Max(0, w - sample), Math.Max(0, h - sample));

            if (count <= 0) return new Rgba { R = 255, G = 255, B = 255, A = 255 };

            return new Rgba
            {
                R = (byte)(r / count),
                G = (byte)(g / count),
                B = (byte)(b / count),
                A = (byte)(a / count)
            };
        }

        private static void CollectContent(byte[] px, int w, int h, Rgba bg, byte tol, PreviewFraming frame)
        {
            int stride = w * 4;
            const byte alphaBgThreshold = 8;

            for (int y = 0; y < h; y++)
            {
                int row = y * stride;
                for (int x = 0; x < w; x++)
                {
                    int i = row + x * 4;
                    byte b = px[i + 0];
                    byte g = px[i + 1];
                    byte r = px[i + 2];
                    byte a = px[i + 3];

                    bool isBg =
                        a <= alphaBgThreshold ||
                        (bg.A > alphaBgThreshold && Math.Abs(r - bg.R) <= tol &&
                         Math.Abs(g - bg.G) <= tol &&
                         Math.Abs(b - bg.B) <= tol);

                    if (!isBg) frame.Include(x, y);
                }
            }
        }

        // ==========================================================
        // Bitmap IO
        // ==========================================================
        private static BitmapSource LoadPngAsBgra32(string path)
        {
            if (!File.Exists(path)) return null;

            BitmapSource frame;
            using (var fs = new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.ReadWrite))
            {
                var decoder = new PngBitmapDecoder(fs, BitmapCreateOptions.PreservePixelFormat, BitmapCacheOption.OnLoad);
                frame = decoder.Frames[0];
            }

            return new FormatConvertedBitmap(frame, PixelFormats.Bgra32, null, 0);
        }

        private static void SaveBitmapSourceAsPng(BitmapSource source, string path)
        {
            var tmp = path + ".tmp";
            using (var outFs = new FileStream(tmp, FileMode.Create, FileAccess.Write, FileShare.ReadWrite))
            {
                var encoder = new PngBitmapEncoder();
                encoder.Frames.Add(BitmapFrame.Create(source));
                encoder.Save(outFs);
            }

            MoveOrReplace(tmp, path);
        }

        internal static void MoveOrReplace(string source, string target)
        {
            if (string.Equals(Path.GetFullPath(source), Path.GetFullPath(target), StringComparison.OrdinalIgnoreCase))
                return;
            if (File.Exists(target)) File.Replace(source, target, null);
            else File.Move(source, target);
        }
    }
}
