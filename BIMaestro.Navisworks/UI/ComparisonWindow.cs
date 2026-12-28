using System;
using System.Drawing;
using System.IO;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using System.Windows.Forms;
using System.Windows.Interop;
using Autodesk.Navisworks.Api;
using BIMaestro.Navisworks.Services;
using BIMaestro.VideoGames;

namespace BIMaestro.Navisworks.UI
{
    internal sealed class ComparisonWindow : Form
    {
        private readonly Document document;
        private readonly Model[] models;
        private readonly ComboBox current = Picker(), previous = Picker();
        private readonly Button save = new Button { Text = "Enregistrer comme référence…" };
        private readonly Button compare = new Button { Text = "Comparer en 3D" };
        private readonly Button close = new Button { Text = "Fermer" };
        private readonly Label status = new Label { AutoSize = true, Dock = DockStyle.Top, Padding = new Padding(2, 8, 2, 6) };
        private readonly ProgressBar busy = new ProgressBar { Dock = DockStyle.Top, Height = 5, Style = ProgressBarStyle.Marquee, Visible = false };
        private const string Filter = "Référence BIMaestro (*.bimcompare)|*.bimcompare";
        private CancellationTokenSource operation;
        private static ComboBox Picker() => new ComboBox { DropDownStyle = ComboBoxStyle.DropDownList, Dock = DockStyle.Top };
        private static Label Caption(string text) => new Label { Text = text, AutoSize = true, Dock = DockStyle.Top,
            Padding = new Padding(2,10,2,3), ForeColor = WindowStyle.Muted };

        internal ComparisonWindow(Document doc)
        {
            document = doc;
            models = doc.Models.ToArray();
            Text = "BIMaestro — Comparer en 3D";
            var frame = WindowStyle.Frame(this, "Comparer en 3D",
                "Deux versions d’un même modèle   ·   Analyse locale des objets visibles", new Size(635,490), new Size(500,435));
            previous.Items.Add("Ouvrir une référence enregistrée…");
            for (int i = 0; i < models.Length; i++)
            {
                var name = Path.GetFileName(models[i].FileName);
                if (string.IsNullOrEmpty(name)) name = Path.GetFileName(doc.FileName);
                string label = models.Length > 1 ? $"{i+1}   ·   {name}" : name;
                current.Items.Add(label);
                previous.Items.Add(label);
            }
            current.SelectedIndex = models.Length - 1;
            previous.SelectedIndex = 0;
            previous.Enabled = models.Length > 1;
            WindowStyle.Add(frame, Caption("Après   ·   Modèle ouvert"));
            WindowStyle.Add(frame, current);
            WindowStyle.Style(save);
            WindowStyle.Add(frame, WindowStyle.Row(save));
            WindowStyle.Add(frame, Caption("Avant   ·   Référence ou autre modèle chargé"));
            WindowStyle.Add(frame, previous);
            WindowStyle.Add(frame, Caption("Premier essai ? Enregistre l’ancienne version comme référence, puis ouvre la nouvelle et clique sur Comparer en 3D. Si les deux modèles sont chargés, sélectionne-les ci-dessus."));
            WindowStyle.Add(frame, status, true);
            WindowStyle.Add(frame, busy);
            status.Text = "Volumes simplifiés   ·   Seuil de 5 mm   ·   Aucune publication";
            WindowStyle.Style(compare, true); WindowStyle.Style(close);
            WindowStyle.Add(frame, WindowStyle.Row(compare, close));
            save.Click += async (_, __) => await Run(true);
            compare.Click += async (_, __) => await Run(false);
            close.Click += (_, __) => Close();
            FormClosing += (_, e) => { if (operation != null) { operation.Cancel(); e.Cancel = true; status.Text = "Annulation…"; } };
            CancelButton = close;
            AcceptButton = compare;
        }

        private async Task Run(bool saving)
        {
            if (operation != null) return;
            int index = current.SelectedIndex, old = previous.SelectedIndex - 1;
            if (!saving && index == old) { status.Text = "Choisis deux versions différentes."; return; }
            string file = null;
            if (saving)
            {
                using var dialog = new SaveFileDialog { Filter = Filter, AddExtension = true, DefaultExt = "bimcompare",
                    FileName = Path.GetFileNameWithoutExtension(current.Text) + "-" + DateTime.Now.ToString("yyyyMMdd-HHmm") };
                if (dialog.ShowDialog(this) != DialogResult.OK) return;
                file = dialog.FileName;
                if (!file.EndsWith(".bimcompare", StringComparison.OrdinalIgnoreCase))
                { status.Text = "Utilise l’extension .bimcompare."; return; }
            }
            else if (old < 0)
            {
                using var dialog = new OpenFileDialog { Filter = Filter, Title = "Avant · Choisir la référence" };
                if (dialog.ShowDialog(this) != DialogResult.OK) return;
                file = dialog.FileName;
            }
            operation = new CancellationTokenSource();
            var token = operation.Token;
            current.Enabled = previous.Enabled = save.Enabled = compare.Enabled = false;
            busy.Visible = true;
            close.Text = "Annuler";
            try
            {
                void Progress(string text) => status.Text = text;
                Progress("Lecture des objets visibles…");
                await Task.Yield();
                var after = await ComparisonSnapshot.Capture(document, models[index], current.Text, Progress, token);
                if (saving)
                {
                    Progress("Compression de la référence…");
                    await Task.Run(() => after.Save(file, token), token);
                    status.Text = $"Référence enregistrée   ·   {after.Items.Length:N0} objets   ·   {Path.GetFileName(file)}";
                    return;
                }
                Progress("Lecture de la référence…");
                var before = old < 0 ? await Task.Run(() => ComparisonSnapshot.Load(file), token)
                    : await ComparisonSnapshot.Capture(document, models[old], previous.Text, Progress, token);
                Progress("Rapprochement des identifiants…");
                var report = await Task.Run(() => ComparisonSnapshot.Compare(before, after, token), token);
                token.ThrowIfCancellationRequested();
                busy.Visible = false;
                status.Text = $"{report.Matched:N0} correspondances   ·   {report.Rows.Count(r => r.Review):N0} à vérifier";
                if (report.Matched == 0)
                {
                    status.Text = "Aucun identifiant unique commun. Vérifie les versions, les filtres et les identifiants de l’export.";
                    return;
                }
                if (report.Matched * 5 < report.Rows.Count && MessageBox.Show(this,
                    "Peu d’identifiants communs. Vérifie les sources et la visibilité. Afficher quand même les écarts apparents ?",
                    Text, MessageBoxButtons.YesNo, MessageBoxIcon.Warning, MessageBoxDefaultButton.Button2) != DialogResult.Yes) return;
                var viewer = new MepComparisonWindow(report, before.Title, after.Title, owner =>
                    MepComparisonTable.Show(before.Title, after.Title, "BIMaestro-Navisworks.csv", report, owner));
                new WindowInteropHelper(viewer).Owner = Handle;
                viewer.ShowDialog();
            }
            catch (OperationCanceledException) { status.Text = "Comparaison annulée."; }
            catch (Exception ex) { status.Text = "Opération interrompue."; MessageBox.Show(this, ex.Message, Text, MessageBoxButtons.OK, MessageBoxIcon.Warning); }
            finally
            {
                operation.Dispose(); operation = null;
                close.Text = "Fermer"; busy.Visible = false;
                current.Enabled = save.Enabled = compare.Enabled = true;
                previous.Enabled = models.Length > 1;
            }
        }
    }
}
