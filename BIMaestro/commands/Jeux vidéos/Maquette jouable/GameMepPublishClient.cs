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

    internal sealed class PublicationChoice
    {
        public string Id { get; set; }
        public string Name { get; set; }
        public bool Busy { get; set; }
        public int Revision { get; set; }
        public bool Usable => !Busy && !string.IsNullOrWhiteSpace(Id) && Revision > 0;
        public override string ToString() => Name + "   ·   r" + Revision + "   ·   " +
            (Id ?? "").Substring(0, Math.Min(8, (Id ?? "").Length));
    }

    internal sealed class GameMepPublishClient
    {
        // Transport R2 uniquement. Le quota partagé est vérifié lors de la réservation côté serveur.
        internal const long MaxPackageBytes = 2L * 1024 * 1024 * 1024;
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

        public GameMepPublishClient(Func<string> getLicenseToken)
        {
            _getLicenseToken = getLicenseToken ?? throw new ArgumentNullException(nameof(getLicenseToken));
        }

        internal static bool FitsPublication(GameMepWebPackageResult package) =>
            package.Assets.Count < MaxAssets && package.Bytes.LongLength <= MaxAssetBytes
            && package.Assets.All(asset => asset.Size <= MaxAssetBytes)
            && package.Bytes.LongLength + package.Assets.Sum(asset => asset.Size) <= MaxPackageBytes;

        internal async Task<WebStorageSummary> GetStorageQuotaAsync(CancellationToken cancellationToken)
        {
            using var timeout = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken);
            timeout.CancelAfter(TimeSpan.FromSeconds(15));
            try
            {
                object response = await PostAsync(new { action = "publication-quota" }, timeout.Token);
                var quota = (Newtonsoft.Json.Linq.JObject)response;
                if (quota["limitBytes"] == null || quota["usedBytes"] == null)
                    throw new NotSupportedException("Le quota détaillé nécessite une mise à jour du service.");
                return quota.ToObject<WebStorageSummary>();
            }
            catch (PublicationRequestException exception) when (
                exception.StatusCode == System.Net.HttpStatusCode.BadRequest &&
                string.Equals(exception.Message, "Action inconnue", StringComparison.Ordinal))
            {
                throw new NotSupportedException("Le service de publication ne fournit pas encore le quota.", exception);
            }
        }

        internal static string FormatQuotaRemainingMegabytes(long bytes) =>
            bytes > 0 && bytes < Megabyte / 10 ? "< " + 0.1m.ToString("0.0") : (bytes / (Megabyte / 10) / 10m).ToString("0.#");

        internal async Task<PublicationChoice[]> GetChoicesAsync(CancellationToken token)
        {
            object response = await PostAsync(new { action = "publication-list" }, token);
            return ((Newtonsoft.Json.Linq.JObject)response)["items"]?.ToObject<PublicationChoice[]>()
                ?? throw new InvalidDataException("La liste des publications est indisponible.");
        }

        internal async Task<byte[]> ReadIndexAsync(PublicationChoice choice, CancellationToken token)
        {
            if (choice?.Usable != true) throw new InvalidOperationException("Sélectionnez une publication disponible.");
            using var request = PrepareRequest(new { action = "publication-index",
                publicationId = choice.Id, expectedRevision = choice.Revision });
            using var response = await Client.SendAsync(request, HttpCompletionOption.ResponseHeadersRead, token).ConfigureAwait(false);
            if (!response.IsSuccessStatusCode)
            {
                if ((int)response.StatusCode == 409 || (int)response.StatusCode == 404)
                    throw new InvalidOperationException("La publication a changé ou n’est plus disponible. Actualisez la liste.");
                throw new InvalidOperationException("Lecture de la publication refusée (HTTP " + (int)response.StatusCode + ").");
            }
            if (response.Content.Headers.ContentLength > MaxAssetBytes)
                throw new InvalidDataException("Index trop volumineux.");
            using var stream = await response.Content.ReadAsStreamAsync().ConfigureAwait(false);
            using var result = new MemoryStream();
            using var registration = token.Register(stream.Dispose);
            byte[] buffer = new byte[81920];
            int count;
            while ((count = await stream.ReadAsync(buffer, 0, buffer.Length, token).ConfigureAwait(false)) > 0)
            {
                if (result.Length + count > MaxAssetBytes) throw new InvalidDataException("Index trop volumineux.");
                result.Write(buffer, 0, count);
            }
            return result.ToArray();
        }

        // Existing Navisworks callers keep the original contract.
        public Task<GameMepShareState> PublishAsync(
            GameSceneData scene, string name, IProgress<GameMepPublishProgress> progress,
            CancellationToken cancellationToken, GameMepWebPackageResult preparedPackage = null) =>
            PublishCheckedAsync(scene, name, progress, cancellationToken, preparedPackage, null, null);

        internal Task<GameMepShareState> PublishChoiceAsync(
            GameSceneData scene, string name, IProgress<GameMepPublishProgress> progress,
            CancellationToken token, string intent, PublicationChoice choice, bool includePrevious = false)
        {
            if (!(intent == "create" && choice == null || intent == "replace" && choice?.Usable == true))
                throw new InvalidOperationException("Choix de publication incomplet. Actualisez la liste.");
            return PublishCheckedAsync(scene, name, progress, token, null, intent, choice, includePrevious);
        }

        private async Task<GameMepShareState> PublishCheckedAsync(
            GameSceneData scene, string name, IProgress<GameMepPublishProgress> progress,
            CancellationToken cancellationToken, GameMepWebPackageResult preparedPackage,
            string intent, PublicationChoice choice, bool includePrevious = false)
        {
            if (!scene.MepGraph.ScenarioCanPersist)
                throw new InvalidOperationException(string.IsNullOrWhiteSpace(scene.MepGraph.ScenarioPersistenceError)
                    ? "Enregistrez le fichier Revit avant de publier un partage durable."
                    : scene.MepGraph.ScenarioPersistenceError);
            var state = intent == "create" ? new GameMepShareState() :
                choice == null ? Load(scene.MepGraph) : ReadTarget(scene.MepGraph, choice.Id);
            if (includePrevious)
            {
                if (intent != "replace" || choice?.Usable != true)
                    throw new InvalidOperationException("La comparaison nécessite une mise à jour.");
                progress?.Report(new GameMepPublishProgress { Message = "Préparation de la référence web…", Percentage = .04 });
                var index = await ReadIndexAsync(choice, cancellationToken);
                preparedPackage = await Task.Run(async () =>
                {
                    var previous = MepPublicationDiff.PreviousIndex(index, choice.Revision, choice.Name, cancellationToken);
                    var geometry = await ReadPreviousShapes(index, scene, choice, state.ViewerToken, cancellationToken).ConfigureAwait(false);
                    var package = GameMepWebPackage.BuildWithGeometry(scene, name, cancellationToken, previous, geometry);
                    if (geometry != null && !FitsPublication(package))
                        package = GameMepWebPackage.Build(scene, name, cancellationToken, previous);
                    return package;
                }, cancellationToken);
            }
            // Only abort a lease obtained by this invocation.
            state.PendingRevision = 0;
            try { return await PublishCoreAsync(scene, name, progress, cancellationToken, preparedPackage, state, intent, choice); }
            catch
            {
                var interrupted = state;
                if (interrupted.PendingRevision > 0 && !string.IsNullOrWhiteSpace(interrupted.PublicationId))
                {
                    try
                    {
                        using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(8));
                        await PostAsync(new { action = "manage", command = "abort-upload",
                            publicationId = interrupted.PublicationId, revision = interrupted.PendingRevision }, timeout.Token);
                    }
                    catch { /* The server lease expires if cancellation cannot reach it. */ }
                    interrupted.PendingRevision = 0;
                }
                throw;
            }
        }

        private async Task<GameMepShareState> PublishCoreAsync(
            GameSceneData scene, string name, IProgress<GameMepPublishProgress> progress,
            CancellationToken cancellationToken, GameMepWebPackageResult preparedPackage,
            GameMepShareState state, string intent, PublicationChoice choice)
        {
            progress?.Report(new GameMepPublishProgress
                { Message = "Création du paquet web…", Percentage = 0.08 });
            GameMepWebPackageResult package = preparedPackage ?? await Task.Run(
                () => GameMepWebPackage.Build(scene, name, cancellationToken), cancellationToken);
            var assets = new[] { new GameMepWebAsset { Name = "index.zip", Bytes = package.Bytes, Sha256 = package.Sha256 } }.Concat(package.Assets).ToList();
            long totalBytes = assets.Sum(asset => asset.Size);
            if (!FitsPublication(package))
                throw new InvalidOperationException($"Export trop volumineux : limite technique de 2 Gio au total et {MaxAssetBytes / (1024 * 1024)} Mio par fichier. Réduisez la vue publiée.");
            string modelKey = string.IsNullOrWhiteSpace(scene.MepGraph.ScenarioModelKey)
                ? scene.MepGraph.DocumentTitle
                : scene.MepGraph.ScenarioModelKey;
            var startBody = Newtonsoft.Json.Linq.JObject.FromObject(new
            {
                action = intent == null ? "publish-start" : "publish-choice",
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
            });
            if (intent != null) startBody["intent"] = intent;
            if (choice != null) startBody["expectedRevision"] = choice.Revision;
            progress?.Report(new GameMepPublishProgress
                { Message = "Préparation du partage privé…", Percentage = 0.22 });
            dynamic start = await PostAsync(startBody, cancellationToken);
            int revision = (int)start.revision;
            string publicationId = (string)start.publicationId;
            if (string.IsNullOrWhiteSpace(publicationId) || revision <= 0 ||
                (choice != null && (choice.Id != publicationId || revision <= choice.Revision)) ||
                (intent == "create" && revision != 1))
                throw new InvalidDataException("La publication confirmée ne correspond pas au choix. Envoi interrompu.");
            string viewerToken = start.viewerToken == null ? "" : (string)start.viewerToken;
            string editorToken = start.editorToken == null ? "" : (string)start.editorToken;

            // Keep the returned tokens even if a later asset transfer is interrupted.
            state.PublicationId = publicationId;
            state.PendingRevision = revision;
            if (!string.IsNullOrWhiteSpace(viewerToken)) state.ViewerToken = viewerToken;
            if (!string.IsNullOrWhiteSpace(editorToken)) state.EditorToken = editorToken;
            Remember(scene.MepGraph, state);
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
            state.ViewerToken = string.Empty;
            state.EditorToken = string.Empty;
            state.Revision = 0;
            state.ExpiresAtUtc = default;
            Remember(graph, state);
            if (scope == "both") state.PublicationId = string.Empty;
            Save(graph, state);
        }

        public static GameMepShareState Load(GameMepGraphData graph)
        {
            try
            {
                string path = StatePath(graph);
                var state = File.Exists(path)
                    ? JsonConvert.DeserializeObject<GameMepShareState>(File.ReadAllText(path)) ?? new GameMepShareState()
                    : new GameMepShareState();
                if (string.IsNullOrEmpty(state.PublicationId)) return state;
                // The same publication may have been updated from a renamed file.
                var latest = ReadArchive(graph, state.PublicationId);
                return latest != null && latest.PendingRevision == 0 ? latest : state;
            }
            catch { return new GameMepShareState(); }
        }

        // Use the consultation capability only. Never forward a license, editor
        // credential or signed storage URL to another host.
        private static readonly HttpClient ReferenceClient = new HttpClient(new HttpClientHandler
            { AllowAutoRedirect = false, UseCookies = false });
        private static async Task<Newtonsoft.Json.Linq.JObject> ReferenceRequest(object body, CancellationToken token)
        {
            using var request = new HttpRequestMessage(HttpMethod.Post, FunctionUrl);
            request.Headers.Add("apikey", AnonKey);
            request.Content = new StringContent(JsonConvert.SerializeObject(body), Encoding.UTF8, "application/json");
            using var response = await ReferenceClient.SendAsync(request, token).ConfigureAwait(false);
            response.EnsureSuccessStatusCode();
            return Newtonsoft.Json.Linq.JObject.Parse(await response.Content.ReadAsStringAsync().ConfigureAwait(false));
        }

        private static async Task<byte[]> ReferenceTile(string viewer, int revision, bool r2, string name, CancellationToken token)
        {
            using var request = new HttpRequestMessage();
            if (r2)
            {
                request.Method = HttpMethod.Post;
                request.RequestUri = new Uri("https://bimaestro-maquette-pilot.bimaestro-community.workers.dev/asset");
                request.Content = new StringContent(JsonConvert.SerializeObject(new { token = viewer, revision, name }),
                    Encoding.UTF8, "application/json");
            }
            else
            {
                var response = await ReferenceRequest(new { action = "tile", token = viewer, revision, names = new[] { name } }, token).ConfigureAwait(false);
                var tile = response["tiles"][0];
                var url = new Uri((string)tile["url"]);
                if ((string)tile["name"] != name || url.Scheme != "https" || url.Host != "xqovxfgghbqxwsadzhzl.supabase.co" ||
                    !url.IsDefaultPort || !url.AbsolutePath.StartsWith("/storage/v1/object/sign/", StringComparison.Ordinal))
                    throw new InvalidDataException("Zone inconnue.");
                request.Method = HttpMethod.Get;
                request.RequestUri = url;
            }
            using var asset = await ReferenceClient.SendAsync(request, HttpCompletionOption.ResponseHeadersRead, token).ConfigureAwait(false);
            asset.EnsureSuccessStatusCode();
            using var stream = await asset.Content.ReadAsStreamAsync().ConfigureAwait(false);
            using var reg = token.Register(stream.Dispose);
            using var buffer = new MemoryStream();
            var chunk = new byte[81920];
            int n;
            while ((n = await stream.ReadAsync(chunk, 0, chunk.Length, token).ConfigureAwait(false)) > 0)
            {
                if (buffer.Length + n > MaxAssetBytes) throw new InvalidDataException();
                buffer.Write(chunk, 0, n);
            }
            return buffer.ToArray();
        }

        private static async Task<byte[]> ReadPreviousShapes(byte[] index, GameSceneData scene, PublicationChoice choice,
            string viewer, CancellationToken token)
        {
            if (string.IsNullOrWhiteSpace(viewer)) return null;
            using var timeout = CancellationTokenSource.CreateLinkedTokenSource(token);
            timeout.CancelAfter(TimeSpan.FromSeconds(35));
            var ct = timeout.Token;
            try
            {
                var origin = new[] { scene.SourceOrigin.X, scene.SourceOrigin.Y, scene.SourceOrigin.Z };
                var selected = MepPublicationDiff.ReferenceElements(index, scene.WebPropertiesJson, origin, ct);
                if (selected.Count == 0) return null;
                var share = await ReferenceRequest(new { action = "resolve", token = viewer }, ct).ConfigureAwait(false);
                if ((string)share["role"] != "viewer" || (string)share["publication"]["id"] != choice.Id ||
                    (int)share["publication"]["revision"] != choice.Revision) return null;
                bool r2 = (string)share["storageBackend"] == "r2";
                return await GameMepWebPackage.ReferenceGlb(index, selected,
                    (name, cancel) => ReferenceTile(viewer, choice.Revision, r2, name, cancel), ct).ConfigureAwait(false);
            }
            catch (Exception e) when (!(e is OutOfMemoryException))
            {
                token.ThrowIfCancellationRequested();
                System.Diagnostics.Trace.WriteLine("BIMaestro: archive géométrique indisponible (" + e.GetType().Name + ")");
                return null;
            }
        }

        private HttpRequestMessage PrepareRequest(object body)
        {
            var request = new HttpRequestMessage(HttpMethod.Post, FunctionUrl);
            request.Headers.Add("apikey", AnonKey);
            string jwt = _getLicenseToken();
            if (!string.IsNullOrWhiteSpace(jwt))
                request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", jwt);
            request.Content = new StringContent(
                JsonConvert.SerializeObject(body), Encoding.UTF8, "application/json");
            return request;
        }

        private async Task<dynamic> PostAsync(object body, CancellationToken cancellationToken)
        {
            using var request = PrepareRequest(body);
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

        // Keep links separate for each publication. A renamed file can recover
        // its own links from the publication id, never from a different target.
        private static string ArchivePath(GameMepGraphData graph, string id)
        {
            using var sha = SHA256.Create();
            string key = BitConverter.ToString(sha.ComputeHash(Encoding.UTF8.GetBytes(id))).Replace("-", "");
            return Path.Combine(Path.GetDirectoryName(StatePath(graph)), "publications", key + ".json");
        }

        private static GameMepShareState ReadArchive(GameMepGraphData graph, string id)
        {
            try
            {
                string path = ArchivePath(graph, id);
                if (File.Exists(path))
                {
                    var found = JsonConvert.DeserializeObject<GameMepShareState>(File.ReadAllText(path));
                    if (found?.PublicationId == id) return found;
                }
            }
            catch (Exception ex) { System.Diagnostics.Debug.WriteLine(ex.Message); }
            return null;
        }

        private static GameMepShareState ReadTarget(GameMepGraphData graph, string id)
        {
            var current = Load(graph);
            if (current.PublicationId == id) return current;
            return ReadArchive(graph, id) ?? new GameMepShareState { PublicationId = id };
        }

        private static void Remember(GameMepGraphData graph, GameMepShareState state)
        {
            if (string.IsNullOrEmpty(state.PublicationId)) return;
            WriteState(ArchivePath(graph, state.PublicationId), state);
        }

        private static void WriteState(string path, GameMepShareState state)
        {
            Directory.CreateDirectory(Path.GetDirectoryName(path));
            string temp = path + "." + Guid.NewGuid().ToString("N") + ".tmp";
            try
            {
                File.WriteAllText(temp, JsonConvert.SerializeObject(state, Formatting.Indented));
                if (File.Exists(path)) File.Replace(temp, path, null);
                else File.Move(temp, path);
            }
            finally { if (File.Exists(temp)) File.Delete(temp); }
        }

        private static void Save(GameMepGraphData graph, GameMepShareState state)
        {
            var previous = Load(graph);
            if (!string.IsNullOrEmpty(previous.PublicationId) && previous.PublicationId != state.PublicationId &&
                !File.Exists(ArchivePath(graph, previous.PublicationId))) Remember(graph, previous);
            Remember(graph, state);
            WriteState(StatePath(graph), state);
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
