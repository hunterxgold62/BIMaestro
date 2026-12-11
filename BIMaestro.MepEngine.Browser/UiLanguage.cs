using System.Reflection;
using Newtonsoft.Json;

namespace BIMaestro.Localization;

/// <summary>
/// Équivalent web de UiLanguage (WPF, non compilable en WebAssembly) pour le moteur MEP du site :
/// textes français de Strings.fr.json, embarqué dans l'assemblage.
/// </summary>
public static class UiLanguage
{
    private static readonly Lazy<Dictionary<string, string>> Texts = new(() =>
    {
        using var stream = Assembly.GetExecutingAssembly().GetManifestResourceStream("Strings.fr.json");
        if (stream == null) return new Dictionary<string, string>();
        using var reader = new StreamReader(stream);
        return JsonConvert.DeserializeObject<Dictionary<string, string>>(reader.ReadToEnd()) ?? new Dictionary<string, string>();
    });

    public static string Get(string key) => Texts.Value.TryGetValue(key, out var text) ? text : key;
}
