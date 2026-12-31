using System;
using System.Runtime.InteropServices;
using System.Threading;
using System.Windows;
using System.Windows.Interop;
using System.Windows.Media.Imaging;

namespace Famille
{
    /// <summary>
    /// Récupère la vignette Windows d'un fichier via le Shell (COM).
    /// Ne lance pas Revit, très rapide. Nécessite que le handler Revit soit installé sur la machine.
    /// </summary>
    public static class ShellThumbnailProvider
    {
        [Flags]
        private enum SIIGBF : uint
        {
            RESIZETOFIT = 0x00,
            BIGGERSIZEOK = 0x01,
            MEMORYONLY = 0x02,
            ICONONLY = 0x04,
            THUMBNAILONLY = 0x08,
            INCACHEONLY = 0x10
        }

        [StructLayout(LayoutKind.Sequential)]
        private struct SIZE { public int cx; public int cy; }

        [ComImport]
        [Guid("BCC18B79-BA16-442F-80C4-8A59C30C463B")]
        [InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
        private interface IShellItemImageFactory
        {
            void GetImage(SIZE size, SIIGBF flags, out IntPtr phbm);
        }

        [DllImport("shell32.dll", CharSet = CharSet.Unicode, PreserveSig = false)]
        private static extern void SHCreateItemFromParsingName(
            string pszPath, IntPtr pbc, ref Guid riid, out IShellItemImageFactory ppv);

        [DllImport("gdi32.dll")] private static extern bool DeleteObject(IntPtr hObject);

        // Une extension de l'Explorateur peut ne jamais répondre. Limiter le nombre
        // d'appels COM en vol, même après expiration du délai côté navigateur.
        private static readonly SemaphoreSlim Slots = new(4);

        public static bool TryGetThumbnail(string path, int size, out BitmapSource bmp)
        {
            bmp = null;
            if (!Slots.Wait(250)) return false;
            BitmapSource result = null;
            var worker = new Thread(() =>
            {
                IShellItemImageFactory factory = null;
                IntPtr handle = IntPtr.Zero;
                try
                {
                    var iid = typeof(IShellItemImageFactory).GUID;
                    SHCreateItemFromParsingName(path, IntPtr.Zero, ref iid, out factory);
                    factory.GetImage(new SIZE { cx = size, cy = size },
                        SIIGBF.BIGGERSIZEOK | SIIGBF.THUMBNAILONLY, out handle);
                    if (handle == IntPtr.Zero) return;
                    var source = Imaging.CreateBitmapSourceFromHBitmap(handle, IntPtr.Zero,
                        Int32Rect.Empty, BitmapSizeOptions.FromEmptyOptions());
                    source.Freeze();
                    result = source;
                }
                catch { /* Pas de fournisseur de vignettes installé. */ }
                finally
                {
                    if (handle != IntPtr.Zero) DeleteObject(handle);
                    try { if (factory != null) Marshal.ReleaseComObject(factory); } catch { }
                    Slots.Release();
                }
            }) { IsBackground = true };

            try
            {
                worker.SetApartmentState(ApartmentState.STA);
                worker.Start();
            }
            catch
            {
                Slots.Release();
                return false;
            }
            if (!worker.Join(3000)) return false;
            bmp = result;
            return bmp != null;
        }
    }
}
