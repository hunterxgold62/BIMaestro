using System;
using System.Diagnostics;
using System.IO;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Text;

namespace Famille
{
    internal enum PreviewPressure { Normal, Memory, Cpu }

    // Only the scheduler thread samples Windows, never the interactive Revit thread.
    internal sealed class PreviewResources
    {
        [StructLayout(LayoutKind.Sequential)]
        private struct Memory
        {
            public uint Size, Load;
            public ulong Total, Available, Page, AvailablePage, Virtual, AvailableVirtual, Extended;
        }

        [DllImport("kernel32.dll")]
        private static extern bool GlobalMemoryStatusEx(ref Memory info);
        [DllImport("kernel32.dll")]
        private static extern bool GetSystemTimes(out long idle, out long kernel, out long user);

        private long _idle, _total;
        private PreviewPressure _state;
        private bool _busy;
        private readonly Stopwatch _interval = Stopwatch.StartNew();

        internal PreviewPressure Sample(bool starting)
        {
            var memory = new Memory { Size = (uint)Marshal.SizeOf(typeof(Memory)) };
            long free = GlobalMemoryStatusEx(ref memory) ? (long)(memory.Available >> 20) : long.MaxValue;
            double? load = null;
            if (GetSystemTimes(out long idle, out long kernel, out long user))
            {
                long total = kernel + user;
                if (_total == 0 || _interval.ElapsedMilliseconds >= 800)
                {
                    if (_total > 0 && total > _total)
                        load = 100.0 * (1.0 - (double)(idle - _idle) / (total - _total));
                    _idle = idle;
                    _total = total;
                    _interval.Restart();
                }
            }
            return Evaluate(starting, free, load);
        }

        internal PreviewPressure Evaluate(bool starting, long freeMb, double? cpu)
        {
            // Reserve room for startup. Require two busy samples and hysteresis on release.
            int reserve = (starting ? 1536 : 768) + (_state == PreviewPressure.Memory ? 384 : 0);
            if (freeMb < reserve) return _state = PreviewPressure.Memory;
            if (cpu.HasValue)
            {
                bool high = cpu.Value >= 93;
                bool hold = (_busy && high) || (_state == PreviewPressure.Cpu && cpu.Value >= 82);
                _busy = high;
                return _state = hold ? PreviewPressure.Cpu : PreviewPressure.Normal;
            }
            if (_state == PreviewPressure.Memory) _state = PreviewPressure.Normal;
            return _state;
        }
    }

    internal sealed class PreviewTiming
    {
        private double _seconds;
        private int _samples;

        internal void Add(TimeSpan duration)
        {
            if (duration.TotalSeconds <= 0) return;
            _seconds += duration.TotalSeconds;
            _samples++;
        }

        internal int Minutes(int remaining)
        {
            if (_samples < 2 || remaining <= 0) return 0;
            return (int)Math.Ceiling(_seconds / _samples * remaining / 60);
        }
    }

    // Local to the workstation. No error files, names or logs in the shared library.
    internal sealed class PreviewFailures
    {
        private readonly string _root, _scope;
        internal PreviewFailures(string root, string images, string version)
        {
            _root = root;
            _scope = images.ToUpperInvariant() + "\n" + version + "\n";
        }

        private string Marker(string family)
        {
            using var sha = SHA256.Create();
            var bytes = sha.ComputeHash(Encoding.UTF8.GetBytes(_scope + family.ToUpperInvariant()));
            return Path.Combine(_root, BitConverter.ToString(bytes).Replace("-", "") + ".txt");
        }

        internal bool Deferred(string family, DateTime now)
        {
            try
            {
                string path = Marker(family);
                if (!File.Exists(path)) return false;
                string[] data = File.ReadAllLines(path);
                return data.Length == 2 && long.TryParse(data[0], out long until) &&
                    until > now.Ticks && data[1] == PreviewRefresh.Stamp(family);
            }
            catch (Exception ex) { Debug.WriteLine(ex); return false; }
        }

        internal void Remember(string family, string stamp, DateTime now)
        {
            if (string.IsNullOrEmpty(stamp)) return;
            try
            {
                Directory.CreateDirectory(_root);
                File.WriteAllLines(Marker(family), new[] {
                    now.AddHours(24).Ticks.ToString(System.Globalization.CultureInfo.InvariantCulture), stamp });
            }
            catch (Exception ex) { Debug.WriteLine(ex); }
        }

        internal void Clear(string family)
        {
            try
            {
                string path = Marker(family);
                if (File.Exists(path)) File.Delete(path);
            }
            catch (Exception ex) { Debug.WriteLine(ex); }
        }
    }
}
