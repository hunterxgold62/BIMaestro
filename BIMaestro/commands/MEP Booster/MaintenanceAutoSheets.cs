using System;
using System.Collections.Generic;
using System.Linq;
using System.Threading;
using Autodesk.Revit.DB;

namespace BIMaestro.MepBooster
{
    /// <summary>
    /// Fiches maintenance produites à la publication web pour les vannes et filtres
    /// qui n'en ont pas : correction mémorisée pour la géométrie, sinon détection
    /// jugée fiable. La détection tourne une fois par géométrie (clé locale à l'export,
    /// un même type peut exister en plusieurs DN),
    /// sur un exemplaire, puis la fiche est reportée sur chaque exemplaire de même
    /// géométrie par son repère physique. Rien n'est écrit dans le document.
    /// </summary>
    internal static class MaintenanceAutoSheets
    {
        internal sealed class Outcome
        {
            internal readonly Dictionary<long, MaintenanceSheet> Sheets = new Dictionary<long, MaintenanceSheet>();
            internal int Types, DetectedTypes, FailedTypes;
        }

        internal static Outcome Detect(Document doc, IEnumerable<long> elementIds, CancellationToken cancellation, Action<int, int, string> progress = null,
            Action<int> scanProgress = null)
        {
            var outcome = new Outcome();
            var groups = new Dictionary<string, List<(FamilyInstance Instance, Transform Frame)>>(StringComparer.Ordinal);
            var operations = new Dictionary<string, MaintenanceAccessOperation>(StringComparer.Ordinal);
            int scanned = 0;
            foreach (long id in elementIds)
            {
                cancellation.ThrowIfCancellationRequested();
                if (scanned++ % 100 == 0) scanProgress?.Invoke(scanned);
                if (!(doc.GetElement(ElementIdExtensions.CreateElementId(id)) is FamilyInstance instance) || instance.Symbol == null) continue;
                var operation = MaintenanceDiagnostic.Classify(instance);
                if (operation == null) continue;
                // Géométrie non identifiable (miroir ambigu…) : pas de fiche plutôt qu'une fiche fausse.
                if (!MaintenanceCorrectionMemory.TryIdentify(doc, instance, out string signature, out Transform frame, ExportGeometry)) continue;
                if (!groups.TryGetValue(signature, out var list)) { groups[signature] = list = new List<(FamilyInstance, Transform)>(); operations[signature] = operation.Value; }
                list.Add((instance, frame));
            }
            outcome.Types = groups.Count;
            int index = 0;
            foreach (var pair in groups.OrderByDescending(g => g.Value.Count))
            {
                cancellation.ThrowIfCancellationRequested();
                // L’ordre de parcours de la vue peut varier entre deux exports.
                var (sample, sampleFrame) = pair.Value.OrderBy(p => BoosterIds.Value(p.Instance.Id)).First();
                progress?.Invoke(++index, groups.Count, sample.Symbol.Family.Name + " / " + sample.Symbol.Name);
                try
                {
                    var local = SheetForGeometry(doc, sample, sampleFrame, operations[pair.Key]);
                    if (local == null) continue;
                    outcome.DetectedTypes++;
                    foreach (var (instance, frame) in pair.Value)
                    {
                        cancellation.ThrowIfCancellationRequested();
                        var placed = Place(local, frame);
                        if (placed != null) outcome.Sheets[BoosterIds.Value(instance.Id)] = placed;
                    }
                }
                // Une famille illisible ne doit jamais bloquer la publication.
                catch (Exception error) when (!(error is OperationCanceledException) && !(error is OutOfMemoryException))
                { outcome.FailedTypes++; }
            }
            return outcome;
        }

        // Clé strictement locale à cet export. Un type peut produire plusieurs géométries
        // (DN, visibilité, retournement). En cas de doute, traiter l'exemplaire seul.
        private static string ExportGeometry(FamilyInstance source, Transform frame)
        {
            string individual = "instance:" + source.UniqueId;
            if (source.GetSubComponentIds().Count != 0) return individual;
            using (var options = new Options { DetailLevel = ViewDetailLevel.Fine, IncludeNonVisibleObjects = false })
            using (var geometry = source.get_Geometry(options))
            {
                if (geometry == null) return individual;
                var parts = new List<string>();
                foreach (GeometryObject item in geometry)
                {
                    if (!(item is GeometryInstance instance)) return individual;
                    using (var id = instance.GetSymbolGeometryId())
                    {
                        string key = id?.AsUniqueIdentifier();
                        if (string.IsNullOrEmpty(key)) return individual;
                        var local = frame.Inverse.Multiply(instance.Transform);
                        string Vector(XYZ p) => string.Join(",", new[] { p.X, p.Y, p.Z }.Select(v =>
                            (Math.Abs(v) < 5e-10 ? 0 : Math.Round(v, 9)).ToString("R", System.Globalization.CultureInfo.InvariantCulture)));
                        parts.Add(key + "|" + Vector(local.Origin) + "|" + Vector(local.BasisX)
                            + "|" + Vector(local.BasisY) + "|" + Vector(local.BasisZ));
                    }
                }
                if (parts.Count == 0) return individual;
                return "symbol:" + source.Symbol.UniqueId + "|" + string.Join(";", parts);
            }
        }

        /// <summary>Fiche de l'exemplaire, exprimée dans son repère physique, ou null si l'organe n'est pas sûr.</summary>
        private static MaintenanceSheet SheetForGeometry(Document doc, FamilyInstance sample, Transform sampleFrame, MaintenanceAccessOperation operation)
        {
            var state = new MaintenanceWorkbenchState { Operation = operation };
            var feature = MaintenanceAutoconfiguration.Recognise(doc, sample, state, projectOnly: true);
            if (!state.CorrectionApplied && !MaintenanceDiagnostic.Reliable(feature)) return null;
            if (state.CommandPoint == null || state.DetectedFrame == null) return null;
            // Vanne motorisée sans commande manuelle : rien à manœuvrer sur le site.
            if (state.Operation == MaintenanceAccessOperation.Actuator) return null;
            // Sans cotes de cartouche, les valeurs par défaut (250 × 500 mm) dépassent un petit filtre :
            // on prend l'ordre de grandeur mesuré sur la géométrie.
            if (!state.CorrectionApplied && state.Operation == MaintenanceAccessOperation.Filter && feature.EstimatedRemovalSize != null)
            {
                void Field(string key, double feet) { if (!state.Fields.ContainsKey(key)) state.Fields[key] = (feet * 304.8).ToString("0.###", System.Globalization.CultureInfo.CurrentCulture); }
                var size = feature.EstimatedRemovalSize;
                Field("RX", size.X); Field("RY", size.Y); Field("RZ", size.Z);
                Field("OffsetX", 0); Field("OffsetY", 0); Field("OffsetZ", -size.Z / 2);
                Field("Travel", feature.EstimatedRemovalTravel);
            }
            var profile = MaintenanceAutoconfiguration.ReadSavedProfile(sample, state);
            var sheet = MaintenanceSheetStorage.FromProfile(profile, "detected", true, 0, "", "");
            if (!sheet.IsValid()) return null;
            return Place(sheet, sampleFrame.Inverse);
        }

        private static MaintenanceSheet Place(MaintenanceSheet sheet, Transform transform) =>
            sheet.Transformed(p => MaintenanceSheetStorage.Values(transform.OfPoint(new XYZ(p[0], p[1], p[2]))),
                v => MaintenanceSheetStorage.Values(transform.OfVector(new XYZ(v[0], v[1], v[2]))));
    }
}
