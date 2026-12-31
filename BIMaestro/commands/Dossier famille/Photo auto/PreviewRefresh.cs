using System;
using System.IO;
using System.Linq;
using System.Security.Cryptography;
using System.Text;

namespace Famille
{
    internal enum PreviewAngle { Auto, Saved, Turn90, Turn180, Turn270, Standard }

    internal enum PreviewState { Missing, Current, Stale, Protected }

    // Une preuve par image permet de reprendre après interruption ou de partager un miroir.
    // Un PNG sans preuve ou retouché par un graphiste n'est jamais remplacé en mode intelligent.
    internal static class PreviewRefresh
    {
        private const string Format = "BIMaestro-preview-v1";
        internal const string Renderer = "edges-fine-glass-alpha-v7";
        private const string Suffix = ".bimaestro";

        internal static PreviewState Assess(string family, string targetPng, string familiesRoot, string imagesRoot)
        {
            try
            {
                if (!File.Exists(family)) return PreviewState.Protected;
                if (!File.Exists(targetPng))
                {
                    if (Directory.Exists(targetPng) || ImageResolver.Candidates(familiesRoot, imagesRoot, family).Any())
                        return PreviewState.Protected;
                    return PreviewState.Missing;
                }

                var proof = new FileInfo(targetPng + Suffix);
                if (!proof.Exists || proof.Length > 1024) return PreviewState.Protected;
                string[] fields = File.ReadAllLines(proof.FullName);
                if ((fields.Length != 5 && fields.Length != 6) || fields[0] != Format ||
                    (fields.Length == 6 && !ValidAngle(fields[5], out _)) ||
                    fields[1] != Identity(family, targetPng) || fields[2] != Digest(targetPng))
                    return PreviewState.Protected;
                return fields[3] == Stamp(family) && fields[4] == Renderer ? PreviewState.Current : PreviewState.Stale;
            }
            catch (Exception ex) when (ex is IOException || ex is UnauthorizedAccessException ||
                                       ex is ArgumentException || ex is NotSupportedException ||
                                       ex is System.Security.SecurityException || ex is CryptographicException)
            {
                return PreviewState.Protected;
            }
        }

        private static bool ValidAngle(string text, out PreviewAngle angle) =>
            Enum.TryParse(text, out angle) && Enum.IsDefined(typeof(PreviewAngle), angle) && angle.ToString() == text;

        internal static PreviewAngle ReadAngle(string family, string target)
        {
            var proof = new FileInfo(target + Suffix);
            if (!proof.Exists || proof.Length > 1024) return PreviewAngle.Auto;
            var fields = File.ReadAllLines(proof.FullName);
            return fields.Length == 6 && fields[0] == Format && fields[1] == Identity(family, target)
                && ValidAngle(fields[5], out var angle) ? angle : PreviewAngle.Auto;
        }

        // Seule une image générée et encore à jour peut demander un autre angle.
        // Invalider sa preuve sans toucher au PNG pendant l'attente du nouveau rendu.
        internal static bool RequestAngle(string family, string target, string library, string images, PreviewAngle angle)
        {
            if (!Enum.IsDefined(typeof(PreviewAngle), angle) ||
                Assess(family, target, library, images) != PreviewState.Current) return false;
            var fields = File.ReadAllLines(target + Suffix);
            if (fields.Length < 5 || fields[1] != Identity(family, target) || fields[2] != Digest(target) ||
                fields[4] != Renderer) return false;
            WriteProof(target, new[] { Format, fields[1], fields[2], fields[3], "pending", angle.ToString() });
            return true;
        }

        internal static bool CanReplace(string family, string targetPng, string familiesRoot, string imagesRoot)
        {
            var state = Assess(family, targetPng, familiesRoot, imagesRoot);
            return state == PreviewState.Missing || state == PreviewState.Stale;
        }

        // L'horodatage et la taille évitent de lire tous les RFA sur un partage réseau.
        // L'image, bien plus légère, est vérifiée intégralement, même à date inchangée.
        internal static string Stamp(string family)
        {
            var info = new FileInfo(family);
            return FormattableString.Invariant($"{info.LastWriteTimeUtc.Ticks}/{info.Length}");
        }

        private static string Identity(string family, string target)
        {
            string key = Path.GetFullPath(family).ToUpperInvariant() + "\n" + Path.GetFullPath(target).ToUpperInvariant();
            using var sha = SHA256.Create();
            return Convert.ToBase64String(sha.ComputeHash(Encoding.UTF8.GetBytes(key)));
        }

        private static string Digest(string file)
        {
            using var stream = File.OpenRead(file);
            using var sha = SHA256.Create();
            return Convert.ToBase64String(sha.ComputeHash(stream));
        }

        internal static void Record(string family, string targetPng) =>
            Record(family, targetPng, Stamp(family), Digest(targetPng));

        internal static string RenderedDigest(string staged) => Digest(staged);

        internal static void Record(string family, string targetPng, string sourceStamp, string renderedDigest,
            PreviewAngle angle = PreviewAngle.Auto)
        {
            WriteProof(targetPng, new[] { Format, Identity(family, targetPng), renderedDigest, sourceStamp, Renderer, angle.ToString() });
        }

        private static void WriteProof(string targetPng, string[] fields)
        {
            string proof = targetPng + Suffix;
            string temporary = proof + "." + Guid.NewGuid().ToString("N") + ".tmp";
            try
            {
                File.WriteAllLines(temporary, fields);
                if (File.Exists(proof))
                {
                    // Ne pas réutiliser un chemin occupé par un autre outil.
                    if (new FileInfo(proof).Length > 1024 || File.ReadLines(proof).FirstOrDefault() != Format)
                        throw new IOException("Fichier de suivi déjà utilisé.");
                    File.Replace(temporary, proof, null);
                }
                else File.Move(temporary, proof);
            }
            finally
            {
                if (File.Exists(temporary)) File.Delete(temporary);
            }
        }
    }
}
