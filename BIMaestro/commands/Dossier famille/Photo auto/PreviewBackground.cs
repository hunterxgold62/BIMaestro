using System;
using System.Collections.Generic;

namespace Famille
{
    internal static class PreviewBackground
    {
        // Deux exports de la même vue. Le premier est composé sur du blanc,
        // le second sur du noir. Leur différence donne la part du fond visible.
        // On conserve ainsi les vitres, les couleurs des matériaux et les vides
        // fermés sans attribuer une couleur spéciale à la transparence.
        internal static bool RecoverAlpha(byte[] light, byte[] dark)
        {
            if (light == null || dark == null || light.Length != dark.Length || light.Length % 4 != 0)
                return false;

            // Une vue peut refuser le changement de fond. Dans ce cas, laisser
            // le premier export intact pour le détourage classique par les bords.
            bool hasBackground = false;
            for (int i = 0; i < light.Length; i += 4)
            {
                if (light[i] >= 253 && light[i + 1] >= 253 && light[i + 2] >= 253 &&
                    dark[i] <= 2 && dark[i + 1] <= 2 && dark[i + 2] <= 2)
                {
                    hasBackground = true;
                    break;
                }
            }
            if (!hasBackground) return false;

            for (int i = 0; i < light.Length; i += 4)
            {
                int db = light[i] - dark[i], dg = light[i + 1] - dark[i + 1], dr = light[i + 2] - dark[i + 2];
                // Le canal le moins transmis borne la transparence pour un
                // vitrage teinté. Les composantes restent dans le gamut du PNG.
                int transmitted = Math.Min(db, Math.Min(dg, dr));
                if (transmitted <= 0) continue;
                int alpha = 255 - transmitted;
                light[i + 3] = (byte)alpha;
                if (alpha == 0) continue;
                for (int c = i; c < i + 3; c++)
                    light[c] = (byte)(((light[c] - transmitted) * 255 + alpha / 2) / alpha);
            }
            return true;
        }

        // Un élément peut occuper presque toute l'image. Ne jamais effacer sa couleur
        // majoritaire : détourage par propagation depuis les bords du PNG Revit.
        internal static void ClearOutside(byte[] pixels, int width, int height, byte tolerance, bool preserveSemiTransparent)
        {
            if (pixels == null || width <= 0 || height <= 0 || (long)width * height > pixels.Length / 4)
                throw new ArgumentException(nameof(pixels));

            int count = width * height;
            var corners = new[] { 0, width - 1, count - width, count - 1 };
            bool Near(int p, int q) =>
                Math.Abs(pixels[p] - pixels[q]) <= tolerance &&
                Math.Abs(pixels[p + 1] - pixels[q + 1]) <= tolerance &&
                Math.Abs(pixels[p + 2] - pixels[q + 2]) <= tolerance;

            int background = -1;
            foreach (int candidate in corners)
            {
                int matches = 0;
                foreach (int other in corners)
                    if (pixels[4 * other + 3] >= 250 && Near(4 * candidate, 4 * other))
                        matches++;
                if (matches >= 3) { background = 4 * candidate; break; }
            }
            if (background < 0) return;

            var visited = new bool[count];
            var pending = new Queue<int>();
            void Visit(int index)
            {
                if (visited[index]) return;
                visited[index] = true;
                int p = 4 * index;
                byte alpha = pixels[p + 3];
                if (alpha > 8 && ((preserveSemiTransparent && alpha < 255) || !Near(p, background)))
                    return;
                pixels[p + 3] = 0;
                pending.Enqueue(index);
            }

            for (int x = 0; x < width; x++) { Visit(x); Visit(count - width + x); }
            for (int y = 0; y < count; y += width) { Visit(y); Visit(y + width - 1); }
            while (pending.Count > 0)
            {
                int i = pending.Dequeue();
                if (i >= width) Visit(i - width);
                if (i < count - width) Visit(i + width);
                if (i % width != 0) Visit(i - 1);
                if (i % width != width - 1) Visit(i + 1);
            }
        }
    }
}
