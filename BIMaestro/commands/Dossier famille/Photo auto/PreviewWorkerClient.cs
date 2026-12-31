using System;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using System.Xml;
using BIMaestro.Localization;

namespace Famille
{
    // One private, short-lived spool per Revit child, one outstanding request.
    // The library never supplies code, a manifest, an executable or a journal.
    internal static class PreviewWorkerFiles
    {
        internal const string Journal = "Previews.txt", Manifest = "BIMaestro.HD.addin";
        internal const string Written = "written", Skipped = "skipped";
        internal const string Token = "BIMAESTRO_HD_SESSION", Parent = "BIMAESTRO_HD_PARENT";
        internal const string Source = "BIMAESTRO_HD_SOURCE", Target = "BIMAESTRO_HD_TARGET";
        internal static string BasePath => Path.Combine(Path.GetTempPath(), "BIMaestro.HD");
        internal static string WorkerDirectory
        {
            get
            {
                string key = Environment.GetEnvironmentVariable(Token);
                if (!Guid.TryParseExact(key, "N", out _)) return null;
                // Revit puts each process in a different TEMP subfolder. Match the
                // exact journal against the session identifier supplied by its parent.
                string journal = Environment.GetCommandLineArgs().Skip(1).FirstOrDefault(a =>
                    a.EndsWith(Path.DirectorySeparatorChar + Journal, StringComparison.OrdinalIgnoreCase));
                if (journal == null || !Path.IsPathRooted(journal)) return null;
                string dir = Path.GetDirectoryName(Path.GetFullPath(journal));
                if (!string.Equals(Path.GetFileName(dir), key, StringComparison.OrdinalIgnoreCase) ||
                    !string.Equals(Path.GetFileName(Path.GetDirectoryName(dir)), "BIMaestro.HD", StringComparison.OrdinalIgnoreCase))
                    return null;
                return dir;
            }
        }

        internal static string RootPath(string root)
        {
            if (string.IsNullOrWhiteSpace(root)) throw new ArgumentException(nameof(root));
            return Path.GetFullPath(root).TrimEnd('\\', '/') + Path.DirectorySeparatorChar;
        }

        internal static string Relative(string root, string file)
        {
            if (!FamilyLibraryFiles.IsCandidate(file) || !Path.IsPathRooted(file)) return null;
            var full = Path.GetFullPath(file);
            if (!full.StartsWith(root, StringComparison.OrdinalIgnoreCase)) return null;
            var relative = full.Substring(root.Length);
            return relative.IndexOf(':') >= 0 || Path.IsPathRooted(relative) ? null : relative;
        }

        internal static void Send(string dir, string name, string content)
        {
            string file = Path.Combine(dir, name);
            File.WriteAllText(file + ".tmp", content, new UTF8Encoding(false));
            File.Move(file + ".tmp", file);
        }

        internal static string Receive(string dir, string name)
        {
            string file = Path.Combine(dir, name);
            if (!File.Exists(file)) return null;
            string result = File.ReadAllText(file);
            File.Delete(file);
            return result;
        }
    }

    internal interface IPreviewWorker : IDisposable
    {
        bool TryAcquire();
        Task StartAsync(CancellationToken token);
        Task<string> RenderAsync(string path, CancellationToken token);
    }

    internal sealed class PreviewInterruption : Exception
    {
        internal readonly bool Exited, InFlight;
        internal PreviewInterruption(string message, bool exited, bool inFlight) : base(message)
        {
            Exited = exited;
            InFlight = inFlight;
        }
    }

    internal sealed class PreviewWorkerClient : IPreviewWorker
    {
        private readonly string _families, _images;
        private readonly string _key = Guid.NewGuid().ToString("N");
        private readonly string _dir;
        private Process _child;
        private FileStream _lease;
        private bool _timedOut;

        internal PreviewWorkerClient(string families, string images)
        {
            _families = families;
            _images = images;
            _dir = Path.Combine(PreviewWorkerFiles.BasePath, _key);
        }

        private void CreateManifest()
        {
            using var xml = XmlWriter.Create(Path.Combine(_dir, PreviewWorkerFiles.Manifest));
            xml.WriteStartElement("RevitAddIns");
            xml.WriteStartElement("AddIn");
            xml.WriteAttributeString("Type", "Application");
            xml.WriteElementString("Name", "BIMaestro HD");
            xml.WriteElementString("Assembly", typeof(PreviewWorkerApplication).Assembly.Location);
            xml.WriteElementString("AddInId", "7A0E025F-4509-40D3-AC46-0B700C22A91B");
            xml.WriteElementString("FullClassName", typeof(PreviewWorkerApplication).FullName);
            xml.WriteElementString("VendorId", "BIMA");
            xml.WriteElementString("VendorDescription", "BIMaestro");
            xml.WriteEndElement();
            xml.WriteEndElement();
        }

        // FileMode.CreateNew keeps an unrelated file intact. Windows removes our
        // lease when the stream closes, including on an unexpected process exit.
        public bool TryAcquire()
        {
            if (_lease != null) return true;
            Directory.CreateDirectory(_images);
            string lease = Path.Combine(_images, ".bimaestro-hd.lock");
            try
            {
                _lease = new FileStream(lease, FileMode.CreateNew, FileAccess.Write, FileShare.None,
                    4096, FileOptions.DeleteOnClose);
                return true;
            }
            catch (IOException ex) when ((ex.HResult & 0xffff) is 80 or 183 || File.Exists(lease))
            {
                return false;
            }
            catch (UnauthorizedAccessException) when (File.Exists(lease))
            {
                return false;
            }
        }

        public async Task StartAsync(CancellationToken token)
        {
            using var host = Process.GetCurrentProcess();
            string exe = host.MainModule.FileName;
            if (!string.Equals(Path.GetFileName(exe), "Revit.exe", StringComparison.OrdinalIgnoreCase)
                || PreviewWorkerFiles.WorkerDirectory != null)
                throw new InvalidOperationException(UiLanguage.T("Revit doit être ouvert.", "Start Revit first."));

            if (_lease == null) throw new InvalidOperationException(nameof(TryAcquire));
            Directory.CreateDirectory(_dir);
            // Open a disposable copy of a small 2021 family shipped with all versions.
            // Revit needs an active view for DocumentChanged, even for offscreen exports.
            using (var context = typeof(PreviewWorkerClient).Assembly.GetManifestResourceStream("BIMaestro.Previews.Context.rfa")
                ?? throw new InvalidDataException("BIMaestro.Previews.Context.rfa"))
            using (var output = new FileStream(Path.Combine(_dir, "BIMaestro-HD.rfa"), FileMode.CreateNew, FileAccess.Write))
                context.CopyTo(output);
            CreateManifest();
            string journal = Path.Combine(_dir, PreviewWorkerFiles.Journal);
            File.WriteAllText(journal, "' Revit Journal File\r\nDim Jrn\r\nSet Jrn = CrsJournalScript\r\n", Encoding.ASCII);
            var info = new ProcessStartInfo(exe, "\"" + journal + "\"")
            {
                UseShellExecute = false, WorkingDirectory = _dir, CreateNoWindow = true,
                WindowStyle = ProcessWindowStyle.Hidden
            };
            info.EnvironmentVariables[PreviewWorkerFiles.Token] = _key;
            info.EnvironmentVariables[PreviewWorkerFiles.Parent] = host.Id.ToString();
            info.EnvironmentVariables[PreviewWorkerFiles.Source] = _families;
            info.EnvironmentVariables[PreviewWorkerFiles.Target] = _images;
            token.ThrowIfCancellationRequested();
            _child = Process.Start(info) ?? throw new InvalidOperationException("Revit");
            // Let the interactive project win CPU contention during upgrades and exports.
            try { _child.PriorityClass = ProcessPriorityClass.BelowNormal; }
            catch (Exception ex) when (ex is System.ComponentModel.Win32Exception ||
                                       ex is InvalidOperationException || ex is NotSupportedException)
            {
                Debug.WriteLine(ex);
            }
            await WaitForAsync("ready", TimeSpan.FromMinutes(4), token).ConfigureAwait(false);
        }

        public async Task<string> RenderAsync(string path, CancellationToken token)
        {
            token.ThrowIfCancellationRequested();
            string relative = PreviewWorkerFiles.Relative(_families, path);
            if (relative == null) throw new InvalidDataException(path);
            PreviewWorkerFiles.Send(_dir, "request", relative);
            try
            {
                return await WaitForAsync("result", TimeSpan.FromMinutes(5), token).ConfigureAwait(false);
            }
            catch (TimeoutException)
            {
                // A modal dialog can outlive the timeout. Ask only our worker to stop.
                // Never start a replacement while the first process might still publish.
                File.WriteAllText(Path.Combine(_dir, "stop"), "");
                var grace = Stopwatch.StartNew();
                while (!_child.HasExited && grace.Elapsed < TimeSpan.FromSeconds(15))
                    await Task.Delay(250, token).ConfigureAwait(false);
                token.ThrowIfCancellationRequested();
                throw new PreviewInterruption(UiLanguage.T(
                    "Délai de rendu dépassé. Vérifiez la fenêtre BIMaestro-HD.",
                    "Rendering timed out. Check the BIMaestro-HD window."), _child.HasExited,
                    !File.Exists(Path.Combine(_dir, "request")));
            }
        }

        private async Task<string> WaitForAsync(string name, TimeSpan limit, CancellationToken token)
        {
            var clock = Stopwatch.StartNew();
            while (clock.Elapsed < limit)
            {
                token.ThrowIfCancellationRequested();
                string error = PreviewWorkerFiles.Receive(_dir, "error");
                if (error != null) throw new InvalidOperationException(error);
                string result = PreviewWorkerFiles.Receive(_dir, name);
                if (result != null) return result;
                if (_child.HasExited && name == "result" && _child.ExitCode != 0 &&
                    !File.Exists(Path.Combine(_dir, "closed")))
                    throw new PreviewInterruption(UiLanguage.T("Arrêt inattendu du rendu HD.", "Unexpected HD worker exit."),
                        true, !File.Exists(Path.Combine(_dir, "request")));
                if (_child.HasExited) throw new InvalidOperationException(
                    UiLanguage.T("La fenêtre de rendu a été fermée. Les images créées sont conservées. Cliquez sur Réessayer pour continuer.", "The rendering window was closed. Saved images are kept. Click Retry to continue."));
                await Task.Delay(150, token).ConfigureAwait(false);
            }
            _timedOut = true;
            throw new TimeoutException(UiLanguage.T(
                "La session de rendu Revit ne répond pas. Vérifiez ses fenêtres puis relancez avec F5.",
                "The Revit rendering session is not responding. Check its windows and retry with F5."));
        }

        public void Dispose()
        {
            try
            {
                if (_child != null && !_child.HasExited) File.WriteAllText(Path.Combine(_dir, "stop"), "");
            }
            catch (Exception ex) { Debug.WriteLine(ex); }
            finally
            {
                if (!_timedOut) _lease?.Dispose();
                _ = Task.Run(Cleanup);
            }
        }

        private async Task Cleanup()
        {
            try
            {
                using var process = _child;
                // A user could have interacted with the child. Never kill a Revit process.
                if (_timedOut)
                {
                    // A blocked modal window can outlive the session. Keep the writer
                    // lease until that specific child exits, even across a manual Retry.
                    while (process != null && !process.HasExited)
                        await Task.Delay(1500).ConfigureAwait(false);
                }
                else if (process != null && !process.WaitForExit(90000)) return;
                if (!Directory.Exists(_dir)) return;
                foreach (string file in Directory.EnumerateFiles(_dir))
                {
                    string name = Path.GetFileName(file);
                    if (name.StartsWith("journal.", StringComparison.OrdinalIgnoreCase) ||
                        name == PreviewWorkerFiles.Manifest || name == PreviewWorkerFiles.Journal ||
                        name == "BIMaestro-HD.rfa" || name == "stop" || name == "error" ||
                        name == "result" || name == "request" || name == "ready" || name == "closed")
                        File.Delete(file);
                }
                Directory.Delete(_dir, false);
            }
            catch (Exception ex) { Debug.WriteLine(ex); }
            finally { if (_timedOut) _lease?.Dispose(); }
        }
    }
}
