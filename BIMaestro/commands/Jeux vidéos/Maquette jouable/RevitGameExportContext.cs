using System;
using System.Collections.Generic;
using System.Linq;
using System.Threading;
using BIMaestro.Localization;
using System.Windows.Media;
using System.Windows.Media.Media3D;
using Autodesk.Revit.DB;
using Color = System.Windows.Media.Color;
using Transform = Autodesk.Revit.DB.Transform;

namespace BIMaestro.VideoGames
{
    /// <summary>
    /// Exporte la vue 3D Revit directement vers des maillages destinés au GPU.
    /// Le CustomExporter respecte la visibilité, la boîte de coupe, les liens et
    /// les couleurs de matériau/surcharges réellement affichées dans la vue.
    /// </summary>
    internal sealed class RevitGameExportContext : IExportContext
    {
        private const double RenderChunkSize = 60.0; // pieds, environ 18 mètres
        private const double InsulationOpacity = 0.60; // 40 % transparent

        private readonly Document _rootDocument;
        private readonly CancellationToken _cancellation;
        private readonly GameSceneData _scene = new GameSceneData();
        private readonly Dictionary<(int X, int Y, int Z, bool Transparent), GameMeshData> _renderBuckets
            = new Dictionary<(int, int, int, bool), GameMeshData>();
        private readonly Stack<Transform> _transforms = new Stack<Transform>();
        private readonly Stack<Document> _documents = new Stack<Document>();
        private readonly Stack<bool> _preferredWalkable = new Stack<bool>();
        private readonly Stack<bool> _collidable = new Stack<bool>();
        private readonly Stack<GameDoorData?> _doors = new Stack<GameDoorData?>();
        private readonly Stack<GameElementData?> _elements =
            new Stack<GameElementData?>();
        private readonly HashSet<string> _visibleElements = new HashSet<string>(StringComparer.Ordinal);

        private Color _currentColor = Color.FromRgb(190, 195, 202);
        private double _currentOpacity = 1.0;
        private int _nextWebElementIndex;
        private readonly HashSet<string> _roomPlacements = new HashSet<string>();

        public RevitGameExportContext(Document document, CancellationToken cancellation = default)
        {
            _cancellation = cancellation;
            _rootDocument = document ?? throw new ArgumentNullException(nameof(document));
            _scene.SourceDocumentId = SafeText(() => document.ProjectInformation.UniqueId);
            try
            {
                ProjectLocation location = document.ActiveProjectLocation;
                // Sample the API's shared-coordinate mapping, avoiding an ambiguous
                // GetTotalTransform direction or a reversed true-north angle.
                ProjectPosition origin = location.GetProjectPosition(XYZ.Zero);
                ProjectPosition x = location.GetProjectPosition(XYZ.BasisX);
                double dx = x.EastWest - origin.EastWest;
                double dy = x.NorthSouth - origin.NorthSouth;
                double length = Math.Sqrt(dx * dx + dy * dy);
                if (length > 0.999 && length < 1.001)
                {
                    _scene.SourceSharedOrigin = new[] { origin.EastWest, origin.NorthSouth, origin.Elevation };
                    _scene.SourceSharedXAxis = new[] { dx / length, dy / length, 0.0 };
                    _scene.SourceSharedSiteName = location.Name;
                    // Identifiant Autodesk natif, par exemple RGF93.CC44.
                    _scene.SourceCrs = SafeText(() => location.GetSiteLocation().GeoCoordinateSystemId) ?? string.Empty;
                }
            }
            catch (Autodesk.Revit.Exceptions.InvalidOperationException)
            {
                // Keep the model publishable; the viewer refuses shared IFC export
                // when the active site's coordinate mapping could not be captured.
            }
        }

        public GameSceneData Scene => _scene;

        public bool Start()
        {
            _transforms.Clear();
            _documents.Clear();
            _preferredWalkable.Clear();
            _collidable.Clear();
            _doors.Clear();
            _elements.Clear();
            _visibleElements.Clear();
            _nextWebElementIndex = 0;
            _transforms.Push(Transform.Identity);
            _documents.Push(_rootDocument);
            _scene.Rooms.Clear();
            _roomPlacements.Clear();
            CaptureRooms(_rootDocument, Transform.Identity);
            return !_cancellation.IsCancellationRequested;
        }

        public void Finish()
        {
            if (_cancellation.IsCancellationRequested) return;
            _scene.VisibleElementCount = _visibleElements.Count;
            int renderTriangles = 0;
            foreach (GameMeshData mesh in _scene.Meshes)
                renderTriangles += mesh.Indices.Count / 3;
            foreach (GameDoorData door in _scene.Doors)
            {
                renderTriangles += door.OpaqueMesh.Indices.Count / 3;
                renderTriangles += door.TransparentMesh.Indices.Count / 3;
            }
            _scene.OriginalRenderTriangleCount = renderTriangles;
        }

        public bool IsCanceled() => _cancellation.IsCancellationRequested;

        public RenderNodeAction OnViewBegin(ViewNode node)
        {
            // 0..15 : 8 conserve des courbes propres. Le moteur DirectX accepte
            // la géométrie détaillée sans la simplification destructive de WPF 3D.
            try { node.LevelOfDetail = 8; } catch { }
            return RenderNodeAction.Proceed;
        }

        public void OnViewEnd(ElementId elementId) { }

        public RenderNodeAction OnElementBegin(ElementId elementId)
        {
            bool preferred = false;
            bool collidable = true;
            GameDoorData? door = null;
            GameElementData? elementData = null;
            Document document = _documents.Count > 0 ? _documents.Peek() : _rootDocument;

            try
            {
                Element element = document.GetElement(elementId);
                string elementKey = CreateElementKey(document, elementId);
                elementData = CreateElementData(document, element, elementKey);
                elementData.WebElementIndex = _nextWebElementIndex++;
                elementData.Maintenance = global::BIMaestro.MepBooster.MaintenanceSheetStorage.ReadForExport(
                    element, _transforms.Count > 0 ? _transforms.Peek() : Transform.Identity);
                if (element?.Category != null)
                {
                    int categoryId = element.Category.Id.GetIdValue();
                    preferred = IsPreferredWalkableCategory(categoryId);
                    collidable = categoryId != (int)BuiltInCategory.OST_Doors;
                    if (!collidable)
                        door = new GameDoorData(elementKey);
                }

                _visibleElements.Add(elementKey);
            }
            catch
            {
                _visibleElements.Add(document.GetHashCode() + "|" + elementId.GetIdLongValue());
            }

            _preferredWalkable.Push(preferred);
            _collidable.Push(collidable);
            _doors.Push(door);
            _elements.Push(elementData);
            return RenderNodeAction.Proceed;
        }

        public void OnElementEnd(ElementId elementId)
        {
            if (_preferredWalkable.Count > 0)
                _preferredWalkable.Pop();
            if (_collidable.Count > 0)
                _collidable.Pop();
            if (_doors.Count > 0)
            {
                GameDoorData? door = _doors.Pop();
                if (door != null && door.FinalizeGeometry())
                    _scene.Doors.Add(door);
            }
            if (_elements.Count > 0)
            {
                GameElementData? element = _elements.Pop();
                if (element != null && element.HasBounds)
                    _scene.Elements.Add(element);
            }
        }

        public RenderNodeAction OnInstanceBegin(InstanceNode node)
        {
            Transform parent = _transforms.Count > 0 ? _transforms.Peek() : Transform.Identity;
            _transforms.Push(parent.Multiply(node.GetTransform()));
            return RenderNodeAction.Proceed;
        }

        public void OnInstanceEnd(InstanceNode node)
        {
            if (_transforms.Count > 1)
                _transforms.Pop();
        }

        public RenderNodeAction OnLinkBegin(LinkNode node)
        {
            Transform parent = _transforms.Count > 0
                ? _transforms.Peek()
                : Transform.Identity;
            Transform linkTransform = Transform.Identity;
            try
            {
                linkTransform = node.GetTransform() ?? Transform.Identity;
            }
            catch { }
            _transforms.Push(parent.Multiply(linkTransform));

            try
            {
                Document linkedDocument = node.GetDocument();
                _documents.Push(linkedDocument ?? _documents.Peek());
            }
            catch
            {
                _documents.Push(_documents.Count > 0 ? _documents.Peek() : _rootDocument);
            }

            CaptureRooms(_documents.Peek(), _transforms.Peek());
            // Le polymesh d'un lien est exprimé dans son repère propre. La
            // transformation du LinkNode restitue son placement origine à origine,
            // par coordonnées partagées, ainsi que rotation et dénivelé.
            return RenderNodeAction.Proceed;
        }

        private void CaptureRooms(Document document, Transform placement)
        {
            // Spatial elements are usually hidden in 3D: collect independently of polymesh callbacks.
            if (Math.Abs(placement.BasisZ.Z - 1) > 1e-5) return;
            string instance = document.GetHashCode() + ":" + string.Join(",", new[] {
                placement.Origin.X, placement.Origin.Y, placement.Origin.Z,
                placement.BasisX.X, placement.BasisX.Y, placement.BasisY.X, placement.BasisY.Y
            }.Select(v => v.ToString("R", System.Globalization.CultureInfo.InvariantCulture)));
            if (!_roomPlacements.Add(instance)) return;
            var collected = new List<GameRoomData>();
            using (var options = new SpatialElementBoundaryOptions())
            foreach (SpatialElement element in new FilteredElementCollector(document).OfClass(typeof(SpatialElement)))
            {
                if (_cancellation.IsCancellationRequested) return;
                try
                {
                    var room = element as Autodesk.Revit.DB.Architecture.Room;
                    var space = element as Autodesk.Revit.DB.Mechanical.Space;
                    if (room == null && space == null) continue;
                    if ((room != null ? room.Area : space!.Area) <= 0) continue;
                    var level = document.GetElement(element.LevelId) as Level;
                    if (level == null) continue;
                    double lower = element.get_Parameter(BuiltInParameter.ROOM_LOWER_OFFSET)?.AsDouble() ?? 0;
                    // Elevation can be survey-relative; geometry uses the project origin.
                    double basis = level.ProjectElevation + lower + placement.Origin.Z;
                    double height = room != null ? room.UnboundedHeight : space!.UnboundedHeight;
                    var data = new GameRoomData {
                        Key = instance + ":" + element.UniqueId, Name = element.Name,
                        Number = room != null ? room.Number : space!.Number,
                        Kind = room != null ? "room" : "space", LevelName = level.Name,
                        BaseElevation = basis, DeclaredTop = basis + height
                    };
                    var boundaries = element.GetBoundarySegments(options);
                    if (boundaries == null) continue;
                    foreach (var boundary in boundaries)
                    {
                        var points = new List<Point3D>();
                        foreach (var segment in boundary)
                        foreach (XYZ point in segment.GetCurve().Tessellate())
                        {
                            XYZ transformed = placement.OfPoint(point);
                            var p = new Point3D(transformed.X, transformed.Y, transformed.Z);
                            if (points.Count == 0 || (points[points.Count - 1] - p).Length > 1e-6) points.Add(p);
                        }
                        if (points.Count >= 3) data.Loops.Add(points);
                    }
                    if (data.Loops.Count > 0) collected.Add(data);
                }
                catch (Autodesk.Revit.Exceptions.InvalidOperationException) { }
            }
            foreach (var data in collected)
            {
                // Navigation envelope only; never alter the room's declared Revit height.
                double next = collected.Where(r => r.BaseElevation > data.BaseElevation + 1)
                    .Select(r => r.BaseElevation).DefaultIfEmpty(double.PositiveInfinity).Min();
                data.NavigationTop = Math.Min(next, Math.Max(data.DeclaredTop, data.BaseElevation + 13.12));
                _scene.Rooms.Add(data);
            }
        }

        public void OnLinkEnd(LinkNode node)
        {
            if (_documents.Count > 1)
                _documents.Pop();
            if (_transforms.Count > 1)
                _transforms.Pop();
        }

        public RenderNodeAction OnFaceBegin(FaceNode node) => RenderNodeAction.Proceed;
        public void OnFaceEnd(FaceNode node) { }

        public void OnMaterial(MaterialNode node)
        {
            Autodesk.Revit.DB.Color revitColor = node.Color;
            if (revitColor != null && revitColor.IsValid)
                _currentColor = Color.FromRgb(revitColor.Red, revitColor.Green, revitColor.Blue);
            else
                _currentColor = Color.FromRgb(190, 195, 202);

            try
            {
                _currentOpacity = Math.Max(0.08, Math.Min(1.0, 1.0 - node.Transparency));
            }
            catch
            {
                _currentOpacity = 1.0;
            }
        }

        public void OnPolymesh(PolymeshTopology polymesh)
        {
            IList<XYZ> points = polymesh.GetPoints();
            IList<PolymeshFacet> facets = polymesh.GetFacets();

            Transform transform = _transforms.Count > 0 ? _transforms.Peek() : Transform.Identity;
            bool preferred = _preferredWalkable.Count > 0 && _preferredWalkable.Peek();
            bool collidable = _collidable.Count == 0 || _collidable.Peek();
            GameDoorData? door = _doors.Count > 0 ? _doors.Peek() : null;
            GameElementData? elementData =
                _elements.Count > 0 ? _elements.Peek() : null;

            // Un polymesh Revit partage ses sommets entre plusieurs facettes.
            // Les ajouter une fois au lieu de trois fois par triangle réduit
            // couramment la mémoire et le transfert WPF de 50 à 70 %.
            var transformedPoints = new Point3D[points.Count];
            double minX = double.MaxValue;
            double minY = double.MaxValue;
            double minZ = double.MaxValue;
            double maxX = double.MinValue;
            double maxY = double.MinValue;
            double maxZ = double.MinValue;
            for (int pointIndex = 0; pointIndex < points.Count; pointIndex++)
            {
                Point3D point = ToPoint3D(transform.OfPoint(points[pointIndex]));
                transformedPoints[pointIndex] = point;
                minX = Math.Min(minX, point.X);
                minY = Math.Min(minY, point.Y);
                minZ = Math.Min(minZ, point.Z);
                maxX = Math.Max(maxX, point.X);
                maxY = Math.Max(maxY, point.Y);
                maxZ = Math.Max(maxZ, point.Z);
            }

            if (transformedPoints.Length == 0)
                return;
            elementData?.Include(transformedPoints);

            int chunkX = ToRenderChunk((minX + maxX) * 0.5);
            int chunkY = ToRenderChunk((minY + maxY) * 0.5);
            int chunkZ = ToRenderChunk((minZ + maxZ) * 0.5);
            double effectiveOpacity =
                elementData != null &&
                !string.IsNullOrWhiteSpace(elementData.SelectionTargetKey)
                    ? Math.Min(_currentOpacity, InsulationOpacity)
                    : _currentOpacity;
            bool transparent = effectiveOpacity < 0.995;
            GameMeshData mesh = door != null
                ? door.GetMesh(transparent)
                : GetCurrentMesh(chunkX, chunkY, chunkZ, transparent);
            int renderBaseIndex = mesh.Positions.Count;
            IList<XYZ> revitNormals = null;
            bool hasPointNormals = false;
            try
            {
                hasPointNormals =
                    polymesh.DistributionOfNormals == DistributionOfNormals.AtEachPoint &&
                    polymesh.NumberOfNormals == points.Count;
                if (hasPointNormals)
                    revitNormals = polymesh.GetNormals();
            }
            catch
            {
                hasPointNormals = false;
            }

            byte alpha = (byte)Math.Round(effectiveOpacity * 255.0);
            Color vertexColor = Color.FromArgb(
                alpha,
                _currentColor.R,
                _currentColor.G,
                _currentColor.B);
            foreach (Point3D point in transformedPoints)
            {
                mesh.Positions.Add(point);
                mesh.VertexColors.Add(vertexColor);
                mesh.ElementIndices.Add(elementData?.WebElementIndex ?? -1);
            }

            if (hasPointNormals && revitNormals != null)
            {
                for (int pointIndex = 0; pointIndex < revitNormals.Count; pointIndex++)
                {
                    XYZ transformedNormal = transform.OfVector(revitNormals[pointIndex]);
                    var normal = new Vector3D(
                        transformedNormal.X,
                        transformedNormal.Y,
                        transformedNormal.Z);
                    if (normal.LengthSquared < 1e-18)
                    {
                        mesh.HasCompleteNormals = false;
                        normal = new Vector3D(0, 0, 1);
                    }
                    else
                    {
                        normal.Normalize();
                    }
                    mesh.VertexNormals.Add(normal);
                }
            }
            else
            {
                mesh.HasCompleteNormals = false;
                for (int pointIndex = 0; pointIndex < transformedPoints.Length; pointIndex++)
                    mesh.VertexNormals.Add(new Vector3D(0, 0, 1));
            }

            for (int facetIndex = 0; facetIndex < facets.Count; facetIndex++)
            {
                PolymeshFacet facet = facets[facetIndex];
                Point3D a = transformedPoints[facet.V1];
                Point3D b = transformedPoints[facet.V2];
                Point3D c = transformedPoints[facet.V3];

                Vector3D faceNormal = Vector3D.CrossProduct(b - a, c - a);
                if (faceNormal.LengthSquared < 1e-18)
                    continue;
                faceNormal.Normalize();

                mesh.Indices.Add(renderBaseIndex + facet.V1);
                mesh.Indices.Add(renderBaseIndex + facet.V2);
                mesh.Indices.Add(renderBaseIndex + facet.V3);

                // Les portes restent intégralement visibles, mais leurs vantaux
                // et cadres ne ferment pas artificiellement les circulations.
                // L'ouverture découpée dans le mur reste donc franchissable.
                var selectionTriangle =
                    new GameTriangle(a, b, c, faceNormal, preferred)
                {
                    IsCollisionGeometry = collidable
                };
                elementData?.SelectionTriangles.Add(selectionTriangle);
                if (collidable)
                {
                    _scene.Triangles.Add(selectionTriangle);
                }
            }
        }

        public void OnCurve(CurveNode node) { }
        public void OnPolyline(PolylineNode node) { }
        public void OnRPC(RPCNode node) { }
        public void OnLight(LightNode node) { }

        private GameMeshData GetCurrentMesh(
            int chunkX,
            int chunkY,
            int chunkZ,
            bool transparent)
        {
            // Une seule géométrie par zone et par passe opaque/transparente.
            // Les couleurs exactes restent portées par les sommets : beaucoup
            // moins d'appels GPU, sans quantification des couleurs Revit.
            var key = (chunkX, chunkY, chunkZ, transparent);
            if (_renderBuckets.TryGetValue(key, out GameMeshData mesh))
                return mesh;

            mesh = new GameMeshData
            {
                IsTransparent = transparent
            };
            _renderBuckets.Add(key, mesh);
            _scene.Meshes.Add(mesh);
            return mesh;
        }

        private static int ToRenderChunk(double coordinate)
        {
            return (int)Math.Floor(coordinate / RenderChunkSize);
        }

        private static Point3D ToPoint3D(XYZ point)
        {
            return new Point3D(point.X, point.Y, point.Z);
        }

        private static string CreateElementKey(Document document, ElementId elementId)
        {
            string documentKey = document.PathName;
            if (string.IsNullOrWhiteSpace(documentKey))
                documentKey = document.Title;
            return documentKey + "|" + elementId.GetIdLongValue();
        }

        private static GameElementData CreateElementData(
            Document document,
            Element? element,
            string key)
        {
            var data = new GameElementData
            {
                Key = key,
                StableKey = SafeText(() => document.ProjectInformation.UniqueId) + "|" + SafeText(() => element?.UniqueId),
                ElementId = element?.Id.GetIdLongValue() ?? 0L,
                Name = SafeText(() => element?.Name),
                Category = SafeText(() => element?.Category?.Name),
                DocumentTitle = document.Title ?? string.Empty
            };

            if (element == null)
                return data;

            // A join or an attachment can trim a wall without changing its requested height.
            if (element is Wall wall)
            {
                double? LengthValue(BuiltInParameter key)
                {
                    try
                    {
                        var parameter = wall.get_Parameter(key);
                        return parameter != null && parameter.HasValue && parameter.StorageType == StorageType.Double
                            ? (double?)parameter.AsDouble() : null;
                    }
                    catch (Autodesk.Revit.Exceptions.InvalidOperationException) { return null; }
                }
                data.WallHeight = LengthValue(BuiltInParameter.WALL_USER_HEIGHT_PARAM);
                data.WallTopOffset = LengthValue(BuiltInParameter.WALL_TOP_OFFSET);
            }

            // Le calorifuge reste affiché, mais il n'a aucune utilité dans
            // la fiche fonctionnelle. Un clic sur son volume doit donc viser
            // directement la canalisation ou l'accessoire qu'il enveloppe.
            if (element is InsulationLiningBase insulation)
            {
                try
                {
                    ElementId hostId = insulation.HostElementId;
                    if (hostId != null && hostId != ElementId.InvalidElementId)
                        data.SelectionTargetKey = CreateElementKey(document, hostId);
                }
                catch { }
            }

            try
            {
                ElementId typeId = element.GetTypeId();
                if (typeId != ElementId.InvalidElementId)
                    data.TypeName = document.GetElement(typeId)?.Name ?? string.Empty;
            }
            catch { }

            try
            {
                ElementId levelId = element.LevelId;
                if (levelId != ElementId.InvalidElementId)
                    data.LevelName = document.GetElement(levelId)?.Name ?? string.Empty;
            }
            catch { }

            if (string.IsNullOrWhiteSpace(data.LevelName))
            {
                try
                {
                    Parameter levelParameter =
                        element.get_Parameter(BuiltInParameter.FAMILY_LEVEL_PARAM) ??
                        element.get_Parameter(BuiltInParameter.INSTANCE_REFERENCE_LEVEL_PARAM);
                    data.LevelName = levelParameter?.AsValueString() ?? string.Empty;
                }
                catch { }
            }

            AddWebProperty(data, "Catégorie", data.Category);
            AddWebProperty(data, "Type", data.TypeName);
            AddWebProperty(data, "Niveau", data.LevelName);
            foreach (Parameter parameter in element.Parameters)
            {
                string name = SafeText(() => parameter.Definition?.Name);
                if (!IsAllowedWebParameter(name))
                    continue;
                string value = SafeText(() => parameter.AsValueString());
                if (string.IsNullOrWhiteSpace(value))
                    value = SafeText(() => parameter.AsString());
                AddWebProperty(data, name, value);
            }

            return data;
        }

        private static void AddWebProperty(
            GameElementData data,
            string name,
            string value)
        {
            if (!string.IsNullOrWhiteSpace(name) && !string.IsNullOrWhiteSpace(value))
                data.WebProperties[name.Trim()] = value.Trim();
        }

        private static bool IsAllowedWebParameter(string name)
        {
            if (string.IsNullOrWhiteSpace(name))
                return false;
            string normalized = name.ToLowerInvariant();
            string[] allowed =
            {
                "diam", "débit", "debit", "flow", "pression", "pressure",
                "système", "system", "fabricant", "manufacturer", "matériau",
                "materiau", "material", "repère", "repere", "mark", "comment",
                "taille", "size", "classification"
            };
            return allowed.Any(candidate => normalized.Contains(candidate));
        }

        private static string SafeText(Func<string?> getter)
        {
            try { return getter() ?? string.Empty; }
            catch { return string.Empty; }
        }

        private static bool IsPreferredWalkableCategory(int categoryId)
        {
            return categoryId == (int)BuiltInCategory.OST_Floors
                || categoryId == (int)BuiltInCategory.OST_Stairs
                || categoryId == (int)BuiltInCategory.OST_StairsRuns
                || categoryId == (int)BuiltInCategory.OST_StairsLandings
                || categoryId == (int)BuiltInCategory.OST_Ramps
                || categoryId == (int)BuiltInCategory.OST_Topography
                || categoryId == (int)BuiltInCategory.OST_Toposolid
                || categoryId == (int)BuiltInCategory.OST_BuildingPad
                || categoryId == (int)BuiltInCategory.OST_Site;
        }
    }

    internal static class RevitGameSceneExporter
    {
        public static GameSceneData Export(Document document, View3D view, CancellationToken cancellation = default,
            Action<string> reportStage = null, bool detectMaintenance = false)
        {
            if (document == null) throw new ArgumentNullException(nameof(document));
            if (view == null) throw new ArgumentNullException(nameof(view));

            cancellation.ThrowIfCancellationRequested();
            reportStage?.Invoke(UiLanguage.T("Lecture de la géométrie de la vue 3D…", "Reading the geometry of the 3D view…"));
            var context = new RevitGameExportContext(document, cancellation);
            using (var exporter = new CustomExporter(document, context))
            {
                exporter.IncludeGeometricObjects = false;
                exporter.ShouldStopOnError = false;
                try { exporter.Export(view); }
                catch (Exception) when (cancellation.IsCancellationRequested)
                {
                    throw new OperationCanceledException(cancellation);
                }
            }

            cancellation.ThrowIfCancellationRequested();
            reportStage?.Invoke(UiLanguage.T("Analyse des réseaux et des propriétés…", "Analyzing systems and properties…"));
            GameSceneData scene = context.Scene;
            scene.ViewName = view.Name;
            if (detectMaintenance) DetectMaintenanceSheets(document, scene, cancellation, reportStage);

            // Les connecteurs Revit doivent être lus tant que la commande est
            // encore sur le thread Revit. La fenêtre WPF ne recevra ensuite que
            // le graphe immuable et les états de simulation temporaires.
            try
            {
                GameRuntimeDiagnostics.Write("Extraction MEP - début");
                scene.MepGraph = RevitGameMepExtractor.Extract(document, scene, cancellation);
                GameRuntimeDiagnostics.Write(
                    "Extraction MEP terminée : " +
                    scene.MepGraph.Elements.Count + " élément(s), " +
                    scene.MepGraph.Connectors.Count + " connecteur(s), " +
                    scene.MepGraph.Connections.Count + " liaison(s)");
            }
            catch (OperationCanceledException) { throw; }
            catch (Exception exception)
            {
                // Le mode MEP enrichit la maquette jouable, mais une famille
                // incompatible avec une version de Revit ne doit jamais bloquer
                // l'ouverture de la scène principale.
                GameRuntimeDiagnostics.Write("Extraction MEP interrompue", exception);
                scene.MepGraph = new GameMepGraphData
                {
                    ExtractionError = exception.Message,
                    DocumentTitle = SafeDocumentTitle(document)
                };
            }

            // La persistance est une fonction annexe. Une incompatibilité de
            // stockage ne doit surtout pas remplacer un graphe MEP valide par
            // un graphe vide, notamment lors du passage de Revit 2023 à 2024.
            if (scene.MepGraph.HasData)
            {
                try
                {
                    GameMepScenarioRestoreResult restore =
                        GameMepScenarioStore.Restore(scene.MepGraph);
                    GameRuntimeDiagnostics.Write(
                        "Scénario MEP restauré : " +
                        restore.RestoredSources + " source(s), " +
                        restore.RestoredValves + " vanne(s), " +
                        restore.SkippedEntries + " entrée(s) ignorée(s)");
                }
                catch (Exception exception)
                {
                    scene.MepGraph.ScenarioPersistenceError = exception.Message;
                    GameRuntimeDiagnostics.Write(
                        "Restauration MEP ignorée, graphe conservé",
                        exception);
                }
            }

            cancellation.ThrowIfCancellationRequested();
            reportStage?.Invoke(UiLanguage.T("Préparation des zones 3D pour le web…", "Preparing 3D zones for the web…"));
            ViewOrientation3D orientation = view.GetOrientation();
            XYZ eye = orientation.EyePosition;
            XYZ forward = orientation.ForwardDirection;
            scene.NormalizeCoordinates(
                new Point3D(eye.X, eye.Y, eye.Z),
                new Vector3D(forward.X, forward.Y, forward.Z));
            cancellation.ThrowIfCancellationRequested();
            GameMepWebPackage.PrepareStaticAssets(scene, cancellation, reportTileCount: count =>
            {
                if (reportStage != null && (count == 1 || count % 8 == 0))
                    reportStage(string.Format(UiLanguage.T("Compression web · {0} zones préparées", "Web compression · {0} zones ready"), count));
            });
            cancellation.ThrowIfCancellationRequested();

            return scene;
        }

        /// <summary>
        /// Publication web : vannes et filtres du modèle principal sans fiche enregistrée reçoivent
        /// la fiche de la détection automatique (ou de la correction mémorisée pour leur géométrie).
        /// Coordonnées du modèle, avant le recentrage de la scène. Les maquettes liées gardent
        /// seulement leurs fiches enregistrées.
        /// </summary>
        private static void DetectMaintenanceSheets(Document document, GameSceneData scene, CancellationToken cancellation, Action<string> reportStage)
        {
            string documentKey = string.IsNullOrWhiteSpace(document.PathName) ? document.Title : document.PathName;
            var pending = scene.Elements.Where(element => element.Maintenance == null && element.Key.StartsWith(documentKey + "|", StringComparison.Ordinal)).ToList();
            if (pending.Count == 0) return;
            try
            {
                var outcome = global::BIMaestro.MepBooster.MaintenanceAutoSheets.Detect(document, pending.Select(element => element.ElementId), cancellation,
                    (index, count, name) => reportStage?.Invoke(string.Format(UiLanguage.T("Détection des vannes et filtres · géométrie {0} sur {1} : {2}",
                        "Detecting valves and filters · geometry {0} of {1}: {2}"), index, count, name)),
                    scanned => reportStage?.Invoke(string.Format(UiLanguage.T("Repérage des vannes et filtres · élément {0} sur {1}",
                        "Finding valves and filters · element {0} of {1}"), scanned, pending.Count)));
                foreach (var element in pending)
                    if (outcome.Sheets.TryGetValue(element.ElementId, out var sheet)) element.Maintenance = sheet;
                GameRuntimeDiagnostics.Write("Fiches maintenance détectées : " + outcome.Sheets.Count + " élément(s), "
                    + outcome.DetectedTypes + " géométrie(s) sur " + outcome.Types + ", " + outcome.FailedTypes + " échec(s)");
            }
            catch (OperationCanceledException) { throw; }
            catch (Exception exception)
            {
                // La détection enrichit la publication ; elle ne doit jamais l'empêcher.
                GameRuntimeDiagnostics.Write("Détection des fiches maintenance interrompue", exception);
            }
        }

        private static string SafeDocumentTitle(Document document)
        {
            try { return document.Title ?? string.Empty; }
            catch { return string.Empty; }
        }
    }
}
