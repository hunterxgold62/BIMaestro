using Famille;
using System;
using System.IO;
using System.Linq;
using System.Windows.Media;
using System.Windows.Media.Imaging;

internal static class PreviewRefreshTests
{
    internal static void Run(string root, Action<bool, string> check)
    {
        // Les métriques ignorent le fond transparent et distinguent une vanne sombre
        // d'une image saturée ou d'un élément très fin.
        var pixels = new byte[100 * 100 * 4];
        void Paint(int x, int y, byte shade)
        {
            int p = (y * 100 + x) * 4;
            pixels[p] = pixels[p + 1] = pixels[p + 2] = shade;
            pixels[p + 3] = 255;
        }
        string Inspect() => PreviewImageProcessor.Inspect(pixels, 100, 100);
        check(Inspect() == "empty", "Surface entièrement transparente");
        for (int i = 5; i < 95; i++) Paint(45, i, 10);
        check(Inspect() == "dark", "Arêtes noires saturées");
        for (int i = 5; i < 95; i++) Paint(46, i, 50);
        check(Inspect() == null, "Montants très fins sur fond transparent");
        for (int i = 0; i < 85; i++) Paint(i, 0, 100);
        check(Inspect() == "cropped", "Surface coupée en bordure");

        string library = Path.Combine(root, "Actualisation", "Familles");
        string images = Path.Combine(root, "Actualisation", "Images");
        string source = Directory.CreateDirectory(Path.Combine(library, "Métal #1")).FullName;
        string folder = Path.Combine(images, "Métal #1");
        string family = Path.Combine(source, "Évier.v2.rfa");
        string target = Path.Combine(folder, "Évier.v2.png");
        var stamp = new DateTime(2024, 1, 1, 0, 0, 0, DateTimeKind.Utc);
        File.WriteAllText(family, "RFA");
        File.SetLastWriteTimeUtc(family, stamp);

        void Expect(PreviewState expected, string scenario)
        {
            var state = PreviewRefresh.Assess(family, target, library, images);
            check(state == expected, $"{scenario} — état attendu {expected}, obtenu {state}");
            bool allowed = expected == PreviewState.Missing || expected == PreviewState.Stale;
            check(PreviewRefresh.CanReplace(family, target, library, images) == allowed,
                  scenario + " — décision de remplacement");
        }

        Expect(PreviewState.Missing, "Dossier miroir absent");
        Directory.CreateDirectory(folder);
        var original = Encode(12);
        var jpeg = Encode(37, jpeg: true);
        foreach (string custom in new[] {
            Path.ChangeExtension(target, ".JPG"),
            Path.ChangeExtension(family, ".jpeg"),
            Path.ChangeExtension(family, ".png"),
            Path.Combine(images, "Évier.v2.png"),
            Path.Combine(images, "Évier.v2.JPEG")
        })
        {
            File.WriteAllBytes(custom, custom.EndsWith(".png") ? original : jpeg);
            check(!PreviewRefresh.CanReplace(family, target, library, images),
                  "Visuel ajouté après la planification " + custom);
            Expect(PreviewState.Protected, "Visuel à ne pas masquer " + custom);
            File.Delete(custom);
        }

        File.WriteAllBytes(target, original);
        Expect(PreviewState.Protected, "PNG préexistant sans empreinte");
        check(!PreviewRefresh.RequestAngle(family, target, library, images, PreviewAngle.Saved) &&
            !File.Exists(target + ".bimaestro"), "Un changement de vue ne prend pas possession d’une image manuelle");
        PreviewRefresh.Record(family, target);
        Expect(PreviewState.Current, "Publication initiale");
        string marker = Directory.GetFiles(folder).Single(p => p != target);

        check(PreviewRefresh.RequestAngle(family, target, library, images, PreviewAngle.Turn180),
              "Demande d’un autre angle pour une image signée");
        Expect(PreviewState.Stale, "Nouvel angle en attente");
        check(PreviewRefresh.ReadAngle(family, target) == PreviewAngle.Turn180 &&
              File.ReadAllBytes(target).SequenceEqual(original), "Dernier bon PNG conservé");
        PreviewRefresh.Record(family, target, PreviewRefresh.Stamp(family),
            PreviewRefresh.RenderedDigest(target), PreviewAngle.Turn180);
        Expect(PreviewState.Current, "Angle appliqué une seule fois");
        check(PreviewRefresh.ReadAngle(family, target) == PreviewAngle.Turn180, "Angle mémorisé");
        var v6 = File.ReadAllLines(marker);
        v6[4] = "edges-fine-face-profile-v6";
        File.WriteAllLines(marker, v6);
        Expect(PreviewState.Stale, "Actualisation des rendus sur fond turquoise");
        check(PreviewRefresh.ReadAngle(family, target) == PreviewAngle.Turn180 &&
            File.ReadAllBytes(target).SequenceEqual(original), "V7 conserve le dernier rendu et son angle");

        var v5 = File.ReadAllLines(marker);
        v5[4] = "edges-fine-framing-hosts-v5";
        File.WriteAllLines(marker, v5);
        Expect(PreviewState.Stale, "Actualisation des rendus de l'ancien moteur");
        check(PreviewRefresh.ReadAngle(family, target) == PreviewAngle.Turn180 &&
            File.ReadAllBytes(target).SequenceEqual(original), "V6 conserve le rendu et son angle avant remplacement");

        var v4 = File.ReadAllLines(marker);
        v4[4] = "edges-fine-visibility-1to1-v4";
        File.WriteAllLines(marker, v4);
        Expect(PreviewState.Stale, "Migration vers le cadrage adaptatif");
        check(PreviewRefresh.ReadAngle(family, target) == PreviewAngle.Turn180 &&
            File.ReadAllBytes(target).SequenceEqual(original), "Migration sans perdre le PNG ni son angle");

        var old = File.ReadAllLines(marker).Take(5).ToArray();
        old[4] = "shaded-fine-visibility-v3";
        File.WriteAllLines(marker, old);
        Expect(PreviewState.Stale, "Migration depuis les anciens rendus sans arêtes");
        check(PreviewRefresh.ReadAngle(family, target) == PreviewAngle.Auto, "Ancienne preuve sans angle");

        // L’ancien moteur demandait le détail fin sans activer la visibilité de famille.
        var metadata = File.ReadAllLines(marker);
        metadata[4] = "shaded-2026-12-2";
        File.WriteAllLines(marker, metadata);
        Expect(PreviewState.Stale, "Ancien aperçu sans visibilité de famille");
        PreviewRefresh.Record(family, target);
        Expect(PreviewState.Current, "Pas de nouvelle ouverture après migration de l’aperçu");

        // Même nom, taille, date et pixels. Une copie de l'empreinte ne prouve pas
        // que BIMaestro a produit l'aperçu pour cette autre famille.
        string other = Directory.CreateDirectory(Path.Combine(library, "Bois")).FullName;
        string twin = Path.Combine(other, Path.GetFileName(family));
        File.Copy(family, twin);
        string otherFolder = Directory.CreateDirectory(Path.Combine(images, "Bois")).FullName;
        string twinTarget = Path.Combine(otherFolder, Path.GetFileName(target));
        check(PreviewRefresh.Assess(twin, twinTarget, library, images) == PreviewState.Missing,
              "Homonymes indépendants dans deux sous-dossiers");
        File.Copy(target, twinTarget);
        File.Copy(marker, Path.Combine(otherFolder, Path.GetFileName(marker)));
        check(!PreviewRefresh.CanReplace(twin, twinTarget, library, images) &&
              PreviewRefresh.Assess(twin, twinTarget, library, images) == PreviewState.Protected,
              "Empreinte d'un autre chemin refusée");

        File.SetLastWriteTimeUtc(family, stamp.AddDays(1));
        Expect(PreviewState.Stale, "Date du RFA seule modifiée");
        PreviewRefresh.Record(family, target);
        Expect(PreviewState.Current, "Nouvelle publication");
        File.AppendAllText(family, " révisé");
        File.SetLastWriteTimeUtc(family, stamp.AddDays(1));
        Expect(PreviewState.Stale, "Taille du RFA seule modifiée");

        // Entre le bilan et la publication, une retouche peut garder les mêmes
        // métadonnées. Utiliser deux véritables PNG différents de longueur égale.
        DateTime pngDate = File.GetLastWriteTimeUtc(target);
        byte[] retouched = Enumerable.Range(13, 64).Select(i => Encode((byte)i))
            .First(bytes => bytes.Length == original.Length && !bytes.SequenceEqual(original));
        File.WriteAllBytes(target, retouched);
        File.SetLastWriteTimeUtc(target, pngDate);
        check(!PreviewRefresh.CanReplace(family, target, library, images),
              "Retouche après le bilan détectée avant publication");
        Expect(PreviewState.Protected, "PNG retouché à taille et date constantes");
        check(File.ReadAllBytes(target).SequenceEqual(retouched), "Retouche conservée intacte");

        File.WriteAllBytes(target, original);
        File.WriteAllText(marker, "incomplet");
        Expect(PreviewState.Protected, "Empreinte endommagée");
        bool refused = false;
        try { PreviewRefresh.Record(family, target); }
        catch (IOException) { refused = true; }
        check(refused && File.ReadAllText(marker) == "incomplet", "Fichier de suivi inconnu préservé");
        check(!Directory.EnumerateFiles(folder, "*.tmp").Any(), "Nettoyage de la preuve temporaire après refus");
        File.Delete(target);
        Expect(PreviewState.Missing, "PNG supprimé, ancienne empreinte seule");

        // En mode « même dossier », l'image voisine est la cible elle-même.
        string adjacent = Path.ChangeExtension(family, ".png");
        File.WriteAllBytes(adjacent, original);
        PreviewRefresh.Record(family, adjacent);
        check(PreviewRefresh.Assess(family, adjacent, library, library) == PreviewState.Current,
              "Racines identiques, vignette générée dans le dossier du RFA");
        // Les empreintes sont calculées sur le RFA avant rendu et le PNG avant publication.
        string sourceBefore = PreviewRefresh.Stamp(family);
        string renderedDigest = PreviewRefresh.RenderedDigest(adjacent);
        File.SetLastWriteTimeUtc(family, stamp.AddDays(2));
        PreviewRefresh.Record(family, adjacent, sourceBefore, renderedDigest);
        check(PreviewRefresh.Assess(family, adjacent, library, library) == PreviewState.Stale,
              "RFA modifié pendant le rendu à reprendre");
        check(PreviewRefresh.CanReplace(family, adjacent, library, library),
              "Racines identiques, actualisation de la vignette voisine périmée");

        File.WriteAllBytes(adjacent, retouched);
        PreviewRefresh.Record(family, adjacent, PreviewRefresh.Stamp(family), renderedDigest);
        check(PreviewRefresh.Assess(family, adjacent, library, library) == PreviewState.Protected,
              "Retouche entre publication du PNG et écriture de son empreinte");
        File.Delete(family);
        check(!PreviewRefresh.CanReplace(family, target, library, images), "Famille supprimée pendant le lot");
    }

    private static byte[] Encode(byte color, bool jpeg = false)
    {
        var bitmap = BitmapSource.Create(1, 1, 96, 96, PixelFormats.Bgr24, null,
            new byte[] { 95, 160, color }, 3);
        BitmapEncoder encoder = jpeg ? (BitmapEncoder)new JpegBitmapEncoder() : new PngBitmapEncoder();
        encoder.Frames.Add(BitmapFrame.Create(bitmap));
        using var buffer = new MemoryStream();
        encoder.Save(buffer);
        return buffer.ToArray();
    }
}
