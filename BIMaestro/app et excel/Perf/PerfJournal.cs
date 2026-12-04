using System;
using System.Collections.Concurrent;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Text;
using System.Threading;
using System.Threading.Tasks;

namespace BIMaestro.Diagnostics
{
    /// <summary>
    /// Records BIMaestro work that blocks Revit's UI thread.
    /// In normal use only slow steps are written (journal_lenteurs.txt), so a user who
    /// reports a freeze can send a file that names the step and the other loaded add-ins.
    /// </summary>
    internal static class PerfJournal
    {
        internal const long SlowThresholdMs = 300;
        private const long MaxFileBytes = 2L * 1024 * 1024;
        private static readonly ConcurrentQueue<string> Pending = new ConcurrentQueue<string>();
        private static readonly long Origin = Stopwatch.GetTimestamp();
        private static int _flushScheduled;
        private static int _headerWritten;
        private static string _overridePath;

        /// <summary>Perf test: record every step, not only the slow ones.</summary>
        internal static bool RecordAll { get; private set; }

        internal static void EnableFullRecording(string path)
        {
            _overridePath = path;
            RecordAll = true;
        }

        internal static string FilePath =>
            _overridePath ?? Path.Combine(Storage.UserDataStorage.Root, "journal_lenteurs.txt");

        /// <summary>Milliseconds since the add-in loaded; shared by every record.</summary>
        internal static double NowMs =>
            (Stopwatch.GetTimestamp() - Origin) * 1000.0 / Stopwatch.Frequency;

        internal static Scope Measure(string name) => new Scope(name, Stopwatch.GetTimestamp());

        internal static void Run(string name, Action action)
        {
            using (Measure(name)) action();
        }

        internal static void Record(string kind, double startMs, double durationMs, string name)
        {
            if (!RecordAll && durationMs < SlowThresholdMs) return;
            if (!RecordAll && Interlocked.Exchange(ref _headerWritten, 1) == 0)
                Pending.Enqueue(BuildSessionHeader());
            Pending.Enqueue(string.Join("\t",
                DateTime.Now.ToString("yyyy-MM-dd HH:mm:ss.fff"),
                kind,
                startMs.ToString("F1", System.Globalization.CultureInfo.InvariantCulture),
                durationMs.ToString("F1", System.Globalization.CultureInfo.InvariantCulture),
                name));
            ScheduleFlush();
        }

        internal static void Flush()
        {
            try
            {
                if (Pending.IsEmpty) return;
                var text = new StringBuilder();
                while (Pending.TryDequeue(out string line)) text.AppendLine(line);
                string path = FilePath;
                Directory.CreateDirectory(Path.GetDirectoryName(path));
                if (!RecordAll && File.Exists(path) && new FileInfo(path).Length > MaxFileBytes)
                {
                    string old = path + ".ancien";
                    if (File.Exists(old)) File.Delete(old);
                    File.Move(path, old);
                }
                File.AppendAllText(path, text.ToString(), Encoding.UTF8);
            }
            catch (Exception ex)
            {
                Debug.WriteLine(ex);
            }
        }

        private static void ScheduleFlush()
        {
            if (Interlocked.Exchange(ref _flushScheduled, 1) == 1) return;
            Task.Run(async () =>
            {
                await Task.Delay(RecordAll ? 200 : 2000).ConfigureAwait(false);
                Interlocked.Exchange(ref _flushScheduled, 0);
                Flush();
            });
        }

        private static string BuildSessionHeader()
        {
            string revit = Process.GetCurrentProcess().MainModule?.FileVersionInfo.ProductVersion ?? "?";
            string plugin = typeof(PerfJournal).Assembly.GetName().Version?.ToString() ?? "?";
            return "# Session " + DateTime.Now.ToString("yyyy-MM-dd HH:mm:ss") +
                   " | BIMaestro " + plugin + " | Revit " + revit +
                   " | autres modules : " + string.Join(", ", ListOtherAddins());
        }

        /// <summary>Names the third-party assemblies loaded in Revit (pyRevit, MagiCAD…).</summary>
        internal static string[] ListOtherAddins()
        {
            try
            {
                string revitDir = Path.GetDirectoryName(Process.GetCurrentProcess().MainModule?.FileName ?? "") ?? "";
                string ownDir = Path.GetDirectoryName(typeof(PerfJournal).Assembly.Location) ?? "";
                return AppDomain.CurrentDomain.GetAssemblies()
                    .Where(a => !a.IsDynamic)
                    .Select(a => { try { return a.Location; } catch { return null; } })
                    .Where(p => !string.IsNullOrEmpty(p))
                    .Where(p => !p.StartsWith(revitDir, StringComparison.OrdinalIgnoreCase)
                                && !p.StartsWith(ownDir, StringComparison.OrdinalIgnoreCase)
                                && p.IndexOf(@"\Microsoft.NET\", StringComparison.OrdinalIgnoreCase) < 0
                                && p.IndexOf(@"\dotnet\", StringComparison.OrdinalIgnoreCase) < 0
                                && p.IndexOf(@"\WINDOWS\", StringComparison.OrdinalIgnoreCase) < 0)
                    .Select(Path.GetFileNameWithoutExtension)
                    .Distinct(StringComparer.OrdinalIgnoreCase)
                    .OrderBy(n => n)
                    .ToArray();
            }
            catch
            {
                return new string[0];
            }
        }

        internal readonly struct Scope : IDisposable
        {
            private readonly string _name;
            private readonly long _start;

            internal Scope(string name, long start)
            {
                _name = name;
                _start = start;
            }

            public void Dispose()
            {
                if (_name == null) return;
                long end = Stopwatch.GetTimestamp();
                double duration = (end - _start) * 1000.0 / Stopwatch.Frequency;
                if (duration < (RecordAll ? 2 : SlowThresholdMs)) return;
                Record("H", (_start - Origin) * 1000.0 / Stopwatch.Frequency, duration, _name);
            }
        }
    }
}
