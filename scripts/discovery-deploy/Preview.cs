using System;
using System.IO;
using System.IO.Compression;
using System.Reflection;
using System.Security.Cryptography;
using System.Windows.Forms;
using System.Xml;

internal static class Preview
{
    const string Title = "BIMaestro  ·  Accueil  ·  Revit 2025";
    const string BackupSuffix = ".avant-accueil-";
    const string AddinId = "{E3B0C442-98FC-1C14-9AF7-7D7CE11B9A09}";
    static string Hash(string path)
    {
        using (var h = SHA256.Create())
        using (var file = File.OpenRead(path))
            return BitConverter.ToString(h.ComputeHash(file)).Replace("-", "");
    }

    static XmlElement AssemblyEntry(string manifest)
    {
        var doc = new XmlDocument { PreserveWhitespace = true, XmlResolver = null };
        using (var reader = XmlReader.Create(manifest, new XmlReaderSettings { DtdProcessing = DtdProcessing.Prohibit }))
            doc.Load(reader);
        var ids = doc.SelectNodes("/RevitAddIns/AddIn/AddInId");
        var dlls = doc.SelectNodes("/RevitAddIns/AddIn/Assembly");
        if (ids.Count != 1 || dlls.Count != 1 || !String.Equals(ids[0].InnerText.Trim(), AddinId, StringComparison.OrdinalIgnoreCase))
            throw new InvalidDataException("Le manifeste existant ne correspond pas à BIMaestro.");
        return (XmlElement)dlls[0];
    }

    static void CheckFiles(string dir)
    {
        foreach (var name in new[] { "BIMaestro.dll", @"Content\ToolTipExamples\Discovery.png",
            @"Demo\Maquette\BIMaestro_Apprentissage_2024.rvt", @"Content\ToolTipExamples\BetaBooster.mp4" })
            if (!File.Exists(Path.Combine(dir, name))) throw new InvalidDataException("Fichier manquant : " + name);
        if (Hash(Path.Combine(dir, "BIMaestro.dll")) != Payload.Hash)
            throw new InvalidDataException("La DLL installée diffère de la version prévue.");
    }

    static void Apply(string manifest, string dir, bool restore)
    {
        string target = Path.Combine(dir, "BIMaestro.dll");
        string backup = manifest + BackupSuffix + Payload.Hash.Substring(0,12) + ".bak";
        string before = Hash(manifest);
        var entry = AssemblyEntry(manifest);
        bool active = String.Equals(entry.InnerText, target, StringComparison.OrdinalIgnoreCase);
        if (active != restore) throw new InvalidDataException("La version active a changé. Relancez le programme.");
        string staging = manifest + "." + Guid.NewGuid().ToString("N") + ".tmp";
        if (restore)
        {
            var previous = AssemblyEntry(backup).InnerText;
            if (!File.Exists(Path.Combine(Path.GetDirectoryName(manifest), previous)))
                throw new InvalidDataException("La DLL précédente n’est plus disponible. La version active reste en place.");
            File.Copy(backup, staging);
        }
        else
        {
            if (!Directory.Exists(dir))
            {
                string incoming = dir + "-" + Guid.NewGuid().ToString("N");
                Directory.CreateDirectory(incoming);
                using (var stream = Assembly.GetExecutingAssembly().GetManifestResourceStream("Discovery.zip"))
                using (var archive = new ZipArchive(stream, ZipArchiveMode.Read))
                    archive.ExtractToDirectory(incoming);
                CheckFiles(incoming);
                Directory.Move(incoming, dir);
            }
            CheckFiles(dir);
            if (!File.Exists(backup)) File.Copy(manifest, backup);
            if (Hash(backup) != before)
                throw new InvalidOperationException("Une autre installation a changé le manifeste depuis la dernière sauvegarde. Aucun remplacement.");
            entry.InnerText = target;
            entry.OwnerDocument.Save(staging);
            if (AssemblyEntry(staging).InnerText != target) throw new InvalidDataException("Manifeste incorrect.");
        }
        if (Hash(manifest) != before) throw new IOException("Le manifeste a changé pendant l’installation.");
        File.Replace(staging, manifest, null);
    }

#if VERIFY
    public static int Main(string[] args)
    {
        string manifest = Path.GetFullPath("test-manifest.xml"), dir = Path.GetFullPath("test-payload");
        if (File.Exists(manifest)) throw new IOException("Choisir un nouveau répertoire de test.");
        File.Copy(args[0], manifest);
        var before = Hash(manifest);
        Apply(manifest,dir,false);
        if (Hash(AssemblyEntry(manifest).InnerText) != Payload.Hash) return 1;
        CheckFiles(dir);
        Apply(manifest,dir,true);
        if (Hash(manifest) != before) return 2;
        Console.WriteLine("OK - activation, extraction, contrôle de la DLL et restauration exacte.");
        return 0;
    }
#else
    [STAThread]
    public static void Main()
    {
        try
        {
            string manifest = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData),
                @"Autodesk\Revit\Addins\2025\BIMaestro.addin");
            string dir = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                @"BIMaestro\Bin\Revit2025-Accueil-" + Payload.Hash.Substring(0,12));
            bool active = String.Equals(AssemblyEntry(manifest).InnerText, Path.Combine(dir,"BIMaestro.dll"), StringComparison.OrdinalIgnoreCase);
            string prompt = active ? "Rétablir la version de BIMaestro utilisée avant cet essai ?" :
                "Activer le nouvel accueil dans Revit 2025 pour votre utilisateur Windows ?\r\n\r\nLa version actuelle sera sauvegardée. Relancez ce fichier pour la rétablir.";
            if (MessageBox.Show(prompt,Title,MessageBoxButtons.YesNo, MessageBoxIcon.Question) != DialogResult.Yes) return;
            Apply(manifest,dir,active);
            MessageBox.Show((active ? "Version précédente rétablie." : "Nouvel accueil activé.") +
                "\r\nOuvrez ou redémarrez Revit 2025.", Title,MessageBoxButtons.OK,MessageBoxIcon.Information);
        }
        catch (Exception ex) { MessageBox.Show(ex.Message,Title,MessageBoxButtons.OK,MessageBoxIcon.Error); }
    }
#endif
}