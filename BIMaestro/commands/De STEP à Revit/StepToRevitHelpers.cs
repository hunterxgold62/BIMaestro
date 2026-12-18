#if REVIT2024 || REVIT2025_OR_GREATER
using Autodesk.Revit.DB;
using Autodesk.Revit.DB.Mechanical;
using Autodesk.Revit.DB.Plumbing;
using Autodesk.Revit.UI;
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Text;

namespace BIMaestro.StepToRevit
{
    // Outils partagés par « De STEP à Revit » : gabarit, matériaux, disques de repère,
    // connecteurs MEP et enregistrement de la famille.
    internal static class StepToRevitHelpers
    {
        private const double Mm = 1 / 304.8;

        internal static readonly string[] MechanicalTemplates = { "Equipement mécanique métrique.rft", "Équipement mécanique métrique.rft", "Metric Mechanical Equipment.rft", "Mechanical Equipment.rft" };
        internal static readonly string[] GenericTemplates = { "Modèle générique métrique.rft", "Metric Generic Model.rft", "Generic Model.rft" };

        internal static string FindTemplate(Autodesk.Revit.ApplicationServices.Application app) =>
            FindTemplate(app, MechanicalTemplates, "Équipement mécanique métrique");

        // Gabarit français de la plus ancienne version de Revit installée qui en a un (sinon une autre langue), sans dépasser
        // la version ouverte : en Revit 2024 avec 2023 installé, on prend 2023 ; si seul 2025
        // est installé, on prend 2025. Revit met le gabarit à niveau à l'ouverture.
        //  1. C:\ProgramData\Autodesk\RVT <année>\Family Templates, de la plus ancienne à la version ouverte ;
        //  2. puis le dossier des gabarits réglé dans Revit (chemin relatif accepté).
        // Un gabarit enregistré dans une version plus récente est toujours écarté.
        // Aucun gabarit : message indiquant que les gabarits de famille ne sont pas téléchargés.
        internal static string FindTemplate(Autodesk.Revit.ApplicationServices.Application app, string[] names, string label)
        {
            int current = int.TryParse(app.VersionNumber, out int v) ? v : 0;
            string programData = Environment.GetFolderPath(Environment.SpecialFolder.CommonApplicationData);

            var roots = new List<string>();
            void AddRoot(string path)
            {
                if (string.IsNullOrWhiteSpace(path)) return;
                foreach (var candidate in Resolve(path))
                    if (Directory.Exists(candidate) && !roots.Contains(candidate, StringComparer.OrdinalIgnoreCase)) roots.Add(candidate);
            }

            var years = new List<int>();
            try
            {
                foreach (var d in Directory.GetDirectories(Path.Combine(programData, "Autodesk"), "RVT *"))
                    if (int.TryParse(Path.GetFileName(d).Substring(4), out int y) && (current == 0 || y <= current)) years.Add(y);
            }
            catch { }
            foreach (int y in years.OrderBy(y => y))
                AddRoot(Path.Combine(programData, "Autodesk", "RVT " + y, "Family Templates"));
            AddRoot(app.FamilyTemplatePath);

            // Candidats dans l'ordre des versions (plus ancienne d'abord)
            var candidates = new List<string>();
            foreach (var root in roots)
                foreach (var n in names)
                {
                    try { candidates.AddRange(Directory.EnumerateFiles(root, n, SearchOption.AllDirectories)); } catch { }
                }

            // 1er passage : gabarit français de la plus ancienne version qui en a un ;
            // 2e passage : n'importe quelle langue.
            bool IsFrench(string f) =>
                f.IndexOf(@"\French", StringComparison.OrdinalIgnoreCase) >= 0 ||
                Path.GetFileName(f).IndexOf("métrique", StringComparison.OrdinalIgnoreCase) >= 0;
            foreach (var f in candidates.Where(IsFrench).Concat(candidates.Where(f => !IsFrench(f))))
                if (IsOpenable(f, current)) return f;

            throw new FileNotFoundException(
                $"Les gabarits de famille Revit ne sont pas téléchargés sur ce poste (gabarit « {label} » introuvable pour Revit {app.VersionNumber} ou une version antérieure).\n\n" +
                "Installez le contenu Revit « Gabarits de famille » (Family Templates) proposé par Autodesk pour votre version, puis relancez la commande.");
        }

        // Revit écrit parfois des chemins relatifs (..\..\..\ProgramData\...) dans Revit.ini.
        private static IEnumerable<string> Resolve(string path)
        {
            if (Path.IsPathRooted(path)) { yield return path; yield break; }
            var bases = new[]
            {
                Path.GetDirectoryName(System.Diagnostics.Process.GetCurrentProcess().MainModule?.FileName ?? ""),
                Path.GetPathRoot(Environment.SystemDirectory)
            };
            foreach (var b in bases.Where(b => !string.IsNullOrEmpty(b)))
            {
                string full = null;
                try { full = Path.GetFullPath(Path.Combine(b, path)); } catch { }
                if (full != null) yield return full;
            }
        }

        // Écarte les gabarits enregistrés dans une version de Revit plus récente.
        private static bool IsOpenable(string file, int current)
        {
            if (current == 0) return true;
            try
            {
                var info = BasicFileInfo.Extract(file);
                return !int.TryParse(info.Format, out int saved) || saved <= current;
            }
            catch { return true; }
        }

        // Une couleur par sous-ensemble du STEP (palette fixe, attribuée dans l'ordre).
        private static readonly Color[] Palette =
        {
            new Color(154, 163, 173), new Color(217, 83, 79), new Color(240, 173, 78), new Color(58, 123, 213), new Color(92, 184, 92),
            new Color(85, 91, 99), new Color(155, 89, 182), new Color(26, 188, 156), new Color(200, 204, 210), new Color(230, 126, 34),
        };

        internal static Dictionary<string, ElementId> Materials(Document doc, IEnumerable<string> groups)
        {
            var map = new Dictionary<string, ElementId>(); int i = 0;
            foreach (var g in groups.Distinct().Concat(new[] { "Connecteur" }))
            {
                string name = ("STEP - " + g).Length > 60 ? ("STEP - " + g).Substring(0, 60) : "STEP - " + g;
                name = new string(name.Select(ch => "{}[]|;<>?`~\\:".Contains(ch) ? '-' : ch).ToArray());
                if (map.ContainsKey(g)) continue;
                var id = new FilteredElementCollector(doc).OfClass(typeof(Material)).FirstOrDefault(x => x.Name == name)?.Id ?? Material.Create(doc, name);
                var m = (Material)doc.GetElement(id);
                m.Color = g == "Connecteur" ? new Color(26, 156, 74) : Palette[i++ % Palette.Length];
                m.SurfaceForegroundPatternColor = m.Color;
                map[g] = id;
            }
            return map;
        }

        internal static void SetMaterial(Element e, Dictionary<string, ElementId> mats, string group)
        {
            if (mats.TryGetValue(group, out var id)) e.get_Parameter(BuiltInParameter.MATERIAL_ID_PARAM)?.Set(id);
        }

        internal static Extrusion Disc(Document doc, XYZ origin, XYZ dir, double r, double len)
        {
            var plane = Plane.CreateByNormalAndOrigin(dir, origin);
            var loop = new CurveArray();
            loop.Append(Arc.Create(plane, r, 0, Math.PI));
            loop.Append(Arc.Create(plane, r, Math.PI, 2 * Math.PI));
            var prof = new CurveArrArray(); prof.Append(loop);
            return doc.FamilyCreate.NewExtrusion(true, prof, SketchPlane.Create(doc, plane), len);
        }

        internal static void Connectors(Document doc, List<ConnectorRow> rows, Dictionary<string, ElementId> mats, StringBuilder report)
        {
            foreach (var c in rows)
            {
                try
                {
                    var p = new XYZ(c.P[0] * Mm, c.P[1] * Mm, c.P[2] * Mm); var dir = new XYZ(c.Dir[0], c.Dir[1], c.Dir[2]).Normalize();
                    double r = c.Diameter / 2.0 * Mm, thk = 10 * Mm;
                    var disc = Disc(doc, p - dir * thk, dir, r + 5 * Mm, thk);
                    SetMaterial(disc, mats, "Connecteur");
                    doc.Regenerate();
                    var face = disc.get_Geometry(new Options { ComputeReferences = true }).OfType<Solid>()
                        .SelectMany(s => s.Faces.OfType<PlanarFace>()).First(f => f.FaceNormal.IsAlmostEqualTo(dir, 1e-4));
                    ConnectorElement ce = c.Kind == "Gaine"
                        ? ConnectorElement.CreateDuctConnector(doc, c.Label switch
                            {
                                "Départ" => DuctSystemType.SupplyAir,
                                "Retour" => DuctSystemType.ReturnAir,
                                "Fumées" or "Évent" => DuctSystemType.ExhaustAir,
                                _ => DuctSystemType.OtherAir,
                            }, ConnectorProfileType.Round, face.Reference)
                        : c.Label switch
                        {
                            "Départ" => ConnectorElement.CreatePipeConnector(doc, PipeSystemType.SupplyHydronic, face.Reference),
                            "Retour" => ConnectorElement.CreatePipeConnector(doc, PipeSystemType.ReturnHydronic, face.Reference),
                            "Vidange" => ConnectorElement.CreatePipeConnector(doc, PipeSystemType.Sanitary, face.Reference),
                            _ => ConnectorElement.CreatePipeConnector(doc, PipeSystemType.OtherPipe, face.Reference),
                        };
                    var radius = ce.get_Parameter(BuiltInParameter.CONNECTOR_RADIUS);
                    if (radius != null && !radius.IsReadOnly) radius.Set(r); else ce.get_Parameter(BuiltInParameter.CONNECTOR_DIAMETER)?.Set(2 * r);
                    ce.get_Parameter(BuiltInParameter.RBS_CONNECTOR_DESCRIPTION)?.Set(c.Name);
                    report.AppendLine("  connecteur : " + c.Name);
                }
                catch (Exception ex) { report.AppendLine("  connecteur ÉCHEC " + c.Name + " : " + ex.Message); }
            }
        }

        internal static void Save(Document doc, string path)
        {
            doc.SaveAs(path, new SaveAsOptions { OverwriteExistingFile = true });
            doc.Close(false);
        }
    }
}

#endif
