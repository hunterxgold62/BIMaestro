using System;
using System.Linq;
using Newtonsoft.Json;

namespace BIMaestro.MepBooster
{
    // Fiche maintenance d'un organe de manœuvre. Elle est enregistrée sur
    // l'élément Revit et transmise au site web avec la maquette publiée.
    // Coordonnées en pieds Revit, repère du document qui porte l'élément.
    // Aucune donnée personnelle : ni auteur, ni poste, ni chemin de fichier.
    internal sealed class MaintenanceSheet
    {
        internal const int CurrentVersion = 1, MaximumText = 1000, MaximumJson = 16 * 1024;
        internal const double MaximumTurns = 200;
        internal static readonly string[] Gestures = { "lever", "wheel", "chain", "actuator", "filter" };
        // "detected" : produite à la publication par la détection automatique, jamais enregistrée dans le modèle.
        internal static readonly string[] Sources = { "assumed", "manufacturer", "measured", "detected" };

        public int Version = CurrentVersion;
        /// <summary>lever, wheel, chain, actuator ou filter.</summary>
        public string Gesture = "wheel";
        /// <summary>Centre du volant, pivot du levier ou point de dépose.</summary>
        public double[] Organ;
        /// <summary>Axe de la tige (geste) ou direction de dépose (filtre, servomoteur), unitaire.</summary>
        public double[] Axis;
        /// <summary>Rayon du volant ou longueur du levier, en pieds ; 0 si sans objet.</summary>
        public double Size;
        /// <summary>Tours pour fermer ; 0 si inconnu.</summary>
        public double Turns;
        /// <summary>Fermeture en sens horaire, vu face à l'organe.</summary>
        public bool ClosingClockwise = true;
        /// <summary>assumed, manufacturer ou measured.</summary>
        public string Source = "assumed";
        public string Interval = "";
        public string Notes = "";
        /// <summary>Date de mise à jour, AAAA-MM-JJ.</summary>
        public string Updated = "";
        /// <summary>
        /// Dépose (filtre, servomoteur) : centre de la pièce en place, axe de sa
        /// largeur (perpendiculaire à Axis) et dimensions largeur, profondeur,
        /// longueur le long d'Axis. Pieds Revit ; null hors dépose.
        /// </summary>
        public double[] RemovalCenter, RemovalX, RemovalSize;
        /// <summary>Course de retrait le long d'Axis, en pieds.</summary>
        public double RemovalTravel;

        private static readonly JsonSerializerSettings Settings = new JsonSerializerSettings
        {
            TypeNameHandling = TypeNameHandling.None,
            MetadataPropertyHandling = MetadataPropertyHandling.Ignore,
            MissingMemberHandling = MissingMemberHandling.Ignore,
            MaxDepth = 8,
            DateParseHandling = DateParseHandling.None
        };

        internal static bool HasMotion(string gesture) => gesture == "lever" || gesture == "wheel" || gesture == "chain";

        private static bool Finite(double value) => !double.IsNaN(value) && !double.IsInfinity(value);
        private static bool Vector(double[] value) => value != null && value.Length == 3 && value.All(Finite) && value.All(v => Math.Abs(v) <= 1000000);
        private static bool Text(string value, int maximum) => value != null && value.Length <= maximum;

        internal bool IsValid()
        {
            if (Version != CurrentVersion || !Gestures.Contains(Gesture) || !Sources.Contains(Source)) return false;
            if (!Text(Interval, MaximumText) || !Text(Notes, MaximumText) || !Text(Updated, 40)) return false;
            if ((Organ == null) != (Axis == null)) return false;
            if (Organ != null)
            {
                if (!Vector(Organ) || !Vector(Axis)) return false;
                double length = Math.Sqrt(Axis.Sum(v => v * v));
                if (Math.Abs(length - 1) > 1e-3) return false;
            }
            if (!Finite(Size) || Size < 0 || Size > 5000 / 304.8) return false;
            if (!Finite(RemovalTravel) || RemovalTravel < 0 || RemovalTravel > 20000 / 304.8) return false;
            if ((RemovalCenter == null) != (RemovalX == null) || (RemovalCenter == null) != (RemovalSize == null)) return false;
            if (RemovalCenter != null)
            {
                if (Axis == null || !Vector(RemovalCenter) || !Vector(RemovalX) || !Vector(RemovalSize)) return false;
                if (Math.Abs(Math.Sqrt(RemovalX.Sum(v => v * v)) - 1) > 1e-3) return false;
                if (Math.Abs(RemovalX[0] * Axis[0] + RemovalX[1] * Axis[1] + RemovalX[2] * Axis[2]) > 1e-3) return false;
                if (RemovalSize.Any(v => v < 2 / 304.8 || v > 20000 / 304.8)) return false;
            }
            if (!Finite(Turns) || Turns < 0 || Turns > MaximumTurns) return false;
            return true;
        }

        internal string ToJson()
        {
            if (!IsValid()) throw new ArgumentException("La fiche maintenance est incomplète ou invalide.");
            string json = JsonConvert.SerializeObject(this, Formatting.None, Settings);
            if (json.Length > MaximumJson) throw new ArgumentException("La fiche maintenance est trop longue.");
            return json;
        }

        /// <summary>Lecture tolérante : une fiche absente, illisible ou invalide donne null.</summary>
        internal static MaintenanceSheet Parse(string json)
        {
            if (string.IsNullOrWhiteSpace(json) || json.Length > MaximumJson) return null;
            try
            {
                var sheet = JsonConvert.DeserializeObject<MaintenanceSheet>(json, Settings);
                return sheet != null && sheet.IsValid() ? sheet : null;
            }
            catch (JsonException) { return null; }
        }

        /// <summary>Copie exprimée dans un autre repère (maquette liée).</summary>
        internal MaintenanceSheet Transformed(Func<double[], double[]> point, Func<double[], double[]> vector)
        {
            var copy = (MaintenanceSheet)MemberwiseClone();
            if (Organ != null)
            {
                copy.Organ = point(Organ);
                double[] axis = vector(Axis);
                double length = Math.Sqrt(axis.Sum(v => v * v));
                copy.Axis = length > 1e-9 ? axis.Select(v => v / length).ToArray() : null;
                if (copy.Axis == null) copy.Organ = null;
            }
            if (RemovalCenter != null && copy.Axis != null)
            {
                copy.RemovalCenter = point(RemovalCenter);
                double[] x = vector(RemovalX);
                double length = Math.Sqrt(x.Sum(v => v * v));
                copy.RemovalX = length > 1e-9 ? x.Select(v => v / length).ToArray() : null;
                if (copy.RemovalX == null) copy.RemovalCenter = copy.RemovalSize = null;
            }
            else copy.RemovalCenter = copy.RemovalX = copy.RemovalSize = null;
            return copy.IsValid() ? copy : null;
        }

        private static double[] Web(double[] p) => p == null ? null : new[] { p[0], p[2], -p[1] };

        /// <summary>Forme publiée dans properties.json : repère du site (y vers le haut).</summary>
        internal object ToWeb() => new
        {
            version = Version,
            gesture = Gesture,
            organ = Web(Organ),
            axis = Web(Axis),
            size = Size > 0 ? (double?)Size : null,
            turns = Turns > 0 ? (double?)Turns : null,
            closing = ClosingClockwise ? "cw" : "ccw",
            source = Source,
            interval = string.IsNullOrWhiteSpace(Interval) ? null : Interval.Trim(),
            notes = string.IsNullOrWhiteSpace(Notes) ? null : Notes.Trim(),
            updated = string.IsNullOrWhiteSpace(Updated) ? null : Updated,
            removal = RemovalCenter == null ? null : new
            {
                center = Web(RemovalCenter),
                xAxis = Web(RemovalX),
                size = RemovalSize,
                travel = RemovalTravel
            }
        };
    }
}
