using Microsoft.AspNetCore.Components.WebAssembly.Hosting;
using Microsoft.JSInterop;
using System.Runtime.InteropServices.JavaScript;
using Newtonsoft.Json;
using Newtonsoft.Json.Serialization;
using BIMaestro.VideoGames;

await WebAssemblyHostBuilder.CreateDefault(args).Build().RunAsync();

public static partial class MepBrowserEngine
{
    // Appel direct depuis un Web Worker (runtime .NET sans Blazor) : le calcul ne bloque plus la page.
    [JSExport]
    public static string CalculateInWorker(string json) => Calculate(json);

    [JSInvokable]
    public static string Calculate(string json)
    {
        var settings = GameMepCalculation.JsonSettings;
        if (settings.Converters.Count == 0) settings.Converters.Add(new PortableGeometryConverter());
        var request = JsonConvert.DeserializeObject<GameMepCalculationRequest>(json, settings)!;
        var graph = GameMepCalculation.Run(request);
        return JsonConvert.SerializeObject(new { graph, reportText = GameMepImpactAnalyzer.ToText(graph) }, settings);
    }
}
