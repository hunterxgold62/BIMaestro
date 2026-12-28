using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Windows.Media.Media3D;
using SharpDX;
using SharpDX.Direct3D;
using SharpDX.Direct3D11;
using SharpDX.D3DCompiler;
using SharpDX.DXGI;
using SharpDX.Mathematics.Interop;
using Device = SharpDX.Direct3D11.Device;
using Buffer = SharpDX.Direct3D11.Buffer;
using Gdi = System.Drawing;
using GdiPixel = System.Drawing.Imaging.PixelFormat;
using Forms = System.Windows.Forms;

namespace BIMaestro.VideoGames
{
    // Private HWND and device: no dependence on the host's WPF render tier or its DirectX context.
    internal sealed class ComparisonPanel : Forms.Panel
    {
        internal ComparisonPanel()
        {
            SetStyle(Forms.ControlStyles.Opaque | Forms.ControlStyles.UserPaint, true);
            TabStop = false;
        }
        protected override void OnPaintBackground(Forms.PaintEventArgs e) { }
        protected override void OnPaint(Forms.PaintEventArgs e) { base.OnPaint(e); }
    }

    internal sealed class ComparisonGpu : IDisposable
    {
        private const string Shader = @"
cbuffer Camera : register(b0) {
 float4 axisX,axisY,axisZ,eye,screen;
};
struct Vertex {
 float4 position:SV_POSITION;
 float3 view:TEXCOORD0;
 nointerpolation uint colour:COLOR0;
 nointerpolation uint id:TEXCOORD1;
};
Vertex project(float3 p:POSITION,uint colour:COLOR0,uint id:TEXCOORD0) {
 Vertex v;
 float3 d=p-eye.xyz;
 v.view=float3(dot(d,axisX.xyz),dot(d,axisY.xyz),dot(d,axisZ.xyz));
 v.position=float4(v.view.xy*float2(axisX.w,axisY.w),.5-v.view.z*axisZ.w,1);
 v.colour=colour; v.id=id;
 return v;
}
struct Output { float4 rgba:SV_TARGET0; uint id:SV_TARGET1; };
Output surface(Vertex v) {
 Output o;
 float3 n=normalize(cross(ddx(v.view),ddy(v.view)));
 if(n.z<0) n=-n;
 float light=clamp(.68+.34*dot(n,float3(-.65,.86,.54)),.32,1.12);
 float3 colour=float3((v.colour>>16)&255,(v.colour>>8)&255,v.colour&255)/255.;
 o.rgba=float4(colour*light,1); o.id=v.id; return o;
}
float4 ghost(Vertex v):SV_TARGET {
 return v.colour==0x438EE9 ? float4(.23,.55,.92,.19) : float4(.50,.61,.70,.053);
}
float4 quad(uint i:SV_VertexID):SV_POSITION {
 return float4(i==1?3:-1,i==2?3:-1,0,1);
}
Texture2D<float4> leftView : register(t0);
Texture2D<float4> rightView : register(t1);
Texture2D<float4> labels : register(t2);
float4 compose(float4 position:SV_POSITION):SV_TARGET {
 int2 p=int2(position.xy);
 int cut=(int)screen.z;
 bool split=cut>=0;
 float4 c=(split && p.x>=cut)?rightView.Load(int3(p,0)):leftView.Load(int3(p,0));
 float d=screen.w;
 int2 labelPos=int2(-1,-1);
 if(split && abs(p.x-cut)<1.4*d) c=float4(.07,.43,.40,1);
 float2 local=(position.xy-float2(cut,screen.y*.5))/d;
 if(split && abs(local.x)<24 && abs(local.y)<15)
    labelPos=int2((local+float2(24,15))*2)+int2(0,120);
 else if((split||eye.w==1) && p.x<106*d && p.x>=14*d && p.y>=14*d && p.y<44*d)
    labelPos=int2((position.xy/d-14)*2);
 else if((split||eye.w==2) && p.x>=screen.x-106*d && p.x<screen.x-14*d && p.y>=14*d && p.y<44*d)
    labelPos=int2(((position.xy-float2(screen.x,0))/d+float2(106,-14))*2)+int2(0,60);
 if(labelPos.x>=0) { float4 l=labels.Load(int3(labelPos,0)); c.rgb=l.rgb+c.rgb*(1-l.a); }
 return float4(c.rgb,1);
}";

        [StructLayout(LayoutKind.Sequential)]
        private struct Vertex
        {
            public float X,Y,Z;
            public int Color,Id;
        }
        [StructLayout(LayoutKind.Sequential)]
        private struct Frame
        {
            internal RawVector4 X,Y,Z,Eye,Screen;
        }

        private sealed class Resources : IDisposable
        {
            private readonly Stack<IDisposable> objects = new Stack<IDisposable>();
            internal T Own<T>(T value) where T : IDisposable { objects.Push(value); return value; }
            public void Dispose()
            {
                while (objects.Count != 0) objects.Pop().Dispose();
            }
        }

        private sealed class Layer
        {
            internal Buffer Vertices;
            internal int Background, Total;
            internal RenderTargetView Color, Ids;
            internal ShaderResourceView Texture;
            internal Texture2D IdBuffer;

            internal void Allocate(Device device, Resources resources, Texture2DDescription desc)
            {
                var image = resources.Own(new Texture2D(device,desc));
                Color = resources.Own(new RenderTargetView(device,image));
                Texture = resources.Own(new ShaderResourceView(device,image));
                desc.Format = Format.R32_UInt;
                desc.BindFlags = BindFlags.RenderTarget;
                IdBuffer = resources.Own(new Texture2D(device,desc));
                Ids = resources.Own(new RenderTargetView(device,IdBuffer));
            }

            internal void Upload(Device device, ComparisonSurface source, Resources resources)
            {
                Vertices = null; Total = Background = 0;
                foreach (var part in source.Background) Background = checked(Background+(part.Shape?.Length ?? 36));
                Total = Background;
                foreach (var part in source.Objects) Total = checked(Total+(part.Shape?.Length ?? 36));
                if (Total == 0) return;
                if (Total > 4500000) throw new InvalidOperationException("GPU vertex budget");
                var data = new Vertex[Total];
                int index = 0;
                void Add(ComparisonSurface.Part part)
                {
                    void Emit(Point3D p) => data[index++] = new Vertex {
                        X=(float)p.X,Y=(float)p.Y,Z=(float)p.Z, Color=part.Color,Id=part.Id };
                    if (part.Shape != null) { foreach (var point in part.Shape) Emit(point); return; }
                    foreach (var i in ComparisonSurface.Faces)
                        Emit(part.Center + new Vector3D((i&1)==0 ? -part.Half.X : part.Half.X,
                            (i&2)==0 ? -part.Half.Y : part.Half.Y, (i&4)==0 ? -part.Half.Z : part.Half.Z));
                }
                foreach (var part in source.Background) Add(part);
                foreach (var part in source.Objects) Add(part);
                Vertices = resources.Own(Buffer.Create(device,BindFlags.VertexBuffer,data));
            }
        }

        private readonly Resources lifetime = new Resources(), sizes = new Resources(), geometry = new Resources();
        private readonly Layer left = new Layer(), right = new Layer();
        private readonly Device device;
        private readonly DeviceContext context;
        private readonly SwapChain chain;
        private readonly VertexShader project, quad;
        private readonly PixelShader surface, ghost, compose;
        private readonly InputLayout layout;
        private readonly Buffer constants;
        private readonly BlendState transparent;
        private readonly DepthStencilState ignoreDepth;
        private readonly Texture2D readId;
        private readonly ShaderResourceView labels;
        private RenderTargetView output;
        private DepthStencilView depth;
        private int w,h;
        private bool uploaded, rendered, paired;
        private Frame frame;
        internal string AdapterName { get; }
        internal long Presents { get; private set; }
        internal long ScenePasses { get; private set; }

        internal ComparisonGpu(IntPtr handle, string before, string after)
        {
            try
            {
                device = lifetime.Own(new Device(DriverType.Hardware,DeviceCreationFlags.BgraSupport,
                    FeatureLevel.Level_11_0,FeatureLevel.Level_10_1,FeatureLevel.Level_10_0));
                context = lifetime.Own(device.ImmediateContext);
                using (var dx = device.QueryInterface<SharpDX.DXGI.Device1>())
                using (var adapter = dx.Adapter)
                using (var factory = adapter.GetParent<Factory>())
                {
                    AdapterName = adapter.Description.Description.TrimEnd('\0');
                    dx.MaximumFrameLatency = 1;
                    chain = lifetime.Own(new SwapChain(factory,device,new SwapChainDescription {
                        BufferCount=2, OutputHandle=handle, Usage=Usage.RenderTargetOutput,
                        IsWindowed=true, SwapEffect=SwapEffect.FlipSequential,
                        ModeDescription=new ModeDescription(2,2,new Rational(0,1),Format.B8G8R8A8_UNorm),
                        SampleDescription=new SampleDescription(1,0)
                    }));
                    factory.MakeWindowAssociation(handle,WindowAssociationFlags.IgnoreAltEnter);
                }
                using (var vs=ShaderBytecode.Compile(Shader,"project","vs_4_0"))
                using (var sig=ShaderSignature.GetInputSignature(vs))
                {
                    project=lifetime.Own(new VertexShader(device,vs));
                    layout=lifetime.Own(new InputLayout(device,sig,new[] {
                        new InputElement("POSITION",0,Format.R32G32B32_Float,0,0),
                        new InputElement("COLOR",0,Format.R32_UInt,12,0),
                        new InputElement("TEXCOORD",0,Format.R32_UInt,16,0) }));
                }
                using (var vs=ShaderBytecode.Compile(Shader,"quad","vs_4_0"))
                    quad=lifetime.Own(new VertexShader(device,vs));
                PixelShader Pixel(string name)
                {
                    using (var ps=ShaderBytecode.Compile(Shader,name,"ps_4_0"))
                        return lifetime.Own(new PixelShader(device,ps));
                }
                surface=Pixel("surface"); ghost=Pixel("ghost"); compose=Pixel("compose");
                constants=lifetime.Own(new Buffer(device,80,ResourceUsage.Default,BindFlags.ConstantBuffer,
                    CpuAccessFlags.None,ResourceOptionFlags.None,0));
                var raster=RasterizerStateDescription.Default();
                raster.CullMode=CullMode.None;
                context.Rasterizer.State=lifetime.Own(new RasterizerState(device,raster));
                var blend=BlendStateDescription.Default();
                blend.RenderTarget[0].IsBlendEnabled=true;
                blend.RenderTarget[0].SourceBlend=BlendOption.SourceAlpha;
                blend.RenderTarget[0].DestinationBlend=BlendOption.InverseSourceAlpha;
                transparent=lifetime.Own(new BlendState(device,blend));
                var noDepth=DepthStencilStateDescription.Default();
                noDepth.IsDepthEnabled=false;
                ignoreDepth=lifetime.Own(new DepthStencilState(device,noDepth));
                readId=lifetime.Own(new Texture2D(device,new Texture2DDescription {
                    Width=1,Height=1,ArraySize=1,MipLevels=1,Format=Format.R32_UInt,
                    SampleDescription=new SampleDescription(1,0),Usage=ResourceUsage.Staging,CpuAccessFlags=CpuAccessFlags.Read }));
                labels=CreateLabels(before,after);
            }
            catch { Dispose(); throw; }
        }

        private ShaderResourceView CreateLabels(string before,string after)
        {
            using (var bitmap=new Gdi.Bitmap(184,180,GdiPixel.Format32bppPArgb))
            using (var g=Gdi.Graphics.FromImage(bitmap))
            using (var font=new Gdi.Font("Segoe UI",25,Gdi.FontStyle.Bold,Gdi.GraphicsUnit.Pixel))
            using (var brush=new Gdi.SolidBrush(Gdi.Color.FromArgb(18,60,66)))
            using (var format=new Gdi.StringFormat {Alignment=Gdi.StringAlignment.Center,LineAlignment=Gdi.StringAlignment.Center})
            {
                g.TextRenderingHint=System.Drawing.Text.TextRenderingHint.AntiAliasGridFit;
                int y=0;
                foreach (string text in new[]{before,after,"‹   ›"})
                {
                    var rect=new Gdi.RectangleF(0,y,y==120 ? 96 : 184,60);
                    g.FillRectangle(brush,rect);
                    g.DrawString(text,font,Gdi.Brushes.White,rect,format);
                    y+=60;
                }
                var bits=bitmap.LockBits(new Gdi.Rectangle(0,0,184,180),Gdi.Imaging.ImageLockMode.ReadOnly,GdiPixel.Format32bppPArgb);
                try
                {
                    using (var texture=new Texture2D(device,new Texture2DDescription {
                        Width=184,Height=180,ArraySize=1,MipLevels=1,Format=Format.B8G8R8A8_UNorm,
                        SampleDescription=new SampleDescription(1,0),Usage=ResourceUsage.Immutable,BindFlags=BindFlags.ShaderResource },
                        new DataRectangle(bits.Scan0,bits.Stride)))
                        return lifetime.Own(new ShaderResourceView(device,texture));
                }
                finally { bitmap.UnlockBits(bits); }
            }
        }

        private void Resize(int width,int height)
        {
            context.OutputMerger.ResetTargets();
            sizes.Dispose();
            chain.ResizeBuffers(2,width,height,Format.B8G8R8A8_UNorm,SwapChainFlags.None);
            using (var buffer=chain.GetBackBuffer<Texture2D>(0))
                output=sizes.Own(new RenderTargetView(device,buffer));
            var desc=new Texture2DDescription {
                Width=width,Height=height,ArraySize=1,MipLevels=1,Format=Format.R8G8B8A8_UNorm,
                SampleDescription=new SampleDescription(1,0),BindFlags=BindFlags.RenderTarget|BindFlags.ShaderResource };
            left.Allocate(device,sizes,desc);
            right.Allocate(device,sizes,desc);
            desc.BindFlags=BindFlags.DepthStencil;
            desc.Format=Format.D32_Float;
            using (var tex=new Texture2D(device,desc)) depth=sizes.Own(new DepthStencilView(device,tex));
            context.Rasterizer.SetViewport(0,0,width,height);
            w=width; h=height;
            rendered=false;
        }

        internal void InvalidateScene() { uploaded=false; rendered=false; }
        internal void Draw(int width,int height,ComparisonSurface front,ComparisonSurface back,
            Point3D target,double worldWidth,double yaw,double pitch,int mode,double fraction,float dpi,bool wipeOnly)
        {
            if (width<2 || height<2) return;
            if (w!=width || h!=height) Resize(width,height);
            if (!uploaded)
            {
                geometry.Dispose();
                left.Upload(device,front,geometry);
                paired=mode==2;
                if (paired) right.Upload(device,back,geometry);
                uploaded=true;
            }
            var eye=new Vector3D(Math.Sin(yaw)*Math.Cos(pitch),Math.Sin(pitch),Math.Cos(yaw)*Math.Cos(pitch));
            var x=new Vector3D(Math.Cos(yaw),0,-Math.Sin(yaw));
            var y=Vector3D.CrossProduct(eye,x);
            RawVector4 Axis(Vector3D v,double s)=>new RawVector4((float)v.X,(float)v.Y,(float)v.Z,(float)s);
            frame.X=Axis(x,2/worldWidth);
            frame.Y=Axis(y,2*w/(worldWidth*h));
            frame.Z=Axis(eye,0.49/Math.Max(500,worldWidth*3));
            frame.Eye=new RawVector4((float)target.X,(float)target.Y,(float)target.Z,mode==3 ? 2 : mode==1 ? 1 : 0);
            frame.Screen=new RawVector4(w,h,paired ? (float)(w*fraction) : -1,dpi);
            context.UpdateSubresource(ref frame,constants);
            context.VertexShader.SetConstantBuffer(0,constants);
            context.PixelShader.SetConstantBuffer(0,constants);
            context.InputAssembler.PrimitiveTopology=PrimitiveTopology.TriangleList;
            if (!rendered || !wipeOnly)
            {
                DrawLayer(left);
                if (paired) DrawLayer(right);
                rendered=true;
                ScenePasses++;
            }
            context.OutputMerger.SetTargets(output);
            context.OutputMerger.SetDepthStencilState(ignoreDepth);
            context.OutputMerger.SetBlendState(null);
            context.InputAssembler.InputLayout=null;
            context.VertexShader.Set(quad);
            context.PixelShader.Set(compose);
            context.PixelShader.SetShaderResources(0,left.Texture,paired ? right.Texture : left.Texture,labels);
            context.Draw(3,0);
            context.PixelShader.SetShaderResources(0,null,null,null);
            context.OutputMerger.ResetTargets();
            chain.Present(1,PresentFlags.None);
            Presents++;
        }
        private void DrawLayer(Layer layer)
        {
            context.ClearRenderTargetView(layer.Color,new RawColor4(.925f,.949f,.965f,1));
            context.ClearRenderTargetView(layer.Ids,new RawColor4(0,0,0,0));
            if(layer.Total==0) return;
            context.InputAssembler.InputLayout=layout;
            context.InputAssembler.SetVertexBuffers(0,new VertexBufferBinding(layer.Vertices,20,0));
            context.VertexShader.Set(project);
            if (layer.Background>0)
            {
                context.OutputMerger.SetTargets(layer.Color);
                context.OutputMerger.SetDepthStencilState(ignoreDepth);
                context.OutputMerger.SetBlendState(transparent);
                context.PixelShader.Set(ghost);
                context.Draw(layer.Background,0);
            }
            context.ClearDepthStencilView(depth,DepthStencilClearFlags.Depth,1,0);
            context.OutputMerger.SetTargets(depth,layer.Color,layer.Ids);
            context.OutputMerger.SetDepthStencilState(null);
            context.OutputMerger.SetBlendState(null);
            context.PixelShader.Set(surface);
            context.Draw(layer.Total-layer.Background,layer.Background);
        }
        internal int Pick(int x,int y)
        {
            if (!rendered || (uint)x>=w || (uint)y>=h) return 0;
            var layer=paired && x>=(int)frame.Screen.Z ? right : left;
            context.CopySubresourceRegion(layer.IdBuffer,0,new ResourceRegion(x,y,0,x+1,y+1,1),readId,0);
            var pixel=context.MapSubresource(readId,0,MapMode.Read,SharpDX.Direct3D11.MapFlags.None);
            try { return Marshal.ReadInt32(pixel.DataPointer); }
            finally { context.UnmapSubresource(readId,0); }
        }
        public void Dispose()
        {
            if(context!=null && !context.IsDisposed) { context.ClearState(); context.Flush(); }
            geometry.Dispose(); sizes.Dispose(); lifetime.Dispose();
        }
    }
}
