using System;
using System.Drawing;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using System.Windows.Forms;

namespace BIMaestro.VideoGames
{
    internal sealed class WebStorageSummary
    {
        public long UsedBytes { get; set; }
        public long LimitBytes { get; set; }
        public long RemainingBytes => Math.Max(0L, LimitBytes - UsedBytes);
        public double RemainingFraction => LimitBytes > 0 ? RemainingBytes / (double)LimitBytes : 0;
        public string LimitGigabytes => (LimitBytes / 1_000_000_000m).ToString("0.###");
        public WebPublication[] Items { get; set; }
    }

    internal sealed class WebPublication
    {
        public string Id { get; set; }
        public string Name { get; set; }
        public long Bytes { get; set; }
        public int Days { get; set; }
        public bool Busy { get; set; }
    }

    internal sealed class WebStorageWindow : Form
    {
        internal sealed class Owner : IWin32Window
        {
            public IntPtr Handle { get; }
            public Owner(IntPtr handle) => Handle = handle;
        }

        private readonly Func<Task<string>> authenticate;
        private readonly Label usage = new Label { Dock = DockStyle.Fill, TextAlign = ContentAlignment.MiddleLeft };
        private readonly ProgressBar bar = new ProgressBar { Dock = DockStyle.Fill, Maximum = 1000 };
        private readonly ListView list = new ListView { View = View.Details, CheckBoxes = true,
            FullRowSelect = true, Dock = DockStyle.Fill, HideSelection = false };
        private readonly ComboBox mode = new ComboBox { DropDownStyle = ComboBoxStyle.DropDownList, Width = 310 };
        private readonly Button clean = new Button { Text = "Nettoyer les maquettes", AutoSize = true, Enabled = false };
        private readonly Button reload = new Button { Text = "Actualiser", AutoSize = true };
        private bool working;

        public WebStorageWindow(Func<Task<string>> authenticate)
        {
            this.authenticate = authenticate;
            Text = "Mes maquettes WEB — Revit et Navisworks";
            StartPosition = FormStartPosition.CenterParent;
            Font = new Font("Segoe UI", 10);
            MinimumSize = new Size(770, 390);
            ClientSize = new Size(810, 460);
            var layout = new TableLayoutPanel { Dock = DockStyle.Fill, Padding = new Padding(16), ColumnCount = 1, RowCount = 4 };
            foreach (int height in new[] { 40, 24 }) layout.RowStyles.Add(new RowStyle(SizeType.Absolute, height));
            layout.RowStyles.Add(new RowStyle(SizeType.Percent, 100));
            layout.RowStyles.Add(new RowStyle(SizeType.AutoSize));
            list.Columns.Add("Maquette à sélectionner", 340);
            list.Columns.Add("Stockage utilisé", 150);
            list.Columns.Add("Expiration du partage", 220);
            mode.Items.AddRange(new object[] { "Maquette 3D uniquement", "Annotations et réservations uniquement", "Suppression complète" });
            mode.SelectedIndex = 0;
            var actions = new FlowLayoutPanel { Dock = DockStyle.Fill, AutoSize = true };
            actions.Controls.AddRange(new Control[] { mode, clean, reload });
            foreach (Control control in new Control[] { usage, bar, list, actions }) layout.Controls.Add(control);
            Controls.Add(layout);
            list.ItemCheck += (_, e) => { if (((WebPublication)list.Items[e.Index].Tag).Busy) e.NewValue = CheckState.Unchecked; };
            list.ItemChecked += (_, __) => clean.Enabled = !working && list.CheckedItems.Count > 0;
            Shown += async (_, __) => await UpdateStorageAsync();
            reload.Click += async (_, __) => await UpdateStorageAsync();
            clean.Click += async (_, __) => await UpdateStorageAsync(true);
            FormClosing += (_, e) => e.Cancel = working && e.CloseReason == CloseReason.UserClosing;
        }

        private static string SizeText(long bytes) => bytes > 0 && bytes < 100000 ? "< 0,1 Mo"
            : $"{bytes / (double)GameMepPublishClient.Megabyte:N1} Mo";

        private async Task UpdateStorageAsync(bool delete = false)
        {
            if (working) return;
            var selected = list.CheckedItems.Cast<ListViewItem>().Select(i => (WebPublication)i.Tag).ToArray();
            int choice = mode.SelectedIndex;
            string scope = new[] { "model", "data", "both" }[choice];
            if (delete)
            {
                if (selected.Length == 0) return;
                string effect = new[] {
                    "Supprimer la 3D et désactiver les liens en conservant les annotations et réservations ?",
                    "Supprimer les annotations, réservations et lots en conservant la 3D et ses liens ? Le quota 3D restera inchangé.",
                    "Supprimer la 3D, les annotations, les réservations et toutes les données associées et désactiver les liens ?"
                }[choice];
                string names = string.Join(Environment.NewLine, selected.Take(10).Select(x => x.Name + " · " + x.Id.Substring(0, 8)));
                if (selected.Length > 10) names += $"\n… et {selected.Length - 10} autres";
                if (MessageBox.Show(this, $"{effect}\n\n{names}\n\nOpération définitive.",
                    $"{selected.Length} maquette(s)", MessageBoxButtons.YesNo, MessageBoxIcon.Warning,
                    MessageBoxDefaultButton.Button2) != DialogResult.Yes) return;
            }
            working = true;
            reload.Enabled = clean.Enabled = mode.Enabled = list.Enabled = false;
            list.Items.Clear();
            usage.Text = "Chargement du stockage…";
            bar.Value = 0;
            int done = 0;
            try
            {
                string jwt = await authenticate();
                if (string.IsNullOrWhiteSpace(jwt)) throw new InvalidOperationException("Licence indisponible.");
                var client = new GameMepPublishClient(() => jwt);
                if (delete)
                {
                    foreach (var item in selected)
                    {
                        usage.Text = "Suppression en cours · " + item.Name;
                        try { await client.DeletePublicationAsync(item.Id, scope, CancellationToken.None); done++; }
                        catch (Exception ex)
                        {
                            MessageBox.Show(this, $"Nettoyage interrompu sur {item.Name} après {done} suppression(s).\n{ex.Message}", Text);
                            break;
                        }
                    }
                }
                usage.Text = "Actualisation…";
                var summary = await client.ListStorageAsync();
                bar.Value = summary.LimitBytes > 0 ? (int)Math.Min(1000, 1000d * summary.UsedBytes / summary.LimitBytes) : 1000;
                usage.Text = $"Stockage utilisé    {SizeText(summary.UsedBytes)} / {summary.LimitGigabytes} Go     ·     {summary.Items.Length} maquette(s)";
                if (done > 0) usage.Text += $"     ·     {done} suppression(s) effectuée(s)";
                foreach (var item in summary.Items.OrderByDescending(x => x.Bytes))
                {
                    var row = new ListViewItem(item.Name + " · " + item.Id.Substring(0, 8)) { Tag = item };
                    row.SubItems.Add(SizeText(item.Bytes));
                    row.SubItems.Add(item.Busy ? "Transfert en cours" : item.Days == 0 ? "Aucune 3D active" :
                        item.Days == 1 ? "Dans moins de 24 h" : $"Dans {item.Days} jours");
                    list.Items.Add(row);
                }
            }
            catch (Exception ex)
            {
                usage.Text = $"Stockage indisponible · {done} suppression(s) confirmée(s). Cliquez sur Actualiser.";
                MessageBox.Show(this, ex.Message, Text, MessageBoxButtons.OK, MessageBoxIcon.Warning);
            }
            finally
            {
                working = false;
                reload.Enabled = mode.Enabled = list.Enabled = true;
            }
        }
    }
}
