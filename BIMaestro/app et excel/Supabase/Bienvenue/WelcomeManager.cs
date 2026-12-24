using Autodesk.Revit.UI;
using System;
using System.Diagnostics;
using System.Linq;
using System.Threading;
using System.Windows.Interop;
using System.Windows;

namespace BIMaestro.Welcome
{
    public static class WelcomeManager
    {
        private static readonly object _sync = new object();
        private static WelcomeState _state;
        private static bool _initialized;

        // JWT licence courant (pour sync)
        private static string _jwtLicenseToken;

        public static void Initialize(UIControlledApplication app)
        {
            lock (_sync)
            {
                if (_initialized) return;
                _initialized = true;

                _state = WelcomeStorage.LoadOrCreate();
                Discovery.DiscoveryHost.Initialize(app);
            }
        }

        public static void Shutdown(UIControlledApplication app)
        {
            Discovery.DiscoveryHost.Shutdown(app);
            _initialized = false;
        }

        /// <summary>
        /// Appelle ça au début de chaque commande BIMaestro.
        /// Passe le JWT licence si tu l’as (très recommandé).
        /// </summary>
        public static void NotifyFirstCommandUsed(UIApplication uiapp, string jwtLicenseToken = null)
        {
            if (uiapp == null) return;

            lock (_sync)
            {
                if (!string.IsNullOrWhiteSpace(jwtLicenseToken)) _jwtLicenseToken = jwtLicenseToken;
                _state ??= WelcomeStorage.LoadOrCreate();
                if (!_state.FirstCommandUtc.HasValue)
                {
                    _state.FirstCommandUtc = DateTime.UtcNow;
                    WelcomeStorage.Save(_state);
                }

            }
        }

        /// <summary>
        /// Si l’utilisateur avait déjà opt-in (email stocké) mais que tu n’avais pas de JWT à l’époque,
        /// appelle ça juste après validation licence pour pousser les infos.
        /// </summary>
        public static void TrySyncPendingProfile(string jwtLicenseToken)
        {
            if (string.IsNullOrWhiteSpace(jwtLicenseToken)) return;

            lock (_sync)
            {
                _jwtLicenseToken = jwtLicenseToken;
                _state ??= WelcomeStorage.LoadOrCreate();
            }

            TryUpsertProfileNoThrow();
        }
        /// <summary>
        /// Met à jour le profil depuis l'onglet Paramètres et tente la synchro Supabase si possible.
        /// </summary>
        public static void UpdateProfileFromSettings(string email, string firstName, string lastName, string company)
        {
            lock (_sync)
            {
                _state ??= WelcomeStorage.LoadOrCreate();

                _state.Email = NormalizeValue(email);
                _state.FirstName = NormalizeValue(firstName);
                _state.LastName = NormalizeValue(lastName);
                _state.Company = NormalizeValue(company);

                var hasEmail = !string.IsNullOrWhiteSpace(_state.Email);
                _state.EmailOptIn = hasEmail;
                if (hasEmail)
                {
                    _state.OptInUtc ??= DateTime.UtcNow;
                }
                else
                {
                    _state.OptInUtc = null;
                }
                _state.ProfilePending = true;
                WelcomeStorage.Save(_state);
            }

            TryUpsertProfileNoThrow();
        }
        public static bool EnsureCommunityProfile(Window owner)
        {
            WelcomeState existing;
            lock (_sync)
            {
                _state ??= WelcomeStorage.LoadOrCreate();
                existing = _state;
                if (HasCompleteCommunityProfile(existing)) return true;
            }

            var window = new WelcomeWindow(true, existing) { Owner = owner };
            window.ShowDialog();
            if (window.ResultAction != WelcomeResultAction.OptIn) return false;

            lock (_sync)
            {
                _state ??= WelcomeStorage.LoadOrCreate();
                _state.Email = NormalizeValue(window.Email); _state.FirstName = NormalizeValue(window.FirstName); _state.LastName = NormalizeValue(window.LastName); _state.Company = NormalizeValue(window.Company);
                _state.EmailOptIn = true; _state.OptInUtc ??= DateTime.UtcNow; _state.ProfilePending = true; _state.WelcomeShown = true;
                WelcomeStorage.Save(_state);
            }
            TryUpsertProfileNoThrow();
            return true;
        }

        private static bool HasCompleteCommunityProfile(WelcomeState state) =>
            state != null && !string.IsNullOrWhiteSpace(state.Email) && !string.IsNullOrWhiteSpace(state.FirstName) && !string.IsNullOrWhiteSpace(state.LastName);

        internal static string GetCommunityCreatorName()
        {
            lock (_sync)
            {
                _state ??= WelcomeStorage.LoadOrCreate();
                if (!HasCompleteCommunityProfile(_state)) return null;
                return (_state.FirstName.Trim() + " " + _state.LastName.Trim()).Trim();
            }
        }
        // Invited from Home only. A refusal survives version changes.
        internal static bool CanInvite => _state != null && !_state.HardDismissed && !_state.EmailOptIn &&
            string.IsNullOrWhiteSpace(_state.Email) && (!_state.SnoozeUntilUtc.HasValue || _state.SnoozeUntilUtc <= DateTime.UtcNow);

        internal static void Invite(Window owner)
        {
            if (!CanInvite) return;
            var win = new WelcomeWindow(true, false, _state) { Owner = owner };
            win.ShowDialog();
            lock (_sync)
            {
                if (win.ResultAction == WelcomeResultAction.OptIn)
                {
                    _state.Email = win.Email;
                    _state.FirstName = win.FirstName;
                    _state.LastName = win.LastName;
                    _state.Company = NormalizeValue(win.Company);
                }
                WelcomePromptPolicy.ProfileClosed(_state, win.ResultAction, CurrentPluginVersion, DateTime.UtcNow);
                WelcomeStorage.Save(_state);
            }
            if (win.ResultAction == WelcomeResultAction.OptIn) TryUpsertProfileNoThrow();
        }

        internal static bool HasVisibleBIMaestroWindow() =>
            Application.Current?.Windows.Cast<Window>().Any(window =>
                window.IsVisible && window.GetType().Assembly == typeof(WelcomeManager).Assembly) == true;

        private static void TryUpsertProfileNoThrow()
        {
            WelcomeState s;
            string jwt;

            lock (_sync)
            {
                s = _state ?? WelcomeStorage.LoadOrCreate();
                jwt = _jwtLicenseToken;
            }

            if (s == null) return;
            if (!s.ProfilePending) return;
            if (string.IsNullOrWhiteSpace(jwt)) return;

            // Ici tu stockes un hash stable (comme tu le fais déjà ailleurs)
            var machineHash = Licensing.LicenseManager.ComputeMachineId();

            var success = Licensing.LicenseManager.TryUpsertUserProfileNoThrow(
                jwtLicenseToken: jwt,
                installId: s.InstallId,
                email: s.Email,
                firstName: s.FirstName,
                lastName: s.LastName,
                company: s.Company,
                machineIdHash: machineHash
            );

            if (!success) return;

            lock (_sync)
            {
                s.ProfilePending = false;
                WelcomeStorage.Save(s);
            }
        }
        private static string NormalizeValue(string value)
        {
            return string.IsNullOrWhiteSpace(value) ? null : value.Trim();
        }

        private static string CurrentPluginVersion =>
            NormalizeValue(BIMaestroApp.PluginVersion) ?? "dev";

    }

    /// <summary>
    /// Récupère le handle de la fenêtre principale Revit sans référencer Autodesk.Windows (AdWindows.dll).
    /// </summary>
    internal static class RevitWindowHandle
    {
        public static IntPtr GetRevitMainWindowHandle()
        {
            // 1) Tentative via Autodesk.Windows.ComponentManager (si présent) - par réflexion
            try
            {
                foreach (var asm in AppDomain.CurrentDomain.GetAssemblies())
                {
                    var t = asm.GetType("Autodesk.Windows.ComponentManager");
                    if (t == null) continue;

                    var propAppWin = t.GetProperty("ApplicationWindow");
                    var appWin = propAppWin?.GetValue(null, null);
                    if (appWin == null) break;

                    var propHandle = appWin.GetType().GetProperty("Handle");
                    var handleVal = propHandle?.GetValue(appWin, null);

                    if (handleVal is IntPtr hwnd && hwnd != IntPtr.Zero)
                        return hwnd;

                    break;
                }
            }
            catch
            {
                // ignore
            }

            // 2) Fallback (souvent OK)
            try
            {
                var hwnd = Process.GetCurrentProcess().MainWindowHandle;
                if (hwnd != IntPtr.Zero) return hwnd;
            }
            catch
            {
                // ignore
            }

            return IntPtr.Zero;
        }
    }
}
