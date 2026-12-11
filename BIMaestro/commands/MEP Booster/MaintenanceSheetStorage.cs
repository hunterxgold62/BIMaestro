using System;
using Autodesk.Revit.DB;
using Autodesk.Revit.DB.ExtensibleStorage;

namespace BIMaestro.MepBooster
{
    // Stockage de la fiche maintenance sur l'élément lui-même : elle suit la
    // maquette (copie, partage, liaison) au lieu de rester sur un poste.
    internal static class MaintenanceSheetStorage
    {
        private static readonly Guid SchemaGuid = new Guid("6f1c2a7e-3b4d-4e59-9a1f-2c8d7b5e0a13");
        private const string Field = "Json";

        internal static string GestureOf(MaintenanceAccessOperation operation)
        {
            switch (operation)
            {
                case MaintenanceAccessOperation.LeverValve: return "lever";
                case MaintenanceAccessOperation.ChainwheelValve: return "chain";
                case MaintenanceAccessOperation.Actuator: return "actuator";
                case MaintenanceAccessOperation.Filter: return "filter";
                default: return "wheel";
            }
        }

        internal static double[] Values(XYZ point) => new[] { point.X, point.Y, point.Z };

        private static Schema GetOrCreate()
        {
            var schema = Schema.Lookup(SchemaGuid);
            if (schema != null) return schema;
            var builder = new SchemaBuilder(SchemaGuid);
            builder.SetSchemaName("BIMaestroMaintenanceSheet");
            builder.SetDocumentation("Fiche maintenance BIMaestro : organe, sens de manœuvre, périodicité et consignes.");
            builder.SetReadAccessLevel(AccessLevel.Public);
            builder.SetWriteAccessLevel(AccessLevel.Public);
            builder.AddSimpleField(Field, typeof(string));
            return builder.Finish();
        }

        /// <summary>Fiche de l'élément, ou null. Ne lève jamais d'exception.</summary>
        internal static MaintenanceSheet Read(Element element)
        {
            try
            {
                if (element == null) return null;
                var schema = Schema.Lookup(SchemaGuid);
                if (schema == null) return null;
                var entity = element.GetEntity(schema);
                return entity.IsValid() ? MaintenanceSheet.Parse(entity.Get<string>(schema.GetField(Field))) : null;
            }
            catch (Exception error) when (!(error is OutOfMemoryException)) { return null; }
        }

        /// <summary>Fiche exprimée dans le repère de la maquette exportée (liens compris).</summary>
        /// <summary>
        /// Fiche décrivant le geste d'un profil d'intervention, dans le repère de la maquette.
        /// Geste : axe de la tige. Dépose : direction de retrait, pièce en place et course.
        /// </summary>
        internal static MaintenanceSheet FromProfile(MaintenanceAccessProfile profile, string source, bool closingClockwise, double turns, string interval, string notes)
        {
            bool removal = profile.Operation == MaintenanceAccessOperation.Filter || profile.Operation == MaintenanceAccessOperation.Actuator;
            XYZ axis = removal ? profile.Frame.OfVector(profile.RemovalDirection).Normalize() : profile.Frame.BasisZ.Normalize();
            var sheet = new MaintenanceSheet
            {
                Gesture = GestureOf(profile.Operation),
                Organ = Values(profile.WorldCenter),
                Axis = Values(axis),
                Size = removal ? 0 : profile.HandleRadius,
                Turns = removal ? 0 : profile.Operation == MaintenanceAccessOperation.LeverValve ? .25 : turns,
                ClosingClockwise = closingClockwise,
                Source = source,
                Interval = interval ?? "", Notes = notes ?? "",
                Updated = DateTime.Now.ToString("yyyy-MM-dd", System.Globalization.CultureInfo.InvariantCulture)
            };
            if (removal)
            {
                XYZ width = profile.Frame.BasisX - axis * profile.Frame.BasisX.DotProduct(axis);
                if (width.GetLength() < 1e-6) width = axis.CrossProduct(Math.Abs(axis.Z) < .9 ? XYZ.BasisZ : XYZ.BasisX);
                sheet.RemovalCenter = Values(profile.Frame.OfPoint(profile.RemovalCenterOffset));
                sheet.RemovalX = Values(width.Normalize());
                sheet.RemovalSize = Values(profile.RemovalSize);
                sheet.RemovalTravel = profile.RemovalTravel;
            }
            return sheet;
        }

        internal static MaintenanceSheet ReadForExport(Element element, Transform transform)
        {
            if (!(element is FamilyInstance)) return null;
            var sheet = Read(element);
            if (sheet == null || transform == null || transform.IsIdentity) return sheet;
            return sheet.Transformed(p => Values(transform.OfPoint(new XYZ(p[0], p[1], p[2]))),
                v => Values(transform.OfVector(new XYZ(v[0], v[1], v[2]))));
        }

        internal static void Write(Document doc, Element element, MaintenanceSheet sheet, string transactionName)
        {
            string json = sheet.ToJson();
            using (var transaction = new Transaction(doc, transactionName))
            {
                transaction.Start();
                var schema = GetOrCreate();
                var entity = new Entity(schema);
                entity.Set(schema.GetField(Field), json);
                element.SetEntity(entity);
                // Élément emprunté par un autre utilisateur ou lecture seule : Revit annule sans exception.
                if (transaction.Commit() != TransactionStatus.Committed)
                    throw new ArgumentException(Localization.UiLanguage.Get("MaintenanceWorkbench.SheetRolledBack"));
            }
        }

        internal static bool Remove(Document doc, Element element, string transactionName)
        {
            var schema = Schema.Lookup(SchemaGuid);
            if (schema == null || !element.GetEntity(schema).IsValid()) return false;
            using (var transaction = new Transaction(doc, transactionName))
            {
                transaction.Start();
                element.DeleteEntity(schema);
                if (transaction.Commit() != TransactionStatus.Committed)
                    throw new ArgumentException(Localization.UiLanguage.Get("MaintenanceWorkbench.SheetRolledBack"));
            }
            return true;
        }
    }
}
