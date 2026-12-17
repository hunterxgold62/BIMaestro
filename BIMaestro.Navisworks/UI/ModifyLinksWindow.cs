using System;
using System.Drawing;
using System.Collections.Generic;
using System.Linq;
using System.Windows.Forms;
using BIMaestro.Navisworks.Services;

namespace BIMaestro.Navisworks.UI
{
    internal sealed class ModifyLinksWindow : Form
    {
        private readonly LinkService service;
        private readonly DataGridView grid = new DataGridView();
        private readonly Button replace = new Button();
        private readonly Button apply = new Button();
        private readonly Button reset = new Button();
        private List<ModelReference> references;
        private bool busy;

        public ModifyLinksWindow(LinkService service)
        {
            this.service = service;
            Text = "BIMaestro — Modifier les liens";
            var layout = WindowStyle.Frame(this, "Modifier les liens",
                "Choisissez un fichier de remplacement pour chaque lien à modifier. Une sauvegarde sera créée avant le rechargement du NWF.\r\n" +
                "Après réouverture, vérifiez les liens puis enregistrez avec Ctrl+S.",
                new Size(1160, 480), new Size(920, 340));
            WindowStyle.Grid(grid);
            grid.Dock = DockStyle.Fill;
            grid.ReadOnly = true;
            grid.AllowUserToAddRows = false;
            grid.AllowUserToDeleteRows = false;
            grid.AutoGenerateColumns = false;
            grid.MultiSelect = false;
            grid.SelectionMode = DataGridViewSelectionMode.FullRowSelect;
            grid.RowHeadersVisible = false;
            grid.Columns.Add(new DataGridViewTextBoxColumn { HeaderText = "Fichier", DataPropertyName = "File", Width = 190 });
            grid.Columns.Add(new DataGridViewTextBoxColumn { HeaderText = "Chemin actuel", DataPropertyName = "Path", AutoSizeMode = DataGridViewAutoSizeColumnMode.Fill });
            grid.Columns.Add(new DataGridViewTextBoxColumn { HeaderText = "Nouveau chemin préparé", DataPropertyName = "ReplacementPath", AutoSizeMode = DataGridViewAutoSizeColumnMode.Fill });
            grid.Columns.Add(new DataGridViewTextBoxColumn { HeaderText = "État", DataPropertyName = "Status", Width = 140 });
            grid.SelectionChanged += (s, e) => UpdateButtons();
            WindowStyle.Add(layout, grid, true);
            var actions = new FlowLayoutPanel { Dock = DockStyle.Top, AutoSize = true, FlowDirection = FlowDirection.RightToLeft, Padding = new Padding(0, 8, 0, 0) };
            var close = new Button { Text = "Fermer", AutoSize = true, DialogResult = DialogResult.Cancel };
            replace.Text = "Choisir le nouveau fichier…";
            replace.AutoSize = true;
            replace.Click += ReplaceClick;
            actions.Controls.Add(close);
            apply.Text = "Appliquer et recharger le NWF";
            apply.AutoSize = true;
            apply.Click += ApplyClick;
            actions.Controls.Add(apply);
            reset.Text = "Annuler ce changement";
            reset.AutoSize = true;
            reset.Click += (s, e) =>
            {
                var selected = grid.CurrentRow?.DataBoundItem as ModelReference;
                if (selected != null) selected.ReplacementPath = null;
                grid.Refresh();
                UpdateButtons();
            };
            actions.Controls.Add(reset);
            actions.Controls.Add(replace);
            WindowStyle.Style(close);
            WindowStyle.Style(apply, true);
            WindowStyle.Style(replace);
            WindowStyle.Style(reset);
            grid.Columns[2].DefaultCellStyle.ForeColor = WindowStyle.Accent;
            WindowStyle.Add(layout, actions);
            CancelButton = close;
            FormClosing += (s, e) =>
            {
                if (busy) { e.Cancel = true; return; }
                if (references != null && references.Any(r => !string.IsNullOrWhiteSpace(r.ReplacementPath)))
                    e.Cancel = MessageBox.Show(this, "Fermer et abandonner les changements préparés ?", Text,
                        MessageBoxButtons.YesNo, MessageBoxIcon.Question) != DialogResult.Yes;
            };
            Reload();
        }

        protected override void OnLoad(EventArgs e)
        {
            base.OnLoad(e);
            FitFileRows();
        }

        private void FitFileRows()
        {
            if (WindowState != FormWindowState.Normal) return;
            PerformLayout();
            grid.Parent.PerformLayout();
            var area = Screen.FromControl(this).WorkingArea;
            int rows = grid.Rows.GetRowsHeight(DataGridViewElementStates.Visible);
            int content = grid.ColumnHeadersHeight + Math.Max(rows, grid.RowTemplate.Height);
            int target = Height - grid.ClientSize.Height + content;
            int available = area.Height - 2 * SystemInformation.CaptionHeight;
            int height = Math.Max(MinimumSize.Height, Math.Min(target, available));
            int top = Top + (Height - height) / 2;
            SetBounds(Left, Math.Max(area.Top, Math.Min(top, area.Bottom - height)), Width, height);
        }

        private void Reload()
        {
            references = service.GetReferences();
            grid.DataSource = references;
            if (Visible) FitFileRows();
            UpdateButtons();
        }

        private void UpdateButtons()
        {
            var selected = grid.CurrentRow?.DataBoundItem as ModelReference;
            replace.Enabled = !busy && selected?.AbsolutePath != null;
            reset.Enabled = !busy && !string.IsNullOrWhiteSpace(selected?.ReplacementPath);
            apply.Enabled = !busy && references != null && references.Any(r => !string.IsNullOrWhiteSpace(r.ReplacementPath));
        }

        private void ApplyClick(object sender, EventArgs e)
        {
            if (busy || references == null) return;
            var count = references.Count(r => !string.IsNullOrWhiteSpace(r.ReplacementPath));
            if (count == 0) return;
            if (MessageBox.Show(this,
                "Appliquer " + count + " changement(s) de chemin ?\r\n\r\n" +
                "Le NWF sera enregistré automatiquement (y compris les changements de liens précédents), puis rouvert. " +
                "Deux sauvegardes temporaires seront créées à côté du NWF, puis supprimées si le remplacement réussit.\r\n" +
                "Après vérification du résultat, Ctrl+S enregistrera les nouveaux liens.",
                Text, MessageBoxButtons.OKCancel, MessageBoxIcon.Information) != DialogResult.OK) return;
            busy = true;
            UseWaitCursor = true;
            UpdateButtons();
            try
            {
                var cleanupResult = service.ApplyAndReload(references);
                Reload();
                MessageBox.Show(this, "NWF rechargé : les nouveaux chemins ont été vérifiés.\r\n" +
                    "Contrôlez la maquette puis enregistrez avec Ctrl+S.\r\n\r\n" + cleanupResult,
                    Text, MessageBoxButtons.OK, MessageBoxIcon.Information);
            }
            catch (Exception ex)
            {
                ShowDiagnostic(ex);
                // Keep the plan visible for correction/retry. Service revalidates it before saving.
            }
            finally
            {
                busy = false;
                UseWaitCursor = false;
                UpdateButtons();
            }
        }

        private void ShowDiagnostic(Exception error)
        {
            using (var dialog = new Form
            {
                Text = "BIMaestro — " + LinkService.DiagnosticVersion,
                Size = new Size(900, 620), MinimumSize = new Size(640, 400),
                StartPosition = FormStartPosition.CenterParent, Font = Font,
                AutoScaleMode = AutoScaleMode.Dpi
            })
            {
                var report = new TextBox
                {
                    Multiline = true, ReadOnly = true, ScrollBars = ScrollBars.Both,
                    WordWrap = false, Dock = DockStyle.Fill,
                    Text = error.Message + "\r\n\r\n" + service.DiagnosticReport
                };
                var actions = new FlowLayoutPanel
                {
                    Dock = DockStyle.Bottom, Height = 48,
                    FlowDirection = FlowDirection.RightToLeft
                };
                var close = new Button { Text = "Fermer", AutoSize = true, DialogResult = DialogResult.OK };
                var copy = new Button { Text = "Copier le diagnostic", AutoSize = true };
                copy.Click += (sender, args) =>
                {
                    try { Clipboard.SetText(report.Text); }
                    catch (Exception)
                    {
                        report.Focus();
                        report.SelectAll();
                        MessageBox.Show(dialog, "Le presse-papiers est indisponible. Le texte est sélectionné ; utilisez Ctrl+C.");
                    }
                };
                actions.Controls.Add(close);
                actions.Controls.Add(copy);
                dialog.Controls.Add(report);
                dialog.Controls.Add(actions);
                dialog.CancelButton = close;
                dialog.ShowDialog(this);
            }
        }

        private void ReplaceClick(object sender, EventArgs e)
        {
            var selected = grid.CurrentRow?.DataBoundItem as ModelReference;
            if (selected == null) return;
            using (var picker = new OpenFileDialog
            {
                Title = "Nouveau fichier pour " + selected.File,
                Filter = "Maquettes Navisworks (*.nwc;*.nwd)|*.nwc;*.nwd|Tous les fichiers (*.*)|*.*",
                CheckFileExists = true, Multiselect = false, RestoreDirectory = true
            })
            {
                if (picker.ShowDialog(this) != DialogResult.OK) return;
                try
                {
                    service.ValidateReplacement(selected, picker.FileName);
                    selected.ReplacementPath = picker.FileName;
                    grid.Refresh();
                }
                catch (Exception ex)
                {
                    MessageBox.Show(this, ex.Message, Text, MessageBoxButtons.OK, MessageBoxIcon.Warning);
                }
                finally
                {
                    UpdateButtons();
                }
            }
        }
    }
}
