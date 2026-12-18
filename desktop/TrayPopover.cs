using System.ComponentModel;
using System.Drawing.Drawing2D;
using System.Globalization;
using System.Runtime.InteropServices;

namespace Decksmith;

internal static class TrayPopoverLayout
{
    public const int MinDpi = 100;
    public const int MaxDpi = 35000;

    public static Point AnchorAboveTray(Point cursor, Rectangle workArea, Size popupSize, int margin = 12)
    {
        int minX = workArea.Left + margin;
        int maxX = Math.Max(minX, workArea.Right - popupSize.Width - margin);
        int idealX = cursor.X - (popupSize.Width / 2);
        int x = Math.Clamp(idealX, minX, maxX);

        int minY = workArea.Top + margin;
        int maxY = Math.Max(minY, workArea.Bottom - popupSize.Height - margin);
        int idealY = workArea.Bottom - popupSize.Height - margin;
        int y = Math.Clamp(idealY, minY, maxY);

        return new Point(x, y);
    }

    public static bool IsValidDpiInput(string text, out int dpi)
    {
        dpi = 0;
        if (string.IsNullOrWhiteSpace(text)) return false;
        if (!int.TryParse(text.Trim(), NumberStyles.None, CultureInfo.InvariantCulture, out int parsed))
            return false;
        if (parsed is < MinDpi or > MaxDpi) return false;
        dpi = parsed;
        return true;
    }
}

internal sealed record TrayPopoverState(
    bool DeckConnected,
    bool Armed,
    TrayPageItem[] Pages,
    string? ActivePageId,
    TrayDeskProfileItem[] DeskProfiles,
    string? ActiveDeskProfileId,
    LogitechReading? Mouse,
    bool MouseConnected,
    bool MouseSleeping,
    LightState? Light);

internal sealed class TrayPopoverForm : Form
{
    const int BaseWidth = 328;
    const int BasePadX = 14;
    const int BaseCardWidth = BaseWidth - (BasePadX * 2);
    const int BaseCardPadX = 12;
    const int BaseCardInnerWidth = BaseCardWidth - (BaseCardPadX * 2);
    const int MaxQuickPages = 6;
    const int MaxMouseProfilePills = 5;

    const int DwmwaWindowCornerPreference = 33;
    const int DwmwcpRound = 2;
    const int DwmwaBorderColor = 34;

    static readonly Color SurfaceBg = Color.FromArgb(0x16, 0x17, 0x1b);
    static readonly Color CardBg = Color.FromArgb(0x22, 0x24, 0x2b);
    static readonly Color SurfaceHover = Color.FromArgb(0x2a, 0x2d, 0x36);
    static readonly Color BorderHairline = Color.FromArgb(0x2f, 0x32, 0x3d);
    static readonly Color InkPrimary = Color.FromArgb(0xf3, 0xf4, 0xf6);
    static readonly Color InkSecondary = Color.FromArgb(0x9c, 0xa3, 0xaf);
    static readonly Color InkMuted = Color.FromArgb(0x6b, 0x72, 0x80);
    static readonly Color AccentOrange = Color.FromArgb(0xff, 0x54, 0x22);
    static readonly Color AccentOrangeHover = Color.FromArgb(0xff, 0x6b, 0x3d);
    static readonly Color AccentOrangeTint = Color.FromArgb(0x36, 0x22, 0x1d);
    static readonly Color LiveGreen = Color.FromArgb(0x2f, 0x9e, 0x66);
    static readonly Color LiveGreenTint = Color.FromArgb(0x1c, 0x2f, 0x27);
    static readonly Color BatteryAmber = Color.FromArgb(0xd9, 0x92, 0x26);
    static readonly Color BatteryRed = Color.FromArgb(0xdc, 0x4c, 0x4c);
    static readonly Color DangerHover = Color.FromArgb(0x3b, 0x21, 0x24);

    [DllImport("dwmapi.dll")]
    static extern int DwmSetWindowAttribute(IntPtr hwnd, int dwAttribute, ref int pvAttribute, int cbAttribute);

    readonly Action onOpenStudio;
    readonly Action<TrayDeskProfileItem> onApplyDeskProfile;
    readonly Action<int> onSetMouseDpi;
    readonly Action<int> onSelectMouseProfile;
    readonly Action onToggleLight;
    readonly Action<int> onSetLightBrightness;
    readonly Action onToggleDeckLive;
    readonly Action<string> onSelectPage;
    readonly Action onQuit;
    readonly Action onDeactivated;

    readonly Font titleFont;
    readonly Font sectionFont;
    readonly Font cardTitleFont;
    readonly Font bodyFont;
    readonly Font pillFont;
    readonly Font pillBoldFont;
    readonly Font captionFont;
    readonly ToolTip toolTip = new() { ShowAlways = true, InitialDelay = 350 };

    // Header
    readonly BrandMarkControl brandMark;
    readonly Label titleLabel;
    readonly PillBadge activeProfileBadge;
    readonly PillButton openStudioButton;

    // Desk profiles
    readonly Label deskProfilesHeading;
    readonly List<(TrayDeskProfileItem Profile, PillButton Button)> deskProfileButtons = [];
    string? lastDeskProfilesKey;

    // Mouse card
    readonly CardPanel mouseCard;
    readonly Label mouseNameLabel;
    readonly Label mouseStatusLabel;
    readonly Label mouseBatteryLabel;
    readonly BatteryMeterControl batteryMeter;
    readonly Label dpiLabel;
    readonly BorderedInputHost dpiInputFrame;
    readonly TextBox dpiTextBox;
    readonly PillButton dpiApplyButton;
    readonly Label mouseRateLabel;
    readonly Label mouseProfileHeading;
    readonly List<(int ProfileIndex, PillButton Button)> mouseProfileButtons = [];
    string? lastMouseProfilesKey;
    bool dpiInputInvalid;

    // Key Light card
    readonly CardPanel lightCard;
    readonly Label lightTitleLabel;
    readonly PillBadge lightKelvinBadge;
    readonly PillButton lightToggleButton;
    readonly Label lightOfflineLabel;
    readonly BrightnessSliderControl lightSlider;
    readonly Label lightPercentLabel;

    // Stream Deck card
    readonly CardPanel deckCard;
    readonly Label deckTitleLabel;
    readonly PillButton deckLiveButton;
    readonly List<(string PageId, PillButton Button)> pageButtons = [];
    string? lastPagesKey;

    // Footer
    readonly Label footerLabel;
    readonly PillButton quitButton;

    TrayPopoverState? lastState;
    bool hasNativeRoundedBorder;
    int headerDividerY = 48;
    int footerDividerY;

    public TrayPopoverForm(
        Action onOpenStudio,
        Action<TrayDeskProfileItem> onApplyDeskProfile,
        Action<int> onSetMouseDpi,
        Action<int> onSelectMouseProfile,
        Action onToggleLight,
        Action<int> onSetLightBrightness,
        Action onToggleDeckLive,
        Action<string> onSelectPage,
        Action onQuit,
        Action onDeactivated)
    {
        this.onOpenStudio = onOpenStudio;
        this.onApplyDeskProfile = onApplyDeskProfile;
        this.onSetMouseDpi = onSetMouseDpi;
        this.onSelectMouseProfile = onSelectMouseProfile;
        this.onToggleLight = onToggleLight;
        this.onSetLightBrightness = onSetLightBrightness;
        this.onToggleDeckLive = onToggleDeckLive;
        this.onSelectPage = onSelectPage;
        this.onQuit = onQuit;
        this.onDeactivated = onDeactivated;

        titleFont = new Font("Segoe UI Semibold", 10.5f, FontStyle.Bold, GraphicsUnit.Point);
        sectionFont = new Font("Segoe UI Semibold", 7.25f, FontStyle.Bold, GraphicsUnit.Point);
        cardTitleFont = new Font("Segoe UI Semibold", 9f, FontStyle.Bold, GraphicsUnit.Point);
        bodyFont = new Font("Segoe UI", 8.5f, FontStyle.Regular, GraphicsUnit.Point);
        pillFont = new Font("Segoe UI", 8.25f, FontStyle.Regular, GraphicsUnit.Point);
        pillBoldFont = new Font("Segoe UI Semibold", 8.25f, FontStyle.Bold, GraphicsUnit.Point);
        captionFont = new Font("Segoe UI", 7.75f, FontStyle.Regular, GraphicsUnit.Point);

        FormBorderStyle = FormBorderStyle.None;
        ShowInTaskbar = false;
        TopMost = true;
        StartPosition = FormStartPosition.Manual;
        AutoScaleMode = AutoScaleMode.None;
        KeyPreview = true;
        DoubleBuffered = true;
        BackColor = SurfaceBg;
        ForeColor = InkPrimary;
        Width = BaseWidth;
        Height = 360;

        // 1. Header bar
        brandMark = new BrandMarkControl();
        titleLabel = new Label
        {
            Text = "Decksmith",
            Font = titleFont,
            ForeColor = InkPrimary,
            BackColor = Color.Transparent,
            AutoSize = true
        };
        activeProfileBadge = new PillBadge
        {
            Font = captionFont,
            FillColor = AccentOrangeTint,
            BorderColor = Color.FromArgb(0x6e, 0x32, 0x20),
            TextColor = AccentOrange,
            Visible = false
        };
        openStudioButton = new PillButton
        {
            Text = "Open Studio \u2192",
            Font = captionFont,
            Variant = PillVariant.Ghost
        };
        openStudioButton.Click += (_, _) => this.onOpenStudio();

        Controls.AddRange([brandMark, titleLabel, activeProfileBadge, openStudioButton]);

        // 2. Desk Profiles
        deskProfilesHeading = new Label
        {
            Text = "DESK PROFILES",
            Font = sectionFont,
            ForeColor = InkSecondary,
            BackColor = Color.Transparent,
            AutoSize = true
        };
        Controls.Add(deskProfilesHeading);

        // 3. Mouse card
        mouseCard = new CardPanel();
        mouseNameLabel = new Label
        {
            Font = cardTitleFont,
            ForeColor = InkPrimary,
            BackColor = Color.Transparent,
            AutoEllipsis = true,
            TextAlign = ContentAlignment.MiddleLeft
        };
        mouseStatusLabel = new Label
        {
            Font = captionFont,
            ForeColor = InkMuted,
            BackColor = Color.Transparent,
            TextAlign = ContentAlignment.MiddleRight
        };
        mouseBatteryLabel = new Label
        {
            Font = pillBoldFont,
            ForeColor = InkPrimary,
            BackColor = Color.Transparent,
            TextAlign = ContentAlignment.MiddleRight
        };
        batteryMeter = new BatteryMeterControl();

        dpiLabel = new Label
        {
            Text = "DPI",
            Font = captionFont,
            ForeColor = InkSecondary,
            BackColor = Color.Transparent,
            TextAlign = ContentAlignment.MiddleLeft
        };
        dpiTextBox = new TextBox
        {
            BorderStyle = BorderStyle.None,
            BackColor = SurfaceBg,
            ForeColor = InkPrimary,
            Font = bodyFont,
            MaxLength = 5,
            TextAlign = HorizontalAlignment.Center
        };
        dpiInputFrame = new BorderedInputHost(dpiTextBox);
        dpiTextBox.GotFocus += (_, _) =>
        {
            dpiInputFrame.State = dpiInputInvalid ? InputBorderState.Invalid : InputBorderState.Focused;
        };
        dpiTextBox.LostFocus += (_, _) =>
        {
            dpiInputInvalid = false;
            dpiInputFrame.State = InputBorderState.Normal;
        };
        dpiTextBox.TextChanged += (_, _) =>
        {
            if (dpiInputInvalid)
            {
                dpiInputInvalid = false;
                dpiInputFrame.State = dpiTextBox.Focused ? InputBorderState.Focused : InputBorderState.Normal;
            }
        };
        dpiTextBox.KeyDown += (_, e) =>
        {
            if (e.KeyCode == Keys.Enter)
            {
                e.SuppressKeyPress = true;
                e.Handled = true;
                SubmitDpiInput();
            }
        };
        dpiApplyButton = new PillButton
        {
            Text = "Apply",
            Font = pillBoldFont,
            Variant = PillVariant.SubtleAccent
        };
        dpiApplyButton.Click += (_, _) => SubmitDpiInput();
        mouseRateLabel = new Label
        {
            Font = captionFont,
            ForeColor = InkMuted,
            BackColor = Color.Transparent,
            TextAlign = ContentAlignment.MiddleRight
        };
        mouseProfileHeading = new Label
        {
            Text = "Profile",
            Font = captionFont,
            ForeColor = InkSecondary,
            BackColor = Color.Transparent,
            TextAlign = ContentAlignment.MiddleLeft
        };

        mouseCard.Controls.AddRange([
            mouseNameLabel,
            mouseStatusLabel,
            mouseBatteryLabel,
            batteryMeter,
            dpiLabel,
            dpiInputFrame,
            dpiApplyButton,
            mouseRateLabel,
            mouseProfileHeading
        ]);
        Controls.Add(mouseCard);

        // 4. Key Light card
        lightCard = new CardPanel();
        lightTitleLabel = new Label
        {
            Text = "Key Light",
            Font = cardTitleFont,
            ForeColor = InkPrimary,
            BackColor = Color.Transparent,
            AutoSize = true
        };
        lightKelvinBadge = new PillBadge
        {
            Font = captionFont,
            FillColor = SurfaceBg,
            BorderColor = BorderHairline,
            TextColor = InkSecondary
        };
        lightToggleButton = new PillButton
        {
            Text = "Off",
            Font = pillBoldFont,
            Variant = PillVariant.Default
        };
        lightToggleButton.Click += (_, _) => this.onToggleLight();
        lightOfflineLabel = new Label
        {
            Text = "Offline",
            Font = captionFont,
            ForeColor = InkMuted,
            BackColor = Color.Transparent,
            TextAlign = ContentAlignment.MiddleRight
        };
        lightPercentLabel = new Label
        {
            Font = captionFont,
            ForeColor = InkSecondary,
            BackColor = Color.Transparent,
            TextAlign = ContentAlignment.MiddleRight
        };
        lightSlider = new BrightnessSliderControl();
        lightSlider.ValueChanging += (_, pct) => lightPercentLabel.Text = $"{pct}%";
        lightSlider.ValueCommitted += (_, pct) =>
        {
            lightPercentLabel.Text = $"{pct}%";
            this.onSetLightBrightness(pct);
        };
        lightCard.Controls.AddRange([
            lightTitleLabel,
            lightKelvinBadge,
            lightToggleButton,
            lightOfflineLabel,
            lightSlider,
            lightPercentLabel
        ]);
        Controls.Add(lightCard);

        // 5. Stream Deck card
        deckCard = new CardPanel();
        deckTitleLabel = new Label
        {
            Text = "Stream Deck MK.2",
            Font = cardTitleFont,
            ForeColor = InkPrimary,
            BackColor = Color.Transparent,
            AutoSize = true
        };
        deckLiveButton = new PillButton
        {
            Font = pillBoldFont,
            Variant = PillVariant.Default
        };
        deckLiveButton.Click += (_, _) => this.onToggleDeckLive();
        deckCard.Controls.AddRange([deckTitleLabel, deckLiveButton]);
        Controls.Add(deckCard);

        // 6. Footer bar
        footerLabel = new Label
        {
            Text = "Local only \u00b7 Always live",
            Font = captionFont,
            ForeColor = InkMuted,
            BackColor = Color.Transparent,
            AutoSize = true
        };
        quitButton = new PillButton
        {
            Text = "Quit",
            Font = captionFont,
            Variant = PillVariant.DangerGhost
        };
        quitButton.Click += (_, _) => this.onQuit();
        Controls.AddRange([footerLabel, quitButton]);
    }

    int S(int logicalPx) => (int)Math.Round(logicalPx * (DeviceDpi / 96f));

    protected override CreateParams CreateParams
    {
        get
        {
            var cp = base.CreateParams;
            cp.ExStyle |= 0x00000080; // WS_EX_TOOLWINDOW (keep out of Alt+Tab)
            return cp;
        }
    }

    protected override void OnHandleCreated(EventArgs e)
    {
        base.OnHandleCreated(e);
        ApplyNativeWindowChrome();
    }

    protected override void OnDpiChanged(DpiChangedEventArgs e)
    {
        base.OnDpiChanged(e);
        if (lastState != null) UpdateState(lastState);
    }

    void ApplyNativeWindowChrome()
    {
        hasNativeRoundedBorder = false;
        try
        {
            int pref = DwmwcpRound;
            int hr = DwmSetWindowAttribute(Handle, DwmwaWindowCornerPreference, ref pref, sizeof(int));
            if (hr == 0)
            {
                hasNativeRoundedBorder = true;
                int borderColorRef = BorderHairline.R | (BorderHairline.G << 8) | (BorderHairline.B << 16);
                _ = DwmSetWindowAttribute(Handle, DwmwaBorderColor, ref borderColorRef, sizeof(int));
            }
        }
        catch (Exception ex) when (ex is DllNotFoundException or EntryPointNotFoundException or ExternalException)
        {
        }
    }

    protected override void OnDeactivate(EventArgs e)
    {
        base.OnDeactivate(e);
        if (Visible)
        {
            Hide();
            onDeactivated();
        }
    }

    protected override bool ProcessCmdKey(ref Message msg, Keys keyData)
    {
        if (keyData == Keys.Escape)
        {
            Hide();
            onDeactivated();
            return true;
        }
        return base.ProcessCmdKey(ref msg, keyData);
    }

    protected override void OnPaint(PaintEventArgs e)
    {
        base.OnPaint(e);
        var g = e.Graphics;
        int padX = S(BasePadX);
        int width = ClientSize.Width;

        using var dividerPen = new Pen(BorderHairline, 1f);
        g.DrawLine(dividerPen, padX, headerDividerY, width - padX, headerDividerY);
        if (footerDividerY > 0)
            g.DrawLine(dividerPen, padX, footerDividerY, width - padX, footerDividerY);

        if (!hasNativeRoundedBorder)
        {
            using var borderPen = new Pen(BorderHairline, 1f);
            g.DrawRectangle(borderPen, 0, 0, ClientSize.Width - 1, ClientSize.Height - 1);
        }
    }

    public void UpdateState(TrayPopoverState state)
    {
        if (IsDisposed) return;
        lastState = state;

        int previousHeight = Height;
        int popoverWidth = S(BaseWidth);
        int padX = S(BasePadX);

        SuspendLayout();
        mouseCard.SuspendLayout();
        lightCard.SuspendLayout();
        deckCard.SuspendLayout();
        try
        {
            UpdateHeader(state, popoverWidth, padX);
            headerDividerY = S(48);
            int y = S(56);
            y = UpdateDeskProfiles(state, y, padX);
            y = UpdateMouseCard(state, y, padX);
            y = UpdateLightCard(state, y, padX);
            y = UpdateDeckCard(state, y, padX);

            footerDividerY = y + S(2);
            y += S(10);
            footerLabel.Location = new Point(padX, y + S(4));
            int quitW = S(50);
            quitButton.Bounds = new Rectangle(popoverWidth - padX - quitW, y, quitW, S(22));

            int newHeight = y + S(32);
            if (ClientSize.Width != popoverWidth || ClientSize.Height != newHeight)
                ClientSize = new Size(popoverWidth, newHeight);

            if (Visible && previousHeight != Height)
            {
                Rectangle workArea = Screen.FromPoint(Location).WorkingArea;
                int margin = S(12);
                int minTop = workArea.Top + margin;
                int maxTop = Math.Max(minTop, workArea.Bottom - Height - margin);
                Top = Math.Clamp(Top + (previousHeight - Height), minTop, maxTop);
            }
        }
        finally
        {
            deckCard.ResumeLayout(true);
            lightCard.ResumeLayout(true);
            mouseCard.ResumeLayout(true);
            ResumeLayout(true);
        }

        Invalidate();
    }

    void UpdateHeader(TrayPopoverState state, int popoverWidth, int padX)
    {
        brandMark.Bounds = new Rectangle(padX, S(14), S(20), S(20));
        titleLabel.Location = new Point(padX + S(26), S(14));

        int openW = S(96);
        openStudioButton.Bounds = new Rectangle(popoverWidth - padX - openW, S(12), openW, S(24));

        var activeProfile = string.IsNullOrWhiteSpace(state.ActiveDeskProfileId)
            ? null
            : state.DeskProfiles.FirstOrDefault(p => string.Equals(p.Id, state.ActiveDeskProfileId, StringComparison.Ordinal));

        if (activeProfile != null)
        {
            activeProfileBadge.Text = activeProfile.Name;
            int badgeX = titleLabel.Right + S(6);
            int maxBadgeWidth = Math.Max(0, openStudioButton.Left - badgeX - S(6));
            if (maxBadgeWidth >= S(42))
            {
                int preferred = TextRenderer.MeasureText(activeProfile.Name, captionFont).Width + S(14);
                int width = Math.Min(preferred, maxBadgeWidth);
                activeProfileBadge.Bounds = new Rectangle(badgeX, S(15), width, S(19));
                activeProfileBadge.Visible = true;
            }
            else
            {
                activeProfileBadge.Visible = false;
            }
        }
        else
        {
            activeProfileBadge.Visible = false;
        }
    }

    int UpdateDeskProfiles(TrayPopoverState state, int y, int padX)
    {
        var profiles = state.DeskProfiles;
        if (profiles.Length == 0)
        {
            deskProfilesHeading.Visible = false;
            ClearDeskProfileButtons();
            lastDeskProfilesKey = null;
            return y;
        }

        deskProfilesHeading.Visible = true;
        deskProfilesHeading.Location = new Point(padX, y);
        y += S(18);

        string key = string.Join("|", profiles.Select(p => $"{p.Id}:{p.Name}"));
        if (!string.Equals(lastDeskProfilesKey, key, StringComparison.Ordinal))
        {
            lastDeskProfilesKey = key;
            ClearDeskProfileButtons();
            foreach (var profile in profiles)
            {
                var target = profile;
                var btn = new PillButton
                {
                    Text = target.Name,
                    Font = pillFont,
                    Variant = PillVariant.Default
                };
                btn.Click += (_, _) => onApplyDeskProfile(target);
                toolTip.SetToolTip(btn, target.Name);
                Controls.Add(btn);
                deskProfileButtons.Add((target, btn));
            }
        }

        int cardWidth = S(BaseCardWidth);
        int gap = S(6);
        int rowHeight = S(28);
        int cols = Math.Min(3, deskProfileButtons.Count);
        int rows = (deskProfileButtons.Count + cols - 1) / cols;

        for (int i = 0; i < deskProfileButtons.Count; i++)
        {
            int row = i / cols;
            int col = i % cols;
            int itemsInRow = row == rows - 1 ? deskProfileButtons.Count - (row * cols) : cols;
            int pillWidth = (cardWidth - (gap * (itemsInRow - 1))) / itemsInRow;
            int x = padX + (col * (pillWidth + gap));
            int py = y + (row * (rowHeight + gap));

            var (profile, btn) = deskProfileButtons[i];
            bool active = string.Equals(state.ActiveDeskProfileId, profile.Id, StringComparison.Ordinal);
            btn.Active = active;
            btn.Font = active ? pillBoldFont : pillFont;
            btn.Bounds = new Rectangle(x, py, pillWidth, rowHeight);
        }

        return y + (rows * rowHeight) + ((rows - 1) * gap) + S(10);
    }

    void ClearDeskProfileButtons()
    {
        foreach (var (_, btn) in deskProfileButtons)
        {
            Controls.Remove(btn);
            btn.Dispose();
        }
        deskProfileButtons.Clear();
    }

    int UpdateMouseCard(TrayPopoverState state, int y, int padX)
    {
        bool connected = state.MouseConnected && state.Mouse != null;
        var reading = state.Mouse;

        int cardWidth = S(BaseCardWidth);
        int cardPadX = S(BaseCardPadX);
        int innerWidth = S(BaseCardInnerWidth);

        mouseCard.Location = new Point(padX, y);
        int cy = S(10);

        if (!connected)
        {
            mouseNameLabel.Text = "Mouse";
            mouseNameLabel.ForeColor = InkSecondary;
            mouseNameLabel.Bounds = new Rectangle(cardPadX, cy, S(76), S(20));

            mouseStatusLabel.Text = state.MouseSleeping ? "Sleeping \u00b7 move to wake" : "Disconnected";
            mouseStatusLabel.Bounds = new Rectangle(cardPadX + S(78), cy, innerWidth - S(78), S(20));
            mouseStatusLabel.Visible = true;

            mouseBatteryLabel.Visible = false;
            batteryMeter.Visible = false;
            dpiLabel.Visible = false;
            dpiInputFrame.Visible = false;
            dpiApplyButton.Visible = false;
            mouseRateLabel.Visible = false;
            mouseProfileHeading.Visible = false;
            HideMouseProfileButtons();

            mouseCard.Size = new Size(cardWidth, S(40));
            return y + mouseCard.Height + S(8);
        }

        mouseNameLabel.Text = TrayFormatter.ShortMouseName(reading!.Name);
        mouseNameLabel.ForeColor = InkPrimary;
        mouseStatusLabel.Visible = false;

        if (reading.Battery is int battery)
        {
            int clamped = Math.Clamp(battery, 0, 100);
            bool charging = reading.Charging == true;
            mouseBatteryLabel.Text = charging ? $"\u26a1 {clamped}%" : $"{clamped}%";
            mouseBatteryLabel.ForeColor = BatteryColor(clamped, charging);
            mouseBatteryLabel.Visible = true;

            batteryMeter.Percent = clamped;
            batteryMeter.BarColor = BatteryColor(clamped, charging);
            batteryMeter.Visible = true;

            int meterW = S(40);
            int pctW = S(56);
            batteryMeter.Bounds = new Rectangle(cardWidth - cardPadX - meterW, cy + S(4), meterW, S(12));
            mouseBatteryLabel.Bounds = new Rectangle(batteryMeter.Left - pctW - S(4), cy, pctW, S(20));
            mouseNameLabel.Bounds = new Rectangle(cardPadX, cy, Math.Max(S(60), mouseBatteryLabel.Left - cardPadX - S(4)), S(20));
        }
        else
        {
            mouseBatteryLabel.Visible = false;
            batteryMeter.Visible = false;
            mouseNameLabel.Bounds = new Rectangle(cardPadX, cy, innerWidth, S(20));
        }

        cy += S(28);

        if (reading.CanSetDpi)
        {
            dpiLabel.Visible = true;
            dpiLabel.Bounds = new Rectangle(cardPadX, cy + S(4), S(28), S(18));

            dpiInputFrame.Visible = true;
            dpiInputFrame.Bounds = new Rectangle(cardPadX + S(32), cy, S(82), S(26));

            if (!dpiTextBox.Focused && reading.Dpi is int currentDpi)
            {
                string formatted = currentDpi.ToString(CultureInfo.InvariantCulture);
                if (!string.Equals(dpiTextBox.Text, formatted, StringComparison.Ordinal))
                    dpiTextBox.Text = formatted;
            }

            dpiApplyButton.Visible = true;
            dpiApplyButton.Bounds = new Rectangle(dpiInputFrame.Right + S(6), cy, S(56), S(26));

            int? reportRate = reading.Details?.ReportRateHz;
            if (reportRate is int hz && hz > 0)
            {
                mouseRateLabel.Text = $"{hz} Hz";
                mouseRateLabel.Visible = true;
                mouseRateLabel.Bounds = new Rectangle(
                    dpiApplyButton.Right + S(6),
                    cy + S(4),
                    Math.Max(0, cardWidth - cardPadX - dpiApplyButton.Right - S(6)),
                    S(18));
            }
            else
            {
                mouseRateLabel.Visible = false;
            }

            cy += S(34);
        }
        else
        {
            dpiLabel.Visible = false;
            dpiInputFrame.Visible = false;
            dpiApplyButton.Visible = false;
            mouseRateLabel.Visible = false;
        }

        MouseProfileInfo[] enabledProfiles = reading.Details?.Profiles is { Length: > 0 } allProfiles
            ? allProfiles.Where(p => p.Enabled).Take(MaxMouseProfilePills).ToArray()
            : [];

        if (enabledProfiles.Length > 0)
        {
            mouseProfileHeading.Visible = true;
            mouseProfileHeading.Bounds = new Rectangle(cardPadX, cy + S(3), S(44), S(18));

            string profilesKey = string.Join("|", enabledProfiles.Select(p => $"{p.Index}:{p.ReportRateHz}"));
            if (!string.Equals(lastMouseProfilesKey, profilesKey, StringComparison.Ordinal))
            {
                lastMouseProfilesKey = profilesKey;
                ClearMouseProfileButtons();
                foreach (var profile in enabledProfiles)
                {
                    int idx = profile.Index;
                    var btn = new PillButton
                    {
                        Text = $"P{idx}",
                        Font = pillFont,
                        Variant = PillVariant.Default
                    };
                    btn.Click += (_, _) => onSelectMouseProfile(idx);
                    toolTip.SetToolTip(btn, TrayFormatter.FormatMouseProfileLabel(profile));
                    mouseCard.Controls.Add(btn);
                    mouseProfileButtons.Add((idx, btn));
                }
            }

            int pillW = S(38);
            int pillH = S(24);
            int gap = S(5);
            int px = cardPadX + S(48);
            for (int i = 0; i < mouseProfileButtons.Count; i++)
            {
                var (idx, btn) = mouseProfileButtons[i];
                bool isActive = enabledProfiles.Any(p => p.Index == idx && p.Active);
                btn.Active = isActive;
                btn.Font = isActive ? pillBoldFont : pillFont;
                btn.Visible = true;
                btn.Bounds = new Rectangle(px + (i * (pillW + gap)), cy, pillW, pillH);
            }

            cy += S(30);
        }
        else
        {
            mouseProfileHeading.Visible = false;
            HideMouseProfileButtons();
        }

        mouseCard.Size = new Size(cardWidth, Math.Max(S(40), cy + S(4)));
        return y + mouseCard.Height + S(8);
    }

    void HideMouseProfileButtons()
    {
        foreach (var (_, btn) in mouseProfileButtons)
            btn.Visible = false;
    }

    void ClearMouseProfileButtons()
    {
        foreach (var (_, btn) in mouseProfileButtons)
        {
            mouseCard.Controls.Remove(btn);
            btn.Dispose();
        }
        mouseProfileButtons.Clear();
    }

    int UpdateLightCard(TrayPopoverState state, int y, int padX)
    {
        int cardWidth = S(BaseCardWidth);
        int cardPadX = S(BaseCardPadX);
        int innerWidth = S(BaseCardInnerWidth);

        lightCard.Location = new Point(padX, y);
        lightTitleLabel.Location = new Point(cardPadX, S(11));

        var light = state.Light;
        if (light == null)
        {
            lightCard.Visible = false;
            return y;
        }

        lightCard.Visible = true;
        lightOfflineLabel.Visible = false;

        lightKelvinBadge.Text = $"{light.Kelvin}K";
        lightKelvinBadge.Bounds = new Rectangle(lightTitleLabel.Right + S(8), S(10), S(52), S(20));
        lightKelvinBadge.Visible = true;

        int toggleW = S(52);
        lightToggleButton.Text = light.On ? "On" : "Off";
        lightToggleButton.Active = light.On;
        lightToggleButton.Variant = light.On ? PillVariant.Accent : PillVariant.Default;
        lightToggleButton.Bounds = new Rectangle(cardWidth - cardPadX - toggleW, S(8), toggleW, S(24));
        lightToggleButton.Visible = true;

        int pct = Math.Clamp(light.Brightness, 5, 100);
        lightSlider.LightOn = light.On;
        if (!lightSlider.IsDragging)
        {
            lightSlider.Value = pct;
            lightPercentLabel.Text = $"{pct}%";
        }
        int pctW = S(38);
        lightSlider.Bounds = new Rectangle(cardPadX, S(40), innerWidth - pctW - S(4), S(22));
        lightSlider.Visible = true;

        lightPercentLabel.Bounds = new Rectangle(cardWidth - cardPadX - pctW, S(42), pctW, S(18));
        lightPercentLabel.Visible = true;

        lightCard.Size = new Size(cardWidth, S(70));
        return y + lightCard.Height + S(8);
    }

    int UpdateDeckCard(TrayPopoverState state, int y, int padX)
    {
        int cardWidth = S(BaseCardWidth);
        int cardPadX = S(BaseCardPadX);
        int innerWidth = S(BaseCardInnerWidth);

        deckCard.Location = new Point(padX, y);
        deckTitleLabel.Location = new Point(cardPadX, S(11));

        if (!state.DeckConnected)
        {
            deckLiveButton.Text = "Connect";
            deckLiveButton.Variant = PillVariant.SubtleAccent;
            deckLiveButton.LeadingDotColor = null;
            deckLiveButton.Active = false;
        }
        else if (state.Armed)
        {
            deckLiveButton.Text = "Live";
            deckLiveButton.Variant = PillVariant.Live;
            deckLiveButton.LeadingDotColor = LiveGreen;
            deckLiveButton.Active = false;
        }
        else
        {
            deckLiveButton.Text = "Preview";
            deckLiveButton.Variant = PillVariant.Default;
            deckLiveButton.LeadingDotColor = null;
            deckLiveButton.Active = false;
        }
        int liveW = S(78);
        deckLiveButton.Bounds = new Rectangle(cardWidth - cardPadX - liveW, S(8), liveW, S(24));

        var pages = state.Pages.Take(MaxQuickPages).ToArray();
        if (pages.Length == 0)
        {
            ClearPageButtons();
            lastPagesKey = null;
            deckCard.Size = new Size(cardWidth, S(40));
            return y + deckCard.Height + S(8);
        }

        string pagesKey = string.Join("|", pages.Select(p => $"{p.Id}:{p.Name}"));
        if (!string.Equals(lastPagesKey, pagesKey, StringComparison.Ordinal))
        {
            lastPagesKey = pagesKey;
            ClearPageButtons();
            foreach (var page in pages)
            {
                string pageId = page.Id;
                var btn = new PillButton
                {
                    Text = page.Name,
                    Font = pillFont,
                    Variant = PillVariant.Default
                };
                btn.Click += (_, _) => onSelectPage(pageId);
                toolTip.SetToolTip(btn, page.Name);
                deckCard.Controls.Add(btn);
                pageButtons.Add((pageId, btn));
            }
        }

        int gap = S(6);
        int rowHeight = S(26);
        int cols = Math.Min(3, pageButtons.Count);
        int rows = (pageButtons.Count + cols - 1) / cols;
        int cy = S(40);

        for (int i = 0; i < pageButtons.Count; i++)
        {
            int row = i / cols;
            int col = i % cols;
            int itemsInRow = row == rows - 1 ? pageButtons.Count - (row * cols) : cols;
            int pillWidth = (innerWidth - (gap * (itemsInRow - 1))) / itemsInRow;
            int px = cardPadX + (col * (pillWidth + gap));
            int py = cy + (row * (rowHeight + gap));

            var (pageId, btn) = pageButtons[i];
            bool active = string.Equals(state.ActivePageId, pageId, StringComparison.Ordinal);
            btn.Active = active;
            btn.Font = active ? pillBoldFont : pillFont;
            btn.Bounds = new Rectangle(px, py, pillWidth, rowHeight);
        }

        int cardHeight = cy + (rows * rowHeight) + ((rows - 1) * gap) + S(10);
        deckCard.Size = new Size(cardWidth, cardHeight);
        return y + deckCard.Height + S(8);
    }

    void ClearPageButtons()
    {
        foreach (var (_, btn) in pageButtons)
        {
            deckCard.Controls.Remove(btn);
            btn.Dispose();
        }
        pageButtons.Clear();
    }

    void SubmitDpiInput()
    {
        if (TrayPopoverLayout.IsValidDpiInput(dpiTextBox.Text, out int dpi))
        {
            dpiInputInvalid = false;
            dpiInputFrame.State = dpiTextBox.Focused ? InputBorderState.Focused : InputBorderState.Normal;
            dpiTextBox.Text = dpi.ToString(CultureInfo.InvariantCulture);
            onSetMouseDpi(dpi);
        }
        else
        {
            dpiInputInvalid = true;
            dpiInputFrame.State = InputBorderState.Invalid;
            dpiTextBox.Focus();
            dpiTextBox.SelectAll();
        }
    }

    static Color BatteryColor(int percent, bool charging)
    {
        if (charging || percent > 35) return LiveGreen;
        if (percent > 15) return BatteryAmber;
        return BatteryRed;
    }

    protected override void Dispose(bool disposing)
    {
        if (disposing)
        {
            toolTip.Dispose();
            titleFont.Dispose();
            sectionFont.Dispose();
            cardTitleFont.Dispose();
            bodyFont.Dispose();
            pillFont.Dispose();
            pillBoldFont.Dispose();
            captionFont.Dispose();
        }
        base.Dispose(disposing);
    }

    static GraphicsPath RoundedRect(Rectangle bounds, int radius)
    {
        var path = new GraphicsPath();
        int diameter = Math.Min(radius * 2, Math.Min(bounds.Width, bounds.Height));
        if (diameter <= 0)
        {
            path.AddRectangle(bounds);
            return path;
        }
        var arc = new Rectangle(bounds.Location, new Size(diameter, diameter));
        path.AddArc(arc, 180, 90);
        arc.X = bounds.Right - diameter;
        path.AddArc(arc, 270, 90);
        arc.Y = bounds.Bottom - diameter;
        path.AddArc(arc, 0, 90);
        arc.X = bounds.Left;
        path.AddArc(arc, 90, 90);
        path.CloseFigure();
        return path;
    }

    enum PillVariant
    {
        Default,
        Accent,
        SubtleAccent,
        Live,
        Ghost,
        DangerGhost
    }

    enum InputBorderState
    {
        Normal,
        Focused,
        Invalid
    }

    sealed class CardPanel : Panel
    {
        public CardPanel()
        {
            SetStyle(ControlStyles.AllPaintingInWmPaint | ControlStyles.OptimizedDoubleBuffer | ControlStyles.UserPaint | ControlStyles.ResizeRedraw, true);
            BackColor = SurfaceBg;
        }

        protected override void OnPaint(PaintEventArgs e)
        {
            var g = e.Graphics;
            g.SmoothingMode = SmoothingMode.AntiAlias;
            int radius = Math.Max(6, (int)Math.Round(8 * (DeviceDpi / 96f)));
            var rect = new Rectangle(0, 0, Width - 1, Height - 1);
            using var path = RoundedRect(rect, radius);
            using var fill = new SolidBrush(CardBg);
            using var pen = new Pen(BorderHairline, 1f);
            g.FillPath(fill, path);
            g.DrawPath(pen, path);
        }
    }

    sealed class BrandMarkControl : Control
    {
        public BrandMarkControl()
        {
            SetStyle(ControlStyles.AllPaintingInWmPaint | ControlStyles.OptimizedDoubleBuffer | ControlStyles.UserPaint | ControlStyles.SupportsTransparentBackColor | ControlStyles.ResizeRedraw, true);
            BackColor = Color.Transparent;
        }

        protected override void OnPaint(PaintEventArgs e)
        {
            var g = e.Graphics;
            g.SmoothingMode = SmoothingMode.AntiAlias;
            using var brush = new SolidBrush(AccentOrange);

            float scale = Width / 20f;
            int barH = Math.Max(2, (int)Math.Round(3 * scale));
            int padX = Math.Max(1, (int)Math.Round(2 * scale));
            int fullW = Math.Max(4, Width - (padX * 2));
            int midW = Math.Max(4, (int)Math.Round(fullW * 0.74f));

            using var bar1 = RoundedRect(new Rectangle(padX, (int)Math.Round(3 * scale), fullW, barH), 1);
            using var bar2 = RoundedRect(new Rectangle(padX, (int)Math.Round(8.5f * scale), midW, barH), 1);
            using var bar3 = RoundedRect(new Rectangle(padX, (int)Math.Round(14 * scale), fullW, barH), 1);
            g.FillPath(brush, bar1);
            g.FillPath(brush, bar2);
            g.FillPath(brush, bar3);
        }
    }

    sealed class PillBadge : Control
    {
        [DesignerSerializationVisibility(DesignerSerializationVisibility.Hidden)]
        public Color FillColor { get; set; } = SurfaceBg;
        [DesignerSerializationVisibility(DesignerSerializationVisibility.Hidden)]
        public Color BorderColor { get; set; } = BorderHairline;
        [DesignerSerializationVisibility(DesignerSerializationVisibility.Hidden)]
        public Color TextColor { get; set; } = InkSecondary;

        public PillBadge()
        {
            SetStyle(ControlStyles.AllPaintingInWmPaint | ControlStyles.OptimizedDoubleBuffer | ControlStyles.UserPaint | ControlStyles.SupportsTransparentBackColor | ControlStyles.ResizeRedraw, true);
            BackColor = Color.Transparent;
        }

        protected override void OnTextChanged(EventArgs e)
        {
            base.OnTextChanged(e);
            Invalidate();
        }

        protected override void OnPaint(PaintEventArgs e)
        {
            var g = e.Graphics;
            g.SmoothingMode = SmoothingMode.AntiAlias;
            int radius = Math.Max(4, (int)Math.Round(6 * (DeviceDpi / 96f)));
            var rect = new Rectangle(0, 0, Width - 1, Height - 1);
            using var path = RoundedRect(rect, radius);
            using var fill = new SolidBrush(FillColor);
            using var border = new Pen(BorderColor, 1f);
            g.FillPath(fill, path);
            g.DrawPath(border, path);

            TextRenderer.DrawText(
                g,
                Text,
                Font,
                new Rectangle(4, 0, Math.Max(0, Width - 8), Height),
                TextColor,
                TextFormatFlags.HorizontalCenter | TextFormatFlags.VerticalCenter | TextFormatFlags.SingleLine | TextFormatFlags.EndEllipsis | TextFormatFlags.NoPrefix);
        }
    }

    sealed class PillButton : Control
    {
        bool hovered;
        bool pressed;
        bool active;
        PillVariant variant = PillVariant.Default;
        Color? leadingDotColor;

        [DesignerSerializationVisibility(DesignerSerializationVisibility.Hidden)]
        public bool Active
        {
            get => active;
            set
            {
                if (active == value) return;
                active = value;
                Invalidate();
            }
        }

        [DesignerSerializationVisibility(DesignerSerializationVisibility.Hidden)]
        public PillVariant Variant
        {
            get => variant;
            set
            {
                if (variant == value) return;
                variant = value;
                Invalidate();
            }
        }

        [DesignerSerializationVisibility(DesignerSerializationVisibility.Hidden)]
        public Color? LeadingDotColor
        {
            get => leadingDotColor;
            set
            {
                if (leadingDotColor == value) return;
                leadingDotColor = value;
                Invalidate();
            }
        }

        public PillButton()
        {
            SetStyle(ControlStyles.AllPaintingInWmPaint | ControlStyles.OptimizedDoubleBuffer | ControlStyles.UserPaint | ControlStyles.SupportsTransparentBackColor | ControlStyles.ResizeRedraw | ControlStyles.StandardClick, true);
            Cursor = Cursors.Hand;
            TabStop = true;
            BackColor = Color.Transparent;
        }

        protected override void OnTextChanged(EventArgs e)
        {
            base.OnTextChanged(e);
            Invalidate();
        }

        protected override void OnMouseEnter(EventArgs e)
        {
            base.OnMouseEnter(e);
            hovered = true;
            Invalidate();
        }

        protected override void OnMouseLeave(EventArgs e)
        {
            base.OnMouseLeave(e);
            hovered = false;
            pressed = false;
            Invalidate();
        }

        protected override void OnMouseDown(MouseEventArgs e)
        {
            base.OnMouseDown(e);
            if (e.Button == MouseButtons.Left)
            {
                pressed = true;
                Invalidate();
            }
        }

        protected override void OnMouseUp(MouseEventArgs e)
        {
            base.OnMouseUp(e);
            if (pressed)
            {
                pressed = false;
                Invalidate();
            }
        }

        protected override void OnKeyDown(KeyEventArgs e)
        {
            base.OnKeyDown(e);
            if (e.KeyCode is Keys.Enter or Keys.Space)
            {
                e.Handled = true;
                OnClick(EventArgs.Empty);
            }
        }

        protected override void OnPaint(PaintEventArgs e)
        {
            var g = e.Graphics;
            g.SmoothingMode = SmoothingMode.AntiAlias;

            Color fillColor;
            Color borderColor;
            Color textColor;

            if (active || variant == PillVariant.Accent)
            {
                fillColor = pressed ? Color.FromArgb(0xe0, 0x46, 0x18) : hovered ? AccentOrangeHover : AccentOrange;
                borderColor = fillColor;
                textColor = SurfaceBg;
            }
            else if (variant == PillVariant.Live)
            {
                fillColor = hovered ? Color.FromArgb(0x23, 0x3b, 0x31) : LiveGreenTint;
                borderColor = LiveGreen;
                textColor = Color.FromArgb(0x6e, 0xe7, 0xb7);
            }
            else if (variant == PillVariant.SubtleAccent)
            {
                fillColor = hovered ? AccentOrangeTint : SurfaceBg;
                borderColor = hovered ? AccentOrange : Color.FromArgb(0x6e, 0x32, 0x20);
                textColor = AccentOrange;
            }
            else if (variant == PillVariant.Ghost)
            {
                fillColor = hovered ? SurfaceHover : Color.Transparent;
                borderColor = hovered ? BorderHairline : Color.Transparent;
                textColor = hovered ? InkPrimary : InkSecondary;
            }
            else if (variant == PillVariant.DangerGhost)
            {
                fillColor = hovered ? DangerHover : Color.Transparent;
                borderColor = hovered ? Color.FromArgb(0x7a, 0x31, 0x37) : Color.Transparent;
                textColor = hovered ? Color.FromArgb(0xf8, 0x71, 0x71) : InkSecondary;
            }
            else
            {
                fillColor = hovered ? SurfaceHover : SurfaceBg;
                borderColor = hovered ? Color.FromArgb(0x42, 0x46, 0x56) : BorderHairline;
                textColor = InkPrimary;
            }

            int radius = Math.Max(4, (int)Math.Round(6 * (DeviceDpi / 96f)));
            var rect = new Rectangle(0, 0, Width - 1, Height - 1);
            using var path = RoundedRect(rect, radius);
            if (fillColor != Color.Transparent)
            {
                using var fill = new SolidBrush(fillColor);
                g.FillPath(fill, path);
            }
            if (borderColor != Color.Transparent)
            {
                using var border = new Pen(borderColor, 1f);
                g.DrawPath(border, path);
            }

            if (leadingDotColor is Color dotColor)
            {
                int dotSize = Math.Max(5, (int)Math.Round(6 * (DeviceDpi / 96f)));
                int dotGap = Math.Max(4, (int)Math.Round(5 * (DeviceDpi / 96f)));
                int textW = TextRenderer.MeasureText(Text, Font, Size.Empty, TextFormatFlags.SingleLine | TextFormatFlags.NoPrefix).Width;
                int totalW = dotSize + dotGap + textW;
                int startX = Math.Max(6, (Width - totalW) / 2);
                int dotY = (Height - dotSize) / 2;
                using var dotBrush = new SolidBrush(dotColor);
                g.FillEllipse(dotBrush, startX, dotY, dotSize, dotSize);
                TextRenderer.DrawText(
                    g,
                    Text,
                    Font,
                    new Rectangle(startX + dotSize + dotGap - 2, 0, Math.Max(0, Width - (startX + dotSize + dotGap)), Height),
                    textColor,
                    TextFormatFlags.Left | TextFormatFlags.VerticalCenter | TextFormatFlags.SingleLine | TextFormatFlags.EndEllipsis | TextFormatFlags.NoPrefix);
            }
            else
            {
                TextRenderer.DrawText(
                    g,
                    Text,
                    Font,
                    new Rectangle(5, 0, Math.Max(0, Width - 10), Height),
                    textColor,
                    TextFormatFlags.HorizontalCenter | TextFormatFlags.VerticalCenter | TextFormatFlags.SingleLine | TextFormatFlags.EndEllipsis | TextFormatFlags.NoPrefix);
            }
        }
    }

    sealed class BorderedInputHost : Panel
    {
        readonly TextBox input;
        InputBorderState state = InputBorderState.Normal;

        [DesignerSerializationVisibility(DesignerSerializationVisibility.Hidden)]
        public InputBorderState State
        {
            get => state;
            set
            {
                if (state == value) return;
                state = value;
                Invalidate();
            }
        }

        public BorderedInputHost(TextBox input)
        {
            this.input = input;
            SetStyle(ControlStyles.AllPaintingInWmPaint | ControlStyles.OptimizedDoubleBuffer | ControlStyles.UserPaint | ControlStyles.ResizeRedraw, true);
            BackColor = CardBg;
            Controls.Add(input);
        }

        protected override void OnLayout(LayoutEventArgs levent)
        {
            base.OnLayout(levent);
            int textH = input.PreferredHeight;
            int top = Math.Max(2, (Height - textH) / 2);
            input.Bounds = new Rectangle(6, top, Math.Max(10, Width - 12), textH);
        }

        protected override void OnPaint(PaintEventArgs e)
        {
            var g = e.Graphics;
            g.SmoothingMode = SmoothingMode.AntiAlias;
            Color borderColor = state switch
            {
                InputBorderState.Focused => AccentOrange,
                InputBorderState.Invalid => BatteryRed,
                _ => BorderHairline
            };
            int radius = Math.Max(4, (int)Math.Round(6 * (DeviceDpi / 96f)));
            var rect = new Rectangle(0, 0, Width - 1, Height - 1);
            using var path = RoundedRect(rect, radius);
            using var fill = new SolidBrush(SurfaceBg);
            using var border = new Pen(borderColor, 1f);
            g.FillPath(fill, path);
            g.DrawPath(border, path);
        }
    }

    sealed class BatteryMeterControl : Control
    {
        int percent;
        Color barColor = LiveGreen;

        [DesignerSerializationVisibility(DesignerSerializationVisibility.Hidden)]
        public int Percent
        {
            get => percent;
            set
            {
                if (percent == value) return;
                percent = value;
                Invalidate();
            }
        }

        [DesignerSerializationVisibility(DesignerSerializationVisibility.Hidden)]
        public Color BarColor
        {
            get => barColor;
            set
            {
                if (barColor == value) return;
                barColor = value;
                Invalidate();
            }
        }

        public BatteryMeterControl()
        {
            SetStyle(ControlStyles.AllPaintingInWmPaint | ControlStyles.OptimizedDoubleBuffer | ControlStyles.UserPaint | ControlStyles.ResizeRedraw, true);
            BackColor = CardBg;
        }

        protected override void OnPaint(PaintEventArgs e)
        {
            var g = e.Graphics;
            g.SmoothingMode = SmoothingMode.AntiAlias;

            int capW = Math.Max(2, (int)Math.Round(2 * (DeviceDpi / 96f)));
            var body = new Rectangle(0, 1, Math.Max(10, Width - capW - 2), Math.Max(6, Height - 3));
            using var bodyPath = RoundedRect(body, 2);
            using var bodyFill = new SolidBrush(SurfaceBg);
            using var bodyPen = new Pen(BorderHairline, 1f);
            g.FillPath(bodyFill, bodyPath);
            g.DrawPath(bodyPen, bodyPath);

            // Battery terminal cap
            int capH = Math.Max(4, Height / 3);
            using var capBrush = new SolidBrush(BorderHairline);
            g.FillRectangle(capBrush, body.Right + 1, (Height - capH) / 2, capW, capH);

            const int segments = 5;
            int litSegments = percent <= 0 ? 0 : Math.Clamp((int)Math.Ceiling(percent / 20.0), 1, segments);
            int innerLeft = body.Left + 2;
            int innerTop = body.Top + 2;
            int innerH = Math.Max(2, body.Height - 3);
            int gap = Math.Max(1, (int)Math.Round(DeviceDpi / 96f));
            int segW = Math.Max(2, (body.Width - 3 - (gap * (segments - 1))) / segments);

            using var litBrush = new SolidBrush(barColor);
            using var unlitBrush = new SolidBrush(Color.FromArgb(0x2b, 0x2e, 0x38));

            for (int i = 0; i < segments; i++)
            {
                var segRect = new Rectangle(innerLeft + (i * (segW + gap)), innerTop, segW, innerH);
                g.FillRectangle(i < litSegments ? litBrush : unlitBrush, segRect);
            }
        }
    }

    sealed class BrightnessSliderControl : Control
    {
        const int MinValue = 5;
        const int MaxValue = 100;

        int value = 50;
        bool lightOn = true;
        bool hovered;
        bool dragging;

        public event EventHandler<int>? ValueChanging;
        public event EventHandler<int>? ValueCommitted;

        public bool IsDragging => dragging;

        [DesignerSerializationVisibility(DesignerSerializationVisibility.Hidden)]
        public bool LightOn
        {
            get => lightOn;
            set
            {
                if (lightOn == value) return;
                lightOn = value;
                Invalidate();
            }
        }

        [DesignerSerializationVisibility(DesignerSerializationVisibility.Hidden)]
        public int Value
        {
            get => value;
            set
            {
                int clamped = Math.Clamp(value, MinValue, MaxValue);
                if (this.value == clamped) return;
                this.value = clamped;
                Invalidate();
            }
        }

        public BrightnessSliderControl()
        {
            SetStyle(ControlStyles.AllPaintingInWmPaint | ControlStyles.OptimizedDoubleBuffer | ControlStyles.UserPaint | ControlStyles.ResizeRedraw, true);
            Cursor = Cursors.Hand;
            BackColor = CardBg;
        }

        int Pad => Math.Max(6, (int)Math.Round(7 * (DeviceDpi / 96f)));

        int ValueFromX(int x)
        {
            int pad = Pad;
            int trackW = Math.Max(1, Width - (pad * 2));
            double ratio = Math.Clamp((x - pad) / (double)trackW, 0.0, 1.0);
            return Math.Clamp((int)Math.Round(MinValue + (ratio * (MaxValue - MinValue))), MinValue, MaxValue);
        }

        protected override void OnMouseEnter(EventArgs e)
        {
            base.OnMouseEnter(e);
            hovered = true;
            Invalidate();
        }

        protected override void OnMouseLeave(EventArgs e)
        {
            base.OnMouseLeave(e);
            hovered = false;
            Invalidate();
        }

        protected override void OnMouseDown(MouseEventArgs e)
        {
            base.OnMouseDown(e);
            if (e.Button != MouseButtons.Left) return;
            dragging = true;
            Capture = true;
            int next = ValueFromX(e.X);
            Value = next;
            ValueChanging?.Invoke(this, next);
            Invalidate();
        }

        protected override void OnMouseMove(MouseEventArgs e)
        {
            base.OnMouseMove(e);
            if (!dragging) return;
            int next = ValueFromX(e.X);
            if (next != value)
            {
                Value = next;
                ValueChanging?.Invoke(this, next);
            }
        }

        protected override void OnMouseUp(MouseEventArgs e)
        {
            base.OnMouseUp(e);
            if (!dragging) return;
            dragging = false;
            Capture = false;
            int next = ValueFromX(e.X);
            Value = next;
            ValueCommitted?.Invoke(this, next);
            Invalidate();
        }

        protected override void OnPaint(PaintEventArgs e)
        {
            var g = e.Graphics;
            g.SmoothingMode = SmoothingMode.AntiAlias;

            float scale = DeviceDpi / 96f;
            int pad = Pad;
            int trackH = Math.Max(4, (int)Math.Round(5 * scale));
            int trackY = (Height - trackH) / 2;
            int trackW = Math.Max(1, Width - (pad * 2));

            var trackRect = new Rectangle(pad, trackY, trackW, trackH);
            using var trackPath = RoundedRect(trackRect, trackH / 2);
            using var trackBrush = new SolidBrush(SurfaceBg);
            using var trackBorder = new Pen(BorderHairline, 1f);
            g.FillPath(trackBrush, trackPath);
            g.DrawPath(trackBorder, trackPath);

            double ratio = (value - MinValue) / (double)(MaxValue - MinValue);
            int thumbX = pad + (int)Math.Round(ratio * trackW);
            int fillW = Math.Max(0, thumbX - pad);
            Color accent = lightOn ? AccentOrange : InkMuted;

            if (fillW > 2)
            {
                var fillRect = new Rectangle(pad, trackY, fillW, trackH);
                using var fillPath = RoundedRect(fillRect, trackH / 2);
                using var fillBrush = new SolidBrush(accent);
                g.FillPath(fillBrush, fillPath);
            }

            int thumbRadius = Math.Max(4, (int)Math.Round((dragging || hovered ? 6 : 5) * scale));
            var thumbRect = new Rectangle(thumbX - thumbRadius, (Height / 2) - thumbRadius, thumbRadius * 2, thumbRadius * 2);
            using var thumbFill = new SolidBrush(InkPrimary);
            using var thumbRing = new Pen(accent, Math.Max(1.5f, 2f * scale));
            g.FillEllipse(thumbFill, thumbRect);
            g.DrawEllipse(thumbRing, thumbRect);
        }
    }
}
