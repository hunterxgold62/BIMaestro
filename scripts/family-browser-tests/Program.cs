using Famille;
using System;
using System.Globalization;
using System.IO;
using System.Linq;
using System.Text;
using System.Threading;
using System.Windows.Media;
using System.Windows.Media.Imaging;

internal static class Program
{
    // L'exécutable est compilé et lancé dans un répertoire temporaire unique par run.cjs.
    private static readonly string Root = Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "fixtures-" + Guid.NewGuid().ToString("N"));
    private static int _checks;

    [STAThread]
    private static int Main()
    {
        try
        {
            CultureInfo.CurrentCulture = CultureInfo.GetCultureInfo("fr-FR");
            DiagnosticTests.Run(Root, Check);
            Library();
            Catalogs();
            Images();
            Cache();
            Background();
            Reduction();
            Framing();
            DetailSymbol();
            Glass();
            Pipeline();
            PreviewRefreshTests.Run(Root, Check);
            AutoPreviewQueueTests.Run(Root, Check);
            SchedulingTests.Run(Root, Check);
            Console.WriteLine("OK - {0} checks", _checks);
            return 0;
        }
        catch (Exception ex)
        {
            Console.Error.WriteLine(ex);
            return 1;
        }
    }

    private static void Check(bool success, string message)
    {
        if (!success) throw new InvalidOperationException(message);
        _checks++;
    }

    private static string Fixture(string folder, string name)
    {
        Directory.CreateDirectory(folder);
        string file = Path.Combine(folder, name);
        File.WriteAllText(file, "fixture");
        return file;
    }

    private static void Library()
    {
        string root = Path.Combine(Root, "Bibliothèque");
        string sub = Path.Combine(root, "Assemblages.0001");
        string top = Fixture(root, "Chaise 2025.RFA");
        foreach (string name in new[] { "A.001.rfa", "A.12345.rfa", "A.0001.v2.rfa", "Évier.rfa" })
            Fixture(sub, name);
        foreach (string name in new[] { "Ancien.0001.rfa", "A.9876.RFA", "A.0001.rfa.bak", "A.rfax",
                                        "~$Travail.rfa", "._Fichier.rfa", "Évier.txt" })
            Check(!FamilyLibraryFiles.IsCandidate(Fixture(sub, name)), name);
        Check(!FamilyLibraryFiles.IsCandidate(null), "Chemin null");
        Check(FamilyLibraryFiles.Enumerate(root, SearchOption.TopDirectoryOnly).SequenceEqual(new[] { top }),
              "Lecture du premier niveau");
        var paths = FamilyLibraryFiles.Enumerate(root).ToList();
        Check(paths.Count == 5 && paths[0] == top, "Cinq familles, priorité à la racine");
        Check(!FamilyLibraryFiles.Enumerate(root, cancellationToken: new CancellationToken(true)).Any(),
              "Arrêt du parcours annulé");
        bool error = false;
        Check(!FamilyLibraryFiles.Enumerate(Path.Combine(root, "absent"), onError: _ => error = true).Any() &&
              error, "Dossier manquant signalé");
        Fixture(root, "CHAISE 2025.TXT");
        Fixture(root, "Chaise 2025.rfa.search.json");
        Fixture(root, "A.001.txt"); // Même nom que dans la branche, mais au mauvais niveau.
        Fixture(sub, "A.12345.RFA.SEARCH.JSON");
        Fixture(sub, "Ancien.0001.txt");
        var scan = FamilyLibraryFiles.Scan(root, SearchOption.AllDirectories, CancellationToken.None,
            onError: null, includeSidecars: true).ToArray();
        Check(scan.Length == paths.Count && scan.All(f => paths.Contains(f.Path)),
              "La découverte des catalogues ne réintroduit pas les sauvegardes");
        Check(scan[0].Path == top && scan[0].HasCatalog && scan[0].HasSearch,
              "Catalogue TXT et mots-clés JSON indépendants de la casse");
        Check(scan.Count(f => f.HasCatalog) == 2 && scan.Single(f => f.Path.EndsWith("Évier.rfa")).HasCatalog,
              "Correspondance du TXT dans le même dossier uniquement");
        Check(scan.Count(f => f.HasSearch) == 2 && scan.Single(f => f.Path.EndsWith("A.12345.rfa")).HasSearch,
              "Fichier de recherche sans catalogue");
        Check(FamilyLibraryFiles.Scan(root, SearchOption.TopDirectoryOnly, CancellationToken.None, null, true)
                                 .Single().HasCatalog, "Scan limité au dossier avec catalogue");
        Check(!FamilyLibraryFiles.Scan(root, SearchOption.AllDirectories, new CancellationToken(true), null, true)
                                  .Any(), "Annulation avant la lecture des catalogues");
        var index = new FamilyFolderIndex(root);
        paths.ForEach(index.Add);
        Check(index.Count(root + "\\") == 5 && index.Count(sub) == 4, "Comptage des dossiers");
        Check(index.PreviewPaths(root).SequenceEqual(paths.Take(4)), "Quatre vignettes dans l'ordre de parcours");
        Check(index.PreviewPaths(sub).Count == 4 && !index.PreviewPaths(sub).Contains(top),
              "Aperçus limités à leur branche");
    }

    private static void Catalogs()
    {
        string family = Fixture(Path.Combine(Root, "Catalogue"), "Vanne.v2.rfa");
        string txt = Path.ChangeExtension(family, ".txt");
        Check(FamilyTypeCatalog.Read(family).Types.Count == 0, "RFA autonome");
        File.WriteAllText(txt, "Note du fabricant");
        Check(FamilyTypeCatalog.Read(family).Types.Count == 0, "TXT homonyme sans catalogue");

        foreach (var (separator, encoding) in new[] {
            (',', (Encoding)new UTF8Encoding(false)), (';', Encoding.Unicode),
            ('\t', Encoding.GetEncoding(1252)), ('|', Encoding.UTF8)
        })
        {
            string type = "Évier" + separator + "double";
            string data = $"\r\n{separator}Longueur##LENGTH##MILLIMETERS\r\n\"{type}\"{separator}800\r\n";
            File.WriteAllText(txt, data, encoding);
            var catalog = FamilyTypeCatalog.Read(family);
            Check(catalog.Headers.Length == 2 && catalog.Types.Single().SequenceEqual(new[] { type, "800" }),
                  "Encodage et séparateur " + encoding.WebName);
            Check(FamilyTypeCatalog.ReadNames(family).SequenceEqual(new[] { type }),
                  "Noms pour l'index " + encoding.WebName);
        }

        string header = ",Largeur##LENGTH##INCHES\r\n";
        File.WriteAllText(txt, header + "48\"\" x 60\"\",48\r\nA,1\r\na,1\r\nB,2\r\nB,3\r\n,4\r\nincomplet\r\n");
        var parsed = FamilyTypeCatalog.Read(family);
        Check(parsed.Types.Select(r => r[0]).SequenceEqual(new[] { "48\" x 60\"", "A", "B" }),
              "Pouces et dédoublonnage des noms");
        Check(!parsed.IsAmbiguous("A") && parsed.IsAmbiguous("b"), "Doublons de dimensions différentes");
        Check(parsed.DisplayValues(parsed.Types[2])[1] == "2 / 3" && parsed.Types[2][1] == "2",
              "Conflit explicite sans modification des valeurs du fichier");
        Check(parsed.InvalidRows == 2, "Type vide et ligne sans séparateur");
        foreach (string invalid in new[] { header + ",42", ",Longueur##LENGTH\r\nA,50" })
        {
            File.WriteAllText(txt, invalid);
            try { FamilyTypeCatalog.Read(family); }
            catch (InvalidDataException) { _checks++; continue; }
            throw new InvalidOperationException("Catalogue invalide accepté");
        }
    }

    private static void Images()
    {
        string root = Path.Combine(Root, "Familles");
        string images = Path.Combine(Root, "Images");
        string sub = Path.Combine(root, "Métal #1");
        string family = Fixture(sub, "Armoire.v2.rfa");
        string flat = Fixture(images, "Armoire.v2.png");
        string nearby = Fixture(sub, "Armoire.v2.jpg");
        string mirrored = Fixture(Path.Combine(images, "Métal #1"), "Armoire.v2.jpeg");

        Check(ImageResolver.Candidates(root, images, family).SequenceEqual(new[] { mirrored, nearby, flat }),
              "Miroir et voisin prioritaires sur le PNG à plat");
        Check(ImageResolver.Candidates(root, root, family).SequenceEqual(new[] { nearby }),
              "Racines identiques sans doublons");
        Check(ImageResolver.Resolve(root, Path.Combine(Root, "Vide"), family) == nearby,
              "Changement de racine des images");
        var snapshot = new ImageResolver.IndexSnapshot(CancellationToken.None);
        Check(snapshot.HasImage(root, images, family), "Détection du JPEG pendant l'indexation");
        string external = Fixture(root + "-autre", Path.GetFileName(family));
        Check(ImageResolver.Resolve(root, images, external) == null, "Homonyme extérieur au catalogue");
        File.Delete(mirrored);
        Check(ImageResolver.Resolve(root, images, family) == nearby, "Image supprimée");
        File.Delete(nearby);
        Check(ImageResolver.Resolve(root, images, family) == flat, "Compatibilité des catalogues à plat");
        File.Delete(flat);
        Check(ImageResolver.Resolve(root, images, family) == null, "Absence d'image");
        Check(!new ImageResolver.IndexSnapshot(CancellationToken.None).HasImage(root, images, family),
              "Nouvel index sans cache périmé");
        Fixture(Path.GetDirectoryName(mirrored), Path.GetFileName(mirrored));
        Check(ImageResolver.Resolve(root, images, family) == mirrored, "Image ajoutée après une absence");
    }

    private static void Cache()
    {
        string folder = Path.Combine(Root, "Cache");
        string family = Fixture(folder, "A.rfa");
        var bitmap = BitmapSource.Create(2, 2, 96, 96, PixelFormats.Bgra32, null,
            Enumerable.Repeat((byte)255, 16).ToArray(), 8);
        var stamp = new DateTime(2020, 1, 1, 0, 0, 0, DateTimeKind.Utc);
        File.SetLastWriteTimeUtc(family, stamp);
        string file = ThumbnailCache.Save(folder, family, 256, bitmap);
        Check(ThumbnailCache.TryGet(folder, family, 256, out string path) && file == path, "Lecture du cache");
        Check(!ThumbnailCache.TryGet(folder, family, 512, out _), "Résolutions distinctes");
        File.WriteAllText(path, "PNG endommagé");
        ThumbnailCache.Save(folder, family, 256, bitmap);
        using (var stream = File.OpenRead(path))
            Check(new PngBitmapDecoder(stream, BitmapCreateOptions.None, BitmapCacheOption.OnLoad)
                  .Frames[0].PixelWidth == 2, "Réécriture d'une vignette endommagée");
        Check(!Directory.EnumerateFiles(folder, "*.tmp").Any(), "Nettoyage des fichiers temporaires");
        File.SetLastWriteTimeUtc(family, stamp.AddDays(1));
        Check(!ThumbnailCache.TryGet(folder, family, 256, out _), "RFA mis à jour à taille constante");
        File.AppendAllText(family, "v2");
        File.SetLastWriteTimeUtc(family, stamp);
        Check(!ThumbnailCache.TryGet(folder, family, 256, out _), "RFA modifié à horodatage constant");
        File.Delete(family);
        Check(!ThumbnailCache.TryGet(folder, family, 256, out _), "Famille supprimée");
    }

    private static void Framing()
    {
        var empty = new PreviewFraming(1, 1);
        Check(!empty.Fit(.04), "Fond seul sans limites");
        var profile = new PreviewFraming(700, 900);
        var block = new PreviewFraming(700, 900);
        for (int y = 110; y < 610; y++)
        for (int x = 70; x < 570; x++)
        {
            block.Include(x, y);
            if (x < 135 || y >= 595) profile.Include(x, y);
        }
        profile.Include(690, 790);
        Check(profile.Fit(.04) && profile.Left == 70 && profile.Top == 110 &&
              profile.Width == 500 && profile.Height == 500, "Poussière éloignée ignorée, pied du profil intact");
        Check(block.Fit(.04) && block.Side > profile.Side, "Marge supplémentaire sur les objets compacts");
        Check(profile.X > (profile.Side - profile.Width) / 2 && profile.Y < (profile.Side - profile.Height) / 2,
            "Correction du centrage selon la masse du profil");
        Check(profile.X > 0 && profile.Y > 0 && profile.X + profile.Width < profile.Side &&
            profile.Y + profile.Height < profile.Side, "Toutes les extrémités gardent une marge");
        for (int y = 800; y < 822; y++) profile.Include(690, y);
        Check(profile.Fit(.04) && profile.Width == 621 && profile.Height == 712, "Accessoire séparé conservé");

        foreach (var size in new[] { (73, 203), (207, 48), (181, 181) })
        {
            int w = size.Item1 + 20, h = size.Item2 + 40;
            var frame = new PreviewFraming(w, h);
            var data = new byte[4 * w * h];
            new Random(12).NextBytes(data);
            for (int y = 20; y < h - 20; y++)
                for (int x = 10; x < w - 10; x++) frame.Include(x, y);
            frame.Fit(.04);
            var square = new byte[4 * frame.Side * frame.Side];
            for (int j = 0; j < frame.Height; j++)
                Buffer.BlockCopy(data, ((j + frame.Top) * w + frame.Left) * 4, square,
                    ((j + frame.Y) * frame.Side + frame.X) * 4, frame.Width * 4);
            var expected = PreviewResampler.Downscale(square, frame.Side, 43);
            var actual = PreviewResampler.Downscale(data, frame.Side, 43, frame, w);
            Check(expected.SequenceEqual(actual), "Réduction directe identique au carré intermédiaire " + size);
        }
    }

    private static void Pipeline()
    {
        string file = Path.Combine(Root, "export.png");
        const int width = 2400, height = 1800;
        var pixels = Enumerable.Repeat((byte)255, width * height * 4).ToArray();
        for (int y = 200; y < 1200; y++)
            for (int x = 20; x < 2220; x++)
            {
                if (y > 500 && y < 900 && x > 900 && x < 1200) continue;
                int p = 4 * (y * width + x);
                pixels[p] = pixels[p + 1] = pixels[p + 2] = (byte)(x < 900 ? 120 : 150);
            }
        var image = BitmapSource.Create(width, height, 96, 96, PixelFormats.Bgra32, null, pixels, width * 4);
        var encoder = new PngBitmapEncoder();
        encoder.Frames.Add(BitmapFrame.Create(image));
        using (var stream = File.Create(file)) encoder.Save(stream);

        PreviewImageProcessor.Process(file, new PreviewImageOptions());
        BitmapSource frame;
        using (var stream = File.OpenRead(file))
            frame = new PngBitmapDecoder(stream, BitmapCreateOptions.None, BitmapCacheOption.OnLoad).Frames[0];
        Check(frame.PixelWidth == 512 && frame.PixelHeight == 512, "PNG HD 2400x1800 recadré à 512 px");
        var bytes = new byte[512 * 512 * 4];
        new FormatConvertedBitmap(frame, PixelFormats.Bgra32, null, 0).CopyPixels(bytes, 512 * 4, 0);
        int Alpha(int x, int y) => bytes[(512 * y + x) * 4 + 3];
        Check(Alpha(0, 0) == 0 && Alpha(60, 260) == 255, "Fond extérieur transparent, objet opaque");
        Check(Alpha(256, 256) == 255 && bytes[(512 * 256 + 256) * 4] == 255, "Surface blanche intérieure intacte");
        int left = Enumerable.Range(0, 512).First(x => Alpha(x, 256) > 128);
        int right = Enumerable.Range(0, 512).Last(x => Alpha(x, 256) > 128);
        Check(Math.Abs(left + right - 511) <= 2 && left > 10, "Marges symétriques si la famille touche un bord");

        PreviewImageProcessor.MoveOrReplace(file, file);
        Check(File.Exists(file), "Même source et destination conservées");
        var target = Fixture(Root, "precedent.png");
        try { PreviewImageProcessor.MoveOrReplace(file + ".absent", target); }
        catch (IOException) { }
        Check(File.ReadAllText(target) == "fixture", "Échec de remplacement sans perte de l'image précédente");
    }

    private static void Glass()
    {
        byte[] white =
        {
            255,255,255,255, // ciel visible entre les arceaux
            255,255,255,255, // carrosserie blanche opaque
            230,200,170,255, // verre bleu, transmission 150/255
            157,237,29,255,  // peinture turquoise
            0,0,0,255,       // joint noir
            255,255,255,255  // vide fermé
        };
        byte[] black =
        {
            0,0,0,255,
            255,255,255,255,
            80,50,20,255,
            157,237,29,255,
            0,0,0,255,
            0,0,0,255
        };
        var original = (byte[])white.Clone();
        Check(!PreviewBackground.RecoverAlpha(white, original) && white.SequenceEqual(original),
            "Fond inchangé par Revit, premier export intact");
        Check(!PreviewBackground.RecoverAlpha(white, new byte[8]), "Images de tailles différentes");
        Check(PreviewBackground.RecoverAlpha(white, black), "Transparence par deux fonds");
        Check(white[3] == 0 && white[23] == 0, "Les vides fermés deviennent transparents");
        Check(white[7] == 255 && white[4] == 255 && white[19] == 255 && white[16] == 0,
            "Carrosserie blanche et joints noirs opaques");
        Check(white[11] == 105 && white[8] == 194 && white[9] == 121 && white[10] == 49,
            "Couleur et opacité du verre préservées");
        Check(white[15] == 255 && white[12] == 157 && white[13] == 237 && white[14] == 29,
            "Un vrai matériau turquoise reste opaque");
        for (int c = 8; c <= 10; c++)
        {
            int value = (white[c] * white[11] + 127) / 255;
            Check(value == black[c] && value + 255 - white[11] == original[c],
                "Recomposition fidèle sur fond noir et blanc");
        }
    }

    private static void DetailSymbol()
    {
        const int size = 96;
        var pixels = Enumerable.Repeat((byte)255, size * size * 4).ToArray();
        for (int y = 0; y < size; y++)
        for (int x = 0; x < size; x++)
        {
            if (x < 75 && y < 75) continue;
            int k = (y * size + x) * 4;
            pixels[k] = pixels[k + 1] = pixels[k + 2] = 0;
        }
        var file = Path.Combine(Root, "symbole.png");
        var png = new PngBitmapEncoder();
        png.Frames.Add(BitmapFrame.Create(BitmapSource.Create(size, size, 96, 96,
            PixelFormats.Bgra32, null, pixels, size * 4)));
        using (var stream = File.Create(file)) png.Save(stream);
        Check(PreviewImageProcessor.ProcessDetailChecked(file, new PreviewImageOptions()) == null,
            "Le noir du symbole rectangulaire n'est pas le fond");
        BitmapSource frame;
        using (var stream = File.OpenRead(file))
            frame = new PngBitmapDecoder(stream, BitmapCreateOptions.None, BitmapCacheOption.OnLoad).Frames[0];
        int w = frame.PixelWidth;
        var output = new byte[w * w * 4];
        new FormatConvertedBitmap(frame, PixelFormats.Bgra32, null, 0).CopyPixels(output, 4 * w, 0);
        int right = 4 * ((w / 2) * w + w * 4 / 5);
        Check(output[3] == 0 && output[right] == 0 && output[right + 3] == 255,
            "Marge transparente et encre noire intacte");
    }

    private static void Reduction()
    {
        const int size = 160;
        int stride = 4 * size;
        var pixels = new byte[stride * size];
        // Un trait très fin doit rester visible même s'il tombe entre deux échantillons.
        for (int y = 0; y < size; y++)
        {
            int p = y * stride + 4 * 72;
            pixels[p] = 150;
            pixels[p + 1] = 50;
            pixels[p + 3] = 255;
        }
        byte[] small = PreviewResampler.Downscale(pixels, size, 10);
        Check(small.Length == 400 && small[19] > 8, "Trait fin après réduction x16");
        Check(small[16] == 150 && small[17] == 50 && small[18] == 0, "Couleur des bords sans frange sombre");
        Check(small[19] == small[379], "Filtre vertical et cache des lignes");
        var solid = Enumerable.Repeat((byte)255, size * stride).ToArray();
        Check(PreviewResampler.Downscale(solid, size, 37).All(c => c == 255), "Uniformité sur un facteur non entier");
        Check(ReferenceEquals(solid, PreviewResampler.Downscale(solid, size, 512)), "Jamais d'agrandissement");
    }

    private static void Background()
    {
        const int size = 64;
        int Offset(int x, int y) => 4 * (y * size + x);
        byte[] pixels = Enumerable.Repeat((byte)255, size * size * 4).ToArray();
        void Paint(int x, int y, byte value, byte alpha = 255)
        {
            int p = Offset(x, y);
            pixels[p] = pixels[p + 1] = pixels[p + 2] = value;
            pixels[p + 3] = alpha;
        }
        for (int i = 8; i <= 55; i++)
        {
            Paint(i, 8, 0); Paint(i, 55, 0);
            Paint(8, i, 0); Paint(55, i, 0);
        }
        Paint(0, 0, 0);
        Paint(2, 2, 252);
        Paint(4, 4, 255, 127);
        PreviewBackground.ClearOutside(pixels, size, size, 5, true);
        byte Alpha(int x, int y) => pixels[Offset(x, y) + 3];
        Check(Alpha(0, 0) == 255 && Alpha(8, 32) == 255, "Traits noirs et coin occupé préservés");
        Check(Alpha(63, 63) == 0 && Alpha(2, 2) == 0, "Fond périphérique et bruit léger éliminés");
        Check(Alpha(32, 32) == 255, "Surface blanche intérieure conservée");
        Check(Alpha(4, 4) == 127, "Alpha intermédiaire conservé");
        byte[] once = (byte[])pixels.Clone();
        PreviewBackground.ClearOutside(pixels, size, size, 5, true);
        Check(pixels.SequenceEqual(once), "Pas d'altération supplémentaire au deuxième traitement");

        // Des bandes noires dans la vignette ne doivent pas faire disparaître les parties noires de la famille.
        for (int y = 0; y < size; y++)
            for (int x = 0; x < size; x++)
                Paint(x, y, (byte)(y < 6 || y >= size - 6 ? 0 : 255));
        Paint(32, 32, 0);
        PreviewBackground.ClearOutside(pixels, size, size, 5, true);
        Check(Alpha(32, 4) == 0 && Alpha(32, 59) == 0, "Bandes noires extérieures");
        Check(Alpha(32, 32) == 255 && Alpha(32, 10) == 255, "Géométrie sombre et fond intérieur conservés");
    }
}
