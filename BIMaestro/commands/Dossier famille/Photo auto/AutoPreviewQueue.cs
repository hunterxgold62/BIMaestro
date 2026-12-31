using System;
using System.Collections.Generic;
using System.Linq;

namespace Famille
{
    // Une file par session. Les chemins absolus proviennent du scanner et des cartes.
    internal sealed class AutoPreviewQueue
    {
        private readonly object _gate = new();
        private readonly LinkedList<string> _pending = new();
        // Un nœud détaché marque un chemin déjà pris, même si le scanner le retrouve ensuite.
        private readonly Dictionary<string, LinkedListNode<string>> _nodes = new(StringComparer.OrdinalIgnoreCase);
        private string[] _visible = Array.Empty<string>();

        internal int Count
        {
            get { lock (_gate) return _pending.Count; }
        }

        internal void SetVisible(IEnumerable<string> paths)
        {
            // Le défilement ne parcourt que les cartes à l'écran. Ne jamais appeler
            // l'énumérateur de l'interface en tenant le verrou de la file.
            var snapshot = paths?.Where(path => !string.IsNullOrWhiteSpace(path)).ToArray()
                           ?? Array.Empty<string>();
            lock (_gate) _visible = snapshot;
        }

        internal bool Enqueue(string fullPath)
        {
            if (string.IsNullOrWhiteSpace(fullPath)) return false;
            lock (_gate)
            {
                if (_nodes.ContainsKey(fullPath)) return false;
                _nodes.Add(fullPath, _pending.AddLast(fullPath));
                return true;
            }
        }

        // Le second navigateur peut vérifier les aperçus du dossier partagé
        // sans garder le verrou pendant les accès réseau.
        internal string[] VisiblePending()
        {
            lock (_gate)
            {
                var result = new List<string>();
                foreach (var path in _visible)
                    if (_nodes.TryGetValue(path, out var node) && node.List != null)
                        result.Add(node.Value);
                return result.Distinct(StringComparer.OrdinalIgnoreCase).ToArray();
            }
        }

        internal bool RemovePending(string fullPath)
        {
            if (string.IsNullOrWhiteSpace(fullPath)) return false;
            lock (_gate)
            {
                if (!_nodes.TryGetValue(fullPath, out var node) || node.List == null) return false;
                _pending.Remove(node);
                return true;
            }
        }

        // Seul le consommateur peut rendre une prise avant son envoi à Revit.
        // La prochaine prise tiendra compte du défilement pendant la pause.
        internal bool ReturnPending(string fullPath)
        {
            if (string.IsNullOrWhiteSpace(fullPath)) return false;
            lock (_gate)
            {
                if (!_nodes.TryGetValue(fullPath, out var node) || node.List != null) return false;
                _pending.AddFirst(node);
                return true;
            }
        }

        internal bool TryTake(out string fullPath)
        {
            lock (_gate)
            {
                var next = _pending.First;
                if (next == null)
                {
                    fullPath = null;
                    return false;
                }

                // Le choix est fait au dernier moment. Les cartes sorties de l'écran
                // reprennent leur rang initial sans réordonner toute la bibliothèque.
                foreach (var path in _visible)
                {
                    if (!_nodes.TryGetValue(path, out var node) || node.List == null) continue;
                    next = node;
                    break;
                }

                fullPath = next.Value;
                _pending.Remove(next);
                return true;
            }
        }
    }
}
