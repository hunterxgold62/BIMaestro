using Autodesk.Revit.Attributes;
using Autodesk.Revit.DB;
using Autodesk.Revit.UI;
using BIMaestro.Localization;
using Licensing;
using System;
using System.Diagnostics;

namespace Page
{
    [Transaction(TransactionMode.Manual)]
    public class ContactCommand : BaseTrackedCommand
    {
        private const string LinkedInUrl = "https://www.linkedin.com/in/paul-lemert-b40921207";

        protected override string ButtonId => "ContactCommand";

        protected override Result OnExecute(ExternalCommandData data, ref string message, ElementSet elements)
        {
            try
            {
                Process.Start(new ProcessStartInfo
                {
                    FileName = LinkedInUrl,
                    UseShellExecute = true
                });

                return Result.Succeeded;
            }
            catch (Exception ex)
            {
                TaskDialog.Show(UiLanguage.Get("ContactCommand.BIMaestroContact"), UiLanguage.Format("ContactCommand.UnableToOpenLinkedIn0", (object)ex.Message));
                return Result.Failed;
            }
        }
    }

    [Transaction(TransactionMode.Manual)]
    public class SupportCommand : BaseTrackedCommand
    {
        private const string SupportUrl = "https://ko-fi.com/bimaestro";

        internal static void OpenSupportPage()
        {
            using (Process.Start(new ProcessStartInfo { FileName = SupportUrl, UseShellExecute = true })) { }
        }

        protected override string ButtonId => "SupportCommand";

        protected override Result OnExecute(ExternalCommandData data, ref string message, ElementSet elements)
        {
            try
            {
                OpenSupportPage();

                return Result.Succeeded;
            }
            catch (Exception ex)
            {
                TaskDialog.Show(UiLanguage.Get("ContactCommand.BIMaestroSupport"), UiLanguage.Format("ContactCommand.UnableToOpenTheKoFiPage0", (object)ex.Message));
                return Result.Failed;
            }
        }
    }
}
