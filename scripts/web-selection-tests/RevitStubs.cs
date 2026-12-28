// In-memory Revit collectors and a modal window driver. The production command
// and checkbox logic are linked by the project and run without a Revit session.
using System;
using System.Collections;
using System.Collections.Generic;
using System.Linq;
using Autodesk.Revit.DB;
using Autodesk.Revit.UI;



namespace Autodesk.Revit.Attributes
{
    public class TransactionAttribute : Attribute { public TransactionAttribute(TransactionMode mode) { } }
    public enum TransactionMode { ReadOnly }
}
namespace Autodesk.Revit.DB
{
    public class ElementSet {}
    public class ElementId
    {
        public long V;
        public ElementId(long v) => V = v; public override string ToString()=>V.ToString();
        public override int GetHashCode() => V.GetHashCode();
        public override bool Equals(object obj) => obj is ElementId id && id.V==V;
    }
    public class Category { public ElementId Id; public string Name=>"Catégorie "+Id.V; }
    public class Element
    {
        public ElementId Id;
        public Category Category;
        public string Name;
        public bool Visible=true;
        public int Type=-1;
        public ElementId GetTypeId()=>new ElementId(Type);
    }
    public class IndependentTag:Element {}
    public class Group:Element { public string Key; }
    public class DirectShape:Element { public string ApplicationId, ApplicationDataId; }
    public class ElementType:Element { public string FamilyName; }
    public class Document
    {
        public List<Element> All=new List<Element>();
        public Element GetElement(ElementId id)=>All.FirstOrDefault(e=>id.Equals(e.Id));
    }
    public abstract class ElementFilter:IDisposable
    {
        public abstract bool Accept(Element e);
        public void Dispose(){}
    }
    public class ElementMulticategoryFilter:ElementFilter
    {
        List<ElementId> ids;
        public ElementMulticategoryFilter(List<ElementId> ids)=>this.ids=ids;
        public override bool Accept(Element e)=>e.Category!=null && ids.Contains(e.Category.Id);
    }
    public class ElementClassFilter:ElementFilter
    {
        Type t;
        public ElementClassFilter(Type t)=>this.t=t;
        public override bool Accept(Element e)=>t.IsInstanceOfType(e);
    }
    public class FilteredElementCollector:IDisposable,IEnumerable<Element>
    {
        IEnumerable<Element> items;
        public FilteredElementCollector(Document doc)=>items=doc.All;
        public FilteredElementCollector(Document doc,ElementId id)=>items=doc.All.Where(x=>x.Visible);
        public FilteredElementCollector WhereElementIsNotElementType(){items=items.Where(e=>!(e is ElementType));return this;}
        public FilteredElementCollector WherePasses(ElementFilter f){items=items.Where(f.Accept);return this;}
        public FilteredElementCollector OfClass(Type t)=>WherePasses(new ElementClassFilter(t));
        public List<ElementId> ToElementIds()=>items.Select(x=>new ElementId(x.Id.V)).ToList();
        public IEnumerator<Element> GetEnumerator()=>items.GetEnumerator();
        IEnumerator IEnumerable.GetEnumerator()=>GetEnumerator();
        public void Dispose(){}
    }
}
namespace Autodesk.Revit.DB.ExtensibleStorage
{
    public class Schema
    {
        public static bool Available=true;
        public static Schema Lookup(Guid tag)=>Available?new Schema():null;
    }
}
namespace Autodesk.Revit.UI
{
    public enum Result { Succeeded, Cancelled }
    public class Selection
    {
        public ICollection<ElementId> Ids;
        public ICollection<ElementId> GetElementIds()=>Ids;
        public void SetElementIds(ICollection<ElementId> ids)=>Ids=ids;
    }
    public class UIDocument
    {
        public Document Document=new Document();
        public Element ActiveView=new Element{Id=new ElementId(567)};
        public Selection Selection=new Selection();
    }
    public class Application { public UIDocument ActiveUIDocument=new UIDocument(); }
    public class ExternalCommandData { public Application Application=new Application(); }
    public class TaskDialog { public static string Last; public static void Show(string title,string message)=>Last=message; }
}
namespace Licensing
{
    public abstract class BaseTrackedCommand
    {
        protected abstract string ButtonId{get;}
        protected abstract Result OnExecute(ExternalCommandData d,ref string m, ElementSet e);
        public Result Execute(ExternalCommandData d){string m="";return OnExecute(d,ref m,null);}
    }
}
namespace BIMaestro.Localization
{
    public class UiLanguage
    {
        public static string T(string fr,string en)=>fr;
        public static string Get(string key)=>key;
    }
}
namespace System.Windows
{
    public class Window { public bool? DialogResult; public void Close(){} }
    public class RoutedEventArgs:EventArgs {}
    public class MessageBox {public static void Show(params object[] o){}}
    public enum MessageBoxButton {OK}
    public enum MessageBoxImage {Warning}
}
namespace Visualisation
{
    public partial class FamilySelectionWindow
    {
        class Control {public bool? IsChecked;public object ItemsSource;public Control Items=>this;public void Refresh(){}}
        Control EntireModelCheckBox=new Control(), FamiliesTreeView=new Control();
        void InitializeComponent(){}
        public static bool Entire,Cancel;
        public static Action<List<FamilyItem>> Act;
        public bool? ShowDialog()
        {
            if(Cancel)return false;
            if(Entire){EntireModelCheckBox.IsChecked=true;EntireModelScopeChanged(null,null);}
            Act?.Invoke(AllFamilyItems);
            FinishButton_Click(null,null);
            return DialogResult;
        }
    }
}

namespace BIMaestro.VideoGames
{
    internal static class GameSiteImport
    {
        public static Guid? TreeGroupPublication(Group group)
        {
            const string tag = "grove-v1|";
            return Autodesk.Revit.DB.ExtensibleStorage.Schema.Available &&
                group.Key.StartsWith(tag, StringComparison.Ordinal) &&
                Guid.TryParse(group.Key.Substring(tag.Length), out var site) ? site : null;
        }
    }
}
