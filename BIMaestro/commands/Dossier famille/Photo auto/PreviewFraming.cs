using System;

namespace Famille
{
    // Rectangle de contenu et position dans la vignette carrée. Les projections
    // coûtent une ligne et une colonne, même sur une grande vue de famille.
    internal sealed class PreviewFraming
    {
        private readonly int[] _x, _y;
        private int _count;
        internal int Left { get; private set; }
        internal int Top { get; private set; }
        internal int Width { get; private set; }
        internal int Height { get; private set; }
        internal int Side { get; private set; }
        internal int X { get; private set; }
        internal int Y { get; private set; }

        internal PreviewFraming(int width, int height)
        {
            _x = new int[width];
            _y = new int[height];
        }

        internal void Include(int x, int y)
        {
            _x[x]++;
            _y[y]++;
            _count++;
        }

        internal bool Fit(double margin)
        {
            if (_count == 0) return false;
            // Une poussière de quelques pixels très loin du modèle peut diviser
            // sa taille par deux. Garder les accessoires et les traits isolés.
            int noise = Math.Min(8, _count / 20000);
            Left = Limit(_x, 1, noise);
            Top = Limit(_y, 1, noise);
            Width = Limit(_x, -1, noise) - Left + 1;
            Height = Limit(_y, -1, noise) - Top + 1;
            int span = Math.Max(Width, Height);
            // Plus la silhouette remplit le carré, plus elle demande d'espace.
            double density = _count / ((double)span * span);
            double factor = Math.Max(.65, Math.Min(2.1, .45 + density * 1.8));
            int pad = Math.Max(1, (int)Math.Round(span * Math.Min(.30, Math.Max(0, margin) * factor)));
            Side = span + 2 * pad;
            X = Offset(_x, Left, Width, pad);
            Y = Offset(_y, Top, Height, pad);
            return true;
        }

        private static int Limit(int[] projection, int step, int noise)
        {
            int i = step == 1 ? 0 : projection.Length - 1;
            while (projection[i] == 0) i += step;
            int edge = i;
            // Ne rogner qu'après une vraie coupure, jamais un prolongement fin.
            int gap = Math.Max(12, projection.Length / 20);
            while ((noise -= projection[i]) >= 0)
            {
                int prev = i;
                do { i += step; } while (projection[i] == 0);
                if (Math.Abs(i - prev) > gap) edge = i;
            }
            return edge;
        }

        private int Offset(int[] projection, int first, int length, int pad)
        {
            long sum = 0, mass = 0;
            for (int i = 0; i < length; i++)
            {
                int n = projection[first + i];
                sum += (long)i * n;
                mass += n;
            }
            // Corriger un quart du décalage visuel. Garder au moins la moitié
            // de la marge et ne jamais déplacer le dessin de plus de 3 %.
            double shift = ((length - 1) * .5 - (double)sum / mass) * .25;
            double room = (Side - length) * .5;
            double bound = Math.Min(Side * .03, room - Math.Ceiling(pad * .5));
            return (int)Math.Round(room + Math.Max(-bound, Math.Min(bound, shift)));
        }
    }
}
