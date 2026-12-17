# Decksmith on Linux & macOS

Decksmith's Rust core (`decksmithd` + `decksmith-ui`) runs natively on Linux and macOS with zero kernel drivers and a tiny memory footprint (~1 MB private RAM for the 24/7 daemon; `decksmith-ui` exits to 0 MB when closed).

---

## 1. Build from Source (Linux & macOS)

Requires **Rust 1.85+** (edition 2024).

### Linux build dependencies

Install the native HID and WebKitGTK development libraries for your distribution:

```bash
# Debian / Ubuntu
sudo apt-get update
sudo apt-get install -y \
  libudev-dev libhidapi-dev \
  libgtk-3-dev libwebkit2gtk-4.1-dev libjavascriptcoregtk-4.1-dev libsoup-3.0-dev \
  pkg-config

# Fedora
sudo dnf install -y \
  systemd-devel hidapi-devel \
  gtk3-devel webkit2gtk4.1-devel libsoup3-devel \
  pkgconf-pkg-config

# Arch Linux
sudo pacman -S --needed hidapi gtk3 webkit2gtk-4.1 libsoup3 pkgconf
```

### Compile release binaries

```bash
cargo build --manifest-path rust/Cargo.toml --release
```

This produces optimized binaries at:

- `rust/target/release/decksmithd` — background hardware daemon & CLI client
- `rust/target/release/decksmith-ui` — ephemeral OS WebView shell (`WebKitGTK` on Linux, `WKWebView` on macOS)

Install both binaries to `~/.local/bin`:

```bash
install -Dm755 rust/target/release/decksmithd ~/.local/bin/decksmithd
install -Dm755 rust/target/release/decksmith-ui ~/.local/bin/decksmith-ui
```

---

## 2. Linux: Install `udev` Rules (Non-Root HID Access)

Install [`99-decksmith.rules`](./99-decksmith.rules) so `decksmithd` can talk to supported Logitech, Razer, Elgato, Ulanzi, Mirajazz / Stream Dock, CH57x, and SayoDevice hardware without running as `root`:

```bash
sudo cp packaging/linux/99-decksmith.rules /etc/udev/rules.d/ && \
  sudo udevadm control --reload-rules && \
  sudo udevadm trigger
```

Unplug and replug already-connected USB receivers or decks if permissions do not update immediately. On distributions without `systemd-logind` (`uaccess`), ensure your user belongs to the `plugdev` group (`sudo usermod -aG plugdev "$USER"` and log back in).

---

## 3. Linux: Enable the `systemd --user` Service

Install and start [`decksmithd.service`](./decksmithd.service) so the daemon starts automatically with your user session:

```bash
mkdir -p ~/.config/systemd/user
cp packaging/linux/decksmithd.service ~/.config/systemd/user/decksmithd.service
systemctl --user daemon-reload
systemctl --user enable --now decksmithd
```

Inspect service logs at any time:

```bash
systemctl --user status decksmithd
journalctl --user -u decksmithd -f
```

---

## 4. macOS Notes

- **Zero kernel drivers:** Decksmith uses macOS's built-in `IOHIDManager` (via `hidapi`) and native `WKWebView` (via `tao`/`wry`). No kexts, system extensions, or background Electron helpers are installed.
- **Input Monitoring permission:** The first time `decksmithd` accesses USB HID devices, macOS may require **Input Monitoring** access. Open **System Settings → Privacy & Security → Input Monitoring** and enable `decksmithd` (or the terminal app used to launch it), then restart `decksmithd`.
- **Running the daemon & UI:**

  ```bash
  # Start the background daemon
  ~/.local/bin/decksmithd &

  # Open the ephemeral native WebView window (exits to 0 MB RAM when closed)
  ~/.local/bin/decksmith-ui
  ```

---

## 5. Verify Daemon Status

Query the running daemon over its local Unix socket (`$XDG_RUNTIME_DIR/decksmithd-v1.sock`, falling back to `/tmp/decksmithd-v1.sock`):

```bash
decksmithd --client status
```

Useful quick commands:

```bash
# Passive desk scan without starting the daemon (never opens HID handles)
decksmithd --scan

# Trigger a live desk rescan or hot-reload devices/*.json catalogs
decksmithd --client scan
decksmithd --client reload

# Stop the running daemon cleanly
decksmithd --client shutdown
```
