// Standalone visual tests: only the Revit host, storage and language are substituted.
using System;
using System.IO;
using System.Windows.Media.Imaging;
using System.Windows;
namespace BIMaestro.Discovery { internal sealed class DiscoveryCommand { } }
namespace BIMaestro.Storage { class PreferenceStorage { public static string Folder(string s) => "test-data"; } }
namespace BIMaestro.Localization { class UiLanguage { public static string T(string fr, string en = null) => fr; public static string Get(string key) => key; } }
namespace BIMaestro.Welcome { class WelcomeManager { public static bool CanInvite => false; public static void Invite(Window w) { } } }
namespace Modification { class DynamoSettings { public static string GetLabel(int i) => "Dynamo "+(i+1); } }
public partial class AppUI
{
    internal static bool IsDemoToursPresentation => false;
    internal class Info { public string DisplayName {get;set;} }
    private static Info GetRibbonButtonById(string id) => null;
    private static BitmapImage LoadBitmapFromResource(string file, int size) =>
        new BitmapImage(new Uri(Path.GetFullPath("../../BIMaestro/Resources/" + file)));
}
