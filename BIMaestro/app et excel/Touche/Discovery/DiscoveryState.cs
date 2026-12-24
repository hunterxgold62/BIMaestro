using System;
using System.Collections.Generic;
using System.IO;
using Newtonsoft.Json;

namespace BIMaestro.Discovery
{
    internal sealed class DiscoveryState
    {
        public bool ClassicNextStart { get; set; }
        public bool ShowHome { get; set; } = true;
        public List<string> Favorites { get; set; } = new List<string>();
        public HashSet<string> Used { get; set; } = new HashSet<string>();
        public HashSet<string> Completed { get; set; } = new HashSet<string>();
        public string PendingExercise { get; set; }
        public int LastStep { get; set; }
        public int SectionVersion { get; set; }
        public int PreferredSection { get; set; } = -1;
        public DateTime? FirstSuccess { get; set; }
        public string Recent { get; set; }

        private static string FileName => Path.Combine(Storage.PreferenceStorage.Folder("Option"), "Discovery.json");
        internal static readonly DiscoveryState Current = Read();
        internal static readonly bool Classic = Current.ClassicNextStart;
        internal bool CanInvite => Completed.Count > 0 || FirstSuccess?.AddDays(3) <= DateTime.UtcNow;

        private static DiscoveryState Read()
        {
            try
            {
                var state = JsonConvert.DeserializeObject<DiscoveryState>(File.ReadAllText(FileName),
                    new JsonSerializerSettings { NullValueHandling = NullValueHandling.Ignore });
                if (state != null)
                {
                    if (state.SectionVersion == 0)
                    {
                        // Map the six former focus choices to the new task list on first read.
                        int[] fromDiscovery = { 0, 2, 3, 1, 4, 7 };
                        state.PreferredSection = state.PreferredSection >= 0 && state.PreferredSection < fromDiscovery.Length
                            ? fromDiscovery[state.PreferredSection] : -1;
                    }
                    if (state.PreferredSection < -1 || state.PreferredSection >= Activity.Sections.Length)
                        state.PreferredSection = -1;
                    state.SectionVersion = 1;
                    return state;
                }
            }
            catch (Exception ex) { System.Diagnostics.Debug.WriteLine(ex.Message); }
            return new DiscoveryState { SectionVersion = 1 };
        }

        internal bool Save()
        {
            string temp = null;
            try
            {
                var name = FileName;
                Directory.CreateDirectory(Path.GetDirectoryName(name));
                temp = name + "." + Guid.NewGuid().ToString("N");
                File.WriteAllText(temp, JsonConvert.SerializeObject(this));
                if (File.Exists(name)) File.Replace(temp, name, null);
                else File.Move(temp, name);
                return true;
            }
            catch (Exception ex) { System.Diagnostics.Debug.WriteLine(ex.Message); return false; }
            finally { try { if (temp != null && File.Exists(temp)) File.Delete(temp); } catch { } }
        }

        internal void Track(string id, int step, bool completed)
        {
            if (completed)
            {
                Completed.Add(id);
                if (id == PendingExercise) PendingExercise = null;
            }
            else
            {
                if (PendingExercise == id && LastStep == step) return;
                PendingExercise = id;
                LastStep = step;
            }
            Save();
        }

        internal void Success(string key)
        {
            if (key == null || key == "CreateDemoProject" || Activity.Find(key) == null) return;
            FirstSuccess ??= DateTime.UtcNow;
            if (!Used.Add(key) && Recent == key) return;
            Recent = key;
            Save();
        }
    }
}
