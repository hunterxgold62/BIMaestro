#nullable enable
using System;
using System.IO;
using System.Text;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;

namespace BIMaestro.VideoGames
{
    // One file picker, independent of the name assigned by the browser. Domain
    // validators still check their own units, versions, geometry and project.
    internal static class WebImportFile
    {
        public const int SiteLimit = 10 * 1024 * 1024;
        public const int SceneLimit = 180 * 1024 * 1024;

        public static JObject Read(string path)
        {
            using var file = File.Open(path, FileMode.Open, FileAccess.Read, FileShare.Read);
            if (file.Length == 0) throw new InvalidDataException("Le fichier est vide. Télécharge à nouveau l’export BIMaestro.");
            if (file.Length > SceneLimit)
                throw new InvalidDataException("Ce fichier dépasse 180 Mo. Réduis le périmètre exporté.");
            try
            {
                using var input = new StreamReader(file, new UTF8Encoding(false, true), true);
                using var reader = new JsonTextReader(input) { DateParseHandling = DateParseHandling.None, MaxDepth = 64 };
                var data = JObject.Load(reader, new JsonLoadSettings
                {
                    DuplicatePropertyNameHandling = DuplicatePropertyNameHandling.Error
                });
                if (reader.Read()) throw new InvalidDataException("Choisis un seul export BIMaestro par fichier.");
                CheckFormat(data, file.Length);
                return data;
            }
            catch (Exception error) when (error is JsonException || error is DecoderFallbackException)
            {
                throw new InvalidDataException("Fichier JSON illisible ou incomplet. Télécharge à nouveau l’export BIMaestro.", error);
            }
        }

        internal static void CheckFormat(JObject data, long bytes)
        {
            var kind = data["kind"];
            switch (kind?.Type == JTokenType.String ? (string?)kind : null)
            {
                case "bimaestro-atelier":
                case "bimaestro-giration":
                    return;
                case "bimaestro-site":
                case "bimaestro-registration":
                case "bimaestro-reservations":
                    if (bytes > SiteLimit)
                        throw new InvalidDataException("Le site, le calage ou les réservations dépassent la limite de 10 Mo. Réduis le périmètre exporté.");
                    return;
                default:
                    throw new InvalidDataException("Export non reconnu. Choisis le JSON Revit du terrain, du calage, des réservations, de l’Atelier ou de la giration.");
            }
        }
    }
}
