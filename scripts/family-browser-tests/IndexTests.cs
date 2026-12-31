using Famille;
using System;
using System.Globalization;
using System.IO;
using System.Linq;
using System.Text;

// Le processus s'exécute avec une copie de l'assemblage .NET Framework.
// Les jeux d'essai sont créés à côté du programme dans le dossier temporaire.
internal static class IndexTests
{
    private static int _checks;

    private static void Check(bool success, string message)
    {
        if (!success) throw new InvalidOperationException(message);
        _checks++;
    }

    [STAThread]
    private static int Main(string[] args)
    {
        try
        {
            CultureInfo.CurrentCulture = CultureInfo.CurrentUICulture = CultureInfo.GetCultureInfo("fr-FR");
            string root = AppDomain.CurrentDomain.BaseDirectory;
            TypePreferenceTests.Run(root, Check);
            string library = Directory.CreateDirectory(Path.Combine(root, "Bibliothèque")).FullName;
            string images = Directory.CreateDirectory(Path.Combine(root, "Images")).FullName;
            string folder = Directory.CreateDirectory(Path.Combine(library, "Métal")).FullName;
            Directory.CreateDirectory(Path.Combine(images, "Métal"));
            foreach (string file in new[] { "Banc.rfa", "~$Banc.rfa", "._F.rfa", "Corrompu.rfa", "Évier-42.rfa", "Fenêtre.RFA" })
                File.WriteAllText(Path.Combine(library, file), "fixture");
            File.WriteAllText(Path.Combine(folder, "Vanne.v2.0001.rfa"), "fixture");
            File.WriteAllText(Path.Combine(folder, "Vanne.v2.rfa"), "fixture");
            File.WriteAllText(Path.Combine(folder, "Vanne.v2.TXT"),
                ";Largeur##LENGTH##MILLIMETERS\nÉvier-42;800\nRobinet 75;900\nÉvier-42;800", Encoding.Unicode);
            File.WriteAllText(Path.Combine(folder, "Vanne.v2.RFA.SEARCH.JSON"), @"{""Keywords"":[""acier""]}");
            File.WriteAllText(Path.Combine(images, "Métal", "Vanne.v2.JPEG"), "fixture");
            File.WriteAllText(Path.Combine(library, "Banc.txt"), "Note");
            File.WriteAllText(Path.Combine(library, "Corrompu.txt"), ",Largeur##LENGTH##MILLIMETERS\n,200");
            File.WriteAllText(Path.Combine(library, "Fenêtre.txt"), ",Largeur##LENGTH##MILLIMETERS\nBaie-88,200");

            using var index = new FamilyIndexService(library, images);
            bool preliminary = false;
            index.IndexUpdated += () =>
            {
                var current = index.Search("robinet").FirstOrDefault();
                if (current?.CatalogTypeCount == 2 && !current.CreatedUtc.HasValue) preliminary = true;
            };
            index.StartAsync().GetAwaiter().GetResult();
            var rows = index.GetAll().ToList();
            Check(index.IsReady && rows.Count == 5 && rows.All(x => !x.Name.EndsWith(".0001")), "Familles visibles");
            var valve = rows.Single(x => x.Name == "Vanne.v2");
            Check(valve.CatalogTypeCount == 2 && valve.NormalizedTypes == "evier-42\nrobinet 75", "Types UTF-16 dédoublonnés");
            Check(preliminary, "Types disponibles avant les métadonnées");
            Check(valve.HasCatalogImage && valve.NormalizedKeywords.Contains("acier"), "JPEG et mots-clés");
            Check(rows.Single(x => x.Name == "Banc").CatalogTypeCount == 0, "Fichier de notes ignoré");
            Check(rows.Single(x => x.Name == "Corrompu").CatalogTypeCount == -1, "Erreur de catalogue isolée");
            Check(index.Search("BAIE-88").Single().Name == "Fenêtre", "Catalogue UTF-8");
            Check(index.Search("evier-42").Count() == 2, "Famille et type homonymes");
            Check(index.Search("ÉVIER-42", 1).Count() == 1, "Limite des résultats");
            Check(!index.Search("introuvable").Any(), "Type inconnu");
            Check(index.RefreshSearchMetadata(valve.Path) && index.Search("robinet 75").Single().Name == valve.Name,
                "Types conservés à l'actualisation");

            // The background renderer must also work in installations with no Demo directory.
            var assembly = typeof(FamilyIndexService).Assembly;
            using (var context = assembly.GetManifestResourceStream("BIMaestro.Previews.Context.rfa"))
                Check(context != null && context.Length > 0, "Document de contexte intégré");

            int invalidations = 0;
            index.IndexUpdated += () => invalidations++;
            const System.Reflection.BindingFlags hidden = System.Reflection.BindingFlags.NonPublic;
            var publish = typeof(FamilyIndexService).GetMethod("MarkPreviewPublished", hidden | System.Reflection.BindingFlags.Instance);
            var bench = rows.Single(x => x.Name == "Banc");
            Check(!bench.HasCatalogImage, "Vignette native avant publication");
            publish.Invoke(index, new object[] { bench.Path.ToUpperInvariant() });
            Check(bench.HasCatalogImage && !rows.Single(x => x.Name == "Fenêtre").HasCatalogImage && invalidations == 0,
                "Publication ciblée sans réindexer les autres cartes");

            var jobs = assembly.GetType("Famille.PreviewWorkerFiles", true);
            var relative = jobs.GetMethod("Relative", hidden | System.Reflection.BindingFlags.Static);
            string Relative(string file) => (string)relative.Invoke(null, new object[] { library + Path.DirectorySeparatorChar, file });
            Check(Relative(valve.Path) == Path.Combine("Métal", "Vanne.v2.rfa"), "Conserver le chemin miroir");
            Check(Relative(Path.Combine(library, "..", "Autre", "Vanne.rfa")) == null &&
                  Relative(Path.Combine(library + "-archives", "Vanne.rfa")) == null, "Refuser les chemins hors bibliothèque");
            Check(Relative(Path.Combine(library, "Banc.0001.rfa")) == null && Relative("Banc.rfa") == null,
                "Exclure les sauvegardes et chemins relatifs des demandes de rendu");

            // A fully illustrated library must finish without starting an external
            // process, even if a visible card is requested before scanning starts.
            string prefs = Directory.CreateDirectory(Path.Combine(root, "prefs-hd")).FullName;
            typeof(BIMaestro.Storage.UserDataStorage).GetField("ActiveRoot", hidden | System.Reflection.BindingFlags.Static)
                .SetValue(null, new Lazy<string>(() => prefs));
            string source = Directory.CreateDirectory(Path.Combine(root, "Source HD")).FullName;
            string target = Directory.CreateDirectory(Path.Combine(root, "Cible HD")).FullName;
            string rfa = Path.Combine(source, "Boîte.rfa");
            string png = Path.Combine(target, "Boîte.png");
            File.WriteAllText(rfa, "test");
            File.WriteAllText(png, "custom");
            File.WriteAllText(Path.Combine(source, "Boîte.0001.rfa"), "backup");
            var sessionType = assembly.GetType("Famille.AutoPreviewSession", true);
            var flags = hidden | System.Reflection.BindingFlags.Instance;
            object final = null;
            Action<object> report = item =>
            {
                if ((bool)item.GetType().GetProperty("Finished", flags).GetValue(item)) final = item;
            };
            using (var session = (IDisposable)Activator.CreateInstance(sessionType, flags, null,
                       new object[] { source, target, report }, null))
            {
                sessionType.GetMethod("SetVisible", flags).Invoke(session, new object[] { new[] { rfa, valve.Path } });
                sessionType.GetMethod("Start", flags).Invoke(session, null);
                var completion = (System.Threading.Tasks.Task)sessionType.GetProperty("Completion", flags).GetValue(session);
                Check(completion.Wait(5000) && final != null, "Fin sans moteur quand la bibliothèque est illustrée");
                Check((int)final.GetType().GetProperty("Failed", flags).GetValue(final) == 0 &&
                      (int)final.GetType().GetProperty("Written", flags).GetValue(final) == 0,
                    "Aucune tentative de lancer Revit pour les images protégées");
                Check(File.ReadAllText(png) == "custom" && Directory.GetFileSystemEntries(target).Length == 1,
                    "Conserver l’image sans créer de fichier annexe");
            }

            // A second browser follows a busy mirror instead of launching a second
            // writer. The other writer publishes in the opposite order.
            string first = Path.Combine(source, "01.rfa"), last = Path.Combine(source, "02.rfa");
            File.WriteAllText(first, "one");
            File.WriteAllText(last, "two");
            var clientType = assembly.GetType("Famille.PreviewWorkerClient", true);
            var record = assembly.GetType("Famille.PreviewRefresh", true)
                .GetMethod("Record", hidden | System.Reflection.BindingFlags.Static, null,
                    new[] { typeof(string), typeof(string) }, null);
            void Publish(string family)
            {
                string image = Path.Combine(target, Path.GetFileNameWithoutExtension(family) + ".png");
                File.WriteAllText(image, "image");
                record.Invoke(null, new object[] { family, image });
            }
            using (var owner = (IDisposable)Activator.CreateInstance(clientType, flags, null,
                       new object[] { source, target }, null))
            using (var waiting = new System.Threading.ManualResetEventSlim())
            using (var secondReady = new System.Threading.ManualResetEventSlim())
            {
                Check((bool)clientType.GetMethod("TryAcquire", flags | System.Reflection.BindingFlags.Public).Invoke(owner, null), "Réserver le dossier pour le premier producteur");
                int publications = 0;
                final = null;
                Action<object> receive = item =>
                {
                    report(item);
                    var path = (string)item.GetType().GetProperty("PublishedPath", flags).GetValue(item);
                    var message = (string)item.GetType().GetProperty("Message", flags).GetValue(item);
                    if (message != null && (message.Contains("occupé") || message.Contains("folder in use")))
                        waiting.Set();
                    if (path == null) return;
                    publications++;
                    if (path == last) secondReady.Set();
                };
                using (var reader = (IDisposable)Activator.CreateInstance(sessionType, flags, null,
                           new object[] { source, target, receive }, null))
                {
                    sessionType.GetMethod("SetVisible", flags).Invoke(reader, new object[] { new[] { first, last } });
                    sessionType.GetMethod("Start", flags).Invoke(reader, null);
                    var completion = (System.Threading.Tasks.Task)sessionType.GetProperty("Completion", flags).GetValue(reader);
                    Check(waiting.Wait(5000), "Suivi automatique d’un dossier occupé");
                    Publish(last);
                    Check(secondReady.Wait(5000) && !completion.IsCompleted, "Afficher une carte publiée hors ordre sans attendre la première");
                    // An external image may arrive without any companion file.
                    File.WriteAllText(Path.Combine(target, "01.png"), "custom");
                    Check(completion.Wait(5000) && final != null && publications == 2, "Deux cartes actualisées pendant le verrouillage");
                    Check((int)final.GetType().GetProperty("Failed", flags).GetValue(final) == 0 &&
                          (int)final.GetType().GetProperty("Written", flags).GetValue(final) == 0,
                        "Aucun moteur concurrent ni écriture du lecteur");
                }
            }
            Check(!File.Exists(Path.Combine(target, ".bimaestro-hd.lock")), "Libérer le dossier en fin de session");

            string demo = Path.Combine(args[0], "Familles");
            string previews = Path.Combine(args[0], "Images");
            using var demoIndex = new FamilyIndexService(demo, previews);
            demoIndex.StartAsync().GetAwaiter().GetResult();
            var families = demoIndex.GetAll().ToList();
            Check(demoIndex.IsReady && families.Count > 0 &&
                  families.Count == Directory.GetFiles(demo, "*.rfa", SearchOption.AllDirectories).Length, "Familles de démonstration");
            Check(families.Count(x => x.HasCatalogImage) == Directory.GetFiles(previews, "*.png", SearchOption.AllDirectories).Length,
                "Images de démonstration");
            Console.WriteLine("OK - {0} integration checks", _checks);
            return 0;
        }
        catch (Exception ex)
        {
            Console.Error.WriteLine(ex);
            return 1;
        }
    }
}
