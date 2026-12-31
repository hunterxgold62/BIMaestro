using System;

namespace Famille
{
    internal static class PreviewResampler
    {
        private sealed class Kernel1D { public int[] Idx; public double[] W; }

        // Filtre séparable Lanczos3 : le rayon dépend du rapport de réduction.
        // On réutilise les lignes entre deux pixels de destination, sans charger
        // une seconde image complète en haute résolution. Entrée et sortie BGRA32.
        internal static byte[] Downscale(byte[] pixels, int side, int target,
            PreviewFraming frame = null, int sourceWidth = 0)
        {
            if (target <= 0 || target >= side) return pixels;
            if (frame == null) sourceWidth = side;
            int x0 = frame?.X ?? 0, y0 = frame?.Y ?? 0;
            int x1 = x0 + (frame?.Width ?? side), y1 = y0 + (frame?.Height ?? side);
            int dx = (frame?.Left ?? 0) - x0, dy = (frame?.Top ?? 0) - y0;
            double scale = (double)side / target;
            var kernels = BuildLanczosKernels(target, side, scale, 3.0);
            var stride = checked(4 * target);
            var output = new byte[checked(stride * target)];
            var rows = new double[(int)Math.Ceiling(6 * scale) + 1][];
            var sums = new double[stride];
            int lastRow = -1;

            for (int y = 0; y < target; y++)
            {
                Array.Clear(sums, 0, stride);
                var vertical = kernels[y];
                for (int j = 0; j < vertical.Idx.Length; j++)
                {
                    int sy = vertical.Idx[j];
                    if (sy < y0 || sy >= y1) continue;
                    var row = rows[sy % rows.Length] ??= new double[stride];
                    if (sy > lastRow)
                    {
                        for (int x = 0; x < target; x++)
                        {
                            var horizontal = kernels[x];
                            double b = 0, g = 0, r = 0, alpha = 0;
                            for (int k = 0; k < horizontal.Idx.Length; k++)
                            {
                                int sx = horizontal.Idx[k];
                                if (sx < x0 || sx >= x1) continue;
                                int p = ((sy + dy) * sourceWidth + sx + dx) * 4;
                                double weight = horizontal.W[k] * pixels[p + 3];
                                b += pixels[p] * weight;
                                g += pixels[p + 1] * weight;
                                r += pixels[p + 2] * weight;
                                alpha += weight;
                            }
                            row[x * 4] = b;
                            row[x * 4 + 1] = g;
                            row[x * 4 + 2] = r;
                            row[x * 4 + 3] = alpha;
                        }
                        lastRow = sy;
                    }
                    double wy = vertical.W[j];
                    for (int i = 0; i < stride; i++) sums[i] += row[i] * wy;
                }

                for (int i = 0; i < stride; i += 4)
                {
                    double alpha = sums[i + 3];
                    if (alpha < 0.5) continue;
                    int p = y * stride + i;
                    for (int c = 0; c < 3; c++) output[p + c] = (byte)ClampByte(sums[i + c] / alpha);
                    output[p + 3] = (byte)ClampByte(alpha);
                }
            }
            return output;
        }

        private static Kernel1D[] BuildLanczosKernels(int dstSize, int srcSize, double scale, double a)
        {
            var kernels = new Kernel1D[dstSize];

            for (int i = 0; i < dstSize; i++)
            {
                double center = (i + 0.5) * scale - 0.5;

                int left = (int)Math.Ceiling(center - a * scale);
                int right = (int)Math.Floor(center + a * scale);

                int len = right - left + 1;
                var idx = new int[len];
                var w = new double[len];

                double sum = 0.0;

                for (int k = 0; k < len; k++)
                {
                    int s = left + k;

                    int sc = s < 0 ? 0 : (s >= srcSize ? srcSize - 1 : s);
                    idx[k] = sc;

                    double x = (center - s) / scale;
                    double wk = Lanczos(x, a);
                    w[k] = wk;
                    sum += wk;
                }

                if (Math.Abs(sum) > 1e-12)
                {
                    for (int k = 0; k < len; k++)
                        w[k] /= sum;
                }

                kernels[i] = new Kernel1D { Idx = idx, W = w };
            }

            return kernels;
        }

        private static double Lanczos(double x, double a)
        {
            double ax = Math.Abs(x);
            if (ax < 1e-12) return 1.0;
            if (ax >= a) return 0.0;
            return Sinc(x) * Sinc(x / a);
        }

        private static double Sinc(double x)
        {
            double pix = Math.PI * x;
            return Math.Sin(pix) / pix;
        }

        private static int ClampByte(double v)
        {
            int iv = (int)Math.Round(v);
            if (iv < 0) return 0;
            if (iv > 255) return 255;
            return iv;
        }
    }
}
