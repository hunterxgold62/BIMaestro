#if REVIT2025_OR_GREATER || REVIT2024
using Autodesk.Revit.DB;
using System;
using System.Collections.Generic;
using System.Linq;
using System.Windows.Media.Imaging;
using IO = System.IO;

namespace BIMaestro.VideoGames
{
    internal static class GameSitePhotoCheck
    {
        private sealed class Pixels
        {
            public readonly int Width, Height;
            private readonly byte[] data;
            public Pixels(string path)
            {
                using(var stream=IO.File.OpenRead(path)){
                    var src=BitmapDecoder.Create(stream,BitmapCreateOptions.IgnoreImageCache,BitmapCacheOption.OnLoad).Frames[0];
                    Width=src.PixelWidth; Height=src.PixelHeight;
                    if(Width>4096||Height>4096||Width<32||Height<32)throw new InvalidOperationException("Dimensions de contrôle inattendues.");
                    var bmp=new FormatConvertedBitmap(src,System.Windows.Media.PixelFormats.Bgra32,null,0);
                    data=new byte[Width*Height*4];bmp.CopyPixels(data,Width*4,0);
                }
            }
            public double Value(int i,int j)
            {
                int p=4*(i+Width*j);
                return data[p+3]<128?255:(data[p]+2*data[p+1]+data[p+2])*.25;
            }
            public double Sample(double x,double y)
            {
                int i=(int)((x-Math.Floor(x))*Width)%Width, j=(int)((y-Math.Floor(y))*Height)%Height;
                return Value(i,j);
            }
        }
        private sealed class Correlation
        {
            double count,a,b,aa,ab,bb;
            public void Add(double x,double y){
                count++; a+=x;b+=y;aa+=x*x;ab+=x*y;bb+=y*y;
            }
            public double Score => count<250 ? 0 : (count*ab-a*b)/Math.Sqrt(Math.Max(1,(count*aa-a*a)*(count*bb-b*b)));
        }
        // Some Revit sites start the texture at internal zero, others at
        // the lower left of the terrain bounds. Compare the rendered face
        // with both predictions in XY. Never change the project coordinates.
        internal static (double world,double local) Measure(Document doc,Toposolid terrain,string tile,XYZ centre,double width,double angle,XYZ midpoint)
        {
            double period=width*(Math.Abs(Math.Cos(angle))+Math.Abs(Math.Sin(angle)));
            var texture=new Pixels(tile);
            var view=Render(doc,terrain,centre,width,angle);
            var world=new Correlation();var local=new Correlation();
            var right=new XYZ(Math.Cos(angle),Math.Sin(angle),0);
            var north=new XYZ(-Math.Sin(angle),Math.Cos(angle),0);
            for(int j=5;j<view.Height-5;j+=2)for(int i=5;i<view.Width-5;i+=2){
                double value=view.Value(i,j);
                if(value>249||value<6)continue;
                double x=((i+.5)/view.Width-.5)*width*1.02;
                double y=(.5-(j+.5)/view.Height)*width*1.02;
                double a=(x*right.X+y*north.X+centre.X)/period;
                double b=(x*right.Y+y*north.Y+centre.Y)/period;
                world.Add(texture.Sample(a,-b),value);
                local.Add(texture.Sample(a-midpoint.X/period+.5,-b+midpoint.Y/period+.5),value);
            }
            return (world.Score,local.Score);
        }

        // Export a small isolated realistic view, then roll back the temporary
        // view and remove its transient raster even if the driver fails.
        private static Pixels Render(Document doc,Toposolid terrain,XYZ centre,double w,double angle)
        {
            string folder=IO.Path.Combine(IO.Path.GetTempPath(),"BIMaestro-Photo-"+Guid.NewGuid().ToString("N"));
            IO.Directory.CreateDirectory(folder);
            try{
                using(var scope=new TransactionGroup(doc,"BIMaestro • Contrôle du calage")){
                    scope.Start();
                    try{
                        View3D view;
                        using(var tx=new Transaction(doc,"Contrôle de la texture")){
                            tx.Start();
                            var type=new FilteredElementCollector(doc).OfClass(typeof(ViewFamilyType)).Cast<ViewFamilyType>().First(t=>t.ViewFamily==ViewFamily.ThreeDimensional);
                            view=View3D.CreateIsometric(doc,type.Id); view.ViewTemplateId=ElementId.InvalidElementId;
                            var right=new XYZ(Math.Cos(angle),Math.Sin(angle),0);
                            var north=new XYZ(-Math.Sin(angle),Math.Cos(angle),0);
                            view.SetOrientation(new ViewOrientation3D(centre+XYZ.BasisZ*(w*2),north,-XYZ.BasisZ));
                            view.DisplayStyle=DisplayStyle.Realistic;view.DetailLevel=ViewDetailLevel.Fine;
                            view.AreAnnotationCategoriesHidden=true;view.AreImportCategoriesHidden=true;
                            var axes=Transform.Identity;axes.Origin=centre;axes.BasisX=right;axes.BasisY=north;axes.BasisZ=XYZ.BasisZ;
                            var bounds=terrain.get_BoundingBox(null);
                            view.SetSectionBox(new BoundingBoxXYZ{Transform=axes,Min=new XYZ(-.51*w,-.51*w,bounds.Min.Z-centre.Z-1),Max=new XYZ(.51*w,.51*w,bounds.Max.Z-centre.Z+1)});
                            view.IsSectionBoxActive=true;doc.Regenerate();
                            view.IsolateElementsTemporary(new List<ElementId>{terrain.Id});doc.Regenerate();view.ConvertTemporaryHideIsolateToPermanent();doc.Regenerate();
                            var box=view.CropBox;var c=box.Transform.Inverse.OfPoint(centre);
                            box.Min=new XYZ(c.X-.51*w,c.Y-.51*w,box.Min.Z);box.Max=new XYZ(c.X+.51*w,c.Y+.51*w,box.Max.Z);
                            view.CropBox=box;view.CropBoxActive=true;view.CropBoxVisible=false;
                            if(tx.Commit()!=TransactionStatus.Committed)throw new InvalidOperationException("Vue de contrôle indisponible.");
                        }
                        using(var opt=new ImageExportOptions{ExportRange=ExportRange.SetOfViews,FilePath=IO.Path.Combine(folder,"test"),PixelSize=320,
                            ZoomType=ZoomFitType.FitToPage,FitDirection=FitDirectionType.Horizontal,HLRandWFViewsFileType=ImageFileType.PNG,ShadowViewsFileType=ImageFileType.PNG}){
                            opt.SetViewsAndSheets(new List<ElementId>{view.Id});doc.ExportImage(opt);
                        }
                        return new Pixels(IO.Directory.GetFiles(folder,"*.png").Single());
                    }finally{if(scope.GetStatus()==TransactionStatus.Started)scope.RollBack();}
                }
            }finally{
                try{foreach(var p in IO.Directory.GetFiles(folder,"test*.png"))IO.File.Delete(p);IO.Directory.Delete(folder);}
                catch(IO.IOException){}catch(UnauthorizedAccessException){}
            }
        }
    }
}
#endif