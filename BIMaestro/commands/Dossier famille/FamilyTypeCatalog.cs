using System;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Linq;
using System.Text;

namespace Famille
{
    // Revit interprète les unités et les valeurs lors de LoadFamilySymbol.
    // Ne jamais réécrire le TXT, ni essayer d'appliquer les paramètres nous-mêmes.
    internal sealed class FamilyTypeCatalog
    {
        private readonly List<string[]> _types = new List<string[]>();
        private readonly Dictionary<string, List<string[]>> _variants = new(StringComparer.OrdinalIgnoreCase);
        public string[] Headers { get; private set; } = Array.Empty<string>();
        public IReadOnlyList<string[]> Types => _types;
        public bool IsAmbiguous(string name) => _variants.ContainsKey(name);

        // Revit ne peut charger que par nom. Conserver les divergences pour expliquer
        // au lecteur quelles colonnes rendent le choix impossible, sans retoucher le TXT.
        internal string[] DisplayValues(string[] fields)
        {
            if (!_variants.TryGetValue(fields[0], out var variants)) return fields;
            var display = (string[])fields.Clone();
            for (int i = 1; i < fields.Length; i++)
            {
                var values = variants.Select(row => i < row.Length ? row[i] : "")
                    .Distinct(StringComparer.Ordinal).ToList();
                if (values.Count > 1)
                    display[i] = string.Join(" / ", values.Select(v => string.IsNullOrEmpty(v) ? "—" : v));
            }
            return display;
        }
        public int InvalidRows { get; private set; }

        public static FamilyTypeCatalog Read(string familyPath) => ReadFile(familyPath, false);

        // L'index n'a besoin que de la première colonne, parfois sur des milliers de lignes.
        public static IReadOnlyList<string> ReadNames(string familyPath) =>
            ReadFile(familyPath, true)._types.Select(fields => fields[0]).ToArray();

        private static FamilyTypeCatalog ReadFile(string familyPath, bool namesOnly)
        {
            string path = Path.ChangeExtension(familyPath, ".txt");
            if (!File.Exists(path)) return new FamilyTypeCatalog();
            try
            {
                return Parse(path, new UTF8Encoding(false, true), namesOnly);
            }
            catch (DecoderFallbackException)
            {
                // Sans BOM, certains catalogues historiques utilisent la page ANSI locale.
                int codePage = CultureInfo.CurrentCulture.TextInfo.ANSICodePage;
#if NET5_0_OR_GREATER || REVIT2025_OR_GREATER
                Encoding ansi = CodePagesEncodingProvider.Instance.GetEncoding(codePage)
                                ?? CodePagesEncodingProvider.Instance.GetEncoding(1252);
#else
                Encoding ansi = Encoding.GetEncoding(codePage);
#endif
                return Parse(path, ansi, namesOnly);
            }
        }

        private static FamilyTypeCatalog Parse(string path, Encoding encoding, bool namesOnly)
        {
            using var stream = new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete);
            using var reader = new StreamReader(stream, encoding, detectEncodingFromByteOrderMarks: true);
            var result = new FamilyTypeCatalog();
            string line;
            do { line = reader.ReadLine(); } while (line != null && string.IsNullOrWhiteSpace(line));

            // Le premier caractère déclare le séparateur. Un simple fichier de notes
            // homonyme n'a pas d'en-tête « ,Nom##Spécification##Unité ».
            if (line == null || !line.Contains("##")) return result;
            line = line.TrimStart(' ');
            char separator = line[0];
            if (char.IsLetterOrDigit(separator) || separator == '#' || separator == '"') return result;
            result.Headers = Fields(line, separator, false);
            if (!result.Headers.Skip(1).Any(h => h.IndexOf("##", StringComparison.Ordinal) > 0 &&
                    h.IndexOf("##", StringComparison.Ordinal) != h.LastIndexOf("##", StringComparison.Ordinal)))
                throw new InvalidDataException(path);

            var byName = new Dictionary<string, string[]>(StringComparer.OrdinalIgnoreCase);
            while ((line = reader.ReadLine()) != null)
            {
                if (string.IsNullOrWhiteSpace(line)) continue;
                string[] fields = Fields(line, separator, namesOnly);
                if (fields.Length == 0 || fields[0].Length == 0)
                {
                    result.InvalidRows++;
                    continue;
                }

                // Les valeurs de fin de ligne sont parfois omises. Le tableau WPF
                // doit pouvoir lire chaque colonne sans générer d'erreurs de liaison.
                if (!namesOnly && fields.Length < result.Headers.Length)
                {
                    int length = fields.Length;
                    Array.Resize(ref fields, result.Headers.Length);
                    for (int i = length; i < fields.Length; i++) fields[i] = string.Empty;
                }
                if (byName.TryGetValue(fields[0], out var previous))
                {
                    // L'API charge par nom seul. Deux variantes de même nom et de
                    // dimensions différentes ne peuvent pas être choisies sans ambiguïté.
                    if (!namesOnly && !previous.Skip(1).SequenceEqual(fields.Skip(1)))
                    {
                        if (!result._variants.TryGetValue(fields[0], out var variants))
                            result._variants[fields[0]] = variants = new List<string[]> { previous };
                        variants.Add(fields);
                    }
                    continue;
                }
                byName.Add(fields[0], fields);
                result._types.Add(fields);
            }
            if (result.Types.Count == 0) throw new InvalidDataException(path);
            return result;
        }

        private static string[] Fields(string line, char separator, bool namesOnly)
        {
            // Les guillemets peuvent protéger un séparateur ou représenter les
            // pouces, par exemple 48"" x 60"" même sans champ entre guillemets.
            var fields = new List<string>();
            int start = 0;
            bool quoted = false;
            for (int i = 0; i < line.Length; i++)
            {
                if (line[i] == '"')
                {
                    if (i + 1 < line.Length && line[i + 1] == '"') { i++; continue; }
                    if (i == start || quoted) quoted = !quoted;
                }
                else if (line[i] == separator && !quoted)
                {
                    fields.Add(Value(line.Substring(start, i - start)));
                    if (namesOnly) return fields.ToArray();
                    start = i + 1;
                }
            }
            if (fields.Count == 0) return Array.Empty<string>();
            fields.Add(Value(line.Substring(start)));
            return fields.ToArray();
        }

        private static string Value(string field)
        {
            field = field.Trim();
            if (field.Length >= 2 && field[0] == '"' && field[field.Length - 1] == '"')
                field = field.Substring(1, field.Length - 2);
            return field.Replace("\"\"", "\"");
        }
    }
}
