using Autodesk.Revit.DB;
using Autodesk.Revit.DB.Events;
using Autodesk.Revit.UI;
using Autodesk.Revit.UI.Events;
using Licensing;
using System;
using System.IO;
using System.Reflection;
using System.Diagnostics;
using BIMaestro.Localization;
using Perf = BIMaestro.Diagnostics.PerfJournal;


public class BIMaestroApp : IExternalApplication
{
    public static UIControlledApplication UIControlledApp { get; private set; }
    public static System.Windows.Application WpfApp { get; private set; }

    // >>> Ajout : expose ces infos au reste du plugin
    public static string LicenseJwt { get; private set; }
    public static string MachineId { get; private set; }
    public static string InstallId { get; private set; }
    public static string PluginVersion { get; private set; }



    private UIApplication _uiApp;
    private IDisposable _selectionChangedSubscription;
    private bool _dedicatedFamilyLinkStarted;
    private bool _hasResetWhenOff = false;
    private bool _hasShownTimeTrackingError = false;
    private string _lastRibbonTabTitle;
    private DateTime _nextRibbonInspectionUtc = DateTime.MinValue;
    private DateTime _lastRibbonApplyUtc = DateTime.MinValue;
    private int _pendingProjectBrowserViewRefreshes;
    private int _pendingProjectBrowserAppearanceRefreshes;
    private DateTime _nextProjectBrowserViewRefreshUtc =
        DateTime.MinValue;

    private static readonly TimeSpan RibbonInspectionInterval =
        TimeSpan.FromMilliseconds(250);
    private static readonly TimeSpan RibbonSafetyRefreshInterval =
        TimeSpan.FromSeconds(30);

    private static readonly string LogDirectory =
        global::BIMaestro.Storage.UserDataStorage.Root;

    public Result OnStartup(UIControlledApplication application)
    {
        try
        {
            UIControlledApp = application;
#if BIMAESTRO_PERFTEST
            global::BIMaestro.Diagnostics.PerfTestRunner.Initialize(application);
            // Baseline run: Revit alone, to tell its own cost from BIMaestro's.
            if (global::BIMaestro.Diagnostics.PerfTestRunner.IsBaseline) return Result.Succeeded;
#endif
            // Resolve migration before any module reads or caches a user-data path.
            var userDataRoot = global::BIMaestro.Storage.UserDataStorage.Root;
            var selectionDataRoot = global::BIMaestro.Storage.UserDataStorage.SelectionPreferencesRoot;
            if (!string.IsNullOrEmpty(global::BIMaestro.Storage.UserDataStorage.MigrationWarning))
                TaskDialog.Show(UiLanguage.Get("BIMaestroApp.BIMaestroDataStorage"),
                    global::BIMaestro.Storage.UserDataStorage.MigrationWarning);
            global::BIMaestro.Storage.PreferenceStorage.Initialize(userDataRoot);
            global::BIMaestro.Storage.PreferenceStorage.Initialize(selectionDataRoot);
            if (!string.IsNullOrEmpty(global::BIMaestro.Storage.PreferenceStorage.MigrationWarning))
                TaskDialog.Show(UiLanguage.Get("BIMaestroApp.BIMaestroPreferencesOrganization"),
                    global::BIMaestro.Storage.PreferenceStorage.MigrationWarning);
            UiLanguage.Initialize(application.ControlledApplication.Language.ToString());

            // --- WPF BIMaestroApp ---
            if (System.Windows.Application.Current == null)
                WpfApp = new System.Windows.Application { ShutdownMode = System.Windows.ShutdownMode.OnExplicitShutdown };
            else
                WpfApp = System.Windows.Application.Current;

            Directory.CreateDirectory(LogDirectory);

            // --- Infos Revit ---
            var revitVersion = application.ControlledApplication.VersionNumber;
            Couleur.ProjectBrowserColoring.ConfigureRevitVersion(
                revitVersion);

            // Username Revit (fallback Windows)
            string revitUser = TryReadRevitUsernameFromIni(revitVersion)
                               ?? Environment.UserName;

            // --- LICENCE (réseau sinon cache) ---
            string licenseKey = string.IsNullOrWhiteSpace(revitUser) ? Environment.UserName : revitUser;
            MachineId = LicenseManager.ComputeMachineId();
            InstallId = LicenseManager.GetOrCreateInstallId();
            PluginVersion = GetPluginVersion();
            string userAgent = $"BIMaestro/{PluginVersion} Revit/{revitVersion} Install/{InstallId}";

            bool fromCache;
#if BIMAESTRO_PERFTEST
            // Test build only: measure the plugin even when the licence server refuses this machine.
            try { LicenseJwt = LicenseManager.ValidateOrUseCache(licenseKey, MachineId, out fromCache, userAgent); }
            catch (InvalidOperationException ex) when (global::BIMaestro.Diagnostics.PerfTestRunner.IsActive)
            {
                Perf.Record("I", Perf.NowMs, 0, "Licence refusée, ignorée pour le banc d'essai : " + ex.Message);
                fromCache = false;
            }
#else
            LicenseJwt = LicenseManager.ValidateOrUseCache(licenseKey, MachineId, out fromCache, userAgent);
#endif
            // Rend le JWT dispo partout (BaseTrackedCommand, Welcome, etc.)
            Licensing.LicenseSession.Set(licenseKey, LicenseJwt);


            // log non bloquant si hors-ligne
            if (fromCache)
                AppendLog("Licence utilisée depuis le cache (offline/proxy).");

            // --- États existants ---
            Couleur.ColoringStateManager.LoadState();

            // --- Excel logger ---
            ExcelLogger.Initialize();
            ExcelLogger.ConfigureActivity(
                idleThreshold: TimeSpan.FromMinutes(15),
                unfocusedThreshold: TimeSpan.FromMinutes(10),
                busyGapThreshold: TimeSpan.FromSeconds(15),
                cpuBusyThreshold: 0.30,
                countBusyWhenUnfocused: false
            );

            // --- TÉLÉMÉTRIE ---
            try
            {
#if BIMAESTRO_PERFTEST
                if (global::BIMaestro.Diagnostics.PerfTestRunner.IsActive) throw new OperationCanceledException("Télémétrie coupée pendant le banc d'essai.");
#endif
                string functionsBaseUrl = "https://xqovxfgghbqxwsadzhzl.functions.supabase.co";
                Telemetry.Init(
                    edgeFunctionsBaseUrl: functionsBaseUrl,
                    licenseJwt: LicenseJwt,
                    pluginVersion: PluginVersion,
                    machineIdHash: MachineId,
                    fallbackLicenseKey: licenseKey
                );
                Telemetry.TrackButton("Plugin.Startup", true, new
                {
                    revit_username = revitUser,
                    windows_user = Environment.UserName,
                    machine_name = Environment.MachineName,
                    install_id = InstallId,
                    revit_version = revitVersion
                });
               
            }
            catch (Exception telEx)
            {
                AppendLog($"Telemetry.Init : {telEx.Message}\n{telEx.StackTrace}");
            }

            // --- Events Revit ---
            application.ControlledApplication.DocumentChanged += OnDocumentChangedSafe;
            Analyse.ElementHistoryTracker.Start();
            application.ControlledApplication.DocumentCreated += OnDocumentCreatedSafe;
            application.ControlledApplication.DocumentOpened += OnDocumentOpenedSafe;
            application.ControlledApplication.DocumentClosing += OnDocumentClosingSafe;
            application.ViewActivated += OnViewActivatedSafe;
            _selectionChangedSubscription = new BIMaestro.Compatibility.RevitSelectionChangedSubscription(application, OnSelectionChangedSafe);
            application.Idling += OnIdlingSafe;
            BIMaestro.ModelLoading.ModelOpeningService.Initialize(application);

            // --- Ruban ---
            AppUI.CreateRibbonUI(application);
            BIMaestro.Home.HomeAppearanceService.Initialize(application);
            Page.SecretGifShortcutManager.Initialize();
            BIMaestro.UI.RadialGlobalHotkeyService.Initialize();

#if BIMAESTRO_PERFTEST
            // Unattended run: no welcome, update or support windows over the test.
            if (global::BIMaestro.Diagnostics.PerfTestRunner.IsActive) { Perf.Record("I", Perf.NowMs, 0, "BIMaestro démarré"); return Result.Succeeded; }
#endif
            // "//" à rajouté pour retiré le message de bienvenue
            BIMaestro.Welcome.WelcomeManager.Initialize(application);
            BIMaestro.Welcome.WelcomeManager.TrySyncPendingProfile(LicenseJwt);
            Page.UpdateNotificationManager.Initialize(application);
            Page.SupportPromptManager.Initialize(application);

       
         return Result.Succeeded;
        }
        catch (InvalidOperationException ex)
        {
            Perf.Record("E", Perf.NowMs, 0, "OnStartup : " + ex.Message.Replace('\n', ' '));
            IssueReporter.ShowStartupError(ex);
            return Result.Failed;
        }
        catch (Exception ex)
        {
            AppendLog($"OnStartup : {ex.Message}\n{ex.StackTrace}");
            Perf.Record("E", Perf.NowMs, 0, "OnStartup : " + ex.GetType().Name + " " + ex.Message.Replace('\n', ' '));
            IssueReporter.ShowStartupError(ex);
            return Result.Failed;
        }
    }

    public Result OnShutdown(UIControlledApplication application)
    {
        _selectionChangedSubscription?.Dispose();
        _selectionChangedSubscription = null;
        BIMaestro.ModelLoading.ModelOpeningService.Shutdown(application);
        BIMaestro.Home.HomeAppearanceService.Shutdown(application);
        BIMaestro.Welcome.WelcomeManager.Shutdown(application);
        try
        {
            BIMaestro.Codex.CodexCommand.Shutdown();
            BIMaestro.Codex.CodexMepCommand.Shutdown();
            BIMaestro.Codex.CodexCommunityCommand.Shutdown();
            BIMaestro.PropertiesAppearance.PropertiesAppearanceService.Shutdown();
            BIMaestro.MepBooster.MepBoosterService.Shutdown();
            BIMaestro.ViewHover.ViewDeckService.Shutdown();
            Couleur.AppearanceOnboarding.Shutdown();
            BIMaestro.Tutorials.TutorialAnalytics.Shutdown();
            try { Telemetry.FlushAsync().GetAwaiter().GetResult(); }
            catch { }
            finally { Telemetry.Shutdown(); }

            Page.SecretGifShortcutManager.Shutdown();
            BIMaestro.UI.RadialGlobalHotkeyService.Shutdown();
            Analyse.ElementHistoryTracker.Stop();
            ExcelLogger.Shutdown();
            WpfApp?.Shutdown();
        }
        catch (Exception ex)
        {
            AppendLog($"OnShutdown : {ex.Message}\n{ex.StackTrace}");
        }
        return Result.Succeeded;
    }

    private void OnIdlingSafe(object sender, IdlingEventArgs e)
    {
        try
        {
            _uiApp ??= sender as UIApplication;
            if (_uiApp == null) return;



            if (!_dedicatedFamilyLinkStarted && Environment.GetEnvironmentVariable("BIMAESTRO_FAMILY_DEDICATED") == "1")
            {
                BIMaestro.Codex.CodexCommand.StartDedicatedLink(_uiApp);
                _dedicatedFamilyLinkStarted = true;
                Environment.SetEnvironmentVariable("BIMAESTRO_FAMILY_DEDICATED", null, EnvironmentVariableTarget.Process);
            }

            Perf.Run("Idling.MepBooster", () =>
            {
                BIMaestro.MepBooster.MepBoosterService.RestorePersistedState(_uiApp);
                BIMaestro.MepBooster.MepBoosterService.ProcessIdling(sender, e);
            });
            Perf.Run("Idling.Proprietes", () => BIMaestro.PropertiesAppearance.PropertiesAppearanceService.ProcessIdling(sender as UIApplication ?? _uiApp));
            Page.SecretGifShortcutManager.PollKeyboardState();
            BIMaestro.UI.RadialGlobalHotkeyService.ProcessPending(_uiApp);
            Perf.Run("Idling.HistoriquePrime", () => Analyse.ElementHistoryTracker.ProcessDeferredPrime(_uiApp.ActiveUIDocument?.Document));
            Perf.Run("Idling.ArborescenceVueActive", RefreshProjectBrowserActiveViewWhenNeeded);
            Perf.Run("Idling.ApercuVues", () => BIMaestro.ViewHover.ViewHoverPreviewService.ProcessPending(_uiApp));
            Perf.Run("Idling.ViewDeck", () => BIMaestro.ViewHover.ViewDeckService.ProcessIdling(_uiApp));
            Perf.Run("Idling.BoutonDemo", () => AppUI.UpdateDemoProjectButton(_uiApp));
            BIMaestro.Tutorials.DemoTrainingInvitation.ProcessIdling(_uiApp);

            if (!Couleur.ColoringStateManager.IsColoringActive)
            {
                if (!_hasResetWhenOff)
                {
                    Couleur.CombinedColoringApplication.ResetColorings(_uiApp.MainWindowHandle);
                    Couleur.PartialColoringHelper.ResetPartialColoring(_uiApp.MainWindowHandle);
                    _hasResetWhenOff = true;
                    _lastRibbonTabTitle = null;
                    _lastRibbonApplyUtc = DateTime.MinValue;
                }
            }
            else
            {
                _hasResetWhenOff = false;
                Perf.Run("Idling.CouleursRuban", RefreshRibbonColorsWhenNeeded);
            }

            Perf.Run("Idling.SuiviTemps", () => ExcelLogger.OnIdling(_uiApp));

        }
        catch (Exception ex)
        {
            AppendLog($"OnIdling : {ex.Message}\n{ex.StackTrace}");
        }
    }

    private void RefreshRibbonColorsWhenNeeded()
    {
        DateTime now = DateTime.UtcNow;
        if (now < _nextRibbonInspectionUtc)
            return;

        _nextRibbonInspectionUtc = now + RibbonInspectionInterval;
        string activeTabTitle =
            Couleur.RevitRibbonCatalog.GetActiveTabTitle() ?? string.Empty;
        bool tabChanged = !string.Equals(
            activeTabTitle,
            _lastRibbonTabTitle,
            StringComparison.OrdinalIgnoreCase);
        bool safetyRefreshDue =
            now - _lastRibbonApplyUtc >= RibbonSafetyRefreshInterval;

        if (!tabChanged && !safetyRefreshDue)
            return;

        Couleur.CombinedColoringApplication.ApplyTabItemColoring(
            _uiApp.MainWindowHandle);
        if (Couleur.ColoringStateManager.IsFullMode)
        {
            Couleur.CombinedColoringApplication.ApplyPapanoelColoring(
                _uiApp.MainWindowHandle);
        }
        else
        {
            Couleur.PartialColoringHelper.ApplyPartialColoring(
                _uiApp.MainWindowHandle);
        }

        Couleur.RevitRibbonGlobalColoring.Apply(_uiApp.MainWindowHandle);
        _lastRibbonTabTitle = activeTabTitle;
        _lastRibbonApplyUtc = now;
    }

    private void OnViewActivatedSafe(object sender, ViewActivatedEventArgs args)
    {
        try
        {
            using var whole = Perf.Measure("ViewActivated.Total");
            BIMaestro.PropertiesAppearance.PropertiesAppearanceService.NotifyContextChanging();
            _uiApp ??= new UIApplication(args.Document.Application);
            if (Couleur.ProjectBrowserProjectStorage.Activate(args.Document))
            {
                Perf.Run("ViewActivated.ArborescenceReset", () => Couleur.ProjectBrowserColoring.Reset());
                Perf.Run("ViewActivated.ArborescenceApply", () => Couleur.ProjectBrowserColoring.Apply(
                    _uiApp.MainWindowHandle));
                _pendingProjectBrowserAppearanceRefreshes = 3;
            }
            Analyse.ElementHistoryTracker.ScheduleDeferredPrime(args.Document);
            Perf.Run("ViewActivated.SuiviTemps", () => ExcelLogger.OnViewActivated(args.Document, _uiApp));
            Couleur.ProjectBrowserColoring
                .CompleteAutomaticFocusNavigation();
            Perf.Run("ViewActivated.ArborescenceVueActive", () => Couleur.ProjectBrowserColoring.TrackActiveView(
                args.Document,
                args.CurrentActiveView));
            Perf.Run("ViewActivated.ApercuVues", () => BIMaestro.ViewHover.ViewHoverPreviewService.TrackActivatedView(
                args.Document,
                args.CurrentActiveView));
            Perf.Run("ViewActivated.ViewDeck", () => BIMaestro.ViewHover.ViewDeckChangeService.Activate(args.Document, args.CurrentActiveView));
            // Closing a view can recreate the remaining tab headers after the
            // previous color pass; refresh them on the next Idling callback.
            _lastRibbonApplyUtc = DateTime.MinValue;
            _nextRibbonInspectionUtc = DateTime.MinValue;
            _pendingProjectBrowserViewRefreshes = 3;
            _nextProjectBrowserViewRefreshUtc =
                DateTime.UtcNow.AddMilliseconds(80);
        }
        catch (Autodesk.Revit.Exceptions.InvalidObjectException ex)
        {
            AppendLog($"OnViewActivated (suivi du temps) : {ex.Message}\n{ex.StackTrace}");

            if (_hasShownTimeTrackingError) return;
            _hasShownTimeTrackingError = true;

            var td = new TaskDialog(UiLanguage.Get("BIMaestroApp.BIMaestroTimeTracking"))
            {
                MainInstruction = UiLanguage.Get("BIMaestroApp.AProblemOccurredWhileRecordingTime"),
                MainContent = UiLanguage.Get("BIMaestroApp.BIMaestroCanNoLongerTrackTimeCorrectlyFor")
            };
            td.CommonButtons = TaskDialogCommonButtons.Close;
            td.Show();
        }
        catch (Exception ex)
        {
            AppendLog($"OnViewActivated : {ex.Message}\n{ex.StackTrace}");
        }
    }

    private void RefreshProjectBrowserActiveViewWhenNeeded()
    {
        if (_pendingProjectBrowserViewRefreshes <= 0 ||
            DateTime.UtcNow < _nextProjectBrowserViewRefreshUtc)
        {
            return;
        }

        UIDocument uiDocument = _uiApp?.ActiveUIDocument;
        Document document = uiDocument?.Document;
        View activeView = uiDocument?.ActiveView;
        if (document != null && activeView != null)
        {
            if (_pendingProjectBrowserAppearanceRefreshes > 0)
            {
                Perf.Run("Idling.ArborescenceResetApply", () =>
                {
                    Couleur.ProjectBrowserColoring.Reset();
                    Couleur.ProjectBrowserColoring.Apply(
                        _uiApp.MainWindowHandle);
                });
                _pendingProjectBrowserAppearanceRefreshes--;
            }
            Perf.Run("Idling.ArborescenceTrackActiveView", () => Couleur.ProjectBrowserColoring.TrackActiveView(
                document,
                activeView));
        }

        _pendingProjectBrowserViewRefreshes--;
        _nextProjectBrowserViewRefreshUtc =
            DateTime.UtcNow.AddMilliseconds(
                _pendingProjectBrowserViewRefreshes == 2
                    ? 140
                    : 260);
    }

    private void OnSelectionChangedSafe(Document doc, System.Collections.Generic.ICollection<ElementId> selectedIds)
    {
        try
        {
            using var whole = Perf.Measure("SelectionChanged.Total");
            BIMaestro.PropertiesAppearance.PropertiesAppearanceService.NotifyContextChanging();
            BIMaestro.ViewHover.ViewDeckChangeService.CaptureSelection(doc, selectedIds);
            Analyse.ElementHistoryTracker.CaptureSelectedElementDetails(doc, selectedIds);
            Analyse.ElementHistoryHoverInfoService.OnSelectionChanged(
                doc,
                selectedIds);
            Couleur.ProjectBrowserColoring.FocusSelectedSheetContent(
                doc,
                selectedIds);
        }
        catch (Exception ex)
        {
            AppendLog($"OnSelectionChanged : {ex.Message}\n{ex.StackTrace}");
        }
    }

    private void OnDocumentOpenedSafe(object sender, DocumentOpenedEventArgs e)
    {
        try
        {
            _uiApp ??= new UIApplication(e.Document.Application);
            // Only a successfully opened learning model counts as tutorial usage.
            // Keep this on DocumentOpened: Create also schedules the invitation itself.
            if (BIMaestro.Tutorials.DemoProjectBuilder.IsLearningDocument(e.Document))
            {
                try
                {
                    Telemetry.TrackButton("Tutorial.ModelOpened", true, new { catalog_version = "2" });
                }
                catch (Exception ex)
                {
                    AppendLog($"Telemetry.Tutorial.ModelOpened : {ex.Message}");
                }
            }
            using var whole = Perf.Measure("DocumentOpened.Total");
            BIMaestro.Tutorials.DemoTrainingInvitation.OnDocumentOpened(e.Document);
            Analyse.ElementHistoryTracker.ScheduleDeferredPrime(e.Document);
            Perf.Run("DocumentOpened.InfoSurvol", () => Analyse.ElementHistoryHoverInfoService.OnDocumentOpened(e.Document));
            Perf.Run("DocumentOpened.SuiviTemps", () => ExcelLogger.OnDocumentOpened(e.Document, _uiApp));
            Perf.Run("DocumentOpened.SuiviCollaboratif", () => Analyse.CollaborativeModelTrackerStore.TryAutoLog(e.Document, _uiApp));
            Perf.Run("DocumentOpened.ApercuVues", () =>
            {
                BIMaestro.ViewHover.ViewHoverPreviewService
                    .LoadCachedPreviews(e.Document);
                BIMaestro.ViewHover.ViewHoverPreviewService
                    .ScheduleCacheMaintenance(e.Document);
            });
        }
        catch (Exception ex)
        {
            TaskDialog.Show(UiLanguage.Get("BIMaestroApp.DocumentOpenedError"), ex.ToString());
        }
    }

    private void OnDocumentCreatedSafe(object sender, DocumentCreatedEventArgs e)
    {
        try
        {
            _uiApp ??= new UIApplication(e.Document.Application);
            Analyse.ElementHistoryTracker.ScheduleDeferredPrime(e.Document);
            BIMaestro.ViewHover.ViewHoverPreviewService
                .ScheduleCacheMaintenance(e.Document);
        }
        catch (Exception ex)
        {
            AppendLog($"OnDocumentCreated : {ex.Message}\n{ex.StackTrace}");
        }
    }

    private void OnDocumentClosingSafe(object sender, DocumentClosingEventArgs e)
    {
        try
        {
            using var whole = Perf.Measure("DocumentClosing.Total");
            _uiApp ??= new UIApplication(e.Document.Application);
            if (Couleur.ProjectBrowserProjectStorage.Forget(e.Document))
            {
                _pendingProjectBrowserAppearanceRefreshes = 0;
                Perf.Run("DocumentClosing.ArborescenceReset", () => Couleur.ProjectBrowserColoring.Reset());
            }
            Couleur.ProjectBrowserColoring.ForgetViewTypeMap(e.Document);
            BIMaestro.ViewHover.ViewDeckChangeService.Forget(e.Document);
            Analyse.ElementHistoryHoverInfoService.Hide();
            Perf.Run("DocumentClosing.ApercuVues", () => BIMaestro.ViewHover.ViewHoverPreviewService.ForgetDocument(
                e.Document));
            Perf.Run("DocumentClosing.SuiviTemps", () => ExcelLogger.OnDocumentClosing(e.Document, _uiApp));
            Perf.Run("DocumentClosing.SuiviCollaboratif", () => Analyse.CollaborativeModelTrackerStore.TryAutoLog(e.Document, _uiApp));
        }
        catch (Exception ex)
        {
            TaskDialog.Show(UiLanguage.Get("BIMaestroApp.DocumentClosingError"), ex.ToString());
        }
    }

    private void OnDocumentChangedSafe(object sender, DocumentChangedEventArgs e)
    {
        Document document = null;
        using var whole = Perf.Measure("DocumentChanged.Total");
        try
        {
            document = e.GetDocument();
            Couleur.ProjectBrowserColoring.InvalidateViewTypeMap(document);
            Perf.Run("DocumentChanged.ViewDeck", () => BIMaestro.ViewHover.ViewDeckChangeService.Track(document, e));
        }
        catch (Exception ex) { AppendLog("ViewDeck change tracking: " + ex); }
        try
        {
            document = e.GetDocument();
            Perf.Run("DocumentChanged.Historique", () => Analyse.ElementHistoryTracker.CaptureDocumentChanges(document, e));
        }
        catch
        {
        }

        try
        {
            document ??= e.GetDocument();
            Perf.Run("DocumentChanged.ApercuVues", () => BIMaestro.ViewHover.ViewHoverPreviewService.TrackDocumentChanges(
                document,
                e));
        }
        catch
        {
        }
    }
    private static string GetPluginVersion()
    {
        try
        {
            var asm = Assembly.GetExecutingAssembly();
            var info = asm.GetCustomAttribute<AssemblyInformationalVersionAttribute>()?.InformationalVersion;
            if (!string.IsNullOrWhiteSpace(info)) return info;
            var v = asm.GetName().Version;
            return v != null ? v.ToString() : "dev";
        }
        catch { return "dev"; }
    }

    private static string TryReadRevitUsernameFromIni(string versionNumber)
    {
        try
        {
            var appData = Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData);
            var iniPath = Path.Combine(appData, "Autodesk", "Revit", $"Autodesk Revit {versionNumber}", "Revit.ini");
            if (!File.Exists(iniPath)) return null;

            string currentSection = "";
            foreach (var lineRaw in File.ReadAllLines(iniPath))
            {
                var line = lineRaw.Trim();
                if (line.StartsWith("[") && line.EndsWith("]"))
                    currentSection = line.Substring(1, line.Length - 2);
                else if (currentSection.Equals("UserInterface", StringComparison.OrdinalIgnoreCase)
                         && line.StartsWith("Username=", StringComparison.OrdinalIgnoreCase))
                {
                    var v = line.Substring("Username=".Length).Trim();
                    return string.IsNullOrWhiteSpace(v) ? null : v;
                }
            }
            return null;
        }
        catch { return null; }
    }

    private static void AppendLog(string txt)
    {
        try
        {
            var path = Path.Combine(LogDirectory, "error_log.txt");
            File.AppendAllText(path, $"[{DateTime.Now:yyyy-MM-dd HH:mm:ss}] {txt}\n---\n");
        }
        catch { }
    }
}
