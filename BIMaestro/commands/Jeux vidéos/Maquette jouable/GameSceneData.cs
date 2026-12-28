using System;
using System.Collections.Generic;
using System.IO;
using System.Windows.Media;
using System.Windows.Media.Media3D;

namespace BIMaestro.VideoGames
{
    internal sealed class GameMepWebAsset
    {
        public string Name { get; set; } = "";
        [Newtonsoft.Json.JsonIgnore] public byte[] Bytes { get; set; } = Array.Empty<byte>();
        private string _filePath;
        private long _fileSize;
        public long Size => _filePath == null ? Bytes.LongLength : _fileSize;

        public void StoreOnDisk(string path)
        {
            File.WriteAllBytes(path, Bytes);
            _fileSize = Bytes.LongLength;
            _filePath = path;
            Bytes = Array.Empty<byte>();
        }

        public Stream OpenRead() => _filePath == null
            ? (Stream)new MemoryStream(Bytes, writable: false)
            : File.OpenRead(_filePath);
        public void DeleteFile()
        {
            if (_filePath != null) File.Delete(_filePath);
        }
        [Newtonsoft.Json.JsonIgnore] public int ModelIndex { get; set; }
        [Newtonsoft.Json.JsonIgnore] public IReadOnlyList<GameMeshData> Overview { get; set; } = Array.Empty<GameMeshData>();
        public string Sha256 { get; set; } = "";
        public long DecodedBytes { get; set; }
        public double[] Bounds { get; set; } = Array.Empty<double>();
        public int[] Elements { get; set; } = Array.Empty<int>();
    }

    internal sealed class GameElementData
    {
        private double _minX = double.MaxValue;
        private double _minY = double.MaxValue;
        private double _minZ = double.MaxValue;
        private double _maxX = double.MinValue;
        private double _maxY = double.MinValue;
        private double _maxZ = double.MinValue;

        public string Key { get; set; } = string.Empty;
        public string StableKey { get; set; } = string.Empty;
        public double? WallHeight { get; set; }
        public double? WallTopOffset { get; set; }
        public long ElementId { get; set; }
        public string Name { get; set; } = string.Empty;
        public string Category { get; set; } = string.Empty;
        public string TypeName { get; set; } = string.Empty;
        public string LevelName { get; set; } = string.Empty;
        public string DocumentTitle { get; set; } = string.Empty;
        public int WebElementIndex { get; set; } = -1;
        public IDictionary<string, string> WebProperties { get; } =
            new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
        /// <summary>
        /// Lorsqu'un objet n'est qu'une enveloppe (calorifuge), le clic est
        /// redirigé vers son élément Revit porteur.
        /// </summary>
        public string SelectionTargetKey { get; set; } = string.Empty;
        /// <summary>
        /// Fiche maintenance enregistrée sur l'élément, exprimée dans le repère
        /// de la maquette exportée. Absente pour la plupart des éléments.
        /// </summary>
        public global::BIMaestro.MepBooster.MaintenanceSheet? Maintenance { get; set; }
        /// <summary>
        /// Triangles de collision appartenant réellement à cet élément. La
        /// sélection les réutilise directement : aucune seconde copie de la
        /// géométrie n'est conservée en mémoire.
        /// </summary>
        public IList<GameTriangle> SelectionTriangles { get; } =
            new List<GameTriangle>();
        public bool HasBounds { get; private set; }

        public Rect3D Bounds => HasBounds
            ? new Rect3D(
                _minX,
                _minY,
                _minZ,
                Math.Max(0.001, _maxX - _minX),
                Math.Max(0.001, _maxY - _minY),
                Math.Max(0.001, _maxZ - _minZ))
            : Rect3D.Empty;

        internal void ResetBounds()
        {
            _minX = _minY = _minZ = double.MaxValue;
            _maxX = _maxY = _maxZ = double.MinValue;
            HasBounds = false;
        }

        public void Include(IEnumerable<Point3D> points)
        {
            foreach (Point3D point in points)
            {
                _minX = Math.Min(_minX, point.X);
                _minY = Math.Min(_minY, point.Y);
                _minZ = Math.Min(_minZ, point.Z);
                _maxX = Math.Max(_maxX, point.X);
                _maxY = Math.Max(_maxY, point.Y);
                _maxZ = Math.Max(_maxZ, point.Z);
                HasBounds = true;
            }
        }

        public void Translate(Vector3D delta)
        {
            // La fiche suit le recentrage de la scène, comme la géométrie et le réseau.
            Maintenance = Maintenance?.Transformed(p => new[] { p[0] + delta.X, p[1] + delta.Y, p[2] + delta.Z }, v => v);
            if (!HasBounds)
                return;
            _minX += delta.X;
            _maxX += delta.X;
            _minY += delta.Y;
            _maxY += delta.Y;
            _minZ += delta.Z;
            _maxZ += delta.Z;

            // Les triangles collisionnels sont recentrés par GameSceneData.
            // Seuls les triangles de sélection des objets non collisionnels
            // (portes, notamment) doivent être déplacés ici.
            foreach (GameTriangle triangle in SelectionTriangles)
            {
                if (!triangle.IsCollisionGeometry)
                    triangle.Translate(delta);
            }
        }
    }

    internal sealed class GameMeshData
    {
        public string WebTileName { get; set; } = string.Empty;
        public int WebElementIndexOffset { get; set; }
        public Point3DCollection Positions { get; } = new Point3DCollection();
        public Int32Collection Indices { get; } = new Int32Collection();
        public IList<Color> VertexColors { get; } = new List<Color>();
        public IList<int> ElementIndices { get; } = new List<int>();
        public Vector3DCollection VertexNormals { get; } = new Vector3DCollection();
        public bool IsTransparent { get; set; }
        public bool HasCompleteNormals { get; set; } = true;

        public void Freeze()
        {
            try { Positions.Freeze(); } catch { }
            try { Indices.Freeze(); } catch { }
            try { VertexNormals.Freeze(); } catch { }
        }
    }

    internal sealed class GameDoorData
    {
        public GameDoorData(string key)
        {
            Key = key ?? string.Empty;
        }

        public string Key { get; }
        public GameMeshData OpaqueMesh { get; private set; } = new GameMeshData();
        public GameMeshData TransparentMesh { get; private set; } =
            new GameMeshData { IsTransparent = true };
        public Point3D Center { get; private set; }
        public Point3D Hinge { get; private set; }
        public Point3D SecondHinge { get; private set; }

        public bool HasGeometry =>
            OpaqueMesh.Positions.Count > 0 ||
            TransparentMesh.Positions.Count > 0;

        public GameMeshData GetMesh(bool transparent)
        {
            return transparent ? TransparentMesh : OpaqueMesh;
        }

        public bool FinalizeGeometry()
        {
            int pointCount = OpaqueMesh.Positions.Count + TransparentMesh.Positions.Count;
            if (pointCount == 0)
                return false;

            double meanX = 0.0;
            double meanY = 0.0;
            double minZ = double.MaxValue;
            double maxZ = double.MinValue;
            AccumulateFirstPass(OpaqueMesh, ref meanX, ref meanY, ref minZ, ref maxZ);
            AccumulateFirstPass(TransparentMesh, ref meanX, ref meanY, ref minZ, ref maxZ);
            meanX /= pointCount;
            meanY /= pointCount;

            // L'axe principal horizontal retrouve la largeur du bloc-porte même
            // quand celui-ci est tourné ou provient d'une maquette liée.
            double covarianceXX = 0.0;
            double covarianceXY = 0.0;
            double covarianceYY = 0.0;
            AccumulateCovariance(
                OpaqueMesh,
                meanX,
                meanY,
                ref covarianceXX,
                ref covarianceXY,
                ref covarianceYY);
            AccumulateCovariance(
                TransparentMesh,
                meanX,
                meanY,
                ref covarianceXX,
                ref covarianceXY,
                ref covarianceYY);

            double principalAngle = 0.5 * Math.Atan2(
                2.0 * covarianceXY,
                covarianceXX - covarianceYY);
            double axisX = Math.Cos(principalAngle);
            double axisY = Math.Sin(principalAngle);
            double perpendicularX = -axisY;
            double perpendicularY = axisX;

            double minAlongAxis = double.MaxValue;
            double maxAlongAxis = double.MinValue;
            double perpendicularTotal = 0.0;
            AccumulateProjections(
                OpaqueMesh,
                axisX,
                axisY,
                perpendicularX,
                perpendicularY,
                ref minAlongAxis,
                ref maxAlongAxis,
                ref perpendicularTotal);
            AccumulateProjections(
                TransparentMesh,
                axisX,
                axisY,
                perpendicularX,
                perpendicularY,
                ref minAlongAxis,
                ref maxAlongAxis,
                ref perpendicularTotal);

            double meanPerpendicular = perpendicularTotal / pointCount;
            double middleAlongAxis = (minAlongAxis + maxAlongAxis) * 0.5;
            double middleZ = (minZ + maxZ) * 0.5;
            Center = new Point3D(
                axisX * middleAlongAxis + perpendicularX * meanPerpendicular,
                axisY * middleAlongAxis + perpendicularY * meanPerpendicular,
                middleZ);
            Hinge = new Point3D(
                axisX * minAlongAxis + perpendicularX * meanPerpendicular,
                axisY * minAlongAxis + perpendicularY * meanPerpendicular,
                minZ);
            SecondHinge = new Point3D(
                axisX * maxAlongAxis + perpendicularX * meanPerpendicular,
                axisY * maxAlongAxis + perpendicularY * meanPerpendicular,
                minZ);
            return true;
        }

        public void Translate(Vector3D delta)
        {
            TranslateMesh(OpaqueMesh, delta);
            TranslateMesh(TransparentMesh, delta);
            Center += delta;
            Hinge += delta;
            SecondHinge += delta;
        }

        public void ReleaseSourceGeometry()
        {
            // Les copies compactes en float sont désormais dans les buffers
            // DirectX. Garder les collections WPF doublerait la mémoire des portes.
            OpaqueMesh = new GameMeshData();
            TransparentMesh = new GameMeshData { IsTransparent = true };
        }

        private static void AccumulateFirstPass(
            GameMeshData mesh,
            ref double meanX,
            ref double meanY,
            ref double minZ,
            ref double maxZ)
        {
            foreach (Point3D point in mesh.Positions)
            {
                meanX += point.X;
                meanY += point.Y;
                minZ = Math.Min(minZ, point.Z);
                maxZ = Math.Max(maxZ, point.Z);
            }
        }

        private static void AccumulateCovariance(
            GameMeshData mesh,
            double meanX,
            double meanY,
            ref double covarianceXX,
            ref double covarianceXY,
            ref double covarianceYY)
        {
            foreach (Point3D point in mesh.Positions)
            {
                double deltaX = point.X - meanX;
                double deltaY = point.Y - meanY;
                covarianceXX += deltaX * deltaX;
                covarianceXY += deltaX * deltaY;
                covarianceYY += deltaY * deltaY;
            }
        }

        private static void AccumulateProjections(
            GameMeshData mesh,
            double axisX,
            double axisY,
            double perpendicularX,
            double perpendicularY,
            ref double minAlongAxis,
            ref double maxAlongAxis,
            ref double perpendicularTotal)
        {
            foreach (Point3D point in mesh.Positions)
            {
                double alongAxis = point.X * axisX + point.Y * axisY;
                minAlongAxis = Math.Min(minAlongAxis, alongAxis);
                maxAlongAxis = Math.Max(maxAlongAxis, alongAxis);
                perpendicularTotal +=
                    point.X * perpendicularX +
                    point.Y * perpendicularY;
            }
        }

        private static void TranslateMesh(GameMeshData mesh, Vector3D delta)
        {
            for (int index = 0; index < mesh.Positions.Count; index++)
                mesh.Positions[index] = mesh.Positions[index] + delta;
        }
    }

    internal sealed class GameTriangle
    {
        public GameTriangle(Point3D a, Point3D b, Point3D c, Vector3D normal, bool preferredWalkable)
        {
            A = a;
            B = b;
            C = c;
            Normal = normal;
            PreferredWalkable = preferredWalkable;
            UpdateBounds();
        }

        public Point3D A { get; private set; }
        public Point3D B { get; private set; }
        public Point3D C { get; private set; }
        public Vector3D Normal { get; }
        public bool PreferredWalkable { get; }
        public bool IsCollisionGeometry { get; set; }

        public double MinX { get; private set; }
        public double MaxX { get; private set; }
        public double MinY { get; private set; }
        public double MaxY { get; private set; }
        public double MinZ { get; private set; }
        public double MaxZ { get; private set; }

        public Point3D Centroid => new Point3D(
            (A.X + B.X + C.X) / 3.0,
            (A.Y + B.Y + C.Y) / 3.0,
            (A.Z + B.Z + C.Z) / 3.0);

        public double HorizontalArea
        {
            get
            {
                double twiceArea = Math.Abs(
                    (B.X - A.X) * (C.Y - A.Y) -
                    (B.Y - A.Y) * (C.X - A.X));
                return twiceArea * 0.5;
            }
        }

        public void Translate(Vector3D delta)
        {
            A += delta;
            B += delta;
            C += delta;
            UpdateBounds();
        }

        private void UpdateBounds()
        {
            MinX = Math.Min(A.X, Math.Min(B.X, C.X));
            MaxX = Math.Max(A.X, Math.Max(B.X, C.X));
            MinY = Math.Min(A.Y, Math.Min(B.Y, C.Y));
            MaxY = Math.Max(A.Y, Math.Max(B.Y, C.Y));
            MinZ = Math.Min(A.Z, Math.Min(B.Z, C.Z));
            MaxZ = Math.Max(A.Z, Math.Max(B.Z, C.Z));
        }
    }

    internal sealed class GameRoomData
    {
        public string Key = string.Empty, Name = string.Empty, Number = string.Empty, LevelName = string.Empty, Kind = "room";
        public double BaseElevation, DeclaredTop, NavigationTop;
        public List<List<Point3D>> Loops = new List<List<Point3D>>();
        public void Translate(Vector3D offset)
        {
            BaseElevation += offset.Z; DeclaredTop += offset.Z; NavigationTop += offset.Z;
            foreach (var loop in Loops)
                for (int i = 0; i < loop.Count; i++) loop[i] += offset;
        }
    }

    internal sealed class GameSceneData
    {
        public string SourceDocumentId { get; set; } = string.Empty;
        public Vector3D SourceOrigin { get; private set; }
        // Internal Revit coordinates -> active shared site coordinates, in feet.
        public double[]? SourceSharedOrigin { get; set; }
        public double[]? SourceSharedXAxis { get; set; }
        public string SourceCrs { get; set; } = string.Empty;
        public string SourceSharedSiteName { get; set; } = string.Empty;
        public IList<GameMeshData> Meshes { get; } = new List<GameMeshData>();
        public IList<GameDoorData> Doors { get; } = new List<GameDoorData>();
        public IList<GameRoomData> Rooms { get; } = new List<GameRoomData>();
        public IList<GameElementData> Elements { get; private set; } = new List<GameElementData>();
        public IList<GameTriangle> Triangles { get; } = new List<GameTriangle>();
        public GameMepGraphData MepGraph { get; set; } = new GameMepGraphData();
        public IList<GameMepWebAsset> WebTiles { get; private set; } = new List<GameMepWebAsset>();
        internal GameSceneData CopyForWebExport(IEnumerable<GameElementData>? elements = null)
        {
            var copy = (GameSceneData)MemberwiseClone();
            copy.WebTiles = new List<GameMepWebAsset>(WebTiles);
            if (elements != null) copy.Elements = new List<GameElementData>(elements);
            return copy;
        }
        public byte[] WebOverviewGlb { get; set; } = Array.Empty<byte>();
        public byte[] WebModelGlb { get; set; } = Array.Empty<byte>();
        public string WebPropertiesJson { get; set; } = "[]";

        public string ViewName { get; set; } = string.Empty;
        public int VisibleElementCount { get; set; }
        public int TriangleCount => Triangles.Count;
        public int OriginalRenderTriangleCount { get; set; }
        public int OptimizedRenderTriangleCount { get; set; }
        public int RenderBucketCount { get; set; }
        public int RenderVertexCount { get; set; }
        public Rect3D Bounds { get; private set; }
        public Point3D ViewEye { get; private set; }
        public Vector3D ViewForward { get; private set; } = new Vector3D(1, 0, 0);
        public Point3D SpawnFootPosition { get; set; }
        public double InitialYawRadians { get; private set; }

        public void NormalizeCoordinates(Point3D viewEye, Vector3D viewForward, bool useMeshBounds = false, Vector3D? sourceOrigin = null)
        {
            if (Triangles.Count == 0 && !useMeshBounds)
            {
                Bounds = Rect3D.Empty;
                ViewEye = viewEye;
                ViewForward = viewForward;
                return;
            }

            double minX = double.MaxValue;
            double minY = double.MaxValue;
            double minZ = double.MaxValue;
            double maxX = double.MinValue;
            double maxY = double.MinValue;
            double maxZ = double.MinValue;

            foreach (GameTriangle triangle in Triangles)
            {
                minX = Math.Min(minX, triangle.MinX);
                minY = Math.Min(minY, triangle.MinY);
                minZ = Math.Min(minZ, triangle.MinZ);
                maxX = Math.Max(maxX, triangle.MaxX);
                maxY = Math.Max(maxY, triangle.MaxY);
                maxZ = Math.Max(maxZ, triangle.MaxZ);
            }

            if (useMeshBounds)
            {
                foreach (GameMeshData mesh in Meshes)
                foreach (Point3D point in mesh.Positions)
                {
                    minX = Math.Min(minX, point.X);
                    minY = Math.Min(minY, point.Y);
                    minZ = Math.Min(minZ, point.Z);
                    maxX = Math.Max(maxX, point.X);
                    maxY = Math.Max(maxY, point.Y);
                    maxZ = Math.Max(maxZ, point.Z);
                }
            }

            // Recentrer autour de l'origine améliore fortement la précision WPF sur
            // les projets utilisant de grandes coordonnées partagées.
            var offset = sourceOrigin.HasValue ? -sourceOrigin.Value : new Vector3D(
                -((minX + maxX) * 0.5),
                -((minY + maxY) * 0.5),
                -minZ);
            SourceOrigin = -offset;

            foreach (GameMeshData mesh in Meshes)
            {
                for (int i = 0; i < mesh.Positions.Count; i++)
                    mesh.Positions[i] = mesh.Positions[i] + offset;
            }

            foreach (GameDoorData door in Doors)
                door.Translate(offset);
            foreach (GameRoomData room in Rooms)
                room.Translate(offset);

            foreach (GameElementData element in Elements)
                element.Translate(offset);

            foreach (GameTriangle triangle in Triangles)
                triangle.Translate(offset);

            MepGraph.Translate(offset);

            ViewEye = viewEye + offset;
            ViewForward = viewForward;
            if (ViewForward.LengthSquared < 1e-12)
                ViewForward = new Vector3D(1, 0, 0);
            else
                ViewForward.Normalize();

            var horizontalForward = new Vector3D(ViewForward.X, ViewForward.Y, 0);
            InitialYawRadians = horizontalForward.LengthSquared > 1e-8
                ? Math.Atan2(horizontalForward.Y, horizontalForward.X)
                : 0.0;

            Bounds = new Rect3D(
                minX + offset.X,
                minY + offset.Y,
                minZ + offset.Z,
                Math.Max(0.01, maxX - minX),
                Math.Max(0.01, maxY - minY),
                Math.Max(0.01, maxZ - minZ));

            foreach (GameMeshData mesh in Meshes)
                mesh.Freeze();
        }
    }
}
