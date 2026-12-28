using System;
using System.IO;
using System.Text;
using BIMaestro.VideoGames;
using Newtonsoft.Json.Linq;

string folder = Directory.CreateTempSubdirectory("BIMaestro-JSON-").FullName;
string file = Path.Combine(folder, "mal-nomme.bimaestro-site.json");
int count = 0;
void Refuse(Action check)
{
    try { check(); }
    catch (InvalidDataException) { count++; return; }
    throw new Exception("Le lecteur aurait dû refuser ce fichier.");
}
try
{
    foreach (string kind in new[] { "bimaestro-registration", "bimaestro-reservations", "bimaestro-site", "bimaestro-atelier", "bimaestro-giration" })
    {
        var data = new JObject { ["nested"] = new JObject { ["kind"] = "autre" }, ["kind"] = kind };
        File.WriteAllText(file, data.ToString(), new UTF8Encoding(true));
        if ((string?)WebImportFile.Read(file)["kind"] != kind) throw new Exception(kind);
        count++;
        WebImportFile.CheckFormat(data, WebImportFile.SiteLimit);
        if (kind == "bimaestro-atelier" || kind == "bimaestro-giration")
            WebImportFile.CheckFormat(data, WebImportFile.SceneLimit);
        else Refuse(() => WebImportFile.CheckFormat(data, WebImportFile.SiteLimit + 1));
    }
    foreach (string invalid in new[] {
        "", "[1]", "{", "{}", "{\"kind\":42}", "{\"nested\":{\"kind\":\"bimaestro-atelier\"}}",
        "{\"kind\":\"bimaestro-unknown\"}",
        "{\"kind\":\"bimaestro-site\",\"kind\":\"bimaestro-giration\"}",
        "{\"kind\":\"bimaestro-site\"} {}"
    })
    {
        File.WriteAllText(file, invalid);
        Refuse(() => WebImportFile.Read(file));
    }
    File.WriteAllBytes(file, new byte[] { 0x7B, 0xFF, 0x7D });
    Refuse(() => WebImportFile.Read(file));
    using (var stream = File.Create(file)) stream.SetLength(WebImportFile.SceneLimit + 1);
    Refuse(() => WebImportFile.Read(file));
    Console.WriteLine($"{count} vérifications du lecteur réussies.");
    foreach (string path in args)
    {
        var data = WebImportFile.Read(path);
        Console.WriteLine($"{Path.GetFileName(path)} -> {data["kind"]}");
    }
}
finally
{
    File.Delete(file);
    Directory.Delete(folder);
}
