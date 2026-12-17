using System.Collections.Generic;
using System.Drawing;
using System.Xml;
using System.Windows.Forms;

namespace BIMaestro.Navisworks.UI
{
    internal static class WindowStyle
    {
        // Read the shared Revit palette without instantiating WPF controls in Navisworks.
        private static readonly Dictionary<string, Color> Palette = LoadPalette();
        internal static readonly Color Canvas = Palette["App.Background"];
        internal static readonly Color Card = Palette["Surface"];
        internal static readonly Color Text = Palette["Text.Primary"];
        internal static readonly Color Muted = Palette["Text.Secondary"];
        internal static readonly Color Accent = Palette["Brand"];
        internal static readonly Color Edge = Palette["Border"];

        private static Dictionary<string, Color> LoadPalette()
        {
            var colors = new Dictionary<string, Color>();
            using var stream = typeof(WindowStyle).Assembly.GetManifestResourceStream("BIMaestro.Theme.xaml");
            using var reader = XmlReader.Create(stream);
            while (reader.Read())
            {
                if (reader.NodeType != XmlNodeType.Element || reader.LocalName != "SolidColorBrush") continue;
                string key = reader.GetAttribute("Key", "http://schemas.microsoft.com/winfx/2006/xaml");
                string value = reader.GetAttribute("Color");
                if (key != null && value != null && value.Length == 7 && value[0] == '#')
                    colors[key] = ColorTranslator.FromHtml(value);
            }
            return colors;
        }

        internal static TableLayoutPanel Frame(Form form, string heading, string detail, Size size, Size minimum)
        {
            form.StartPosition = FormStartPosition.CenterParent;
            form.AutoScaleDimensions = new SizeF(96, 96);
            form.AutoScaleMode = AutoScaleMode.Dpi;
            form.Font = new Font("Segoe UI", 9.5f);
            form.BackColor = Canvas;
            form.ForeColor = Text;
            form.MinimumSize = minimum;
            form.ClientSize = size;
            form.AutoScroll = true;
            var frame = new TableLayoutPanel { Dock = DockStyle.Fill, ColumnCount = 1,
                Padding = new Padding(18), Margin = Padding.Empty, AutoScroll = true };
            frame.ColumnStyles.Add(new ColumnStyle(SizeType.Percent, 100));
            var top = new TableLayoutPanel { Dock = DockStyle.Top, AutoSize = true, ColumnCount = 1,
                BackColor = Accent, Padding = new Padding(14, 10, 14, 12), Margin = new Padding(0, 0, 0, 10) };
            top.ColumnStyles.Add(new ColumnStyle(SizeType.Percent, 100));
            top.Controls.Add(new Label { Text = heading, ForeColor = Card, AutoSize = true,
                Font = new Font("Segoe UI Semibold", 16), Dock = DockStyle.Top });
            top.Controls.Add(new Label { Text = detail, ForeColor = Card, AutoSize = true,
                Dock = DockStyle.Top, UseMnemonic = false, Margin = new Padding(4, 4, 4, 0) });
            Add(frame, top);
            form.Controls.Add(frame);
            return frame;
        }

        internal static void Add(TableLayoutPanel frame, Control control, bool fill = false)
        {
            int row = frame.RowStyles.Count;
            frame.RowCount = row + 1;
            frame.RowStyles.Add(fill ? new RowStyle(SizeType.Percent, 100) : new RowStyle(SizeType.AutoSize));
            frame.Controls.Add(control, 0, row);
        }

        internal static FlowLayoutPanel Row(params Control[] controls)
        {
            var row = new FlowLayoutPanel { Dock = DockStyle.Top, AutoSize = true,
                Margin = Padding.Empty, Padding = new Padding(0, 3, 0, 3) };
            row.Controls.AddRange(controls);
            return row;
        }

        internal static void Style(Button button, bool primary = false)
        {
            button.FlatStyle = FlatStyle.Flat;
            button.UseVisualStyleBackColor = false;
            button.AutoSize = true;
            button.Padding = new Padding(9, 4, 9, 4);
            void UpdateColors()
            {
                bool active = button.Enabled && primary;
                button.BackColor = active ? Accent : button.Enabled ? Card : Palette["Surface.Subtle"];
                button.ForeColor = active ? Card : Text;
                button.FlatAppearance.BorderColor = active ? Accent : Edge;
            }
            button.EnabledChanged += (_, __) => UpdateColors();
            UpdateColors();
            button.FlatAppearance.MouseOverBackColor = primary ? Palette["Brand.Hover"] : Palette["Hover.Fill"];
            button.FlatAppearance.MouseDownBackColor = primary ? Palette["Brand.Press"] : Edge;
        }

        internal static void Field(TextBox field)
        {
            field.BackColor = Card;
            field.ForeColor = Text;
            field.BorderStyle = BorderStyle.FixedSingle;
            field.Anchor = AnchorStyles.Left | AnchorStyles.Right;
            field.Dock = DockStyle.None;
        }

        internal static void Grid(DataGridView grid)
        {
            grid.BackgroundColor = Card;
            grid.BorderStyle = BorderStyle.None;
            grid.EnableHeadersVisualStyles = false;
            grid.ColumnHeadersBorderStyle = DataGridViewHeaderBorderStyle.None;
            grid.ColumnHeadersHeight = 38;
            grid.ColumnHeadersDefaultCellStyle.BackColor = Palette["Hover.Fill"];
            grid.ColumnHeadersDefaultCellStyle.ForeColor = Accent;
            grid.ColumnHeadersDefaultCellStyle.SelectionBackColor = Palette["Hover.Fill"];
            grid.ColumnHeadersDefaultCellStyle.SelectionForeColor = Accent;
            grid.ColumnHeadersDefaultCellStyle.Padding = new Padding(8, 0, 0, 0);
            grid.CellBorderStyle = DataGridViewCellBorderStyle.SingleHorizontal;
            grid.GridColor = Palette["Divider"];
            grid.DefaultCellStyle.BackColor = Card;
            grid.DefaultCellStyle.ForeColor = Text;
            grid.DefaultCellStyle.SelectionBackColor = Accent;
            grid.DefaultCellStyle.SelectionForeColor = Color.White;
            grid.DefaultCellStyle.Padding = new Padding(8, 0, 4, 0);
            grid.AlternatingRowsDefaultCellStyle.BackColor = Palette["Surface.Subtle"];
            grid.RowTemplate.Height = 36;
        }
    }
}
