using System;
using System.IO;
using System.Text;
using System.Windows.Media;
using System.Windows.Media.Imaging;
using Famille;

// Décode les fichiers en lecture seule. Pas de session Revit ni de bibliothèque externe.
// Les chemins UTF-8 sont fournis sur l'entrée standard (un par ligne).
internal static class MeasurePreviews
{
    [STAThread]
    private static void Main()
    {
        Console.InputEncoding = new UTF8Encoding(false);
        string file;
        while ((file = Console.ReadLine()) != null)
        {
            try { Console.WriteLine(Measure(file)); }
            catch (Exception ex) { Console.WriteLine("!" + ex.GetType().Name); }
        }
    }

    private static string Measure(string file)
    {
        using var stream = File.OpenRead(file);
        var source = BitmapFrame.Create(stream, BitmapCreateOptions.PreservePixelFormat, BitmapCacheOption.OnDemand);
        int width = source.PixelWidth, height = source.PixelHeight;
        if ((long)width * height > 24000000) throw new InvalidDataException();
        var pixels = new byte[checked(width * height * 4)];
        new FormatConvertedBitmap(source, PixelFormats.Bgra32, null, 0).CopyPixels(pixels, width * 4, 0);
        // Les PNG déjà transparents gardent leur alpha. Pour un fond opaque,
        // seules les zones reliées aux bords peuvent être considérées comme fond.
        PreviewBackground.ClearOutside(pixels, width, height, 5, true);
        int x0 = width, y0 = height, x1 = -1, y1 = -1;
        int n = 0, dark = 0, edge = 0;
        long sx = 0, sy = 0;
        double sum = 0, squares = 0;
        int Luma(int i) => (11 * pixels[i] + 59 * pixels[i + 1] + 30 * pixels[i + 2]) / 100;
        for (int y = 0; y < height; y++)
        for (int x = 0; x < width; x++)
        {
            int i = (y * width + x) * 4;
            if (pixels[i + 3] < 128) continue;
            x0 = Math.Min(x0, x); x1 = Math.Max(x1, x);
            y0 = Math.Min(y0, y); y1 = Math.Max(y1, y);
            n++; sx += x; sy += y;
            int value = Luma(i);
            if (value < 24) dark++;
            if (x == 0 || y == 0 || x == width - 1 || y == height - 1) edge++;
            sum += value;
            squares += value * value;
        }
        if (n == 0) return "!empty";
        const int grid = 96;
        int span = Math.Max(x1 - x0 + 1, y1 - y0 + 1);
        var mask = new byte[grid * grid];
        for (int j = 0; j < grid; j++)
        for (int i = 0; i < grid; i++)
        {
            int x = (int)Math.Floor((x0 + x1 + 1) * .5 + ((i + .5) / grid - .5) * span);
            int y = (int)Math.Floor((y0 + y1 + 1) * .5 + ((j + .5) / grid - .5) * span);
            if (x < 0 || y < 0 || x >= width || y >= height) continue;
            int offset = (y * width + x) * 4;
            if (pixels[offset + 3] >= 128) mask[j * grid + i] = (byte)Math.Max(1, Luma(offset));
        }
        int Round(double v) => (int)Math.Round(v);
        var values = new[] { width, height, Round(1000d * span / Math.Max(width, height)),
            Round(1000d * dark / n), Round(Math.Sqrt(Math.Max(0, squares / n - sum * sum / n / n))),
            Round(1000 * ((sx / (double)n + .5) / width - .5)),
            Round(1000 * ((sy / (double)n + .5) / height - .5)), edge,
            Round(1000d * n / span / span) };
        return string.Join(",", values) + "," + Convert.ToBase64String(mask);
    }
}
