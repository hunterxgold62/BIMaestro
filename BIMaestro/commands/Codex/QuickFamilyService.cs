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
        private string status = "Choix de l'IA : Claude, sinon Codex…";
        private double progress = 5;
        private string resultPath, error, summary;
        internal readonly CancellationTokenSource Cancellation = new CancellationTokenSource();
        internal bool HoldsRevit;
        // Revit operations requested so far: Claude hands over to Codex only before the first one.
        internal int ToolCalls;
        internal string ModelId, Effort;
        internal SynchronizationContext Ui => ui;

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

    internal enum QuickEngine { None, Claude, Codex }

    // Résultat du test de connexion des deux IA, affiché dans l'onglet IA.
    internal sealed class QuickEngineStatus
    {
        internal bool ClaudeReady, CodexReady, CodexInstalled, CodexSignedIn;
        internal string ClaudeDetail, CodexDetail, CodexModel, CodexLabel, CodexEffort;
        internal QuickEngine Chosen => ClaudeReady ? QuickEngine.Claude : CodexReady ? QuickEngine.Codex : QuickEngine.None;
    }

    // Création rapide de familles depuis l'onglet IA du navigateur, en mode auto : Claude Opus 5.5
    // en effort moyen (compte Claude Code du poste) en priorité ; si Claude est absent, déconnecté
    // ou échoue avant toute opération Revit, Codex GPT-6.3-Astra (compte ChatGPT de Famille IA)
    // prend la demande. Recherche Web autorisée, aucune fenêtre Revit ouverte.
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

        // ---- Test de connexion -------------------------------------------------------------
        internal static QuickEngineStatus LastStatus { get; private set; }
        internal static DateTime LastStatusUtc { get; private set; }

        // Tests both accounts for real (Claude auth status, Codex account/read and model/list).
        internal static async Task<QuickEngineStatus> ProbeAsync()
        {
            var status = new QuickEngineStatus();
            await Task.WhenAll(ProbeClaudeAsync(status), ProbeCodexAsync(status));
            LastStatus = status;
            LastStatusUtc = DateTime.UtcNow;
            return status;
        }

        private static async Task ProbeClaudeAsync(QuickEngineStatus status)
        {
            try
            {
                string executable = ClaudeClient.FindExecutable();
                if (executable == null) { status.ClaudeDetail = "Claude Code n'est pas installé sur ce poste."; return; }
                using (var client = new ClaudeClient(executable, Path.Combine(WorkRoot, "test")))
                    status.ClaudeReady = await client.IsAuthenticatedAsync();
                status.ClaudeDetail = status.ClaudeReady ? "Claude connecté : Opus 5.5 · medium." : "Claude Code est installé mais pas connecté.";
            }
            catch (Exception ex) { status.ClaudeDetail = "Claude indisponible : " + Shorten(ex.Message, 200); }
        }

        private static async Task ProbeCodexAsync(QuickEngineStatus status)
        {
            try
            {
                string executable = CodexClient.FindExecutable();
                if (executable == null) { status.CodexDetail = "Codex n'est pas installé sur ce poste."; return; }
                status.CodexInstalled = true;
                using (var client = new CodexClient())
                {
                    await client.StartAsync(executable);
                    var choice = await CodexChoiceAsync(client);
                    status.CodexReady = choice.Problem == null;
                    status.CodexSignedIn = choice.SignedIn;
                    status.CodexModel = choice.Model; status.CodexLabel = choice.Label; status.CodexEffort = choice.Effort;
                    status.CodexDetail = choice.Problem ?? "Codex connecté (ChatGPT " + choice.Plan + ") : " + choice.Label + " · " + choice.Effort + ".";
                }
            }
            catch (Exception ex) { status.CodexDetail = "Codex indisponible : " + Shorten(ex.Message, 200); }
        }

        private sealed class CodexChoice { internal string Model, Label, Effort, Plan, Problem; internal bool SignedIn = true; }

        // Same account and model rules as Famille IA: ChatGPT sign-in only, newest Astra, effort low.
        private static async Task<CodexChoice> CodexChoiceAsync(CodexClient client)
        {
            var account = (await client.RequestAsync("account/read", new { refreshToken = true }))["account"] as JObject;
            if ((string)account?["type"] != "chatgpt")
                return new CodexChoice { Problem = "Codex est installé mais pas connecté à un compte ChatGPT.", SignedIn = false };
            var models = new List<JToken>();
            string cursor = null;
            do
            {
                var page = await client.RequestAsync("model/list", new { limit = 100, includeHidden = false, cursor });
                models.AddRange(page["data"] ?? new JArray());
                cursor = (string)page["nextCursor"];
            } while (!string.IsNullOrEmpty(cursor));
            string preferred = CodexClient.PreferredModel(models.Select(m => (string)m["model"]));
            var model = models.FirstOrDefault(m => (string)m["model"] == preferred)
                ?? models.FirstOrDefault(m => m.Value<bool?>("isDefault") == true) ?? models.FirstOrDefault();
            if (model == null) return new CodexChoice { Problem = "Codex est connecté mais ce compte ne propose aucun modèle." };
            string limit = await CodexUsageProblemAsync(client);
            if (limit != null) return new CodexChoice { Problem = limit };
            var efforts = (model["supportedReasoningEfforts"] ?? new JArray()).Select(e => (string)e["reasoningEffort"]).ToArray();
            string id = (string)model["model"];
            return new CodexChoice
            {
                Model = id, Label = (string)model["displayName"] ?? id, Plan = (string)account["planType"],
                Effort = CodexClient.IsAstra(id) && efforts.Contains("low") ? "low" : (string)model["defaultReasoningEffort"] ?? efforts.FirstOrDefault()
            };
        }

        // Signed in but out of messages (ChatGPT plan limit): not available, with the reset time.
        // Older Codex builds without this request are treated as available.
        private static async Task<string> CodexUsageProblemAsync(CodexClient client)
        {
            JToken limits;
            try { limits = await client.RequestAsync("account/rateLimits/read", new { }); }
            catch (InvalidOperationException) { return null; }
            if (limits.Value<bool?>("ordinaryUsageAllowed") != false) return null;
            var windows = new[] { limits["rateLimits"]?["primary"], limits["rateLimits"]?["secondary"] }
                .OfType<JObject>().Where(w => w.Value<double?>("usedPercent") >= 100 && w.Value<long?>("resetsAt") > 0)
                .Select(w => DateTimeOffset.FromUnixTimeSeconds(w.Value<long>("resetsAt")).LocalDateTime).ToArray();
            if (windows.Length == 0) return "Codex est connecté mais la limite d'usage du compte ChatGPT est atteinte.";
            DateTime reset = windows.Max();
            return "Codex est connecté mais la limite d'usage du compte ChatGPT est atteinte (reprise " +
                (reset.Date == DateTime.Today ? "à " + reset.ToString("HH:mm") : "le " + reset.ToString("d MMM 'à' HH:mm", new System.Globalization.CultureInfo("fr-FR"))) + ").";
        }

        // ---- Connexion Codex depuis l'onglet IA ---------------------------------------------
        private static CodexClient loginClient;

        // Opens the official ChatGPT sign-in; completed(true) once Codex confirms it. The login
        // is stored in BIMaestro's Codex profile, so Famille IA is connected too.
        internal static async Task StartCodexLoginAsync(Action<bool> completed)
        {
            string executable = CodexClient.FindExecutable()
                ?? throw new InvalidOperationException("Codex n'est pas installé sur ce poste. Installe l'application Codex, puis réessaie.");
            loginClient?.Dispose();
            var client = new CodexClient();
            loginClient = client;
            void Finish(bool succeeded)
            {
                if (loginClient != client) return;
                loginClient = null;
                Task.Run(() => client.Dispose());
                completed?.Invoke(succeeded);
            }
            client.Notification += (method, data) =>
            {
                if (method == "account/login/completed") Finish(data.Value<bool?>("success") == true);
            };
            try
            {
                await client.StartAsync(executable);
                var login = await client.RequestAsync("account/login/start", new { type = "chatgpt" });
                string url = (string)login["authUrl"];
                if (!Uri.TryCreate(url, UriKind.Absolute, out var uri) || uri.Scheme != "https" ||
                    (uri.Host != "auth.openai.com" && uri.Host != "chatgpt.com"))
                    throw new InvalidOperationException("Codex n'a pas renvoyé une page de connexion OpenAI reconnue.");
                System.Diagnostics.Process.Start(new System.Diagnostics.ProcessStartInfo(url) { UseShellExecute = true });
            }
            catch
            {
                if (loginClient == client) loginClient = null;
                client.Dispose();
                throw;
            }
            // Sign-in abandoned in the browser: release Codex after 10 min.
            _ = Task.Delay(TimeSpan.FromMinutes(10)).ContinueWith(_ => Finish(false));
        }

        // ---- Création ----------------------------------------------------------------------
        private sealed class EngineUnavailableException : Exception { internal EngineUnavailableException(string message) : base(message) { } }

        private static async Task RunAsync(QuickFamilyJob job)
        {
            var token = job.Cancellation.Token;
            string lastMessage = null;
            void Reply(string message) { if (!string.IsNullOrWhiteSpace(message)) lastMessage = message.Trim(); }
            string engine = "Claude";
            try
            {
                string claudeProblem = await RunClaudeAsync(job, Reply, token);
                if (claudeProblem != null)
                {
                    engine = "Codex";
                    job.Status = "Claude indisponible : bascule sur Codex…";
                    try { await RunCodexAsync(job, Reply, token); }
                    catch (EngineUnavailableException ex)
                    {
                        throw new InvalidOperationException(claudeProblem + " " + ex.Message +
                            " Connecte Claude ou Codex (bouton « Tester » de l'onglet IA), puis réessaie.");
                    }
                }
                // The model may stop talking while Revit still finishes a long operation
                // (answered « en_cours »): wait for it instead of declaring a failure.
                while (job.HoldsRevit) await Task.Delay(1000, token);
                token.ThrowIfCancellationRequested();
                if (job.ResultPath == null || !File.Exists(job.ResultPath))
                    throw new InvalidOperationException(string.IsNullOrWhiteSpace(lastMessage)
                        ? engine + " n'a pas enregistré de famille pour cette demande."
                        : "Pas de famille enregistrée. " + engine + " : " + Shorten(lastMessage, 400));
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

        // Claude Opus first. Returns null when Claude handled the request, otherwise why Codex
        // should take it: Claude absent, signed out, or failing before any Revit operation.
        private static async Task<string> RunClaudeAsync(QuickFamilyJob job, Action<string> reply, CancellationToken token)
        {
            // Claude Code replaces claude.exe when it updates itself: absent for a few seconds.
            // Waited for only when Claude was seen recently, otherwise Codex starts at once.
            string executable = ClaudeClient.FindExecutable();
            for (int attempt = 0; executable == null && LastStatus?.ClaudeReady == true && attempt < 30; attempt++)
            {
                job.Status = "Recherche de Claude Code (mise à jour en cours ?)…";
                await Task.Delay(1000, token);
                executable = ClaudeClient.FindExecutable();
            }
            if (executable == null) return "Claude Code est introuvable sur ce poste.";
            string storage = Path.Combine(WorkRoot, job.Id);
            using (var client = new ClaudeClient(executable, storage))
            {
                job.Status = "Vérification du compte Claude…";
                try
                {
                    if (!await client.IsAuthenticatedAsync()) return "Claude n'est pas connecté sur ce poste.";
                }
                catch (Exception ex) when (!(ex is OperationCanceledException)) { return "Claude ne répond pas : " + Shorten(ex.Message, 200); }
                job.ModelId = Model; job.Effort = Effort;
                job.Status = "Claude Opus 5.5 analyse la demande…";
                job.Progress = 10;
                var recovery = new CodexToolRecovery();
                try
                {
                    await client.AskAsync(QuickInstructions + job.Prompt, null, Model, Effort,
                        (tool, args) => CallRevitAsync(job, recovery, tool, args, true, token),
                        reply, token, dedicatedSession: true, internetAccess: true, recovery: recovery);
                }
                // Quota, overload or lost connection before anything reached Revit: Codex can
                // start over cleanly. After a Revit operation, the error stays Claude's.
                catch (Exception ex) when (!(ex is OperationCanceledException) && !token.IsCancellationRequested && job.ToolCalls == 0)
                {
                    return "Claude n'a pas pu traiter la demande (" + Shorten(ex.Message, 200) + ").";
                }
            }
            return null;
        }

        // Codex GPT-6.3-Astra, through the ChatGPT account of BIMaestro's Codex profile (Famille IA).
        private static async Task RunCodexAsync(QuickFamilyJob job, Action<string> reply, CancellationToken token)
        {
            string executable = CodexClient.FindExecutable() ?? throw new EngineUnavailableException("Codex n'est pas installé non plus.");
            using (var client = new CodexClient())
            {
                string threadId = null, turnId = null;
                TaskCompletionSource<JObject> turnDone = null;
                var message = new StringBuilder();
                var recovery = new CodexToolRecovery();
                client.Notification += (method, data) =>
                {
                    if (threadId == null || (string)data["threadId"] != threadId) return;
                    var item = data["item"] as JObject;
                    if (method == "item/agentMessage/delta") lock (message) message.Append((string)data["delta"]);
                    else if (method == "item/completed" && (string)item?["type"] == "agentMessage")
                    {
                        string text = (string)item["text"];
                        lock (message) { if (string.IsNullOrWhiteSpace(text)) text = message.ToString(); message.Clear(); }
                        reply(text);
                    }
                    else if (method == "turn/completed") turnDone?.TrySetResult(data["turn"] as JObject ?? new JObject());
                };
                client.Disconnected += () => turnDone?.TrySetException(new IOException("Codex s'est arrêté pendant la création."));
                client.ServerRequest = (method, data) => OnUi(job, async () =>
                {
                    if (method == "item/tool/call")
                    {
                        string text = await CallRevitAsync(job, recovery, (string)data["tool"], data["arguments"] as JObject ?? new JObject(), false, token);
                        return (object)new { success = true, contentItems = new[] { new { type = "inputText", text } } };
                    }
                    // No command execution or file change in background creation.
                    if (method == "item/commandExecution/requestApproval" || method == "item/fileChange/requestApproval")
                        return new { decision = "decline" };
                    throw new InvalidOperationException("Opération non autorisée en création rapide.");
                });

                job.Status = "Démarrage de Codex…";
                CodexChoice choice;
                try
                {
                    await client.StartAsync(executable);
                    choice = await CodexChoiceAsync(client);
                }
                catch (Exception ex) when (!(ex is OperationCanceledException)) { throw new EngineUnavailableException("Codex ne démarre pas : " + Shorten(ex.Message, 200)); }
                if (choice.Problem != null) throw new EngineUnavailableException(choice.Problem);
                token.ThrowIfCancellationRequested();
                job.ModelId = choice.Model; job.Effort = choice.Effort;

                var thread = await client.RequestAsync("thread/start", JObject.FromObject(new
                {
                    model = choice.Model, modelProvider = "openai", cwd = CodexClient.WorkDirectory,
                    sandbox = "read-only", approvalPolicy = "on-request", approvalsReviewer = "user",
                    config = new { web_search = "live" }, ephemeral = true, environments = new object[0],
                    dynamicTools = CodexRevitBridge.ToolDefinitions(false),
                    developerInstructions = FamilyAssistantInstructions.Build(true) + CodexToolRecovery.Instructions +
                        "La recherche Web est autorisée : utilise-la si une dimension ou une référence produit doit être vérifiée. "
                }));
                threadId = (string)thread["thread"]?["id"] ?? throw new InvalidOperationException("Codex n'a pas ouvert de discussion.");

                job.Status = "Codex " + choice.Label + " analyse la demande…";
                job.Progress = 10;
                using (token.Register(() =>
                {
                    turnDone?.TrySetCanceled();
                    if (turnId != null) client.RequestAsync("turn/interrupt", new { threadId, turnId }).ContinueWith(t => { _ = t.Exception; });
                }))
                {
                    string input = QuickInstructions + job.Prompt;
                    // A recoverable tool failure may leave a continuation, as in Famille IA.
                    for (int turn = 0; turn < 4 && input != null; turn++)
                    {
                        turnDone = new TaskCompletionSource<JObject>(TaskCreationOptions.RunContinuationsAsynchronously);
                        var started = await client.RequestAsync("turn/start", new
                        {
                            threadId, model = choice.Model, effort = choice.Effort, environments = new object[0],
                            input = new object[] { new { type = "text", text = input } }
                        });
                        turnId = (string)started["turn"]?["id"];
                        token.ThrowIfCancellationRequested();
                        var completed = await turnDone.Task;
                        turnId = null;
                        string state = (string)completed["status"];
                        if (state == "failed")
                            throw new InvalidOperationException("Codex : " + ((string)(completed["error"] as JObject)?["message"] ?? "la réponse a échoué."));
                        if (state != "completed") break;
                        while (job.HoldsRevit) await Task.Delay(1000, token);
                        input = job.ResultPath == null && recovery.TryTakeContinuation(out string next) ? next : null;
                    }
                }
            }
        }

        // Revit calls run on the UI context, like Claude's: the separate Revit fields are UI-only.
        private static Task<T> OnUi<T>(QuickFamilyJob job, Func<Task<T>> action)
        {
            var ui = job.Ui;
            if (ui == null || SynchronizationContext.Current == ui) return action();
            var completion = new TaskCompletionSource<T>(TaskCreationOptions.RunContinuationsAsynchronously);
            ui.Post(async _ =>
            {
                try { completion.TrySetResult(await action()); }
                catch (Exception ex) { completion.TrySetException(ex); }
            }, null);
            return completion.Task;
        }

        private static async Task<string> CallRevitAsync(QuickFamilyJob job, CodexToolRecovery recovery, string tool, JObject args, bool useClaude, CancellationToken token)
        {
            job.ToolCalls++;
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
                    () => client.CallAsync(tool, args, shareContext: true, allowChanges: true, applyDirectly: true, useClaude: useClaude, backgroundCreation: true),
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
                    ["prompt"] = job.Prompt, ["summary"] = job.Summary, ["model"] = job.ModelId ?? Model, ["effort"] = job.Effort ?? Effort,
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
