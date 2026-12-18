using System;
using System.IO;
using System.Linq;
using System.Net.Http;
using System.Net.Http.Headers;
using System.Security.Cryptography;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using Newtonsoft.Json;

namespace BIMaestro.VideoGames
{
    internal sealed class GameMepShareState
    {
        public string PublicationId { get; set; } = string.Empty;
        public string ViewerToken { get; set; } = string.Empty;
        public string EditorToken { get; set; } = string.Empty;
        public DateTime ExpiresAtUtc { get; set; }
        public int Revision { get; set; }
        public int PendingRevision { get; set; }
        public string ViewerUrl => string.IsNullOrWhiteSpace(ViewerToken)
            ? string.Empty
            : "https://viewer.bimaestro.fr/#/share/" + ViewerToken;
        public string EditorUrl => string.IsNullOrWhiteSpace(EditorToken)
            ? string.Empty
            : "https://viewer.bimaestro.fr/#/share/" + EditorToken;
    }

    internal sealed class GameMepPublishProgress
    {
        public string Message { get; set; } = string.Empty;
        public double Percentage { get; set; }
    }

    internal sealed class GameMepPublishClient
    {
        internal const int RevitLimitMb = 1000;
        internal const int NavisworksLimitMb = RevitLimitMb;
        internal const long Megabyte = 1_000_000;
        internal const long MaxAssetBytes = 48L * 1024 * 1024;
        private const int MaxAssets = 4096;
        private const string FunctionUrl =
            "https://xqovxfgghbqxwsadzhzl.functions.supabase.co/mep-share";
        private const string AnonKey =
            "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Inhxb3Z4ZmdnaGJxeHdzYWR6aHpsIiwicm9sZSI6ImFub24iLCJpYXQiOjE3NTI0MDY5MzMsImV4cCI6MjA2Nzk4MjkzM30.ocKoeuUTLQ_oOr83TtpaJD3RUDOBbwLQ5nJNvOinYlo";
        private static readonly HttpClient Client = new HttpClient(new HttpClientHandler { MaxConnectionsPerServer = 8 })
        {
            Timeout = TimeSpan.FromMinutes(15)
        };

        private readonly Func<string> _getLicenseToken;
        private readonly int _packageLimitMb;

        public GameMepPublishClient(Func<string> getLicenseToken, int packageLimitMb = RevitLimitMb)
        {
            _getLicenseToken = getLicenseToken ?? throw new ArgumentNullException(nameof(getLicenseToken));
            _packageLimitMb = packageLimitMb;
        }

        internal static bool FitsPublication(GameMepWebPackageResult package, int packageLimitMb) =>
            package.Assets.Count < MaxAssets && package.Bytes.LongLength <= MaxAssetBytes
            && package.Assets.All(asset => asset.Size <= MaxAssetBytes)
            && package.Bytes.LongLength + package.Assets.Sum(asset => asset.Size) <= packageLimitMb * Megabyte;

        internal async Task<long> GetRemainingStorageBytesAsync(CancellationToken cancellationToken)
        {
            using var timeout = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken);
            timeout.CancelAfter(TimeSpan.FromSeconds(15));
            try
            {
                dynamic quota = await PostAsync(new { action = "publication-quota" }, timeout.Token);
                return (long)quota.remainingBytes;
            }
            catch (PublicationRequestException exception) when (
                exception.StatusCode == System.Net.HttpStatusCode.BadRequest &&
                string.Equals(exception.Message, "Action inconnue", StringComparison.Ordinal))
            {
                throw new NotSupportedException("Le service de publication ne fournit pas encore le quota.", exception);
            }
        }

        internal static string FormatQuotaRemainingMegabytes(long bytes) =>
            (bytes / (Megabyte / 10) / 10m).ToString("0.#");

        public async Task<GameMepShareState> PublishAsync(
            GameSceneData scene,
            string name,
            IProgress<GameMepPublishProgress> progress,
            CancellationToken cancellationToken,
            GameMepWebPackageResult preparedPackage = null)
        {
            if (!scene.MepGraph.ScenarioCanPersist)
                throw new InvalidOperationException(string.IsNullOrWhiteSpace(scene.MepGraph.ScenarioPersistenceError)
                    ? "Enregistrez le fichier Revit avant de publier un partage durable."
                    : scene.MepGraph.ScenarioPersistenceError);
            try { return await PublishCoreAsync(scene, name, progress, cancellationToken, preparedPackage); }
            catch
            {
                var interrupted = Load(scene.MepGraph);
                if (interrupted.PendingRevision > 0 && !string.IsNullOrWhiteSpace(interrupted.PublicationId))
                {
                    try
                    {
                        using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(8));
                        await PostAsync(new { action = "manage", command = "abort-upload",
                            publicationId = interrupted.PublicationId, revision = interrupted.PendingRevision }, timeout.Token);
                    }
                    catch { /* The server lease expires if cancellation cannot reach it. */ }
                    interrupted.PendingRevision = 0; Save(scene.MepGraph, interrupted);
                }
                throw;
            }
        }

        private async Task<GameMepShareState> PublishCoreAsync(
            GameSceneData scene, string name, IProgress<GameMepPublishProgress> progress,
            CancellationToken cancellationToken, GameMepWebPackageResult preparedPackage)
        {
            progress?.Report(new GameMepPublishProgress
                { Message = "Création du paquet web…", Percentage = 0.08 });
            GameMepWebPackageResult package = preparedPackage ?? await Task.Run(
                () => GameMepWebPackage.Build(scene, name, cancellationToken), cancellationToken);
            var assets = new[] { new GameMepWebAsset { Name = "index.zip", Bytes = package.Bytes, Sha256 = package.Sha256 } }.Concat(package.Assets).ToList();
            long totalBytes = assets.Sum(asset => asset.Size);
            if (!FitsPublication(package, _packageLimitMb))
                throw new InvalidOperationException($"Export trop volumineux : limite de {_packageLimitMb} Mo au total et {MaxAssetBytes / (1024 * 1024)} Mio par fichier. Réduisez la vue publiée.");
            GameMepShareState state = Load(scene.MepGraph);
            string modelKey = string.IsNullOrWhiteSpace(scene.MepGraph.ScenarioModelKey)
                ? scene.MepGraph.DocumentTitle
                : scene.MepGraph.ScenarioModelKey;
            var startBody = new
            {
                action = "publish-start",
                publicationId = string.IsNullOrWhiteSpace(state.PublicationId)
                    ? null
                    : state.PublicationId,
                name,
                modelKey,
                packageBytes = totalBytes,
                storageBackend = "r2",
                assets = assets.Select(asset => new { name = asset.Name, bytes = asset.Size, sha256 = asset.Sha256 }),
                packageSha256 = package.Sha256,
                valveIds = package.ValveIds,
                manifest = JsonConvert.DeserializeObject(package.ManifestJson)
            };
            progress?.Report(new GameMepPublishProgress
                { Message = "Préparation du partage privé…", Percentage = 0.22 });
            dynamic start;
            try { start = await PostAsync(startBody, cancellationToken); }
            catch (PublicationRequestException exception) when (
                exception.StatusCode == System.Net.HttpStatusCode.NotFound &&
                !string.IsNullOrWhiteSpace(state.PublicationId))
            {
                // The publication may have been revoked from another window or device.
                state = new GameMepShareState();
                Save(scene.MepGraph, state);
                var freshBody = Newtonsoft.Json.Linq.JObject.FromObject(startBody);
                freshBody["publicationId"] = null;
                start = await PostAsync(freshBody, cancellationToken);
            }
            int revision = (int)start.revision;
            string publicationId = (string)start.publicationId;
            string viewerToken = start.viewerToken == null ? "" : (string)start.viewerToken;
            string editorToken = start.editorToken == null ? "" : (string)start.editorToken;

            // Keep the returned tokens even if a later asset transfer is interrupted.
            state.PublicationId = publicationId;
            state.PendingRevision = revision;
            if (!string.IsNullOrWhiteSpace(viewerToken)) state.ViewerToken = viewerToken;
            if (!string.IsNullOrWhiteSpace(editorToken)) state.EditorToken = editorToken;
            Save(scene.MepGraph, state);
            long uploadedBytes = 0;
            int uploadedCount = 0;
            using (var slots = new SemaphoreSlim(8))
            {
                for (int offset = 0; offset < assets.Count; offset += 32)
                {
                    var batch = assets.Skip(offset).Take(32).ToArray();
                    dynamic destinations = await PostWithRetryAsync(new { action = "publish-asset", publicationId, revision, names = batch.Select(asset => asset.Name).ToArray() }, cancellationToken);
                    var urls = ((Newtonsoft.Json.Linq.JArray)destinations.uploads).ToDictionary(item => (string)item["name"], item => (string)item["uploadUrl"]);
                    await Task.WhenAll(batch.Select(async asset =>
                    {
                        await slots.WaitAsync(cancellationToken).ConfigureAwait(false);
                        try
                        {
                            await UploadAssetAsync(asset, urls[asset.Name], cancellationToken).ConfigureAwait(false);
                            long sent = Interlocked.Add(ref uploadedBytes, asset.Size);
                            int count = Interlocked.Increment(ref uploadedCount);
                            progress?.Report(new GameMepPublishProgress { Message = "Envoi parallèle : " + count + " / " + assets.Count + " zones", Percentage = .25 + .6 * sent / totalBytes });
                        }
                        finally { slots.Release(); }
                    }));
                }
            }

            progress?.Report(new GameMepPublishProgress
                { Message = "Activation de la révision…", Percentage = 0.9 });
            dynamic completed = await PostWithRetryAsync(new
            {
                action = "publish-complete",
                publicationId,
                revision
            }, cancellationToken);
            state.PublicationId = publicationId;
            state.Revision = revision;
            state.PendingRevision = 0;
            if (!string.IsNullOrWhiteSpace(viewerToken)) state.ViewerToken = viewerToken;
            if (!string.IsNullOrWhiteSpace(editorToken)) state.EditorToken = editorToken;
            DateTime expires;
            state.ExpiresAtUtc = DateTime.TryParse((string)completed.expiresAt ?? (string)start.expiresAt, out expires)
                ? expires.ToUniversalTime()
                : DateTime.UtcNow.AddDays(90);
            Save(scene.MepGraph, state);
            progress?.Report(new GameMepPublishProgress
                { Message = "Partage prêt", Percentage = 1.0 });
            return state;
        }

        private async Task UploadAssetAsync(GameMepWebAsset asset, string url, CancellationToken token)
        {
            for (int attempt = 0; ; attempt++)
            {
                try
                {
                    using (var request = new HttpRequestMessage(HttpMethod.Put, url))
                    {
                        bool useR2 = new Uri(url).Host.EndsWith(".workers.dev", StringComparison.OrdinalIgnoreCase);
                        if (useR2)
                        {
                            string jwt = _getLicenseToken();
                            if (string.IsNullOrWhiteSpace(jwt)) throw new InvalidOperationException("Licence requise pour envoyer la maquette vers Cloudflare.");
                            request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", jwt);
                        }
                        else request.Headers.TryAddWithoutValidation("x-upsert", "false");
                        request.Content = new StreamContent(asset.OpenRead());
                        request.Content.Headers.ContentLength = asset.Size;
                        request.Content.Headers.ContentType = new MediaTypeHeaderValue("application/octet-stream");
                        using (var upload = await Client.SendAsync(request, HttpCompletionOption.ResponseHeadersRead, token).ConfigureAwait(false))
                        {
                            // A lost response may follow a successful PUT. Final verification
                            // checks every object against the expected size before activation.
                            if (upload.IsSuccessStatusCode || (!useR2 && attempt > 0 && (int)upload.StatusCode == 409)) return;
                            if ((int)upload.StatusCode >= 500 || (int)upload.StatusCode == 429 || (int)upload.StatusCode == 408)
                                throw new HttpRequestException("Transfert temporairement indisponible");
                            throw new InvalidOperationException("Transfert de zone refusé : " + await upload.Content.ReadAsStringAsync().ConfigureAwait(false));
                        }
                    }
                }
                catch (HttpRequestException) when (attempt < 2) { await Task.Delay(500 * (attempt + 1), token).ConfigureAwait(false); }
            }
        }

        private async Task<dynamic> PostWithRetryAsync(object body, CancellationToken token)
        {
            for (int attempt = 0; ; attempt++)
            {
                try { return await PostAsync(body, token); }
                catch (HttpRequestException) when (attempt < 2) { await Task.Delay(700 * (attempt + 1), token); }
            }
        }

        public async Task ExtendAsync(
            GameMepGraphData graph,
            GameMepShareState state,
            int days,
            CancellationToken cancellationToken)
        {
            dynamic result = await PostAsync(new
            {
                action = "manage",
                command = "extend",
                publicationId = state.PublicationId,
                days
            }, cancellationToken);
            state.ExpiresAtUtc = DateTime.Parse((string)result.expiresAt).ToUniversalTime();
            Save(graph, state);
        }

        internal async Task<WebStorageSummary> ListStorageAsync()
        {
            object response = await PostAsync(new { action = "publication-list" }, CancellationToken.None);
            return JsonConvert.DeserializeObject<WebStorageSummary>(response.ToString());
        }

        internal async Task DeletePublicationAsync(string publicationId, string scope, CancellationToken token)
        {
            await PostAsync(new { action = "manage", command = "delete", scope, publicationId }, token);
        }

        public async Task DeleteAsync(
            GameMepGraphData graph,
            GameMepShareState state,
            string scope,
            CancellationToken cancellationToken)
        {
            try { await DeletePublicationAsync(state.PublicationId, scope, cancellationToken); }
            catch (PublicationRequestException exception) when (
                exception.StatusCode == System.Net.HttpStatusCode.NotFound)
            {
                // Already deleted remotely: clearing the local share is still required.
            }
            if (scope == "data") return;
            if (scope == "both") state.PublicationId = string.Empty;
            state.ViewerToken = string.Empty;
            state.EditorToken = string.Empty;
            state.Revision = 0;
            state.ExpiresAtUtc = default;
            Save(graph, state);
        }

        public static GameMepShareState Load(GameMepGraphData graph)
        {
            try
            {
                string path = StatePath(graph);
                return File.Exists(path)
                    ? JsonConvert.DeserializeObject<GameMepShareState>(File.ReadAllText(path)) ??
                        new GameMepShareState()
                    : new GameMepShareState();
            }
            catch { return new GameMepShareState(); }
        }

        private async Task<dynamic> PostAsync(
            object body,
            CancellationToken cancellationToken)
        {
            using var request = new HttpRequestMessage(HttpMethod.Post, FunctionUrl);
            request.Headers.Add("apikey", AnonKey);
            string jwt = _getLicenseToken();
            if (!string.IsNullOrWhiteSpace(jwt))
                request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", jwt);
            request.Content = new StringContent(
                JsonConvert.SerializeObject(body), Encoding.UTF8, "application/json");
            using HttpResponseMessage response = await Client.SendAsync(request, cancellationToken);
            string json = await response.Content.ReadAsStringAsync();
            if (!response.IsSuccessStatusCode)
            {
                dynamic failure = JsonConvert.DeserializeObject(json);
                string message = failure?.error == null ? json : (string)failure.error;
                if ((int)response.StatusCode >= 500 || (int)response.StatusCode == 429 || (int)response.StatusCode == 408) throw new HttpRequestException(message);
                throw new PublicationRequestException(response.StatusCode, message);
            }
            return JsonConvert.DeserializeObject(json) ??
                throw new InvalidOperationException("Réponse de publication vide.");
        }

        private static void Save(GameMepGraphData graph, GameMepShareState state)
        {
            string path = StatePath(graph);
            Directory.CreateDirectory(Path.GetDirectoryName(path));
            File.WriteAllText(path, JsonConvert.SerializeObject(state, Formatting.Indented));
        }

        private sealed class PublicationRequestException : InvalidOperationException
        {
            public System.Net.HttpStatusCode StatusCode { get; }

            public PublicationRequestException(System.Net.HttpStatusCode statusCode, string message)
                : base(message) { StatusCode = statusCode; }
        }

        private static string StatePath(GameMepGraphData graph)
        {
            string key = string.IsNullOrWhiteSpace(graph.ScenarioModelKey)
                ? graph.DocumentTitle
                : graph.ScenarioModelKey;
            byte[] digest;
            using (SHA256 sha = SHA256.Create())
                digest = sha.ComputeHash(Encoding.UTF8.GetBytes(key ?? "model"));
            string hash = BitConverter.ToString(digest).Replace("-", "").ToLowerInvariant();
            return Path.Combine(
                Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                "BIMaestro", "MepShares", hash + ".json");
        }
    }
}
