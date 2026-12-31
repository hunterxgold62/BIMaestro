using System.Collections.Generic;
using Autodesk.Revit.UI;

namespace Famille
{
    public class LoadCollectionHandler : IExternalEventHandler
    {
        public List<string> FamilyPaths { get; set; } = new List<string>();

        public void Execute(UIApplication app) =>
            ReloadFamilyHandler.LoadBatch(app, FamilyPaths, collection: true);

        public string GetName() => "LoadCollectionHandler";
    }
}
