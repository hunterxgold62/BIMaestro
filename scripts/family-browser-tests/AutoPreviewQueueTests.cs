using Famille;
using System;
using System.Collections.Concurrent;
using System.IO;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;

internal static class AutoPreviewQueueTests
{
    internal static void Run(string root, Action<bool, string> check)
    {
        string a = Path.Combine(root, "A.rfa");
        string b = Path.Combine(root, "B.rfa");
        string c = Path.Combine(root, "Caisson.rfa");
        string d = Path.Combine(root, "Sous-dossier", "Caisson.rfa");
        var queue = new AutoPreviewQueue();
        check(!queue.Enqueue(null) && !queue.Enqueue(" "), "Ignorer les chemins vides");
        var cards = new[] { null, c.ToUpperInvariant(), c, b };
        queue.SetVisible(cards);
        cards[1] = a;
        check(!queue.TryTake(out var path) && path == null, "Une carte visible ne suffit pas à autoriser un rendu");
        check(queue.Enqueue(a) && queue.Enqueue(b) && queue.Enqueue(c) && queue.Enqueue(d),
            "Découverte progressive de quatre chemins, dont deux homonymes");
        check(!queue.Enqueue(c.ToUpperInvariant()) && queue.Count == 4, "Dédupliquer le scanner et les cartes");
        check(queue.TryTake(out path) && path == c, "Priorité à la première carte visible, en conservant la casse du chemin source");
        check(!queue.Enqueue(c.ToLowerInvariant()) && queue.Count == 3, "Une famille déjà prise ne revient pas dans la file");
        queue.SetVisible(new[] { c, d });
        check(queue.TryTake(out path) && path == d, "Un défilement modifie le prochain rendu, même après une prise");
        check(queue.TryTake(out path) && path == a, "Retour de la carte masquée à son rang initial");
        check(queue.TryTake(out path) && path == b && queue.Count == 0, "Aucune famille perdue");
        queue = new AutoPreviewQueue();
        queue.Enqueue(a);
        queue.Enqueue(b);
        queue.SetVisible(new[] { b });
        queue.SetVisible(Array.Empty<string>());
        check(queue.TryTake(out path) && path == a, "Un écran vide reprend l’ordre de découverte");
        queue.SetVisible(new[] { d, c });
        queue.Enqueue(c);
        check(queue.TryTake(out path) && path == c, "Une carte en attente d’évaluation n’empêche pas les autres rendus");
        queue.Enqueue(d);
        check(queue.TryTake(out path) && path == d, "Une famille ajoutée pendant le lot conserve sa priorité visible");

        queue = new AutoPreviewQueue();
        queue.Enqueue(a);
        queue.Enqueue(b);
        queue.Enqueue(c);
        check(!queue.ReturnPending(null) && !queue.ReturnPending(d) && !queue.ReturnPending(a),
            "Seule une famille déjà prise peut être remise en attente");
        queue.SetVisible(new[] { b });
        check(queue.TryTake(out path) && path == b, "Prise de la carte visible avant la pause");
        check(queue.ReturnPending(path.ToUpperInvariant()) && queue.Count == 3,
            "Pause avant envoi du rendu à Revit");
        check(!queue.ReturnPending(b) && !queue.Enqueue(b) && queue.Count == 3,
            "La pause et le scanner ne dupliquent pas une demande");
        queue.SetVisible(new[] { c });
        check(queue.TryTake(out path) && path == c, "Après la pause, priorité à la nouvelle carte visible");
        check(queue.TryTake(out path) && path == b, "L’ancienne carte reprend en tête du FIFO avec sa casse initiale");
        check(queue.TryTake(out path) && path == a && queue.Count == 0,
            "La reprise conserve toutes les autres demandes");

        queue = new AutoPreviewQueue();
        queue.Enqueue(a);
        queue.Enqueue(b);
        queue.Enqueue(c);
        queue.SetVisible(new[] { b.ToUpperInvariant(), c, b, d });
        var snapshot = queue.VisiblePending();
        check(snapshot.SequenceEqual(new[] { b, c }), "Le second navigateur ne vérifie que les visibles en attente");
        check(queue.RemovePending(b.ToLowerInvariant()) && queue.Count == 2 && !queue.Enqueue(b),
            "Un aperçu publié par un autre navigateur est retiré une seule fois");
        check(!queue.RemovePending(b) && !queue.RemovePending(d) && !queue.RemovePending(null),
            "Ignorer les chemins inconnus ou déjà servis");
        check(snapshot.Length == 2 && queue.VisiblePending().SequenceEqual(new[] { c }),
            "Les instantanés ne changent pas après leur lecture");
        check(queue.TryTake(out path) && path == c && queue.VisiblePending().Length == 0,
            "Une famille déjà prise ne figure plus dans les visibles en attente");
        check(queue.TryTake(out path) && path == a && queue.Count == 0,
            "Le traitement partagé conserve les familles hors écran");

        // Des demandes concurrentes du scanner et de l'interface sont intercalées
        // avec des prises concurrentes. L'assertion ne dépend pas de l'ordonnancement.
        queue = new AutoPreviewQueue();
        var paths = Enumerable.Range(0, 256).Select(i => Path.Combine(root, $"Essai {i}.rfa")).ToArray();
        int accepted = 0;
        var taken = new ConcurrentBag<string>();
        Parallel.For(0, paths.Length * 4, i =>
        {
            string item = paths[i % paths.Length];
            if (i % 3 == 0) queue.SetVisible(new[] { item });
            if (queue.Enqueue(i < paths.Length ? item : item.ToUpperInvariant()))
                Interlocked.Increment(ref accepted);
            if (i % 2 == 0 && queue.TryTake(out var next)) taken.Add(next);
        });
        while (queue.TryTake(out path)) taken.Add(path);
        check(accepted == paths.Length && taken.Count == paths.Length && queue.Count == 0,
            "Chaque famille est acceptée et prise une seule fois malgré les accès concurrents");
        check(!paths.Except(taken, StringComparer.OrdinalIgnoreCase).Any(), "Le lot concurrent a traité toutes les familles");
    }
}
