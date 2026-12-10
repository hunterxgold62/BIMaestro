using Autodesk.Revit.UI;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;
using System;
using System.Collections.Generic;
using System.Collections.ObjectModel;
using System.ComponentModel;
using System.IO;
using System.Linq;
using System.Text;
using System.Threading;
using System.Threading.Tasks;

namespace BIMaestro.Codex
{
    internal enum QuickFamilyJobState { Running, Done, Failed, Cancelled }

    // Une demande de l'onglet IA du navigateur de familles.
    internal sealed class QuickFamilyJob : INotifyPropertyChanged
    {
        private readonly SynchronizationContext ui;
        private QuickFamilyJobState state = QuickFamilyJobState.Running;
        private string status = "Claude analyse la demande…";
        private double progress = 5;
        private string resultPath, error, summary;
        internal readonly CancellationTokenSource Cancellation = new CancellationTokenSource();
        internal bool HoldsRevit;

        internal QuickFamilyJob(string prompt)
        {
            ui = SynchronizationContext.Current;
            Prompt = prompt;
            Id = DateTime.Now.ToString("yyyyMMdd_HHmmss") + "_" + Guid.NewGuid().ToString("N").Substring(0, 6);
        }

        public string Id { get; }
        public string Prompt { get; }
        public string ShortPrompt => Prompt.Length > 70 ? Prompt.Substring(0, 70) + "…" : Prompt;
        public QuickFamilyJobState State { get => state; internal set => Set(ref state, value, nameof(State), nameof(IsRunning), nameof(IsDone), nameof(IsFailed)); }
        public bool IsRunning => state == QuickFamilyJobState.Running;
        public bool IsDone => state == QuickFamilyJobState.Done;
        public bool IsFailed => state == QuickFamilyJobState.Failed || state == QuickFamilyJobState.Cancelled;
        public string Status { get => status; internal set => Set(ref status, value, nameof(Status)); }
        public double Progress { get => progress; internal set => Set(ref progress, Math.Max(progress, Math.Min(100, value)), nameof(Progress)); }
        public string ResultPath { get => resultPath; internal set => Set(ref resultPath, value, nameof(ResultPath), nameof(ResultName)); }
        public string ResultName => resultPath == null ? null : Path.GetFileNameWithoutExtension(resultPath);
        public string Error { get => error; internal set => Set(ref error, value, nameof(Error)); }
        public string Summary { get => summary; internal set => Set(ref summary, value, nameof(Summary)); }

        public event PropertyChangedEventHandler PropertyChanged;
        private void Set<T>(ref T field, T value, params string[] names)
        {
            field = value;
            void Raise() { foreach (var name in names) PropertyChanged?.Invoke(this, new PropertyChangedEventArgs(name)); }
            if (ui == null || SynchronizationContext.Current == ui) Raise(); else ui.Post(_ => Raise(), null);
        }
    }

    // Création rapide de familles depuis l'onglet IA du navigateur : Claude Opus en effort
    // moyen, compte Claude Code du poste, recherche Web autorisée, aucune fenêtre Revit ouverte.
    // Les RFA sont rangés avec ceux de Famille IA ; un petit fichier décrit la demande d'origine.
    // La construction se fait dans un Revit séparé (même liaison que Famille IA), lancé réduit à la
    // première demande puis réutilisé : le Revit de l'utilisateur n'est jamais bloqué.
    internal static class QuickFamilyService
    {
        internal const string Model = "claude-opus-5-5";
        internal const string Effort = "medium";
        internal const string ModelLabel = "Claude · Opus 5.5 · medium";
        internal const string MetadataFileName = "bimaestro-ia.json";
        private static readonly string WorkRoot = Path.Combine(
            Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "BIMaestro", "Claude", "Rapide");
        private static readonly string SeenPath = Path.Combine(WorkRoot, "vues.json");

        private const string QuickInstructions =
            "MODE CRÉATION RAPIDE (onglet IA du navigateur de familles). L'utilisateur ne voit pas la discussion : il attend seulement le RFA. " +
            "Ne pose AUCUNE question et n'attends aucune réponse. Choisis des dimensions et matériaux courants en France, et note-les dans assumptions. " +
            "Crée une NOUVELLE famille indépendante (load_into_project=false, place_at_origin=false), sans outil de projet, de sélection ni d'ouverture de famille. " +
            "Un garde-corps devient ici un modèle figé en famille, pas un type système. " +
            "Valide puis enregistre en une seule tentative propre ; corrige une erreur si besoin. " +
            "Termine par une seule phrase courte qui résume la famille créée (nom, dimensions principales, paramètres modifiables).\n\nDemande :\n";

        private static readonly SemaphoreSlim revitGate = new SemaphoreSlim(1, 1);

        internal static ObservableCollection<QuickFamilyJob> Jobs { get; } = new ObservableCollection<QuickFamilyJob>();
        internal static event Action<QuickFamilyJob> JobFinished;

        internal static IEnumerable<string> FamilyRoots => new[] { CodexFamilyBuilder.ClaudeOutputRoot, CodexFamilyBuilder.OutputRoot };

        internal static QuickFamilyJob Start(string prompt)
        {
            var job = new QuickFamilyJob(prompt.Trim());
            Jobs.Insert(0, job);
            WarmUpSeparateRevit();
            _ = RunAsync(job);
            return job;
        }

        internal static void Cancel(QuickFamilyJob job)
        {
            if (job == null || !job.IsRunning) return;
            job.Cancellation.Cancel();
            if (job.HoldsRevit) _ = separateClient?.CancelAsync();
        }

        // ---- Revit séparé ------------------------------------------------------------------
        // Accessed from the UI thread only (Start, and tool calls posted on its context).
        private static System.Diagnostics.Process separateProcess;
        private static CodexDedicatedRevitClient separateClient;
        private static Task<CodexDedicatedRevitClient> separateStarting;

        private static bool SeparateReady => separateClient != null && separateProcess != null && !separateProcess.HasExited;

        // Started with the request, so Revit loads while Claude analyses it.
        private static void WarmUpSeparateRevit() =>
            SeparateRevitAsync().ContinueWith(t => { _ = t.Exception; }, TaskContinuationOptions.OnlyOnFaulted);

        private static Task<CodexDedicatedRevitClient> SeparateRevitAsync()
        {
            if (SeparateReady) return Task.FromResult(separateClient);
            if (separateStarting == null || separateStarting.IsCompleted) separateStarting = StartSeparateRevitAsync();
            return separateStarting;
        }

        private static async Task<CodexDedicatedRevitClient> StartSeparateRevitAsync()
        {
            separateClient = null;
            separateProcess?.Dispose();
            var (process, client) = CodexDedicatedRevitClient.Launch(minimized: true);
            separateProcess = process;
            try { await client.WaitReadyAsync(process); }
            catch
            {
                try { if (!process.HasExited) process.Kill(); } catch (Exception) { }
                separateProcess = null;
                throw;
            }
            separateClient = client;
            return client;
        }

        // Closes the separate Revit with the user's Revit. It holds no user document: the
        // created families are saved and closed by the builder.
        internal static void Shutdown()
        {
            try { if (separateProcess != null && !separateProcess.HasExited) separateProcess.CloseMainWindow(); }
            catch (Exception) { }
        }

        internal static void Dismiss(QuickFamilyJob job)
        {
            if (job == null) return;
            Cancel(job);
            Jobs.Remove(job);
        }

        private static async Task RunAsync(QuickFamilyJob job)
        {
            var token = job.Cancellation.Token;
            string lastMessage = null;
            try
            {
                // Claude Code replaces claude.exe when it updates itself: absent for a few seconds.
                string executable = ClaudeClient.FindExecutable();
                for (int attempt = 0; executable == null && attempt < 30; attempt++)
                {
                    job.Status = "Recherche de Claude Code (mise à jour en cours ?)…";
                    await Task.Delay(1000, token);
                    executable = ClaudeClient.FindExecutable();
                }
                if (executable == null)
                    throw new InvalidOperationException("Claude Code est introuvable sur ce poste depuis 30 s. Installe-le, connecte-toi une fois dans Famille IA, puis réessaie.");
                string storage = Path.Combine(WorkRoot, job.Id);
                using (var client = new ClaudeClient(executable, storage))
                {
                    job.Status = "Vérification du compte Claude…";
                    if (!await client.IsAuthenticatedAsync())
                        throw new InvalidOperationException("Claude n'est pas connecté sur ce poste. Ouvre Famille IA une fois avec Claude pour te connecter, puis réessaie.");
                    job.Status = "Claude analyse la demande…";
                    job.Progress = 10;
                    var recovery = new CodexToolRecovery();
                    await client.AskAsync(QuickInstructions + job.Prompt, null, Model, Effort,
                        (tool, args) => CallRevitAsync(job, recovery, tool, args, token),
                        message => { if (!string.IsNullOrWhiteSpace(message)) lastMessage = message.Trim(); },
                        token, dedicatedSession: true, internetAccess: true, recovery: recovery);
                }
                // Claude may stop talking while Revit still finishes a long operation
                // (answered « en_cours »): wait for it instead of declaring a failure.
                while (job.HoldsRevit) await Task.Delay(1000, token);
                token.ThrowIfCancellationRequested();
                if (job.ResultPath == null || !File.Exists(job.ResultPath))
                    throw new InvalidOperationException(string.IsNullOrWhiteSpace(lastMessage)
                        ? "Claude n'a pas enregistré de famille pour cette demande."
                        : "Pas de famille enregistrée. Claude : " + Shorten(lastMessage, 400));
                job.Summary = Shorten(lastMessage, 300);
                WriteMetadata(job);
                job.Progress = 100;
                job.Status = "Nouvelle famille prête";
                job.State = QuickFamilyJobState.Done;
            }
            catch (OperationCanceledException)
            {
                job.Error = "Création arrêtée. Aucun RFA partiel n'a été enregistré.";
                job.State = QuickFamilyJobState.Cancelled;
            }
            catch (Exception ex)
            {
                job.Error = Shorten(ex.Message, 500);
                job.State = QuickFamilyJobState.Failed;
            }
            finally
            {
                JobFinished?.Invoke(job);
                try { Directory.Delete(Path.Combine(WorkRoot, job.Id), true); } catch { }
            }
        }

        private static async Task<string> CallRevitAsync(QuickFamilyJob job, CodexToolRecovery recovery, string tool, JObject args, CancellationToken token)
        {
            job.Status = Phase(tool, false);
            await revitGate.WaitAsync(token);
            try
            {
                job.HoldsRevit = true;
                if (!SeparateReady) job.Status = "Démarrage du Revit séparé (première création, environ 1 min)…";
                var starting = SeparateRevitAsync();
                if (await Task.WhenAny(starting, Task.Delay(Timeout.Infinite, token)) != starting) token.ThrowIfCancellationRequested();
                CodexDedicatedRevitClient client;
                try { client = await starting; }
                catch (Exception ex) when (!(ex is OperationCanceledException))
                {
                    throw new InvalidOperationException("Le Revit séparé n'a pas pu démarrer : " + ex.Message +
                        " Ferme les Revit inutiles ou vérifie la mémoire disponible, puis réessaie.", ex);
                }
                job.Status = Phase(tool, true);
                job.Progress = PhaseProgress(tool);
                object result = await recovery.ExecuteAsync(tool, args,
                    () => client.CallAsync(tool, args, shareContext: true, allowChanges: true, applyDirectly: true, useClaude: true, backgroundCreation: true),
                    message => job.Status = message, token);
                if (result is CodexFamilyArtifact artifact)
                {
                    if (artifact.FilePath != null) job.ResultPath = artifact.FilePath;
                    return JsonConvert.SerializeObject(artifact.Report);
                }
                return JsonConvert.SerializeObject(result);
            }
            catch (OperationCanceledException) when (token.IsCancellationRequested) { throw; }
            catch (Exception ex)
            {
                if (ex is CodexToolRecoveryException recovered) return recovered.Detail.ToString(Formatting.None);
                return JsonConvert.SerializeObject(new { tool, error = ex.Message,
                    instruction = "Corriger la cause exacte et réessayer une fois, sans poser de question." });
            }
            finally
            {
                job.HoldsRevit = false;
                revitGate.Release();
            }
        }

        private static string Phase(string tool, bool started)
        {
            if (!started) return "En attente de Revit (une autre création est en cours)…";
            if (tool.StartsWith("revit_validate", StringComparison.Ordinal)) return "Vérification de la géométrie…";
            if (tool.StartsWith("revit_create", StringComparison.Ordinal)) return "Construction dans le Revit séparé…";
            if (tool == "revit_prepare_family" || tool.Contains("contract") || tool.Contains("template")) return "Préparation du gabarit…";
            return "Lecture des capacités Revit…";
        }

        private static double PhaseProgress(string tool)
        {
            if (tool.StartsWith("revit_validate", StringComparison.Ordinal)) return 45;
            if (tool.StartsWith("revit_create", StringComparison.Ordinal)) return 65;
            return 25;
        }

        private static string Shorten(string value, int max)
        {
            if (string.IsNullOrWhiteSpace(value)) return null;
            value = value.Trim();
            return value.Length > max ? value.Substring(0, max) + "…" : value;
        }

        private static void WriteMetadata(QuickFamilyJob job)
        {
            try
            {
                var data = new JObject
                {
                    ["prompt"] = job.Prompt, ["summary"] = job.Summary, ["model"] = Model, ["effort"] = Effort,
                    ["source"] = "navigateur", ["createdUtc"] = DateTime.UtcNow.ToString("o"), ["rfa"] = Path.GetFileName(job.ResultPath)
                };
                File.WriteAllText(Path.Combine(Path.GetDirectoryName(job.ResultPath), MetadataFileName), data.ToString(Formatting.Indented), new UTF8Encoding(false));
            }
            catch { /* La famille reste utilisable sans sa description. */ }
        }

        // Demande d'origine et résumé, quand la famille vient de l'onglet IA.
        internal static (string prompt, string summary) ReadMetadata(string rfaPath)
        {
            try
            {
                string path = Path.Combine(Path.GetDirectoryName(rfaPath) ?? "", MetadataFileName);
                if (!File.Exists(path)) return (null, null);
                var data = JObject.Parse(File.ReadAllText(path, Encoding.UTF8));
                return ((string)data["prompt"], (string)data["summary"]);
            }
            catch { return (null, null); }
        }

        // Toutes les familles créées par Famille IA (Claude ou Codex) et par l'onglet IA sur ce poste.
        internal static List<string> ListFamilies()
        {
            var files = new List<FileInfo>();
            foreach (string root in FamilyRoots.Distinct(StringComparer.OrdinalIgnoreCase))
            {
                if (!Directory.Exists(root)) continue;
                try
                {
                    foreach (var folder in new DirectoryInfo(root).EnumerateDirectories())
                        try
                        {
                            files.AddRange(folder.EnumerateFiles("*.rfa")
                                .Where(f => !System.Text.RegularExpressions.Regex.IsMatch(f.Name, @"\.\d{4}\.rfa$", System.Text.RegularExpressions.RegexOptions.IgnoreCase)));
                        }
                        catch (IOException) { } catch (UnauthorizedAccessException) { }
                }
                catch (IOException) { } catch (UnauthorizedAccessException) { }
            }
            return files.OrderByDescending(f => f.CreationTimeUtc).Select(f => f.FullName).ToList();
        }

        // Pastille « nouvelle » : famille de l'onglet IA jamais chargée ni ouverte.
        private static HashSet<string> seen;
        private static HashSet<string> Seen
        {
            get
            {
                if (seen != null) return seen;
                seen = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
                try { if (File.Exists(SeenPath)) foreach (var p in JArray.Parse(File.ReadAllText(SeenPath))) seen.Add((string)p); }
                catch { }
                return seen;
            }
        }

        internal static bool IsUnseen(string rfaPath) =>
            !Seen.Contains(rfaPath) && File.Exists(Path.Combine(Path.GetDirectoryName(rfaPath) ?? "", MetadataFileName));

        internal static void MarkSeen(string rfaPath)
        {
            if (string.IsNullOrEmpty(rfaPath) || !Seen.Add(rfaPath)) return;
            try
            {
                Directory.CreateDirectory(WorkRoot);
                File.WriteAllText(SeenPath, new JArray(Seen.ToArray()).ToString(Formatting.None), new UTF8Encoding(false));
            }
            catch { }
        }
    }
}
