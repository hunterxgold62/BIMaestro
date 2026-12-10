using System;
using System.Collections.Generic;
using System.IO;
using System.Net;
using System.Net.Http;
using System.Linq;
using System.Net.NetworkInformation;
using System.Security.Cryptography;
using System.Text;
using Microsoft.Win32;
using Newtonsoft.Json.Linq;

namespace Licensing
{
    /// <summary>HttpClient “proxy-friendly” à utiliser partout.</summary>
    public static class NetSupport
    {
        private const string ValidateUrl =
            "https://xqovxfgghbqxwsadzhzl.functions.supabase.co/validate";

        private const string ApiKey =
            "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9."
          + "eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Inhxb3Z4ZmdnaGJxeHdzYWR6aHpsIiwicm9sZSI6ImFub24iLCJpYXQiOjE3NTI0MDY5MzMsImV4cCI6MjA2Nzk4MjkzM30."
          + "ocKoeuUTLQ_oOr83TtpaJD3RUDOBbwLQ5nJNvOinYlo";

        internal static string TryReadRevitUsernameFromIni(string versionNumber = null)
        {
            try
            {
                string appData = Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData);
                string revitSettings = Path.Combine(appData, "Autodesk", "Revit");
                IEnumerable<string> files = versionNumber != null
                    ? new[] { Path.Combine(revitSettings, "Autodesk Revit " + versionNumber, "Revit.ini") }
                    : Directory.EnumerateDirectories(revitSettings, "Autodesk Revit *")
                        .Select(directory => Path.Combine(directory, "Revit.ini"))
                        .Where(File.Exists).OrderByDescending(File.GetLastWriteTimeUtc);
                foreach (string file in files)
                {
                    if (!File.Exists(file)) continue;
                    bool userInterface = false;
                    foreach (string rawLine in File.ReadLines(file))
                    {
                        string line = rawLine.Trim();
                        if (line.StartsWith("[") && line.EndsWith("]"))
                            userInterface = line.Equals("[UserInterface]", StringComparison.OrdinalIgnoreCase);
                        else if (userInterface && line.StartsWith("Username=", StringComparison.OrdinalIgnoreCase))
                        {
                            string username = line.Substring("Username=".Length).Trim();
                            if (username.Length > 0) return username;
                        }
                    }
                }
            }
            catch (IOException) { }
            catch (UnauthorizedAccessException) { }
            return null;
        }

        /// <summary>
        /// Identifiant stable de la machine : SHA-256 du MachineGuid de Windows,
        /// qui ne change pas quand on passe du Wi-Fi à l'Ethernet ou qu'un VPN,
        /// Hyper-V ou WSL ajoute une carte réseau. Repli sur l'ancien calcul si
        /// le registre est illisible.
        /// </summary>
        public static string ComputeMachineId()
        {
            string guid = ReadWindowsMachineGuid();
            if (string.IsNullOrWhiteSpace(guid))
                return ComputeLegacyMachineId();

            using var sha = SHA256.Create();
            var hash = sha.ComputeHash(Encoding.UTF8.GetBytes("bimaestro-machine|" + guid.Trim().ToLowerInvariant()));
            return string.Concat(hash.Select(b => b.ToString("x2")));
        }

        private static string ReadWindowsMachineGuid()
        {
            try
            {
                using var baseKey = RegistryKey.OpenBaseKey(RegistryHive.LocalMachine, RegistryView.Registry64);
                using var key = baseKey.OpenSubKey(@"SOFTWARE\Microsoft\Cryptography");
                return key?.GetValue("MachineGuid") as string;
            }
            catch
            {
                return null;
            }
        }

        private static string DescribeForbidden(string body)
        {
            const string fallback = "Votre licence BIMaestro est expirée ou inactive.";
            string serverMessage = null;
            try { serverMessage = JObject.Parse(body ?? "")["message"]?.ToString(); }
            catch { /* corps non JSON */ }

            if (string.IsNullOrWhiteSpace(serverMessage))
                return fallback;
            if (serverMessage.IndexOf("appareils", StringComparison.OrdinalIgnoreCase) >= 0)
                return $"Licence BIMaestro refusée : {serverMessage} Contacte le support pour libérer un appareil.";
            if (serverMessage.IndexOf("expir", StringComparison.OrdinalIgnoreCase) >= 0)
                return fallback;
            return $"Licence BIMaestro refusée : {serverMessage}";
        }

        /// <summary>
        /// Ancien identifiant : SHA-256(MachineName + MAC de la première carte
        /// active). Instable, gardé uniquement pour migrer les appareils déjà
        /// enregistrés vers <see cref="ComputeMachineId"/>.
        /// </summary>
        public static string ComputeLegacyMachineId()
        {
            string name = Environment.MachineName;
            string mac = NetworkInterface.GetAllNetworkInterfaces()
                .Where(n => n.OperationalStatus == OperationalStatus.Up
                         && n.NetworkInterfaceType != NetworkInterfaceType.Loopback)
                .Select(n => n.GetPhysicalAddress().ToString())
                .FirstOrDefault() ?? "";

            using var sha = SHA256.Create();
            var hash = sha.ComputeHash(Encoding.UTF8.GetBytes(name + mac));
            return string.Concat(hash.Select(b => b.ToString("x2")));
        }

        public static string ValidateLicense(string licenseKey, string machineId, string userAgent = null)
        {
            using var client = NetSupport.CreateHttpClient(TimeSpan.FromSeconds(15));
            if (!string.IsNullOrWhiteSpace(userAgent))
                client.DefaultRequestHeaders.UserAgent.ParseAdd(userAgent);

            // Cette fonction amorce la licence avant qu'un JWT de licence existe.
            // L'API key reste dans "apikey" ; "Authorization" est réservé au JWT
            // de licence utilisé par les autres Edge Functions.
            client.DefaultRequestHeaders.Add("apikey", ApiKey);

            // legacy_machine_id permet au serveur de remplacer l'ancien
            // identifiant (MAC) par le nouveau sans consommer une place.
            string legacyMachineId = ComputeLegacyMachineId();
            var body = new
            {
                license_key = licenseKey,
                machine_id = machineId,
                legacy_machine_id = string.Equals(legacyMachineId, machineId, StringComparison.OrdinalIgnoreCase)
                    ? null
                    : legacyMachineId
            };
            var json = Newtonsoft.Json.JsonConvert.SerializeObject(body);
            using var content = new StringContent(json, Encoding.UTF8, "application/json");

            var resp = client.PostAsync(ValidateUrl, content).GetAwaiter().GetResult();

            if (resp.StatusCode == HttpStatusCode.ProxyAuthenticationRequired)
                throw new HttpRequestException("Proxy requiert une authentification (407).");

            if (resp.StatusCode == HttpStatusCode.Forbidden)
            {
                // Le serveur distingue « licence expirée » et « nombre maximum
                // d'appareils atteint » : on affiche son message tel quel.
                var err = resp.Content.ReadAsStringAsync().GetAwaiter().GetResult();
                throw new InvalidOperationException(DescribeForbidden(err));
            }

            if (!resp.IsSuccessStatusCode)
            {
                var err = resp.Content.ReadAsStringAsync().GetAwaiter().GetResult();

                // Une erreur de passerelle ou de serveur ne doit pas bloquer Revit
                // si un jeton local non expiré existe. Les refus métier (400/403)
                // restent bloquants et ne contournent jamais l'état de la licence.
                int statusCode = (int)resp.StatusCode;
                if (resp.StatusCode == HttpStatusCode.Unauthorized ||
                    resp.StatusCode == HttpStatusCode.RequestTimeout ||
                    statusCode == 429 ||
                    statusCode >= 500)
                {
                    throw new HttpRequestException(
                        $"Serveur de licence temporairement indisponible (HTTP {statusCode}) : {err}");
                }

                throw new InvalidOperationException($"Erreur licence : {err}");
            }

            var raw = resp.Content.ReadAsStringAsync().GetAwaiter().GetResult();
            var token = JObject.Parse(raw)["token"]?.ToString();
            if (string.IsNullOrEmpty(token))
                throw new InvalidOperationException("Réponse invalide du serveur de licence.");

            return token!;
        }

        public static HttpClient CreateHttpClient(TimeSpan? timeout = null)
        {
            var handler = new HttpClientHandler
            {
                AutomaticDecompression = DecompressionMethods.GZip | DecompressionMethods.Deflate,
                UseProxy = true,
                Proxy = WebRequest.GetSystemWebProxy(),
                UseDefaultCredentials = true,
                PreAuthenticate = true
            };

            // certains proxys ignorent UseDefaultCredentials
            if (handler.Proxy != null && handler.Proxy.Credentials == null)
                handler.Proxy.Credentials = CredentialCache.DefaultCredentials;

            var client = new HttpClient(handler)
            {
                Timeout = timeout ?? TimeSpan.FromSeconds(15)
            };

            client.DefaultRequestHeaders.ExpectContinue = false;
            client.DefaultRequestHeaders.UserAgent.ParseAdd("BIMaestro/1.0 (+Revit)");
            return client;
        }
    }
}
