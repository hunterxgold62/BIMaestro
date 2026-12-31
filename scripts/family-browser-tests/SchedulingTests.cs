using Famille;
using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;

// Compile the real scheduler and transport without loading the Autodesk UI assemblies.
namespace BIMaestro.Localization
{
    internal static class UiLanguage { internal static string T(string fr, string en) => fr; }
}
namespace Famille { internal sealed class PreviewWorkerApplication { } }

internal static class SchedulingTests
{
    private sealed class FakeWorker : IPreviewWorker
    {
        internal Func<string, string> Render;
        internal bool Disposed;
        public bool TryAcquire() => true;
        public Task StartAsync(CancellationToken token) => Task.CompletedTask;
        public Task<string> RenderAsync(string path, CancellationToken token) => Task.FromResult(Render(path));
        public void Dispose() => Disposed = true;
    }

    internal static void Run(string root, Action<bool, string> check)
    {
        var load = new PreviewResources();
        check(load.Evaluate(true, 1400, 25) == PreviewPressure.Memory, "Mémoire avant démarrage");
        check(load.Evaluate(true, 1600, 30) == PreviewPressure.Memory, "Pas de relance au seuil");
        check(load.Evaluate(true, 2500, 35) == PreviewPressure.Normal, "Reprise après libération mémoire");
        check(load.Evaluate(false, 1024, 97) == PreviewPressure.Normal, "Pic ponctuel");
        check(load.Evaluate(false, 1024, 95) == PreviewPressure.Cpu, "Pause CPU");
        check(load.Evaluate(false, 1024, 85) == PreviewPressure.Cpu, "Hystérésis CPU");
        check(load.Evaluate(false, 1024, 64) == PreviewPressure.Normal, "Reprise CPU");
        check(load.Evaluate(false, 640, 12) == PreviewPressure.Memory, "Pause mémoire entre familles");
        var eta = new PreviewTiming();
        eta.Add(TimeSpan.FromSeconds(10));
        check(eta.Minutes(60) == 0, "Estimation différée");
        eta.Add(TimeSpan.FromSeconds(20));
        check(eta.Minutes(5) == 2 && eta.Minutes(0) == 0, "Temps moyen arrondi");
        eta.Add(TimeSpan.FromSeconds(60));
        check(eta.Minutes(5) == 3, "Réévaluer les durées");

        string source = Path.Combine(root, "scheduler"), images = source + "-images", cache = source + "-local";
        Directory.CreateDirectory(source);
        Directory.CreateDirectory(images);
        string[] paths = Enumerable.Range(1, 4).Select(n => Path.Combine(source, n + ".rfa")).ToArray();
        foreach (var f in paths) File.WriteAllText(f, f);
        var now = DateTime.UtcNow;
        var failures = new PreviewFailures(cache, images, "2024");
        string first = paths[0];
        failures.Remember(first, PreviewRefresh.Stamp(first), now);
        check(new PreviewFailures(cache, images, "2024").Deferred(first, now), "Conserver les échecs entre sessions");
        check(!new PreviewFailures(cache, images, "2025").Deferred(first, now), "Isoler les versions");
        check(!new PreviewFailures(cache, images + "2", "2024").Deferred(first, now), "Isoler les dossiers");
        check(!failures.Deferred(first, now.AddHours(24)), "Expiration du délai");
        File.AppendAllText(first, "2");
        check(!failures.Deferred(first, now), "Famille corrigée avant échéance");

        var workers = new List<FakeWorker>();
        var attempts = new List<string>();
        var reports = new List<AutoPreviewStatus>();
        void Batch(Func<string, string> render, bool retry = false)
        {
            workers.Clear();
            attempts.Clear();
            reports.Clear();
            using var batch = new AutoPreviewSession(source, images, reports.Add)
            {
                Failures = failures,
                RetryFailures = retry,
                Pressure = _ => PreviewPressure.Normal,
                CreateWorker = () =>
                {
                    if (workers.Any(w => !w.Disposed)) throw new Exception("Deux producteurs simultanés");
                    var w = new FakeWorker { Render = path => { attempts.Add(path); return render(path); } };
                    workers.Add(w);
                    return w;
                }
            };
            check(batch.Matches(source, images) && !batch.Matches(source, source), "Rattachement au bon dossier");
            batch.SetVisible(paths);
            batch.Start();
            check(batch.Completion.Wait(20000) && reports.Last().Finished, "Fin de la session");
            check(workers.All(w => w.Disposed), "Toutes les sessions libérées");
        }

        Batch(p => p == first ? "invalid" : PreviewWorkerFiles.Written);
        check(attempts.SequenceEqual(paths) && reports.Last().Failed == 1, "Erreur de famille sans arrêter le lot");
        Batch(p => PreviewWorkerFiles.Written);
        check(attempts.SequenceEqual(paths.Skip(1)) && reports.Last().Failed == 1, "Ne pas répéter le rendu en erreur");
        Batch(p => PreviewWorkerFiles.Written, true);
        check(attempts.SequenceEqual(paths) && !failures.Deferred(first, DateTime.UtcNow), "Réessai explicite");
        Batch(p => throw new InvalidOperationException("closed"));
        check(workers.Count == 1 && attempts.Count == 1 && !failures.Deferred(first, DateTime.UtcNow), "Fermeture volontaire");
        Batch(p => throw new PreviewInterruption("blocked", false, true));
        check(workers.Count == 1 && attempts.Count == 1 && failures.Deferred(first, DateTime.UtcNow), "Aucun doublon si la fenêtre reste bloquée");
        Batch(p => p == first || p == paths[2] ? throw new PreviewInterruption("crash", true, true) : PreviewWorkerFiles.Written, true);
        check(workers.Count == 2 && attempts.SequenceEqual(paths.Take(3)) && reports.Last().Written == 1,
            "Une seule relance après arrêt confirmé, reprise sur la famille suivante");
        check(failures.Deferred(first, DateTime.UtcNow) && failures.Deferred(paths[2], DateTime.UtcNow),
            "Les deux familles en échec sont isolées");
        Batch(p => throw new PreviewInterruption("timeout", false, false), true);
        check(attempts.Count == 1 && workers.Count == 1, "Pas de relance sans arrêt confirmé");
        check(Directory.GetFiles(images).Length == 0 && Directory.GetFiles(source).Length == paths.Length, "Le cache reste local");
    }
}
