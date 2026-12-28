using System;
using System.Collections.Generic;
using System.Windows;
using System.Windows.Media;
using System.Windows.Media.Imaging;
using System.Windows.Media.Media3D;

namespace BIMaestro.VideoGames
{
    // Orthographic CPU renderer. Independent of Revit's graphics settings and of the source of the meshes.
    // The WPF compositor only sees two images. Moving the wipe never invalidates either pixel buffer.
    internal sealed class ComparisonSurface
    {
        internal readonly System.Windows.Controls.Image View = new System.Windows.Controls.Image
        {
            IsHitTestVisible = false, Stretch = Stretch.Fill, StretchDirection = System.Windows.Controls.StretchDirection.Both
        };
        internal struct Part
        {
            internal Point3D Center;
            internal Vector3D Half;
            internal Point3D[] Shape;
            internal int Color, Id;
            internal bool Context;
        }

        private readonly List<Part> parts = new List<Part>();
        private readonly List<Part> background = new List<Part>();
        internal IReadOnlyList<Part> Objects => parts;
        internal IReadOnlyList<Part> Background => background;
        private sealed class Buffer
        {
            internal WriteableBitmap Image;
            internal int[] Pixels, Ids;
            internal float[] Depth;
            internal int W, H;
            internal void Size(int w, int h)
            {
                if (W == w && H == h) return;
                W = w; H = h;
                Image = new WriteableBitmap(w,h,96,96,PixelFormats.Bgr32,null);
                if (Pixels != null && Pixels.Length >= w*h) return;
                Pixels = new int[w*h];
                Ids = new int[w*h];
                Depth = new float[w*h];
            }
        }
        private readonly Buffer preview = new Buffer(), still = new Buffer();
        private Buffer current;
        private int w, h;
        private int[] pixels, ids;
        private float[] depth;
        private Point3D origin;
        private Vector3D right, down, toward;
        private double scale;

        internal void Clear()
        {
            parts.Clear(); background.Clear();
            current = null;
        }
        internal void Add(Rect3D bounds, Point3D[] shape, int color, int id, bool context)
        {
            var half = new Vector3D(bounds.SizeX*.5,bounds.SizeY*.5,bounds.SizeZ*.5);
            var p = new Part { Half = half, Center = bounds.Location + half, Shape = shape,
                Color = color, Id = id, Context = context };
            (context ? background : parts).Add(p);
        }
        internal int Pick(Point p)
        {
            if (current == null || View.ActualWidth <= 0 || View.ActualHeight <= 0) return 0;
            int x = (int)(p.X * current.W / View.ActualWidth), y = (int)(p.Y * current.H / View.ActualHeight);
            return x < 0 || y < 0 || x >= current.W || y >= current.H ? 0 : current.Ids[y*current.W+x];
        }
        internal void Render(int width, int height, Point3D target, double worldWidth, double yaw, double pitch, bool moving)
        {
            var buffer = moving ? preview : still;
            buffer.Size(width,height);
            w = width; h = height;
            pixels = buffer.Pixels; ids = buffer.Ids; depth = buffer.Depth;
            origin = target; scale = width/worldWidth;
            right = new Vector3D(Math.Cos(yaw),0,-Math.Sin(yaw));
            toward = new Vector3D(Math.Sin(yaw)*Math.Cos(pitch), Math.Sin(pitch), Math.Cos(yaw)*Math.Cos(pitch));
            down = Vector3D.CrossProduct(right,toward);
            for (int i=0; i<w*h; i++) { pixels[i] = 0xECF2F6; ids[i] = 0; depth[i] = float.NegativeInfinity; }
            foreach (var p in background) Draw(p,moving);
            foreach (var p in parts) Draw(p,moving);
            buffer.Image.WritePixels(new Int32Rect(0,0,w,h),pixels,w*4,0);
            if (View.Source != buffer.Image) View.Source = buffer.Image;
            current = buffer;
        }

        internal static readonly int[] Faces = { 0,2,1,1,2,3, 4,5,6,6,5,7, 0,4,2,2,4,6, 1,3,5,3,7,5, 0,1,4,4,1,5, 2,6,3,3,6,7 };
        private readonly Point3D[] corners = new Point3D[8];
        private Point3D Project(Point3D p)
        {
            var d = p-origin;
            return new Point3D(w*.5 + scale*Vector3D.DotProduct(d,right),
                h*.5 + scale*Vector3D.DotProduct(d,down), Vector3D.DotProduct(d,toward)*scale);
        }
        private static double Radius(Vector3D half, Vector3D axis) =>
            half.X*Math.Abs(axis.X) + half.Y*Math.Abs(axis.Y) + half.Z*Math.Abs(axis.Z);
        private void Draw(Part p, bool moving)
        {
            var center = Project(p.Center);
            double rx = scale*Radius(p.Half,right), ry = scale*Radius(p.Half,down);
            if (center.X+rx < -1 || center.Y+ry < -1 || center.X-rx > w+1 || center.Y-ry > h+1) return;
            double radius = Math.Max(rx,ry);
            if (p.Context && radius < (moving ? 1.8 : .45)) return;
            if (!p.Context && radius < 1)
            {
                int x = (int)center.X, y = (int)center.Y;
                if ((uint)x < w && (uint)y < h && center.Z > depth[y*w+x])
                {
                    int i = y*w+x;
                    depth[i] = (float)center.Z; pixels[i] = p.Color; ids[i] = p.Id;
                }
                return;
            }

            var shape = p.Shape;
            bool simplify = moving && (p.Context ? radius < 45 || shape?.Length > 600 :
                radius < 5 || (radius < 22 && shape?.Length > 600));
            if (shape != null && !simplify)
            {
                for (int i=0; i+2<shape.Length; i+=3)
                    Triangle(Project(shape[i]),Project(shape[i+1]),Project(shape[i+2]),p);
                return;
            }
            for (int i=0; i<8; i++)
            {
                var offsets = new Vector3D((i&1)==0 ? -p.Half.X : p.Half.X,
                    (i&2)==0 ? -p.Half.Y : p.Half.Y, (i&4)==0 ? -p.Half.Z : p.Half.Z);
                corners[i] = Project(p.Center + offsets);
            }
            for (int i=0; i<Faces.Length; i+=3)
                Triangle(corners[Faces[i]],corners[Faces[i+1]],corners[Faces[i+2]],p);
        }

        // Scanline interpolation uses pixel centres and half-open spans. Both windings are accepted.
        private void Triangle(Point3D a, Point3D b, Point3D c, Part part)
        {
            if (a.Y>b.Y) { var t=a; a=b; b=t; }
            if (b.Y>c.Y) { var t=b; b=c; c=t; }
            if (a.Y>b.Y) { var t=a; a=b; b=t; }
            if (c.Y <= .5 || a.Y >= h || c.Y-a.Y < 1e-8) return;
            int y0 = (int)Math.Ceiling(Math.Max(0,a.Y-.5)), y1 = (int)Math.Ceiling(Math.Min(h,c.Y-.5));
            if (y1<=y0) return;
            double dx=c.X-a.X, dy=c.Y-a.Y, dz=c.Z-a.Z;
            double bx=b.X-a.X, by=b.Y-a.Y, bz=b.Z-a.Z;
            double area=bx*dy-by*dx;
            if (Math.Abs(area)<1e-7) return;
            double zx=(bz*dy-by*dz)/area, zy=(bx*dz-bz*dx)/area;
            double light=(.65*zx+.86*zy+.54)/Math.Sqrt(1+zx*zx+zy*zy);
            double brightness=Math.Min(1.12,.68+.34*light);
            int rgb=part.Color;
            int color=(Math.Min(255,(int)((rgb>>16)*brightness))<<16) |
                (Math.Min(255,(int)(((rgb>>8)&255)*brightness))<<8) | Math.Min(255,(int)((rgb&255)*brightness));
            double longSlope=dx/dy, topSlope=by>0 ? bx/by : 0, bottomSlope=dy>by ? (dx-bx)/(dy-by) : 0;
            for (int y=y0; y<y1; y++)
            {
                double d=y+.5-a.Y, left=a.X+d*longSlope;
                double rightX=d<by ? a.X+d*topSlope : b.X+(d-by)*bottomSlope;
                if (rightX<left) { double t=left; left=rightX; rightX=t; }
                if (rightX<=.5 || left>=w) continue;
                int x0=(int)Math.Ceiling(Math.Max(0,left-.5)), x1=(int)Math.Ceiling(Math.Min(w,rightX-.5));
                int start=y*w+x0, end=y*w+x1;
                if (part.Context)
                {
                    // Accumulate faint silhouettes behind the changes, never an opaque terrain box.
                    int tint=part.Color==0x438EE9 ? 0x0C0701 : 0x040302;
                    for (int k=start; k<end; k++)
                        if (pixels[k] >= 0x9E0000) pixels[k]-=tint;
                }
                else
                {
                    float z=(float)(a.Z+(x0+.5-a.X)*zx+d*zy);
                    for (int k=start; k<end; k++,z+=(float)zx)
                        if (z>depth[k]) { depth[k]=z; pixels[k]=color; ids[k]=part.Id; }
                }
            }
        }
    }
}
