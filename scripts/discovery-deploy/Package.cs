using System;
using System.IO;
using System.IO.Compression;
using System.Security.Cryptography;
class Package
{
    static void Main(string[] args)
    {
        var folder = Path.GetFullPath(args[0]);
        using (var h = SHA256.Create())
        using (var file = File.OpenRead(Path.Combine(folder, "BIMaestro.dll")))
            File.WriteAllText("Payload.cs","class Payload { internal const string Hash = \"" +
                BitConverter.ToString(h.ComputeHash(file)).Replace("-", "") + "\"; }");
        ZipFile.CreateFromDirectory(folder, "Discovery.zip", CompressionLevel.Fastest, false);
    }
}