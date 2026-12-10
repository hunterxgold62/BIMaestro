using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Globalization;
using System.IO;
using System.Linq;
using System.Text;
using System.Threading;

namespace Visualisation
{
    /// <summary>
    /// Assemble plusieurs DWG de feuilles exportés par Revit en un seul DWG,
    /// feuilles posées côte à côte dans l'espace objet.
    ///
    /// Revit exporte une feuille ainsi : le cartouche et les annotations de feuille sont dans une
    /// présentation (espace papier), les vues sont dans l'espace objet à l'échelle réelle et vues à
    /// travers des fenêtres. Pour chaque feuille on :
    ///   1. relève les fenêtres (position, taille, échelle, contour) et extrait l'espace papier
    ///      avec -WBLOCK, en préfixant les blocs pour éviter les conflits de noms entre feuilles ;
    ///   2. dans le DWG final, insère le cartouche puis l'espace objet une fois par fenêtre, à
    ///      l'échelle de la fenêtre, découpé (XCLIP) au contour de la fenêtre.
    ///
    /// Tout passe par accoreconsole.exe (AutoCAD sans interface), lancé directement sans shell.
    /// Le code LISP est écrit dans le script lui-même : un fichier .lsp hors des dossiers de
    /// confiance serait refusé par SECURELOAD, et on ne modifie pas ce réglage.
    /// </summary>
    public sealed class DwgSheetAssembler
    {
        public sealed class SheetInput
        {
            /// <summary>DWG exporté par Revit pour une feuille (avec MergedViews = true).</summary>
            public string DwgPath { get; set; }

            /// <summary>Nom affiché dans les messages.</summary>
            public string Label { get; set; }

            /// <summary>Nom de la présentation créée pour cette feuille (ex. numéro de feuille).</summary>
            public string LayoutName { get; set; }

            /// <summary>
            /// Cadre de la feuille dans les coordonnées papier du DWG (minX, minY, maxX, maxY),
            /// en général l'emprise du cartouche. Null : on prend l'étendue de la présentation.
            /// </summary>
            public double[] Frame { get; set; }

            /// <summary>
            /// 0 pour une feuille. Pour une vue seule (plan, coupe…) : dénominateur de son échelle
            /// (100 pour 1:100). Revit l'exporte dans l'espace objet à l'échelle réelle ; on la
            /// réduit à la taille qu'elle aurait sur papier pour la poser à côté des feuilles.
            /// </summary>
            public double ViewScale { get; set; }
        }

        public sealed class AssemblyResult
        {
            public bool Success { get; internal set; }
            /// <summary>Arrêté à la demande de l'utilisateur.</summary>
            public bool Cancelled { get; internal set; }
            public string Error { get; internal set; }
            public string WorkDirectory { get; internal set; }

            /// <summary>Dossier des images liées, à garder avec le DWG ; null s'il n'y en a pas.</summary>
            public string ImageDirectory { get; internal set; }
            public List<string> Warnings { get; } = new List<string>();
        }

        private sealed class Viewport
        {
            public double Cx, Cy, Width, Height, ViewCx, ViewCy, ViewHeight, TwistRad;
            public double Tx, Ty;
            public bool PlanDirection = true;
            public List<double[]> Clip = new List<double[]>();
        }

        private sealed class PreparedSheet
        {
            public int Index;
            public string Label;
            public string LayoutName;
            public double[] Extents;
            public double[] Frame;
            public string PaperDwg;
            public string ModelDwg;
            /// <summary>Échelle de la vue seule ; 0 pour une feuille.</summary>
            public double ViewScale;
            public bool IsView => ViewScale > 0;
            public List<Viewport> Viewports = new List<Viewport>();
        }

        /// <summary>Espace entre deux feuilles, en unités du DWG (mètres pour l'export BIMaestro).</summary>
        public double Gap { get; set; } = 0.02;

        /// <summary>Ajoute une présentation par feuille (fenêtre 1:1 sur la feuille, mise en page PDF).</summary>
        public bool CreateLayouts { get; set; } = true;

        /// <summary>Millimètres papier par unité de dessin : 1000 pour un export Revit en mètres.</summary>
        public double PaperUnitsPerDrawingUnit { get; set; } = 1000;

        public TimeSpan StepTimeout { get; set; } = TimeSpan.FromMinutes(10);

        /// <summary>Garde les scripts, journaux et DWG intermédiaires même en cas de réussite (diagnostic).</summary>
        public bool KeepWorkDirectory { get; set; }

        public string AccoreConsolePath { get; }

        public DwgSheetAssembler(string accoreConsolePath)
        {
            AccoreConsolePath = accoreConsolePath;
        }

        /// <summary>accoreconsole.exe de la version d'AutoCAD la plus récente installée, ou null.</summary>
        public static string FindAccoreConsole()
        {
            var roots = new[]
            {
                Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles),
                Environment.GetEnvironmentVariable("ProgramW6432")
            }.Where(r => !string.IsNullOrEmpty(r)).Distinct(StringComparer.OrdinalIgnoreCase);

            var candidates = new List<string>();
            foreach (var root in roots)
            {
                string autodesk = Path.Combine(root, "Autodesk");
                if (!Directory.Exists(autodesk)) continue;
                foreach (var dir in Directory.GetDirectories(autodesk, "AutoCAD*"))
                {
                    string exe = Path.Combine(dir, "accoreconsole.exe");
                    if (File.Exists(exe)) candidates.Add(exe);
                }
            }

            // "AutoCAD 2026" avant "AutoCAD 2024", et l'AutoCAD de base avant les verticaux.
            return candidates
                .OrderByDescending(p => YearOf(Path.GetFileName(Path.GetDirectoryName(p))))
                .ThenBy(p => Path.GetFileName(Path.GetDirectoryName(p)).Length)
                .FirstOrDefault();
        }

        private static int YearOf(string folderName)
        {
            var digits = new string(folderName.Where(char.IsDigit).ToArray());
            return digits.Length >= 4 && int.TryParse(digits.Substring(0, 4), out int y) ? y : 0;
        }

        /// <summary>
        /// Un seul assemblage à la fois dans le processus : chacun relève puis rétablit le réglage
        /// FileDialog d'AutoCAD, deux en parallèle pourraient rétablir la valeur posée par l'autre.
        /// </summary>
        private static readonly object RunLock = new object();

        /// <param name="progress">Étape terminée, nombre d'étapes (une par feuille, plus l'assemblage), libellé.</param>
        public AssemblyResult Assemble(IList<SheetInput> sheets, string outputPath, Action<int, int, string> progress = null,
            CancellationToken cancel = default)
        {
            lock (RunLock)
                return AssembleCore(sheets, outputPath, progress, cancel);
        }

        private AssemblyResult AssembleCore(IList<SheetInput> sheets, string outputPath, Action<int, int, string> progress,
            CancellationToken cancel)
        {
            var result = new AssemblyResult();
            string work = Path.Combine(Path.GetTempPath(), "BIMaestro_DWG_" + Guid.NewGuid().ToString("N").Substring(0, 8));
            Directory.CreateDirectory(work);
            result.WorkDirectory = work;
            var fileDialogBefore = SnapshotFileDialog();
            int steps = sheets.Count + 1;

            bool Cancelled()
            {
                if (!cancel.IsCancellationRequested) return false;
                result.Cancelled = true;
                result.Error = "Annulé.";
                TryDeleteDirectory(work);
                result.WorkDirectory = null;
                return true;
            }

            try
            {
                var prepared = new List<PreparedSheet>();
                for (int i = 0; i < sheets.Count; i++)
                {
                    if (Cancelled()) return result;
                    var input = sheets[i];
                    progress?.Invoke(i, steps, input.Label);
                    var sheet = PrepareSheet(input, i + 1, work, result, cancel);
                    if (Cancelled()) return result;
                    if (sheet == null) return result;
                    if (sheet.Extents != null) prepared.Add(sheet);
                }
                if (prepared.Count == 0)
                {
                    result.Error = "Aucune feuille ni vue avec du contenu à assembler.";
                    return result;
                }

                // Revit écrit les images (logos du cartouche…) en fichiers à côté de chaque DWG et
                // ne garde qu'un lien. On les recopie près du DWG final et on relie en relatif.
                var images = CollectImages(sheets);
                string imageFolderName = Path.GetFileNameWithoutExtension(outputPath) + "_images";

                progress?.Invoke(sheets.Count, steps, null);
                string assembled = Path.Combine(work, "assemblage.dwg");
                string script = BuildAssemblyScript(prepared, assembled, result.Warnings, images.Count > 0 ? imageFolderName : null, images.Keys);
                string scr = Path.Combine(work, "assemblage.scr");
                WriteScript(scr, script);
                bool ran = RunConsole(null, scr, Path.Combine(work, "assemblage.log"), result, cancel);
                if (Cancelled() || !ran) return result;
                if (!File.Exists(assembled))
                {
                    result.Error = "AutoCAD n'a pas produit le DWG assemblé (voir assemblage.log).";
                    return result;
                }

                string dir = Path.GetDirectoryName(outputPath);
                if (!string.IsNullOrEmpty(dir)) Directory.CreateDirectory(dir);
                File.Copy(assembled, outputPath, true);
                if (images.Count > 0)
                {
                    string imageDir = Path.Combine(string.IsNullOrEmpty(dir) ? "." : dir, imageFolderName);
                    Directory.CreateDirectory(imageDir);
                    foreach (var image in images)
                        File.Copy(image.Value, Path.Combine(imageDir, image.Key), true);
                    result.ImageDirectory = imageDir;
                }
                result.Success = true;
                progress?.Invoke(steps, steps, null);
                if (!KeepWorkDirectory)
                {
                    TryDeleteDirectory(work);
                    result.WorkDirectory = null;
                }
                return result;
            }
            catch (Exception ex)
            {
                result.Error = ex.Message;
                return result;
            }
            finally
            {
                RestoreFileDialog(fileDialogBefore);
            }
        }

        // ---------------------------------------------------------------- profil AutoCAD

        private const string AutoCadRegistryRoot = @"Software\Autodesk\AutoCAD";

        /// <summary>
        /// accoreconsole met FILEDIA (valeur FileDialog du profil) à 0 pendant son exécution et ne le
        /// rétablit qu'à une sortie normale : arrêté de force, il laisserait AutoCAD sans boîtes de
        /// dialogue Ouvrir/Enregistrer. On relève la valeur avant et on la rétablit après.
        /// </summary>
        private static Dictionary<string, int> SnapshotFileDialog()
        {
            var values = new Dictionary<string, int>(StringComparer.OrdinalIgnoreCase);
            try
            {
                using (var root = Microsoft.Win32.Registry.CurrentUser.OpenSubKey(AutoCadRegistryRoot))
                {
                    if (root == null) return values;
                    foreach (var release in root.GetSubKeyNames())
                    using (var releaseKey = root.OpenSubKey(release))
                    {
                        if (releaseKey == null) continue;
                        foreach (var product in releaseKey.GetSubKeyNames())
                        {
                            string path = $@"{AutoCadRegistryRoot}\{release}\{product}\FixedProfile\General Configuration";
                            using (var key = Microsoft.Win32.Registry.CurrentUser.OpenSubKey(path))
                            {
                                if (key?.GetValue("FileDialog") is int v) values[path] = v;
                            }
                        }
                    }
                }
            }
            catch { }
            return values;
        }

        private static void RestoreFileDialog(Dictionary<string, int> before)
        {
            foreach (var entry in before)
            {
                try
                {
                    using (var key = Microsoft.Win32.Registry.CurrentUser.OpenSubKey(entry.Key, true))
                    {
                        if (key != null && !(key.GetValue("FileDialog") is int now && now == entry.Value))
                            key.SetValue("FileDialog", entry.Value, Microsoft.Win32.RegistryValueKind.DWord);
                    }
                }
                catch { }
            }
        }

        // ---------------------------------------------------------------- étape 1

        private PreparedSheet PrepareSheet(SheetInput input, int index, string work, AssemblyResult result, CancellationToken cancel)
        {
            string id = "F" + index.ToString("00", CultureInfo.InvariantCulture);
            string info = Path.Combine(work, id + ".txt");
            string paper = Path.Combine(work, id + "_papier.dwg");
            string model = Path.Combine(work, id + "_objet.dwg");

            bool isView = input.ViewScale > 0;
            var sb = new StringBuilder();
            sb.Append(PrepLisp).Append("\r\n");
            if (isView)
                sb.Append("(bm-prepview ").Append(Q(info)).Append(' ').Append(Q("BM" + id + "_")).Append(")\r\n");
            else
                sb.Append("(bm-prep (bm-layout) ").Append(Q(info)).Append(' ').Append(Q(paper)).Append(' ')
                  .Append(Q("BM" + id + "_")).Append(")\r\n");
            sb.Append("_.SAVEAS 2018 ").Append(Q(model)).Append("\r\n");
            sb.Append("_.QUIT _Y\r\n");

            string scr = Path.Combine(work, id + ".scr");
            WriteScript(scr, sb.ToString());
            if (!RunConsole(input.DwgPath, scr, Path.Combine(work, id + ".log"), result, cancel)) return null;

            if (!File.Exists(info) || !File.Exists(model))
            {
                result.Error = $"Préparation impossible pour « {input.Label} » (voir {id}.log).";
                return null;
            }

            var sheet = new PreparedSheet
            {
                Index = index,
                Label = input.Label,
                LayoutName = input.LayoutName,
                PaperDwg = !isView && File.Exists(paper) ? paper : null,
                ModelDwg = model,
                ViewScale = isView ? input.ViewScale : 0
            };

            foreach (var line in File.ReadAllLines(info))
            {
                var t = line.Split(new[] { ' ' }, StringSplitOptions.RemoveEmptyEntries);
                if (t.Length == 0) continue;
                if (t[0] == "EXT" && t.Length >= 3)
                {
                    var a = Pt(t[1]); var b = Pt(t[2]);
                    sheet.Extents = new[] { a[0], a[1], b[0], b[1] };
                }
                else if (t[0] == "VP" && t.Length >= 10)
                {
                    var c = Pt(t[1]); var vc = Pt(t[4]); var target = Pt(t[7]); var dir = Pt3(t[8]);
                    var vp = new Viewport
                    {
                        Cx = c[0], Cy = c[1],
                        Width = N(t[2]), Height = N(t[3]),
                        ViewCx = vc[0], ViewCy = vc[1],
                        ViewHeight = N(t[5]),
                        TwistRad = N(t[6]),
                        Tx = target[0], Ty = target[1],
                        PlanDirection = Math.Abs(dir[0]) < 1e-9 && Math.Abs(dir[1]) < 1e-9 && dir[2] > 0
                    };
                    int clipAt = Array.IndexOf(t, "CLIP");
                    if (clipAt >= 0)
                        for (int k = clipAt + 1; k < t.Length; k++) vp.Clip.Add(Pt(t[k]));
                    if (vp.ViewHeight <= 0 || vp.Height <= 0) continue;
                    if (!vp.PlanDirection)
                        result.Warnings.Add($"{input.Label} : une vue n'est pas en vue de dessus dans le DWG, son placement est à contrôler.");
                    sheet.Viewports.Add(vp);
                }
            }

            if (isView)
            {
                // Vue vide : EXTMIN reste à +1e20 et EXTMAX à -1e20.
                var e = sheet.Extents;
                if (e == null || e[2] <= e[0] || e[3] <= e[1] || Math.Abs(e[0]) > 1e12)
                {
                    result.Warnings.Add($"{input.Label} : vue vide dans le DWG, non assemblée.");
                    sheet.Extents = null;
                    return sheet;
                }
                // Cadre = étendue de la vue réduite à l'échelle papier, plus une marge de 5 mm.
                double k = 1 / input.ViewScale, m = 0.005;
                sheet.Frame = new[] { e[0] * k - m, e[1] * k - m, e[2] * k + m, e[3] * k + m };
                return sheet;
            }

            if (sheet.Extents == null)
            {
                result.Error = $"Étendue de la feuille « {input.Label} » introuvable.";
                return null;
            }

            sheet.Frame = ChooseFrame(input, sheet.Extents, result);
            return sheet;
        }

        /// <summary>
        /// Le cadre Revit (cartouche) est préféré : il ignore ce qui est posé hors de la feuille et
        /// qui ne sortirait pas en PDF. On le garde seulement s'il tombe dans l'étendue de la
        /// présentation, sinon c'est que les repères ne correspondent pas.
        /// </summary>
        private static double[] ChooseFrame(SheetInput input, double[] ext, AssemblyResult result)
        {
            var f = input.Frame;
            if (f != null && f.Length == 4 && f[2] > f[0] && f[3] > f[1])
            {
                double tol = 0.01 * Math.Max(ext[2] - ext[0], ext[3] - ext[1]);
                bool inside = f[0] >= ext[0] - tol && f[1] >= ext[1] - tol && f[2] <= ext[2] + tol && f[3] <= ext[3] + tol;
                if (inside) return f;
                result.Warnings.Add($"{input.Label} : cadre du cartouche non retrouvé dans le DWG, emprise complète utilisée.");
            }
            return ext;
        }

        // ---------------------------------------------------------------- étape 2

        private static readonly string[] ImageExtensions = { ".png", ".jpg", ".jpeg", ".bmp", ".tif", ".tiff", ".gif" };

        /// <summary>Images présentes à côté des DWG source : nom de fichier → chemin complet.</summary>
        private static Dictionary<string, string> CollectImages(IEnumerable<SheetInput> sheets)
        {
            var images = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
            foreach (var dir in sheets.Select(s => Path.GetDirectoryName(s.DwgPath)).Distinct(StringComparer.OrdinalIgnoreCase))
            {
                if (string.IsNullOrEmpty(dir) || !Directory.Exists(dir)) continue;
                foreach (var file in Directory.GetFiles(dir))
                    if (ImageExtensions.Contains(Path.GetExtension(file).ToLowerInvariant()) && !images.ContainsKey(Path.GetFileName(file)))
                        images.Add(Path.GetFileName(file), file);
            }
            return images;
        }

        /// <summary>Formats du traceur « DWG To PDF.pc3 » sans marges (nom, petit côté, grand côté en mm).</summary>
        private static readonly (string Name, double Short, double Long)[] Papers =
        {
            ("ISO full bleed A4 (210.00 x 297.00 mm)", 210, 297),
            ("ISO full bleed A3 (297.00 x 420.00 mm)", 297, 420),
            ("ISO full bleed A2 (420.00 x 594.00 mm)", 420, 594),
            ("ISO full bleed A1 (594.00 x 841.00 mm)", 594, 841),
            ("ISO full bleed A0 (841.00 x 1189.00 mm)", 841, 1189),
            ("ISO full bleed 2A0 (1189.00 x 1682.00 mm)", 1189, 1682),
            ("ISO full bleed 4A0 (1682.00 x 2378.00 mm)", 1682, 2378),
        };

        /// <summary>Plus petit format qui contient la feuille ; exact si les dimensions coïncident à 2 mm près.</summary>
        private static string ChoosePaper(double wmm, double hmm, out bool exact) => ChoosePaper(wmm, hmm, out exact, out _, out _);

        /// <summary>Idem, avec les dimensions du format dans l'orientation de la feuille (paysage si wmm ≥ hmm).</summary>
        private static string ChoosePaper(double wmm, double hmm, out bool exact, out double paperW, out double paperH)
        {
            double s = Math.Min(wmm, hmm), l = Math.Max(wmm, hmm), tol = 2;
            foreach (var p in Papers)
            {
                if (p.Short + tol >= s && p.Long + tol >= l)
                {
                    exact = Math.Abs(p.Short - s) <= tol && Math.Abs(p.Long - l) <= tol;
                    paperW = wmm >= hmm ? p.Long : p.Short;
                    paperH = wmm >= hmm ? p.Short : p.Long;
                    return p.Name;
                }
            }
            exact = false;
            paperW = wmm;
            paperH = hmm;
            return null;
        }

        private static string UniqueLayoutName(string raw, HashSet<string> used)
        {
            // Caractères refusés par AutoCAD dans un nom de présentation.
            var clean = new string(raw.Select(c => "<>/\\\":;?*|,=`".IndexOf(c) >= 0 || char.IsControl(c) ? '_' : c).ToArray()).Trim();
            if (clean.Length == 0) clean = "Feuille";
            if (clean.Length > 200) clean = clean.Substring(0, 200);
            if (string.Equals(clean, "Model", StringComparison.OrdinalIgnoreCase)) clean = "Feuille " + clean;
            string name = clean;
            for (int i = 2; used.Contains(name); i++) name = $"{clean} ({i})";
            used.Add(name);
            return name;
        }

        /// <summary>Liste des présentations et suppression des fenêtres d'une présentation.</summary>
        private const string LayoutLisp =
            "(defun bm-layouts (/ r) (foreach p (dictsearch (namedobjdict) \"ACAD_LAYOUT\") " +
            "(if (and (= (car p) 3) (/= (strcase (cdr p)) \"MODEL\")) (setq r (cons (cdr p) r)))) (reverse r)) " +
            "(defun bm-clear-viewports (lay / ss i e) (if (setq ss (ssget \"_X\" (list '(0 . \"VIEWPORT\") (cons 410 lay)))) " +
            "(progn (setq i 0) (repeat (sslength ss) (setq e (ssname ss i) i (1+ i)) " +
            "(if (/= 1 (cdr (assoc 69 (entget e)))) (entdel e))))))";

        private string BuildAssemblyScript(IList<PreparedSheet> sheets, string output, List<string> warnings, string imageFolder = null, IEnumerable<string> imageNames = null)
        {
            var sb = new StringBuilder();
            void Line(string s) => sb.Append(s).Append("\r\n");

            // Seulement des variables de session ou de dessin : FILEDIA, ATTREQ, OSMODE… sont
            // enregistrées dans le profil AutoCAD de l'utilisateur et ne doivent pas être modifiées.
            Line("(setvar \"CMDECHO\" 0)");
            Line("(setvar \"EXPERT\" 5)");
            Line("(setvar \"INSUNITS\" 6)");
            Line("(setvar \"MEASUREMENT\" 1)");
            Line("(setvar \"XCLIPFRAME\" 0)");

            if (CreateLayouts)
            {
                Line(LayoutLisp);
                // Présentations vides du gabarit (Présentation1/Layout1…), supprimées à la fin.
                Line("(setq bm-template-layouts (bm-layouts))");
            }

            double cursor = 0;
            var placed = new List<(PreparedSheet Sheet, double X0, double Width, double Height)>();
            foreach (var s in sheets)
            {
                var fr = s.Frame;
                double dx = cursor - fr[0], dy = -fr[1];
                placed.Add((s, cursor, fr[2] - fr[0], fr[3] - fr[1]));
                string id = "F" + s.Index.ToString("00", CultureInfo.InvariantCulture);

                if (s.IsView)
                {
                    // Vue seule : tout l'espace objet, réduit à l'échelle papier (le cadre est déjà
                    // l'étendue réduite), sans cartouche ni découpe.
                    Line($"(command \"_.-INSERT\" {Q("BIMAESTRO_" + id + "_VUE=" + s.ModelDwg)} {P(dx, dy)} {N(1 / s.ViewScale)} {N(1 / s.ViewScale)} 0)");
                    cursor += fr[2] - fr[0] + Gap;
                    continue;
                }

                if (s.PaperDwg != null)
                {
                    Line($"(command \"_.-INSERT\" {Q("BIMAESTRO_" + id + "_CARTOUCHE=" + s.PaperDwg)} {P(dx, dy)} 1 1 0)");
                    // Découpe au cadre (+1 mm) : ce qui dépasse de la feuille ne sort pas en PDF non plus.
                    double m = 0.001;
                    Line(Xclip(new[] { new[] { fr[0] - m + dx, fr[1] - m + dy }, new[] { fr[2] + m + dx, fr[3] + m + dy } }, rectangle: true));
                }

                bool defined = false;
                foreach (var vp in s.Viewports)
                {
                    double scale = vp.Height / vp.ViewHeight;
                    double rot = -vp.TwistRad;
                    double cos = Math.Cos(rot), sin = Math.Sin(rot);
                    // p = vpc + s * (R(-twist)(m - target) - vc)  =>  insertion = vpc - s*vc - s*R(-twist)*target
                    double ix = vp.Cx + dx - scale * vp.ViewCx - scale * (cos * vp.Tx - sin * vp.Ty);
                    double iy = vp.Cy + dy - scale * vp.ViewCy - scale * (sin * vp.Tx + cos * vp.Ty);
                    string name = "BIMAESTRO_" + id + "_OBJET" + (defined ? "" : "=" + s.ModelDwg);
                    defined = true;
                    Line($"(command \"_.-INSERT\" {Q(name)} {P(ix, iy)} {N(scale)} {N(scale)} {N(rot * 180 / Math.PI)})");

                    if (vp.Clip.Count >= 3)
                    {
                        Line(Xclip(vp.Clip.Select(p => new[] { p[0] + dx, p[1] + dy }).ToArray(), rectangle: false));
                    }
                    else
                    {
                        double x1 = Math.Max(vp.Cx - vp.Width / 2, fr[0]), y1 = Math.Max(vp.Cy - vp.Height / 2, fr[1]);
                        double x2 = Math.Min(vp.Cx + vp.Width / 2, fr[2]), y2 = Math.Min(vp.Cy + vp.Height / 2, fr[3]);
                        if (x2 <= x1 || y2 <= y1)
                        {
                            // Fenêtre entièrement hors du cadre : rien à afficher.
                            Line("(entdel (entlast))");
                            continue;
                        }
                        Line(Xclip(new[] { new[] { x1 + dx, y1 + dy }, new[] { x2 + dx, y2 + dy } }, rectangle: true));
                    }
                }

                cursor += fr[2] - fr[0] + Gap;
            }

            if (imageFolder != null)
            {
                // Chemin relatif au DWG : « .\<dossier>\<fichier> », pour suivre le DWG s'il est déplacé.
                Line(RepathLisp);
                Line("(bm-repath " + LispString(".\\" + imageFolder) + " '("
                     + string.Join(" ", imageNames.Select(LispString)) + "))");
            }

            if (CreateLayouts && placed.Count > 0)
            {
                var used = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
                foreach (var p in placed)
                {
                    string name = UniqueLayoutName(p.Sheet.LayoutName ?? p.Sheet.Label ?? ("F" + p.Sheet.Index), used);
                    double wmm = p.Width * PaperUnitsPerDrawingUnit, hmm = p.Height * PaperUnitsPerDrawingUnit;
                    string paper = ChoosePaper(wmm, hmm, out bool exact, out double paperW, out double paperH);
                    if (paper == null)
                        warnings.Add($"{p.Sheet.Label} : format {wmm:0} × {hmm:0} mm trop grand, présentation sans mise en page.");
                    else if (!exact && !p.Sheet.IsView)
                        warnings.Add($"{p.Sheet.Label} : format non standard ({wmm:0} × {hmm:0} mm), mis en page sur « {paper} ».");

                    Line($"(command \"_.-LAYOUT\" \"_N\" {LispString(name)})");
                    Line($"(setvar \"CTAB\" {LispString(name)})");
                    if (paper != null)
                    {
                        // Mise en page enregistrée sans tracer : PDF, papier, orientation, 1:1, présentation.
                        Line($"(command \"_.-PLOT\" \"_Y\" {LispString(name)} \"DWG To PDF.pc3\" {LispString(paper)} \"_M\" "
                             + (wmm >= hmm ? "\"_L\"" : "\"_P\"")
                             + " \"_N\" \"_L\" \"1:1\" \"0,0\" \"_Y\" \"\" \"_Y\" \"_N\" \"_N\" \"_N\" \"\" \"_Y\" \"_N\")");
                    }
                    // Une seule fenêtre, à la taille de la feuille, cadrée à l'échelle 1:1 sur la feuille
                    // posée dans l'espace objet, puis verrouillée.
                    Line($"(bm-clear-viewports {LispString(name)})");
                    // Une vue seule n'a pas de cartouche à la taille du papier : on la centre sur le format.
                    double ox = p.Sheet.IsView ? Math.Max(0, (paperW - wmm) / 2) : 0;
                    double oy = p.Sheet.IsView ? Math.Max(0, (paperH - hmm) / 2) : 0;
                    Line($"(command \"_.MVIEW\" {P(ox, oy)} {P(ox + wmm, oy + hmm)})");
                    Line("(setq bm-vp (entlast))");
                    Line("(command \"_.MSPACE\")");
                    Line($"(command \"_.ZOOM\" \"_C\" {P(p.X0 + p.Width / 2, p.Height / 2)} \"{N(PaperUnitsPerDrawingUnit)}xp\")");
                    Line("(command \"_.PSPACE\")");
                    Line("(command \"_.MVIEW\" \"_L\" \"_ON\" bm-vp \"\")");
                }
                Line("(foreach l bm-template-layouts (command \"_.-LAYOUT\" \"_D\" l))");
                Line("(setvar \"CTAB\" \"Model\")");
            }

            Line("(command \"_.ZOOM\" \"_E\")");
            Line("(command \"_.-PURGE\" \"_A\" \"*\" \"_N\")");
            Line("_.SAVEAS 2018 " + Q(output));
            Line("_.QUIT _Y");
            return sb.ToString();
        }

        private static string Xclip(double[][] pts, bool rectangle)
        {
            var sb = new StringBuilder("(command \"_.XCLIP\" (entlast) \"\" \"_N\" ");
            sb.Append(rectangle ? "\"_R\"" : "\"_P\"");
            foreach (var p in pts) sb.Append(' ').Append(P(p[0], p[1]));
            if (!rectangle) sb.Append(" \"\"");
            sb.Append(')');
            return sb.ToString();
        }

        // ---------------------------------------------------------------- AutoCAD

        private bool RunConsole(string dwg, string scr, string logPath, AssemblyResult result, CancellationToken cancel)
        {
            var args = new StringBuilder();
            if (dwg != null) args.Append("/i \"").Append(dwg).Append("\" ");
            args.Append("/s \"").Append(scr).Append('"');

            var psi = new ProcessStartInfo(AccoreConsolePath, args.ToString())
            {
                UseShellExecute = false,
                CreateNoWindow = true,
                WindowStyle = ProcessWindowStyle.Hidden,
                RedirectStandardOutput = true,
                RedirectStandardError = true,
                StandardOutputEncoding = Encoding.Unicode,
                WorkingDirectory = Path.GetDirectoryName(scr)
            };

            var output = new StringBuilder();
            using (var process = new Process { StartInfo = psi })
            {
                process.OutputDataReceived += (s, e) => { if (e.Data != null) lock (output) output.AppendLine(e.Data.Replace("\0", "")); };
                process.ErrorDataReceived += (s, e) => { if (e.Data != null) lock (output) output.AppendLine(e.Data); };
                process.Start();
                process.BeginOutputReadLine();
                process.BeginErrorReadLine();

                var started = Stopwatch.StartNew();
                while (!process.WaitForExit(250))
                {
                    bool cancelled = cancel.IsCancellationRequested;
                    if (!cancelled && started.Elapsed < StepTimeout) continue;
                    try { process.Kill(); process.WaitForExit(5000); } catch { }
                    result.Error = cancelled ? "Annulé." : "AutoCAD (accoreconsole) n'a pas répondu à temps.";
                    WriteLog(logPath, output);
                    return false;
                }
                process.WaitForExit();
            }

            WriteLog(logPath, output);
            return true;
        }

        private static void WriteLog(string path, StringBuilder output)
        {
            try { lock (output) File.WriteAllText(path, output.ToString(), new UTF8Encoding(true)); } catch { }
        }

        private static void WriteScript(string path, string content)
        {
            // UTF-8 avec BOM : accoreconsole lit correctement les chemins accentués.
            File.WriteAllText(path, content, new UTF8Encoding(true));
        }

        private static void TryDeleteDirectory(string dir)
        {
            try { Directory.Delete(dir, true); } catch { }
        }

        // ---------------------------------------------------------------- outils

        private static string Q(string s) => "\"" + s.Replace('\\', '/').Replace("\"", "\\\"") + "\"";
        /// <summary>Chaîne LISP littérale, barres obliques inverses conservées.</summary>
        private static string LispString(string s) => "\"" + s.Replace("\\", "\\\\").Replace("\"", "\\\"") + "\"";

        /// <summary>Relie chaque image (IMAGEDEF) dont le nom de fichier est connu au dossier donné.</summary>
        private const string RepathLisp =
            "(defun bm-repath (folder names / d ed p fn ext) " +
            "(if (setq d (dictsearch (namedobjdict) \"ACAD_IMAGE_DICT\")) " +
            "(foreach e d (if (= (car e) 350) (progn " +
            "(setq ed (entget (cdr e)) p (cdr (assoc 1 ed)) ext (vl-filename-extension p) " +
            "fn (strcat (vl-filename-base p) (if ext ext \"\"))) " +
            "(if (or (member fn names) (member (strcase fn) (mapcar (quote strcase) names))) " +
            "(entmod (subst (cons 1 (strcat folder \"\\\\\" fn)) (assoc 1 ed) ed))))))))";

        private static string N(double v) => v.ToString("0.##########", CultureInfo.InvariantCulture);
        // "_non" : aucun accrochage aux objets sur ce point, sinon OSMODE peut le déplacer.
        private static string P(double x, double y) => "\"_non\" \"" + N(x) + "," + N(y) + "\"";
        private static double ParseN(string s) => double.Parse(s, NumberStyles.Float, CultureInfo.InvariantCulture);
        private static double N(string s) => ParseN(s);
        private static double[] Pt(string s) => s.Split(',').Select(ParseN).ToArray();
        private static double[] Pt3(string s) { var p = Pt(s); return p.Length >= 3 ? p : new[] { 0.0, 0.0, 1.0 }; }

        /// <summary>
        /// Relevé d'une feuille exportée par Revit, sur une seule ligne pour le script.
        /// Écrit dans le fichier info :
        ///   EXT xmin,ymin xmax,ymax                       étendue de la présentation
        ///   VP cx,cy l h vcx,vcy vh twist tx,ty dx,dy,dz CLIP x,y …   une ligne par fenêtre
        /// puis préfixe les blocs nommés et écrit l'espace papier (sans les fenêtres) avec -WBLOCK.
        /// </summary>
        private const string PrepLisp =
            "(defun bm-r (x) (rtos x 2 10)) " +
            "(defun bm-pt (p) (strcat (bm-r (car p)) \",\" (bm-r (cadr p)))) " +
            "(defun bm-pt3 (p) (strcat (bm-r (car p)) \",\" (bm-r (cadr p)) \",\" (bm-r (caddr p)))) " +
            // Présentation qui contient le plus d'objets (Revit : Layout1).
            "(defun bm-layout (/ d best bn n ss) (setq d (dictsearch (namedobjdict) \"ACAD_LAYOUT\") best nil bn -1) " +
            "(foreach p d (if (and (= (car p) 3) (/= (strcase (cdr p)) \"MODEL\")) (progn " +
            "(setq ss (ssget \"_X\" (list (cons 410 (cdr p)))) n (if ss (sslength ss) 0)) " +
            "(if (> n bn) (setq bn n best (cdr p)))))) best) " +
            "(defun bm-clipverts (e / d s) (setq s \"\") (if e (progn (setq d (entget e)) " +
            "(if (= (cdr (assoc 0 d)) \"LWPOLYLINE\") (foreach p d (if (= (car p) 10) (setq s (strcat s \" \" (bm-pt (cdr p))))))))) s) " +
            "(defun bm-prep (lay info paper prefix / f ss i d e b n names) " +
            "(setvar \"CMDECHO\" 0) (setvar \"EXPERT\" 5) " +
            "(setq f (open info \"w\")) (setvar \"CTAB\" lay) (command \"_.ZOOM\" \"_E\") " +
            "(write-line (strcat \"EXT \" (bm-pt (getvar \"EXTMIN\")) \" \" (bm-pt (getvar \"EXTMAX\"))) f) " +
            "(setq ss (ssget \"_X\" (list '(0 . \"VIEWPORT\") (cons 410 lay))) i 0) " +
            "(if ss (repeat (sslength ss) (setq e (ssname ss i) d (entget e) i (1+ i)) " +
            "(if (/= (cdr (assoc 69 d)) 1) " +
            "(write-line (strcat \"VP \" (bm-pt (cdr (assoc 10 d))) \" \" (bm-r (cdr (assoc 40 d))) \" \" (bm-r (cdr (assoc 41 d))) " +
            "\" \" (bm-pt (cdr (assoc 12 d))) \" \" (bm-r (cdr (assoc 45 d))) \" \" (bm-r (cdr (assoc 51 d))) " +
            "\" \" (bm-pt (cdr (assoc 17 d))) \" \" (bm-pt3 (cdr (assoc 16 d))) " +
            "\" CLIP\" (bm-clipverts (cdr (assoc 340 d)))) f)))) " +
            "(close f) " +
            "(setq b (tblnext \"BLOCK\" T) names nil) " +
            "(while b (setq n (cdr (assoc 2 b))) " +
            "(if (and (= 0 (logand 5 (cdr (assoc 70 b)))) (/= (substr n 1 1) \"*\")) (setq names (cons n names))) " +
            "(setq b (tblnext \"BLOCK\"))) " +
            "(foreach n names (command \"_.-RENAME\" \"_B\" n (strcat prefix n))) " +
            "(setq ss (ssget \"_X\" (list (cons 410 lay) '(-4 . \"<NOT\") '(0 . \"VIEWPORT\") '(-4 . \"NOT>\")))) " +
            "(if ss (command \"_.-WBLOCK\" paper \"\" \"_non\" \"0,0\" ss \"\"))) " +
            // Vue seule (plan, coupe…) : étendue de l'espace objet et blocs préfixés, sans papier.
            "(defun bm-prepview (info prefix / f b n names) " +
            "(setvar \"CMDECHO\" 0) (setvar \"EXPERT\" 5) " +
            "(setvar \"CTAB\" \"Model\") (command \"_.ZOOM\" \"_E\") " +
            "(setq f (open info \"w\")) " +
            "(write-line (strcat \"EXT \" (bm-pt (getvar \"EXTMIN\")) \" \" (bm-pt (getvar \"EXTMAX\"))) f) " +
            "(close f) " +
            "(setq b (tblnext \"BLOCK\" T) names nil) " +
            "(while b (setq n (cdr (assoc 2 b))) " +
            "(if (and (= 0 (logand 5 (cdr (assoc 70 b)))) (/= (substr n 1 1) \"*\")) (setq names (cons n names))) " +
            "(setq b (tblnext \"BLOCK\"))) " +
            "(foreach n names (command \"_.-RENAME\" \"_B\" n (strcat prefix n))))";
    }
}
